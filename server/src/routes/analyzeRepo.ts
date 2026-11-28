/**
 * POST /api/analyze-repo
 *
 * Accepts { repoUrl } or { owner, repo, branch } and fetches the full source
 * of a public GitHub repository as a single tarball, extracts it to a temp
 * directory, then runs the tree-sitter parsers on every supported file
 * (.py / .java) to build a combined cross-file call graph.
 *
 * ── GitHub API call count ────────────────────────────────────────────────────
 * This route makes exactly 2 GitHub API calls per uncached analysis, regardless
 * of how many files the repo contains:
 *   1. GET /repos/{owner}/{repo}                    → resolve default branch
 *   2. GET /repos/{owner}/{repo}/branches/{branch}  → get latest commit SHA
 *
 * After those two calls the entire repo is fetched as one gzip-compressed
 * tarball via:
 *   GET /repos/{owner}/{repo}/tarball/{ref}
 * GitHub responds with a 302 redirect to a pre-signed S3 URL; we follow it
 * manually (Node's built-in https does not auto-follow redirects).  The
 * tarball is streamed directly into the `tar` npm package which extracts it
 * to a temp directory — no intermediate .tar.gz file on disk.
 *
 * Previously: 3 + N API calls (repo meta, branch, tree listing, then one
 * contents call per file).  That exhausted the 60 req/hr unauthenticated
 * limit on any repo with more than ~55 files.
 *
 * Now: 2 API calls (+ 1 binary tarball download).  GITHUB_TOKEN is optional
 * for public repos; it only matters if you need to access private repos or
 * hit the 60/hr limit on those 2 metadata calls at very high request volume.
 *
 * ── Temp directory lifecycle ─────────────────────────────────────────────────
 * We create a temp dir via os.mkdtemp and clean it up in a try/finally so
 * a crash mid-parse doesn't leave orphaned directories.  All modern PaaS
 * platforms (Render, Railway, Fly.io) provide a writable /tmp; os.tmpdir()
 * resolves to /tmp on Linux and %TEMP% on Windows.
 *
 * ── Cross-file call resolution ───────────────────────────────────────────────
 * Cross-file call edges are BEST-EFFORT, not a full linker:
 *   - If file A imports `foo` from module B, and module B defines a function
 *     named `foo`, we emit a cross-file call edge.
 *   - We do NOT resolve dynamic dispatch, monkey-patching, or conditional
 *     imports. This is sufficient to give a useful high-level graph.
 */

import express, { Request, Response } from 'express';
import https from 'https';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as tar from 'tar';
import { LRUCache } from 'lru-cache';
import { parsePython } from '../parsers/pythonParser';
import { parseJava } from '../parsers/javaParser';
import { parseJavaScript } from '../parsers/javascriptParser';
import type { GraphNode, GraphEdge, RepoAnalysisResult } from '../types';

const router = express.Router();

// ── In-memory LRU cache ───────────────────────────────────────────────────────
// Key: "owner/repo@branch@sha" — ensures stale results are never served after a push.
// Max 20 repo graphs in memory (~reasonable for a single-server deployment).
const repoCache = new LRUCache<string, RepoAnalysisResult>({
  max: 20,
  ttl: 1000 * 60 * 30 // 30 minutes TTL as a safety net
});

// ── Constants ─────────────────────────────────────────────────────────────────
const MAX_FILES = 300;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024; // 5 MB
const REDIRECT_LIMIT = 5; // max redirects to follow for tarball download

const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', '.git', 'venv', '__pycache__',
  '.tox', '.mypy_cache', '.pytest_cache', 'vendor', 'target',
  '.gradle', 'out', 'bin', '.idea', '.vscode'
]);

const SUPPORTED_EXT = new Set(['.py', '.java', '.js', '.jsx', '.ts', '.tsx']);

// ── GitHub API helpers ────────────────────────────────────────────────────────

function makeGitHubHeaders(acceptBinary = false): Record<string, string> {
  const token = process.env.GITHUB_TOKEN;
  return {
    'User-Agent': 'codeviz-ai/1.0',
    'Accept': acceptBinary
      ? 'application/vnd.github+json'
      : 'application/vnd.github.v3+json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {})
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function githubGet<T = any>(urlPath: string, apiCallCounter: { count: number }): Promise<T> {
  apiCallCounter.count++;
  return new Promise((resolve, reject) => {
    const options: https.RequestOptions = {
      hostname: 'api.github.com',
      path: urlPath,
      method: 'GET',
      headers: makeGitHubHeaders(false)
    };
    const req = https.request(options, res => {
      let data = '';
      res.on('data', (chunk: Buffer) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode === 404) {
          return reject(new Error(`GitHub API 404: ${urlPath}`));
        }
        if (res.statusCode === 403) {
          if (res.headers['x-ratelimit-remaining'] === '0') {
            return reject(new Error('GitHub API rate limit exceeded. Set GITHUB_TOKEN in server/.env for private repos or high-volume use.'));
          }
          return reject(new Error('GitHub API access forbidden (403)'));
        }
        if (res.statusCode !== 200) {
          return reject(new Error(`GitHub API error ${res.statusCode}: ${data.slice(0, 200)}`));
        }
        try {
          resolve(JSON.parse(data) as T);
        } catch {
          reject(new Error('Invalid JSON from GitHub API'));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('GitHub API timeout')); });
    req.end();
  });
}

/**
 * Download a GitHub tarball, following redirects (GitHub returns 302 -> S3).
 * Streams the gzip tarball directly into tar.x() for extraction — no
 * intermediate .tar.gz file is written to disk.
 *
 * strip: 1 removes the top-level prefix directory that GitHub adds to every
 * tarball (e.g. "owner-repo-{sha}/") so extracted files land directly in destDir.
 */
function githubGetTarball(
  owner: string,
  repo: string,
  ref: string,
  destDir: string,
  apiCallCounter: { count: number }
): Promise<void> {
  apiCallCounter.count++;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error): void => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };

    const initialUrl = `https://api.github.com/repos/${owner}/${repo}/tarball/${ref}`;

    function fetchUrl(url: string, redirectsLeft: number): void {
      if (redirectsLeft <= 0) {
        return finish(new Error('Too many redirects fetching tarball'));
      }

      const parsed = new URL(url);
      const isHttps = parsed.protocol === 'https:';
      const transport = isHttps ? https : http;
      const options: https.RequestOptions = {
        hostname: parsed.hostname,
        path: parsed.pathname + parsed.search,
        method: 'GET',
        // Only send GitHub auth headers to api.github.com, not to S3
        headers: parsed.hostname === 'api.github.com'
          ? makeGitHubHeaders(true)
          : { 'User-Agent': 'codeviz-ai/1.0' }
      };

      const req = transport.request(options, res => {
        const status = res.statusCode ?? 0;

        // Follow redirects (GitHub tarball -> S3 pre-signed URL)
        if (status === 301 || status === 302 || status === 307 || status === 308) {
          const location = res.headers.location;
          if (!location) {
            return finish(new Error('Redirect with no Location header'));
          }
          // Consume the redirect response body to free the socket
          res.resume();
          const nextUrl = location.startsWith('http')
            ? location
            : `${parsed.protocol}//${parsed.hostname}${location}`;
          return fetchUrl(nextUrl, redirectsLeft - 1);
        }

        if (status !== 200) {
          return finish(new Error(`Tarball download failed with HTTP ${status}`));
        }

        // Stream gzip tarball directly into tar extractor
        const extractor = tar.x({ cwd: destDir, strip: 1 });
        extractor.on('error', err => finish(err instanceof Error ? err : new Error(String(err))));
        extractor.on('finish', () => finish());

        let bytes = 0;
        res.on('data', (c: Buffer) => {
          bytes += c.length;
          if (bytes > 25 * 1024 * 1024) {
            const capErr = new Error('Repository archive exceeds 25 MB');
            res.unpipe(extractor as unknown as NodeJS.WritableStream);
            (extractor as unknown as { destroy?: () => void }).destroy?.();
            req.destroy();
            finish(capErr);
          }
        });

        res.on('error', err => finish(err instanceof Error ? err : new Error(String(err))));
        res.pipe(extractor as unknown as NodeJS.WritableStream);
      });

      req.on('error', err => finish(err instanceof Error ? err : new Error(String(err))));
      req.setTimeout(60000, () => {
        req.destroy();
        finish(new Error('Tarball download timeout (60s)'));
      });
      req.end();
    }

    fetchUrl(initialUrl, REDIRECT_LIMIT);
  });
}

// ── Recursive directory walker ────────────────────────────────────────────────

interface DiskFile {
  /** Relative path from the extraction root, using forward slashes */
  relPath: string;
  /** Absolute path on disk */
  absPath: string;
}

async function walkDir(dir: string, base: string, results: DiskFile[]): Promise<void> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const absPath = path.join(dir, entry.name);
    const relPath = path.relative(base, absPath).replace(/\\/g, '/');

    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walkDir(absPath, base, results);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!SUPPORTED_EXT.has(ext)) continue;
      // Double-check: no ancestor path segment is in SKIP_DIRS
      const parts = relPath.split('/');
      if (parts.some(p => SKIP_DIRS.has(p))) continue;
      results.push({ relPath, absPath });
    }
  }
}

export const SAFE_NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
export const SAFE_REF  = /^(?!.*\.\.)[A-Za-z0-9_./-]{1,200}$/;

export function isValidRepoInput(owner?: string, repo?: string, branch?: string): boolean {
  return (
    SAFE_NAME.test(owner ?? '') &&
    SAFE_NAME.test(repo ?? '') &&
    (!branch || SAFE_REF.test(branch))
  );
}

// ── URL parser ────────────────────────────────────────────────────────────────

export function parseRepoUrl(repoUrl: string): { owner: string; repo: string; branch: string | null } {
  const match = repoUrl.match(
    /github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/tree\/([^/]+))?(?:\/|$)/
  );
  if (!match) throw new Error('Invalid GitHub URL. Use: https://github.com/owner/repo');
  return {
    owner: match[1],
    repo: match[2],
    branch: match[3] || null
  };
}

// ── Request body type ─────────────────────────────────────────────────────────

interface AnalyzeRepoBody {
  repoUrl?: string;
  owner?: string;
  repo?: string;
  branch?: string;
}

// ── Main route ────────────────────────────────────────────────────────────────

router.post('/', async (req: Request<object, object, AnalyzeRepoBody>, res: Response) => {
  const startTime = Date.now();

  // Per-request GitHub API call counter (for logging / verification)
  const apiCalls = { count: 0 };

  let tmpDir: string | null = null;

  try {
    let { repoUrl, owner, repo, branch } = req.body;

    if (repoUrl) {
      const parsed = parseRepoUrl(repoUrl);
      owner = parsed.owner;
      repo = parsed.repo;
      branch = branch ?? parsed.branch ?? undefined;
    }

    if (!owner || !repo) {
      return res.status(400).json({
        error: 'Provide either { repoUrl } or { owner, repo, branch }'
      });
    }

    if (!isValidRepoInput(owner, repo, branch)) {
      return res.status(400).json({ error: 'Invalid owner, repo or branch' });
    }

    console.log(`[AnalyzeRepo] ${owner}/${repo} branch=${branch || 'default'}`);

    // ── 1. Resolve default branch + get latest commit SHA ─────────────────────
    // API call #1
    const repoMeta = await githubGet<{ default_branch: string }>(`/repos/${owner}/${repo}`, apiCalls);
    if (!branch) branch = repoMeta.default_branch;

    // API call #2
    const branchData = await githubGet<{ commit: { sha: string } }>(`/repos/${owner}/${repo}/branches/${branch}`, apiCalls);
    const commitSha: string = branchData.commit.sha;
    const cacheKey = `${owner}/${repo}@${branch}@${commitSha}`;

    // ── 2. Check cache ─────────────────────────────────────────────────────────
    if (repoCache.has(cacheKey)) {
      console.log(`[AnalyzeRepo] Cache hit: ${cacheKey} (githubApiCalls: ${apiCalls.count})`);
      return res.json({
        success: true,
        cached: true,
        owner, repo, branch, commitSha,
        ...repoCache.get(cacheKey)
      });
    }

    // ── 3. Download the tarball into a temp directory ─────────────────────────
    // One request (+ redirect follow to S3) replaces the old git/trees listing
    // call AND all N per-file /contents/ calls. API call #3 (binary, to S3).
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'codeviz-'));
    console.log(`[AnalyzeRepo] Downloading tarball for ${owner}/${repo}@${commitSha.slice(0, 7)} -> ${tmpDir}`);

    await githubGetTarball(owner, repo, commitSha, tmpDir, apiCalls);
    console.log(`[AnalyzeRepo] Tarball extracted (githubApiCalls so far: ${apiCalls.count})`);

    // ── 4. Walk the extracted directory to discover source files ──────────────
    const diskFiles: DiskFile[] = [];
    await walkDir(tmpDir, tmpDir, diskFiles);

    if (diskFiles.length > MAX_FILES) {
      return res.status(413).json({
        error: `Repository has ${diskFiles.length} supported files (limit: ${MAX_FILES}). ` +
          'Try a smaller repo or a more specific subdirectory.'
      });
    }

    console.log(`[AnalyzeRepo] ${diskFiles.length} files to parse`);

    // ── 5. Parse each file ────────────────────────────────────────────────────
    const allNodes: GraphNode[] = [];
    const allEdges: GraphEdge[] = [];
    const moduleExports: Record<string, {
      funcNames: Set<string>;
      classNames: Set<string>;
      idMap: Record<string, string>;
      nodes: GraphNode[];
    }> = {};
    const fileNodeMap: Record<string, string> = {};

    let totalBytes = 0;
    let parsedCount = 0;
    let errorCount = 0;

    // Add a "file" node for each source file before parsing so that
    // containment edges can reference them even if parsing a file later fails.
    diskFiles.forEach((file, idx) => {
      const fileNodeId = `file_${idx}`;
      fileNodeMap[file.relPath] = fileNodeId;
      const ext = path.extname(file.relPath).toLowerCase();
      allNodes.push({
        id: fileNodeId,
        type: 'classNode', // reuse classNode visual for file-level nodes
        data: {
          label: file.relPath.split('/').pop() ?? file.relPath,
          nodeType: 'file',
          filePath: file.relPath,
          language:
            ext === '.py' ? 'python' :
            ext === '.java' ? 'java' :
            (ext === '.ts' || ext === '.tsx') ? 'typescript' : 'javascript',
          lineNumber: 1,
          code: `// ${file.relPath}`,
          methodCount: 0
        },
        position: { x: 0, y: 0 }
      });
    });

    // Read from disk (no more API calls needed beyond the initial 2+tarball)
    for (const file of diskFiles) {
      const ext = path.extname(file.relPath).toLowerCase();
      const fileNodeId = fileNodeMap[file.relPath];

      try {
        const content = await fs.promises.readFile(file.absPath, 'utf8');
        totalBytes += Buffer.byteLength(content, 'utf8');

        if (totalBytes > MAX_TOTAL_BYTES) {
          return res.status(413).json({
            error: `Total content exceeds ${MAX_TOTAL_BYTES / 1024 / 1024} MB limit after ${parsedCount} files.`
          });
        }

        const filePrefix = `f${parsedCount}_`;
        let parseResult;
        if (ext === '.py') {
          parseResult = parsePython(content);
        } else if (ext === '.java') {
          parseResult = parseJava(content);
        } else if (ext === '.jsx' || ext === '.tsx') {
          parseResult = parseJavaScript(content, 'tsx');
        } else {
          // .js or .ts
          parseResult = parseJavaScript(content, 'typescript');
        }

        const idMap: Record<string, string> = {};
        parseResult.nodes.forEach(n => {
          const newId = `${filePrefix}${n.id}`;
          idMap[n.id] = newId;
          allNodes.push({ ...n, id: newId });
        });
        parseResult.edges.forEach(e => {
          allEdges.push({
            ...e,
            id: `${filePrefix}${e.id}`,
            source: idMap[e.source] || e.source,
            target: idMap[e.target] || e.target
          });
        });

        // Containment edges: fileNode → each top-level node in this file
        parseResult.nodes
          .filter(n => !(n.data as { containingClass?: string }).containingClass && n.data.nodeType !== 'import')
          .forEach(n => {
            const newId = idMap[n.id];
            allEdges.push({
              id: `edge_file_${fileNodeId}_${newId}`,
              source: fileNodeId,
              target: newId,
              label: 'contains',
              type: 'smoothstep',
              style: { stroke: '#334155', strokeWidth: 1 },
              markerEnd: { type: 'arrowclosed', color: '#334155' },
              data: { edgeType: 'file-containment' }
            });
          });

        moduleExports[file.relPath] = {
          funcNames: new Set(
            parseResult.nodes
              .filter(n => n.data.nodeType === 'function' || n.data.nodeType === 'method')
              .map(n => n.data.label)
          ),
          classNames: new Set(
            parseResult.nodes
              .filter(n => n.type === 'classNode')
              .map(n => n.data.label)
          ),
          idMap,
          nodes: parseResult.nodes
        };

        parsedCount++;
      } catch (fileErr) {
        const ferr = fileErr as Error;
        console.warn(`[AnalyzeRepo] Skip ${file.relPath}: ${ferr.message}`);
        errorCount++;
      }
    }

    // ── 6. Best-effort cross-file import edges ────────────────────────────────
    //
    // For each file, find import nodes. If the imported module name matches
    // another file's path stem, emit a cross-file edge between file nodes.
    // This is intentionally simple — not a full module resolver.

    for (const [filePath, exports] of Object.entries(moduleExports)) {
      const importNodes = exports.nodes.filter(n => n.data.nodeType === 'import');
      importNodes.forEach(imp => {
        const importedLabel = imp.data.label;
        for (const [otherPath] of Object.entries(moduleExports)) {
          if (otherPath === filePath) continue;
          const otherStem = otherPath.replace(/\.(py|java|[jt]sx?)$/, '').replace(/\//g, '.');
          const otherName = otherPath.split('/').pop()?.replace(/\.(py|java|[jt]sx?)$/, '') ?? '';
          if (
            importedLabel === otherName ||
            importedLabel === otherStem ||
            importedLabel.startsWith(otherStem + '.') ||
            importedLabel.startsWith(otherName + '.')
          ) {
            const srcFileNodeId = fileNodeMap[filePath];
            const tgtFileNodeId = fileNodeMap[otherPath];
            if (srcFileNodeId && tgtFileNodeId) {
              const edgeId = `cross_import_${srcFileNodeId}_${tgtFileNodeId}`;
              if (!allEdges.find(e => e.id === edgeId)) {
                allEdges.push({
                  id: edgeId,
                  source: srcFileNodeId,
                  target: tgtFileNodeId,
                  label: 'imports',
                  type: 'smoothstep',
                  animated: false,
                  style: { stroke: '#7c3aed', strokeDasharray: '4 2', strokeWidth: 1.5 },
                  markerEnd: { type: 'arrowclosed', color: '#7c3aed' },
                  data: { edgeType: 'cross-import' }
                });
              }
            }
          }
        }
      });
    }

    // Deduplicate edges
    const seenEdges = new Set<string>();
    const dedupedEdges = allEdges.filter(e => {
      const key = `${e.source}->${e.target}:${e.data?.edgeType}`;
      if (seenEdges.has(key)) return false;
      seenEdges.add(key);
      return true;
    });

    const stats = {
      files: parsedCount,
      filesSkipped: errorCount,
      nodes: allNodes.length,
      edges: dedupedEdges.length,
      totalBytes,
      durationMs: Date.now() - startTime
    };

    // Log the API call count for verification — should always be 3 (2 JSON + 1 tarball)
    // regardless of how many files the repo contains.
    console.log(`[AnalyzeRepo] Done: ${JSON.stringify({ ...stats, githubApiCalls: apiCalls.count })}`);

    const result: RepoAnalysisResult = {
      nodes: allNodes,
      edges: dedupedEdges,
      stats
    };

    repoCache.set(cacheKey, result);

    return res.json({
      success: true,
      owner, repo, branch, commitSha,
      ...result
    });

  } catch (err) {
    const error = err as Error;
    console.error('[AnalyzeRepo Error]', error.message);
    return res.status(500).json({
      error: error.message || 'Repository analysis failed'
    });
  } finally {
    // Always clean up the temp directory — runs on success, early-return errors,
    // and thrown exceptions. SIGKILL bypasses finally; the OS reclaims /tmp on reboot.
    if (tmpDir) {
      fs.rm(tmpDir, { recursive: true, force: true }, err => {
        if (err) console.warn(`[AnalyzeRepo] Failed to clean up temp dir ${tmpDir}: ${err.message}`);
        else console.log(`[AnalyzeRepo] Cleaned up temp dir ${tmpDir}`);
      });
    }
  }
});

export default router;

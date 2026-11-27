import 'dotenv/config';
import express from 'express';
import http from 'http';
import { performance } from 'perf_hooks';
import { parsePython } from '../src/parsers/pythonParser';
import { parseJava } from '../src/parsers/javaParser';
import { parseJavaScript } from '../src/parsers/javascriptParser';
import analyzeRepoRouter from '../src/routes/analyzeRepo';

interface ParseBenchResult {
  language: string;
  lines: number;
  bytes: number;
  nodes: number;
  edges: number;
  medianMsPer1kLines: number;
  p95MsPer1kLines: number;
}

function percentile(sorted: number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function generatePythonFixture(targetBlocks = 110): string {
  const header = 'import math\nfrom typing import List\n\n';
  const blocks = Array.from({ length: targetBlocks }, (_, i) => [
    `class Service${i}:`,
    `    def compute_${i}(self, items: List[int]) -> int:`,
    `        total = 0`,
    `        for idx, val in enumerate(items):`,
    `            if val > ${i % 10}:`,
    `                total += val * idx`,
    `        return total`,
    ``,
  ].join('\n'));
  return header + blocks.join('\n');
}

function generateJavaFixture(targetBlocks = 100): string {
  const header = 'import java.util.*;\n\npublic class BenchmarkSuite {\n';
  const blocks = Array.from({ length: targetBlocks }, (_, i) => [
    `    public int process_${i}(List<Integer> items) {`,
    `        int sum = 0;`,
    `        for (int i = 0; i < items.size(); i++) {`,
    `            if (items.get(i) > ${i % 10}) {`,
    `                sum += items.get(i);`,
    `            }`,
    `        }`,
    `        return sum;`,
    `    }`,
    ``,
  ].join('\n'));
  return header + blocks.join('\n') + '}\n';
}

function generateJsFixture(targetBlocks = 110): string {
  const header = "import { helper } from './utils';\n\n";
  const blocks = Array.from({ length: targetBlocks }, (_, i) => [
    `export function transform_${i}(items) {`,
    `  let total = 0;`,
    `  for (let idx = 0; idx < items.length; idx++) {`,
    `    if (items[idx] > ${i % 10}) {`,
    `      total += helper(items[idx]);`,
    `    }`,
    `  }`,
    `  return total;`,
    `}`,
    ``,
  ].join('\n'));
  return header + blocks.join('\n');
}

function generateTsFixture(targetBlocks = 110): string {
  const header = "import { helper } from './utils';\n\n";
  const blocks = Array.from({ length: targetBlocks }, (_, i) => [
    `export function transform_${i}(items: number[]): number {`,
    `  let total = 0;`,
    `  for (let idx = 0; idx < items.length; idx++) {`,
    `    if (items[idx] > ${i % 10}) {`,
    `      total += helper(items[idx]);`,
    `    }`,
    `  }`,
    `  return total;`,
    `}`,
    ``,
  ].join('\n'));
  return header + blocks.join('\n');
}

function benchmarkParser(
  language: string,
  code: string,
  parseFn: (src: string) => { nodes: unknown[]; edges: unknown[] },
  iterations = 20
): ParseBenchResult {
  const lines = code.split('\n').length;
  const bytes = Buffer.byteLength(code, 'utf8');

  // Warmup
  for (let i = 0; i < 3; i++) {
    parseFn(code);
  }

  const samples: number[] = [];
  let lastNodes = 0;
  let lastEdges = 0;

  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    const res = parseFn(code);
    const dt = performance.now() - t0;
    samples.push((dt / lines) * 1000);
    lastNodes = res.nodes.length;
    lastEdges = res.edges.length;
  }

  samples.sort((a, b) => a - b);
  return {
    language,
    lines,
    bytes,
    nodes: lastNodes,
    edges: lastEdges,
    medianMsPer1kLines: Number(percentile(samples, 50).toFixed(2)),
    p95MsPer1kLines: Number(percentile(samples, 95).toFixed(2)),
  };
}

async function benchmarkRepoRoute(): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use('/api/analyze-repo', analyzeRepoRouter);

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const endpoint = `http://127.0.0.1:${port}/api/analyze-repo`;

  try {
    const postRepo = async (): Promise<{ status: number; elapsedMs: number; body: Record<string, unknown> }> => {
      const t0 = performance.now();
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: 'https://github.com/Ansh-san/codeviz-ai' }),
      });
      const elapsedMs = performance.now() - t0;
      const body = (await resp.json()) as Record<string, unknown>;
      return { status: resp.status, elapsedMs, body };
    };

    const cold = await postRepo();
    if (cold.status !== 200) {
      console.log(`\nRepo latency benchmark skipped (HTTP ${cold.status}: ${String(cold.body.error || 'unknown error')})`);
      return;
    }

    const warmSamples: number[] = [];
    for (let i = 0; i < 10; i++) {
      const warm = await postRepo();
      if (warm.status === 200) {
        warmSamples.push(warm.elapsedMs);
      }
    }
    warmSamples.sort((a, b) => a - b);
    const stats = cold.body.stats as Record<string, unknown> | undefined;

    console.log('\n── Repo Analysis Latency (Ansh-san/codeviz-ai) ─────────────────────');
    console.log(`Cold (uncached tarball + parse): ${cold.elapsedMs.toFixed(1)} ms (files=${stats?.files ?? '?'}, nodes=${stats?.nodes ?? '?'}, edges=${stats?.edges ?? '?'})`);
    if (warmSamples.length > 0) {
      console.log(`Warm (SHA-keyed LRU cache, n=${warmSamples.length}): median=${percentile(warmSamples, 50).toFixed(1)} ms, p95=${percentile(warmSamples, 95).toFixed(1)} ms`);
    }
  } catch (err) {
    console.log(`\nRepo latency benchmark failed: ${(err as Error).message}`);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

async function main(): Promise<void> {
  console.log('── Tree-sitter Parse Benchmarks (normalized to ms per 1,000 lines) ─');
  const results: ParseBenchResult[] = [
    benchmarkParser('Python', generatePythonFixture(), code => parsePython(code)),
    benchmarkParser('Java', generateJavaFixture(), code => parseJava(code)),
    benchmarkParser('JavaScript', generateJsFixture(), code => parseJavaScript(code, 'tsx')),
    benchmarkParser('TypeScript', generateTsFixture(), code => parseJavaScript(code, 'typescript')),
  ];

  console.table(results);
  await benchmarkRepoRoute();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

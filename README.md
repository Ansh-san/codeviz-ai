# CodeViz AI

[![CI](https://github.com/Ansh-san/codeviz-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/Ansh-san/codeviz-ai/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/demo-live-brightgreen)](https://codeviz-ai.netlify.app/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

**An interactive AST visualizer with Gemini-powered code analysis and GitHub repo exploration.**

Paste Python, Java, JavaScript, or TypeScript code (or point it at a public GitHub repo) and CodeViz AI parses it with a real tree-sitter AST, renders the class/function graph in an interactive ReactFlow canvas, and lets you click any node to get a Gemini AI explanation — either a deep technical breakdown, a plain-English analogy, or **Simple Mode** DSA pattern classification for learners.

> **Note:** CodeViz AI is an independent open-source project (not affiliated with CodeViz YC S24), built around tree-sitter AST parsing and a learner-focused DSA-pattern Simple Mode.

🔗 **[Live Demo](https://codeviz-ai.netlify.app/)**

---

## Screenshots

### Simple Mode — DSA pattern recognition + complexity analysis
| Python | Java |
|--------|------|
| ![Simple Mode Python](./images/screenshot-simple-python.png) | ![Simple Mode Java](./images/screenshot-simple-java.png) |

| JavaScript | TypeScript |
|------------|------------|
| ![Simple Mode JS](./images/screenshot-simple-JS.png) | ![Simple Mode TS](./images/screenshot-simple-ts.png) |

### Codebase Mode — Interactive AST graph
| Python | Java |
|--------|------|
| ![Codebase Mode Python](./images/screenshot-codebase-python.png) | ![Codebase Mode Java](./images/screenshot-codebase-java.png) |

| JavaScript | TypeScript |
|------------|------------|
| ![Codebase Mode JS](./images/screenshot-codebase-JS.png) | ![Codebase Mode TS](./images/screenshot-codebase-ts.png) |

---

## Architecture

```mermaid
graph TD
    Browser["Browser\n(React 19 + Vite)"]

    subgraph Client["client/ — React + ReactFlow"]
        CE[CodeEditor]
        RI[RepoInput]
        CV[CanvasView]
        SM[SimpleModeView]
        AI[AIPanel]
    end

    subgraph Server["server/ — Express + TypeScript"]
        Parse["POST /api/parse\ntree-sitter parsers"]
        Analyze["POST /api/analyze\nGemini 3.6 Flash"]
        AnalyzeSimple["POST /api/analyze-simple\nDSA taxonomy + AST loop depth"]
        AnalyzeRepo["POST /api/analyze-repo\nTarball stream + SHA LRU cache"]
        PY[pythonParser.ts]
        JA[javaParser.ts]
        JS[javascriptParser.ts]
    end

    GH["GitHub REST API"]
    Gemini["Gemini API\ngoogle/genai"]

    Browser --> CE
    Browser --> RI
    CE -->|POST code + language| Parse
    CE -->|Simple Mode| AnalyzeSimple
    RI -->|POST repoUrl| AnalyzeRepo
    Parse --> PY
    Parse --> JA
    Parse --> JS
    PY -->|ParseResult| Parse
    JA -->|ParseResult| Parse
    JS -->|ParseResult| Parse
    Parse -->|nodes + edges| CV
    AnalyzeSimple --> Gemini
    AnalyzeSimple -->|validated JSON + loopNestingDepth| SM
    AnalyzeRepo -->|2 meta calls + 1 tarball| GH
    GH -->|streamed .tar.gz| AnalyzeRepo
    AnalyzeRepo --> PY
    AnalyzeRepo --> JA
    AnalyzeRepo --> JS
    AnalyzeRepo -->|nodes + edges| CV
    CV -->|node click| AI
    SM -->|card click| AI
    AI -->|POST code + mode| Analyze
    Analyze --> Gemini
    Gemini -->|markdown analysis| AI
```

---

## Setup

### Prerequisites

- Node.js 18+
- A [Gemini API key](https://aistudio.google.com/app/apikey) (free tier works fine)
- _(Optional)_ A GitHub personal access token for higher rate limits on repo analysis

### Server

```bash
cd server
cp .env.example .env          # fill in GEMINI_API_KEY (and optionally GITHUB_TOKEN)
npm install
npm run dev                   # starts on http://localhost:3001
```

### Client

```bash
cd client
# Optional: cp .env.example .env and set VITE_API_URL if the server isn't on :3001
npm install
npm run dev                   # starts on http://localhost:5173
```

Open **http://localhost:5173** in your browser.

---

## Run with Docker

### Prerequisites

- Docker & Docker Compose v2
- `server/.env` configured from `server/.env.example` (`GEMINI_API_KEY` required; `GITHUB_TOKEN` optional)

### Start Both Services

```bash
cp server/.env.example server/.env   # fill in GEMINI_API_KEY
docker compose up --build
```

| Service | URL | Notes |
|---|---|---|
| Client (nginx) | `http://localhost:5173` | SPA served on container port `80`; built with `VITE_API_URL` |
| Server (Express) | `http://localhost:3001` | Reads `server/.env`; health check at `/api/health` |

To point the client at a non-local API URL during build:

```bash
VITE_API_URL=https://api.example.com/api docker compose up --build
```

Stop both containers with `docker compose down`.

---

## Environment Variables

### Server (`server/.env`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `GEMINI_API_KEY` | ✅ | — | Google Gemini API key |
| `GITHUB_TOKEN` | ☑️ | — | GitHub PAT. Optional for public repos — analysis makes only 3 GitHub calls total (2 metadata + 1 tarball) regardless of repo size. Only required for private repos or very high anonymous request volume (>60 API req/hr). |
| `PORT` | ☑️ | `3001` | HTTP port |
| `CORS_ORIGINS` | ☑️ | `http://localhost:5173` | Comma-separated list of allowed frontend origins. Set this for deployment. |
| `RATE_LIMIT_WINDOW_MS` | ☑️ | `900000` (15 min) | Rate limit window in milliseconds |
| `RATE_LIMIT_MAX` | ☑️ | `20` | Max requests per window per IP (applies to `/api/parse`, `/api/analyze`, `/api/analyze-simple`, and `/api/analyze-repo`) |
| `GEMINI_MODEL` | ☑️ | `gemini-3.6-flash` | Primary Gemini model. **Do not use `gemini-2.0-flash`** — shut down June 1, 2026 (returns 404). |
| `GEMINI_FALLBACK_MODEL` | ☑️ | `gemini-3.5-flash` | Fallback model used automatically if the primary call fails (quota / outage). |

### Client (`client/.env`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `VITE_API_URL` | ☑️ | `http://localhost:3001/api` | Server API base URL. Set to your deployed server URL (e.g. `https://codeviz-api.onrender.com/api`) |

---

## Supported Languages

| Language | File Extensions | What's Extracted |
|---|---|---|
| Python | `.py` | Classes, functions (`async def`, decorated, nested-safe), inheritance, method membership, call edges, imports |
| Java | `.java` | Classes / interfaces / enums, methods, constructors, `extends` / `implements` edges, call edges, imports |
| JavaScript / TypeScript | `.js`, `.jsx`, `.ts`, `.tsx` | Classes, functions, arrow functions, async functions, nested closures, imports |

> **Adding a new language**: install the `tree-sitter-<lang>` binding, implement a parser following the `ParseResult` interface in `server/src/types.ts`, and register it in `server/src/routes/parse.ts` and `analyzeRepo.ts`.

---

## Benchmarks & Evaluation

Measured locally (`cd server && npm run benchmark` and `cd server && npm run eval`):

### Tree-sitter Parse Speed (per 1,000 lines)

| Language | Fixture Size | Median (ms / 1k lines) | p95 (ms / 1k lines) |
|---|---|---|---|
| Python | 883 lines (23.0 KB) | 79.93 ms | 88.29 ms |
| Java | 1,004 lines (24.3 KB) | 65.79 ms | 82.07 ms |
| JavaScript | 1,102 lines (21.4 KB) | 76.27 ms | 110.95 ms |
| TypeScript | 1,102 lines (23.4 KB) | 74.48 ms | 96.65 ms |

### Repository Analysis Latency (`Ansh-san/codeviz-ai`, 33 files / 238 nodes / 239 edges)

- **Cold (uncached tarball stream + extraction + parse, 3 GitHub calls):** `4,622.1 ms`
- **Warm (SHA-keyed LRU cache hit, n=10):** `90.7 ms` median, `104.9 ms` p95

### Simple Mode DSA Pattern Evaluation (30 hand-labelled LeetCode solutions)

Evaluated across 30 snippets covering all 14 active patterns in `VALID_PATTERNS` (Python, Java, JavaScript, TypeScript; recorded in `server/eval/recorded-responses.json` via `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite`):

| Metric | Result |
|---|---|
| Schema validity (`safeParseSimpleAnalysis`) | **30 / 30 (100.0%)** |
| Strict pattern-label accuracy | **30 / 30 (100.0%)** |
| Patterns covered | 14 / 14 active taxonomy labels (2–3 snippets each) |

---

## Known Limitations

- **Cross-file call resolution is best-effort**: The repo analysis finds import-matching by module path stem. It does not resolve dynamic dispatch, conditional imports, or monkey-patching.
- **GitHub API rate limits**: Uncached repo analysis makes 2 JSON metadata calls + 1 tarball download regardless of file count (~20 uncached repo analyses/hr without `GITHUB_TOKEN` (3 GitHub calls each), or 5,000 req/hr with a token).
- **Repo & file size caps**: Analysis enforces a 25 MB compressed tarball download cap, 300 files / 5 MB total source cap (returns HTTP 413 above threshold), and a 1 MB per-file tree-sitter parse buffer.
- **Single server deployment**: The LRU cache is in-process. In a multi-instance deployment the cache won't be shared across instances (acceptable for a demo; use Redis for production scale).

---

## Design Tradeoffs

### Why tree-sitter over a full compiler frontend?

A full compiler frontend (e.g. the Python `ast` module via a subprocess, or `javac`'s annotation processing API) would give us a richer semantic model — full name resolution, type inference, correct handling of `__all__`. But it would require: a Python runtime on the server for Python, a JDK for Java, and a separate subprocess per parse request. **tree-sitter** gives us a fast, incremental, language-agnostic C library with Node.js bindings that works identically across all deployment platforms without any language-specific runtimes. The tradeoff is shallow semantics: we see syntax, not fully-resolved names. For the use case (visual graph of code structure, not a compiler) this is the right call.

### Why Gemini over a local model?

Running a local LLM capable of nuanced code analysis (70B+ parameter level) requires hardware most developers and PaaS platforms don't have. Gemini's API is free-tier friendly at the volumes this app generates, and the latency (1–3s per node analysis) is acceptable for an interactive inspector. A future improvement could offer a local Ollama backend as an alternative for users with capable hardware.

### Why regex-based parsers originally, and why tree-sitter now?

The regex parsers were a fast first-pass to prove the concept: "can we extract enough structure to build an interesting graph?" They worked for simple cases but broke on: `async def`, multi-line signatures, decorators, generic type parameters with commas in Java, and nested functions. tree-sitter resolves all of these by working from the actual parse tree rather than text patterns. The rewrite was straightforward because the output contract (`{ nodes, edges }`) was defined up-front and the tests asserted on shape rather than exact values.

### Why single-file analysis shipped before repo-level?

Single-file analysis validated the entire stack (parser → graph → ReactFlow canvas → Gemini AI) in one tight loop. This caught UX and layout issues early, before adding the complexity of multi-file orchestration, GitHub API pagination, LRU caching, and cross-file edge resolution. Shipping the simple version first also meant users could try the app immediately with any code snippet, without needing a public GitHub repo.

---

## Deployment

The app is structured to deploy as two separate services:

| Service | Platform | Notes |
|---|---|---|
| `client/` | Vercel / Netlify | Set `VITE_API_URL` to the server URL |
| `server/` | Render / Railway / Fly.io | Set all env vars from the table above |

---

## Development Scripts

```bash
# Server
cd server
npm run dev          # tsx watch (hot reload)
npm run typecheck    # tsc --noEmit
npm test             # vitest run (134 tests)
npm run benchmark    # parser + repo latency benchmarks
npm run eval         # replay recorded LLM pattern evaluation (use eval:live for live API)

# Client
cd client
npm run dev          # vite dev server
npm run build        # vite production build
npm run lint         # oxlint
```

---

## License

MIT — see [LICENSE](./LICENSE).

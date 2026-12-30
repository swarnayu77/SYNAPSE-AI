<p align="center">
  <img src="docs/banner.jpg" alt="Synapse AI — Upload papers. Compare claims. Verify every citation." width="100%" />
</p>

# Synapse AI

A research workspace for uploading papers, comparing conflicting claims side by side, mapping concepts in a knowledge graph, and opening the exact passage behind every citation.

Works out of the box with no external database, cache, graph, or search setup required—using Node's built-in SQLite, browser IndexedDB caching, an in-memory TTL cache, and a one-click guest workspace.

## Features

- **Landing page (`/`)** — Lightweight vanilla HTML/CSS/JS entry page with direct links into search, comparison, and graph views.
- **Instant guest mode & accounts (`/app/login`, `/app/signup`)** — Click **Continue without login** for a private, isolated guest workspace, or create an email/password account.
- **Document library (`/app/library`)** — Upload PDF, DOCX, TXT, Markdown, or CSV files, import public URLs/GitHub docs, or load two labeled sample papers. Includes SHA-256 deduplication, low-text OCR detection, and cascade deletion.
- **Cited chat & hybrid search (`/app/`)** — Stream answers via SSE in Chat, Search, or Research mode using BM25 + dense cosine similarity + RRF + reranking. Click any `[1]` marker to inspect the exact source excerpt, section, and page. Renders Markdown, tables, and KaTeX math, with Markdown and PDF export.
- **Side-by-side comparison (`/app/compare`)** — Audits two papers across units, dates, populations, definitions, and methods to flag `agreement`, `different_scope`, `contradiction`, or `insufficient_evidence` with paired quotes.
- **Knowledge graph (`/app/graph`)** — Explores methods, datasets, metrics, populations, and limitations linked to source chunks, with shortest-path tracing between entities.
- **Guided research & reports (`/app/research`, `/app/reports`)** — Runs editable multi-step research plans (with optional live web grounding via Gemini Google Search), generates structured reports, and exports them to Markdown or PDF.
- **History, memory, analytics & settings** — Resume past chats, store opt-in research notes, inspect real retrieval/generation latency, token usage, cost estimates, and 5-strategy retrieval benchmarks (`bm25`, `dense`, `hybrid`, `reranked`, `graph`), switch light/dark themes, and set daily limits.

## Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Zustand, TanStack Query, Recharts, KaTeX
- **Backend:** Express, Node.js 22 (`node:sqlite`), `@google/genai`, `unpdf`, `mammoth`, `cheerio`, `multer`
- **Client Cache:** IndexedDB (scoped per workspace)
- **Companion API (`backend/`):** Python 3.11, FastAPI, SQLAlchemy (SQLite default / PostgreSQL + `pgvector` optional), NetworkX (optional Neo4j), FAISS / cosine search

## Local Setup

### Requirements

- Node.js **22+** (uses built-in `node:sqlite`)
- A `GEMINI_API_KEY` for live chat, comparison, graph extraction, and research synthesis

### Run

```bash
git clone https://github.com/<your-username>/synapse-ai.git
cd synapse-ai
npm install
cp .env.example .env
```

Set `GEMINI_API_KEY` in `.env`, then start the server:

```bash
npm run dev
```

- Landing page: `http://localhost:3000/`
- Workspace: `http://localhost:3000/app/`
- Health check: `http://localhost:3000/api/health`

### Scripts

```bash
npm run dev      # Start Express + Vite dev server on port 3000
npm run lint     # Type-check with tsc --noEmit
npm run build    # Build SPA to dist/app/ and copy public/ assets
```

## Optional Services

Synapse AI runs locally without these, and automatically upgrades when configured:

| Feature | Default | Optional |
| :--- | :--- | :--- |
| Auth | Guest sessions + local scrypt accounts | `SUPABASE_URL` (JWKS) |
| Database | SQLite (`.data/synapse.sqlite`) | `DATABASE_URL` (PostgreSQL + pgvector, Python backend) |
| Cache | In-memory TTL cache | `REDIS_URL` |
| Graph | SQLite / NetworkX local JSON | `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD` |
| Web Search | Gemini Google Search grounding | `TAVILY_API_KEY` |

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for architecture details and companion Python/Docker setup.

## Project Layout

```text
public/index.html        Standalone landing page
src/                     React workspace (pages, components, store, IndexedDB)
server/                  Express modules (config, sqlite store, ingest, retrieval, gemini, auth)
server.ts                Express + Vite server entry point
backend/                 Companion FastAPI backend + pgvector SQL migration + eval script
docs/banner.jpg          README hero banner
docs/ARCHITECTURE.md     Architecture and deployment notes
docker-compose.yml       Optional Postgres/pgvector, Redis, and Neo4j profiles
vercel.json              Routing rules for /, /app/*, and /api/*
```

## Security Notes

- `GEMINI_API_KEY` is used strictly server-side and never bundled into the client.
- All protected `/api/*` routes require a verified session and scope data by `workspaceId`.
- SQLite queries use prepared statements, URL imports block private/loopback targets, and API CORS uses an explicit origin allowlist.
- Auth tokens are delivered via `HttpOnly; Secure; SameSite=None; Partitioned` cookies and kept only in memory on the client (never `localStorage`).
- Guest workspaces can be wiped server-side and in IndexedDB from **Settings**.

## License

Apache-2.0

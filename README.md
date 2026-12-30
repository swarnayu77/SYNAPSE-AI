# Synapse AI

**Synapse AI** is an evidence-grounded research workspace where students and researchers can upload papers, compare conflicting findings side by side, explore concept relationships, and open the exact supporting passage behind every AI-generated claim.

It runs **out of the box with zero manual external database, cache, graph, or search configuration**, using built-in Node SQLite storage, browser IndexedDB caching, in-memory TTL caching, optional Gemini Google Search grounding, and a private **Continue without login** guest mode.

---

## Key Features

- **Standalone Landing Page (`/`)**: Lightweight, framework-free HTML/CSS/JS entry point with three interactive portals — **Speed** (hybrid search), **Context** (side-by-side comparison), and **Connections** (knowledge graph) — opening accessible dialogs that route directly into `/app/*`.
- **Zero-Setup Guest Mode & Accounts (`/app/login`, `/app/signup`)**: Start immediately with **Continue without login** for a private, isolated guest workspace (`usr_guest_*` / `ws_guest_*`), or register with email/password. Guest data can be wiped cleanly from **Settings** or on exit.
- **Document Library & Ingestion (`/app/library`)**: Upload `PDF`, `DOCX`, `TXT`, `MD`, or `CSV` files, import public web or GitHub documentation URLs, or load two clearly labeled sample papers. Includes content-hash deduplication, OCR-needed detection for low-text PDFs, chunking (`500` tokens / `75` overlap), indexing, and retry/cascade-delete support.
- **Cited Chat & Hybrid Search (`/app/`)**: Ask questions across all or selected documents in **Chat**, **Search**, or **Research** mode. Responses stream via SSE from Gemini with inline `[1]`, `[2]` citations verified against retrieved passages. Clicking any citation opens the exact excerpt, section, and page in the evidence panel. Supports Markdown, tables, KaTeX math, cancellation, and direct **Markdown / PDF export**.
- **Multi-Document Comparison (`/app/compare`)**: Compare two papers side by side to classify claims as `contradiction`, `different_scope`, `agreement`, or `insufficient_evidence` — auditing units, dates, populations, definitions, and methods with paired source excerpts.
- **Knowledge Graph (`/app/graph`)**: Explore extracted entities (`Method`, `Dataset`, `Metric`, `Concept`, `Paper`, `Population`, `Limitation`) and evidence-backed relationships with quote inspection and shortest-path traversal.
- **Guided Research & Reports (`/app/research`, `/app/reports`)**: Edit a multi-step research plan, optionally include live web sources via **Gemini Google Search grounding**, generate structured reports (summary, methods, findings, competing evidence, limitations, recommendations, references), and export to **Markdown** or **PDF**.
- **History, Memory, Analytics & Settings (`/app/history`, `/app/memory`, `/app/analytics`, `/app/settings`)**: Browse and resume past chats, manage opt-in research notes, inspect real server-logged latency, token usage, cache hits, cost estimates (INR/USD), and retrieval benchmarks (`BM25`, `dense`, `hybrid`, `reranked`, `graph`), toggle light/dark mode, and configure daily usage ceilings.

---

## Architecture

Synapse AI uses a single repository with two cleanly separated frontend entry points, a live Node.js/Express backend, and an optional companion Python FastAPI backend:

```text
/                    -> public/index.html        (Standalone vanilla landing page)
/app/*               -> src/* (React + Vite SPA) (Authenticated / guest workspace)
/api/*               -> server.ts (Express API)  (SQLite, retrieval, Gemini proxy)
backend/             -> Companion Python 3.11 FastAPI backend (SQLite/PostgreSQL, NetworkX/Neo4j)
```

### Automatic Fallbacks (Zero External Configuration)

| Concern | Default (No Config Needed) | Optional External Upgrade |
| :--- | :--- | :--- |
| **Authentication** | Isolated guest sessions (`POST /api/auth/guest`) + local scrypt email/password | Supabase JWKS JWT (`ES256`/`RS256`, optional `HS256`) |
| **Backend Database** | Built-in `node:sqlite` (`.data/synapse.sqlite`, WAL mode) | PostgreSQL + `pgvector` (Python backend) |
| **Browser Persistence** | Workspace-scoped **IndexedDB** (`synapse_ai_local_v1`) | — |
| **Caching** | In-memory TTL cache (`3600s`) | Redis (`REDIS_URL`) |
| **Knowledge Graph** | SQLite (Express) / NetworkX JSON (Python) | Neo4j (`NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD`) |
| **Vector Search** | Normalized 384-dim vectors + BM25 + RRF + reranking (Express); FAISS / exact cosine (Python) | `pgvector` HNSW index |
| **Web Search** | Gemini Google Search grounding (when `GEMINI_API_KEY` is set) | Tavily (`TAVILY_API_KEY`) |

---

## Quick Start

### Prerequisites

- **Node.js 22+** (required for built-in `node:sqlite`)
- **Gemini API key** (`GEMINI_API_KEY`) for live AI chat, comparisons, structured graph extraction, and research synthesis. *(Retrieval, uploads, and evaluation still operate locally without it.)*

### 1. Install & Run

```bash
npm install
```

Copy `.env.example` to `.env` if running outside an environment that injects variables automatically:

```env
GEMINI_API_KEY=your_gemini_api_key
APP_URL=http://localhost:3000
```

Start the development server on port `3000`:

```bash
npm run dev
```

Open:
- **Landing Page**: `http://localhost:3000/`
- **Workspace**: `http://localhost:3000/app/` (click **Continue without login** to start immediately)
- **Health Check**: `http://localhost:3000/api/health`

### 2. Build & Type Check

```bash
npm run lint     # TypeScript check (tsc --noEmit)
npm run build    # Builds React workspace into dist/app/ and copies public/
```

---

## Companion Python Backend (`backend/`)

The repository also includes a Python 3.11 FastAPI backend configured with the same zero-config fallback philosophy (defaulting to SQLite, NetworkX local graph JSON, in-memory cache, and FAISS/pure-Python cosine search):

```bash
python3 -m venv .venv
source .venv/bin/activate   # Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
uvicorn app.main:app --app-dir backend --reload --port 8000
```

PostgreSQL + `pgvector` migrations live in `backend/migrations/001_initial_schema.sql`, and retrieval evaluation utilities live in `backend/scripts/evaluate_retrieval.py`. Optional Redis and Neo4j containers are defined under opt-in profiles in `docker-compose.yml`.

---

## Project Structure

```text
├── public/
│   └── index.html              # Standalone public landing page (no React/Tailwind)
├── src/                        # React 19 + Vite workspace served at /app/
│   ├── components/             # AppShell, EvidencePanel, MarkdownRenderer, EmptyLibraryPrompt
│   ├── lib/                    # API client, SSE streaming, IndexedDB cache, shared types
│   ├── pages/                  # Auth, Chat, Library, Compare, Graph, Research, Reports,
│   │                           # History, Analytics, Memory, Settings
│   ├── store/                  # Zustand state store (theme, session, evidence drawer)
│   ├── App.tsx                 # Router with basename="/app" and session bootstrap
│   └── index.css               # Tailwind v4 design tokens, light/dark modes, print CSS
├── server/                     # Express backend modules
│   ├── config.ts               # Built-in non-sensitive defaults & CORS allowlist
│   ├── store.ts                # Built-in node:sqlite store, auth hashing, guest cleanup
│   ├── auth_jwks.ts            # Optional Supabase JWKS JWT verifier
│   ├── ingest.ts               # PDF/DOCX/TXT/CSV & SSRF-protected URL parsing
│   ├── retrieval.ts            # Chunker, BM25 + dense + RRF + rerank + graph boost + cache
│   ├── gemini.ts               # Server-side @google/genai Interactions API + Search grounding
│   ├── fixtures.ts             # Two clearly labeled sample papers & eval queries
│   └── types.ts                # Shared backend types
├── server.ts                   # Express entry point (/, /app/*, /api/*)
├── backend/                    # Companion Python FastAPI backend
│   ├── app/                    # config.py, services.py, main.py
│   ├── migrations/             # 001_initial_schema.sql (pgvector + RLS)
│   ├── scripts/                # evaluate_retrieval.py
│   └── requirements.txt
├── docs/
│   └── ARCHITECTURE.md         # Extended architecture & deployment notes
├── docker-compose.yml          # Optional Postgres/pgvector, Redis, and Neo4j services
├── vercel.json                 # Routing rules separating /, /app/*, and /api/*
└── vite.config.ts              # Vite build config with base="/app/"
```

---

## Core API Endpoints

| Method & Route | Description |
| :--- | :--- |
| `GET /api/health` | Reports active storage, graph, cache, web search, and model configuration |
| `POST /api/auth/guest` | Creates an isolated guest user and workspace with signed session token |
| `DELETE /api/auth/guest` | Deletes all server-side data for the active guest workspace |
| `POST /api/auth/register` / `login` / `logout` | Email/password account management |
| `GET /api/auth/me` | Returns current session, workspace settings, and active backend metadata |
| `GET /api/documents` | Lists documents in the caller's workspace |
| `POST /api/documents/upload` | Uploads and indexes a PDF, DOCX, TXT, MD, or CSV document |
| `POST /api/documents/import-url` | Fetches and indexes a public web page or GitHub document |
| `POST /api/documents/load-fixtures` | Loads the two clearly labeled sample research papers |
| `DELETE /api/documents/:id` | Cascade-deletes a document, its chunks, graph links, and cache |
| `POST /api/search` | Hybrid retrieval (`bm25`, `dense`, `hybrid`, `reranked`, `graph`) |
| `POST /api/chat/stream` | SSE streaming grounded answer with inline citation verification |
| `POST /api/compare` | Structured side-by-side claim comparison between two papers |
| `GET /api/graph` / `POST /api/graph/extract` / `shortest-path` | Knowledge graph query, AI extraction, and path traversal |
| `POST /api/research` / `GET /api/reports` / `GET /api/reports/:id/export` | Multi-step research runs and Markdown report export |
| `GET /api/analytics` / `POST /api/evaluation/run` | Real telemetry metrics and 5-strategy retrieval benchmark |
| `GET/POST/PATCH/DELETE /api/memory` | Opt-in workspace research notes |
| `PATCH /api/settings` | Updates theme, daily query/token ceilings, and pricing estimates |

---

## Security & Privacy Safeguards

- **Server-Side AI Proxy**: `GEMINI_API_KEY` stays strictly on the server and is never exposed to the browser or client bundles.
- **Workspace Isolation**: Every API route enforces session verification (`401` when unauthenticated) and scopes queries and IndexedDB keys by `workspaceId`. Guest accounts have empty password credentials so password login cannot access them.
- **Parameterized SQL & Safe Rendering**: All SQLite queries use prepared statements, Markdown/KaTeX rendering rejects unsafe URL schemes, URL imports validate targets against private/loopback addresses, and API CORS uses an explicit origin allowlist (never `*`).
- **Session Hygiene**: Auth sessions use HMAC-SHA256 tokens (`HttpOnly; Secure; SameSite=None; Partitioned` cookie plus in-memory Bearer header) with no auth tokens stored in `localStorage`.
- **Untrusted Context Handling**: Document excerpts are framed strictly as data inside Gemini prompts, and citation numbers are checked against the retrieved passage list before returning results.

---

## Built-In Non-Sensitive Defaults

Defaults live directly inside `server/config.ts` and `backend/app/config.py`, so you do not need to configure them manually:

- `GEMINI_MODEL=gemini-3.1-flash-lite`
- `EMBEDDING_MODEL=BAAI/bge-small-en-v1.5`
- `RERANKER_MODEL=BAAI/bge-reranker-base`
- `CHUNK_TARGET_TOKENS=500` / `CHUNK_OVERLAP_TOKENS=75`
- `CACHE_TTL_SECONDS=3600` / `JWKS_CACHE_TTL_SECONDS=600`
- `DAILY_QUERY_LIMIT=30` / `DAILY_TOKEN_CEILING=100000` / `MONTHLY_BUDGET_INR=500`

---

## License

Apache-2.0

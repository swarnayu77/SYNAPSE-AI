# Architecture

## Request Routing

```text
Browser Request
   ├── GET /          ──► public/index.html      (standalone HTML/CSS/JS landing page)
   ├── GET /app/*     ──► src/ (React + Vite)    (workspace SPA, basename="/app")
   └── /api/*         ──► server.ts (Express)    (SQLite, retrieval, Gemini API proxy)
                          or backend/ (FastAPI)  (companion Python 3.11 backend)
```

## Runtime Layers

- **Landing page (`/`)**: Standalone HTML, CSS, and vanilla JavaScript with accessible `<dialog>` modals that route to `/app/?mode=search`, `/app/compare`, and `/app/graph`. No React, Tailwind, or bundler overhead is loaded on `/`.
- **Workspace (`/app/*`)**: React 19 + TypeScript + Vite SPA styled with Tailwind CSS v4. State is managed with Zustand and TanStack Query, with workspace-scoped IndexedDB (`synapse_ai_local_v1`) caching documents, conversations, messages, and composer drafts for fast reloads and offline access.
- **Node/Express API (`/api/*`)**:
  - **Persistence**: Built-in `node:sqlite` (`WAL` mode) at `.data/synapse.sqlite` with parameterized queries across normalized tables (`users`, `workspaces`, `documents`, `chunks`, `conversations`, `messages`, `entities`, `relations`, `memories`, `research_sessions`, `reports`, `telemetry`, `eval_runs`).
  - **Ingestion**: Parses PDF (`unpdf`), DOCX (`mammoth`), TXT/MD, CSV, and public web/GitHub URLs (`cheerio`, with SSRF DNS/IP/redirect checks). Flags low-text PDFs as needing OCR and deduplicates uploads by SHA-256 content hash.
  - **Retrieval**: Sentence-aware chunking (`500` tokens, `75` overlap), BM25 + normalized 384-dim cosine similarity fused with Reciprocal Rank Fusion (RRF), lexical reranking, graph-neighbor boost, and a workspace-scoped in-memory TTL cache (`3600s`).
  - **Generation**: Server-side `@google/genai` Interactions API streaming over SSE with citation index validation (`[1]..[n]`), structured JSON outputs for paper comparison and graph extraction, and optional Google Search grounding for research runs.
- **Companion Python API (`backend/`)**: FastAPI 3.11 service mirroring the zero-config fallback pattern — SQLite by default (PostgreSQL + `pgvector` optional via `DATABASE_URL`), local NetworkX graph JSON (optional Neo4j), in-memory cache (optional Redis), and FAISS/cosine vector search.

## Authentication & Isolation

- **Guest mode (`POST /api/auth/guest`)**: Issues a unique `usr_guest_*` / `ws_guest_*` workspace with empty password credentials (so password login cannot target guest rows). Calling `DELETE /api/auth/guest` removes all server records and clears the matching IndexedDB scope.
- **Accounts**: Local email/password accounts hash passwords with `scrypt` and sign HMAC-SHA256 session tokens (`HttpOnly; Secure; SameSite=None; Partitioned` cookie plus in-memory `Authorization: Bearer`).
- **Optional Supabase JWKS**: When `SUPABASE_URL` is configured, asymmetric JWTs (`ES256`/`RS256`) are verified against the cached JWKS endpoint with key-rotation refresh.
- **Tenant scoping**: Every protected endpoint verifies the session and filters reads/writes by `workspaceId` (and `userId` where applicable). API CORS uses an explicit origin allowlist derived from `APP_URL` or `CORS_ORIGINS`.

## Companion Python Setup

```bash
python3 -m venv .venv
source .venv/bin/activate   # PowerShell: .venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
uvicorn app.main:app --app-dir backend --reload --port 8000
```

Optional Docker services (`docker-compose.yml`):

```bash
docker compose up -d postgres          # PostgreSQL + pgvector
docker compose --profile cache up -d   # Redis cache
docker compose --profile graph up -d   # Neo4j knowledge graph
```

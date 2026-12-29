# Synapse AI — Architecture & Setup Guide

## Dual Entry-Point Architecture

```text
Browser Request
   ├── GET /          ──► public/index.html   (standalone vanilla HTML/CSS/JS — Appendix A)
   ├── GET /app/*     ──► React + Vite SPA    (basename="/app", Tailwind v4, Zustand, TanStack Query, Recharts)
   └── /api/*         ──► Express + Gemini API (live runtime in AI Studio)
                          or Python FastAPI + pgvector + LangGraph (backend/)
```

## Live Preview (Node + Express + Gemini)
- Landing page (`/`): standalone `public/index.html` with zero React/Tailwind, exact Appendix A visuals, public illustrative captions (`Example response / latency`, `Example token / count`, `Example source / count`), and accessible native `<dialog>` modals linking to `/app/?mode=search`, `/app/compare`, and `/app/graph`.
- Workspace (`/app/*`): React app with scrypt-hashed accounts, workspace-isolated documents, SHA-256 deduplication, PDF/DOCX/TXT/CSV/URL ingestion (with SSRF checks and OCR flags), 500-token/75-overlap chunking, BM25 + normalized 384-dim cosine + RRF + rerank + graph-boost retrieval, SSE streaming with citation verification, side-by-side comparison, knowledge graph, guided research, reports export, memory, and real Recharts telemetry/benchmarks.

## Companion Python Setup (Windows PowerShell, RTX 3050 / CPU fallback)
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
docker compose up -d postgres
uvicorn backend.app.main:app --reload --port 8000
```
Optional services can be started separately when needed:
- Redis cache: `docker compose --profile cache up -d` (falls back to in-memory TTL cache automatically).
- Neo4j graph: `docker compose --profile graph up -d` (PostgreSQL remains the canonical graph store).
- Tavily web search: set `TAVILY_API_KEY` (runs document-only research when blank).

## Authentication & Credentials
- **JWT Verification**: Uses Supabase JWKS (`{SUPABASE_URL}/auth/v1/.well-known/jwks.json`, ES256/RS256) with cached key rotation in both `backend/app/services.py` and `server/auth_jwks.ts`. Legacy `SUPABASE_JWT_SECRET` (HS256) is optional fallback only.
- **Required credentials**: `GEMINI_API_KEY` (for live AI generation). For the Python PostgreSQL/Supabase backend, also set `DATABASE_URL` and `SUPABASE_URL`.
- **Optional credentials**: `REDIS_URL`, `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD`, `TAVILY_API_KEY`, `SUPABASE_JWT_SECRET`, `SESSION_SECRET`.
- All non-sensitive settings (`PORT`, `GEMINI_MODEL`, `EMBEDDING_MODEL`, `RERANKER_MODEL`, chunking sizes, cache TTLs, pricing, and daily ceilings) have safe defaults.

## Budget Target (≤ ₹500/month dev usage)
- Configure `DAILY_QUERY_LIMIT`, `DAILY_TOKEN_CEILING`, `MONTHLY_BUDGET_INR`, and token pricing in `.env` or inside **Settings**.
- Costs outside the app (cloud hosting tiers, managed Supabase/Neo4j plans, domain names, or external search keys) depend on provider billing.

## Verification Checklist
- Viewport checks for `/`: `1440×900`, `1024×768`, `820×1180`, `390×844`, plus `767px` / `768px` boundaries.
- End-to-end flow: Register → Load 2 sample papers (or upload PDFs) → Ask `"Which paper reports higher accuracy, and did both evaluate on the same dataset?"` → Click `[1]` to open exact passage → Open **Compare** → Open **Graph** → Run benchmark in **Analytics** → Delete a document and verify removal from library, retrieval, graph, and cache.

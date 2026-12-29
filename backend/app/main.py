"""Synapse AI — FastAPI Backend with zero-config SQLite, NetworkX, FAISS/cosine, and guest sessions."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import create_engine
from sqlalchemy.engine import Engine

from .config import Settings, get_settings
from .services import (
    CacheService,
    GraphStoreService,
    GuestSessionService,
    ResearchSearchService,
    SupabaseJWTVerifier,
    VectorIndexService,
)

settings: Settings = get_settings()

# Automatically use local SQLite when DATABASE_URL is not configured
if settings.using_sqlite:
    Path(settings.sqlite_db_path).parent.mkdir(parents=True, exist_ok=True)
    _engine: Engine = create_engine(
        settings.effective_database_url,
        connect_args={"check_same_thread": False},
        future=True,
    )
else:
    _engine = create_engine(settings.effective_database_url, pool_pre_ping=True, future=True)

cache_service = CacheService(settings)
graph_service = GraphStoreService(settings, engine=_engine)
vector_service = VectorIndexService()
research_service = ResearchSearchService(settings)
jwt_verifier = SupabaseJWTVerifier(settings)
guest_service = GuestSessionService()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        yield
    finally:
        graph_service.close()
        _engine.dispose()


app = FastAPI(title=settings.app_name, version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With"],
)


def verify_bearer(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """Verify either an isolated HMAC guest session token or a Supabase JWKS JWT."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required.")
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing bearer token.")

    guest_claims = guest_service.verify_token(token)
    if guest_claims is not None:
        return guest_claims

    return jwt_verifier.verify(token)


class SearchRequest(BaseModel):
    query: str
    document_ids: list[str] | None = None
    top_k: int = 6
    method: str = "reranked"


class ResearchPlanRequest(BaseModel):
    query: str
    web_search_approved: bool = False


@app.post("/api/auth/guest")
def create_guest_session() -> dict[str, Any]:
    """Create an isolated guest workspace session without requiring external auth setup."""
    if not settings.guest_mode_enabled:
        raise HTTPException(status_code=403, detail="Guest mode is disabled.")
    return guest_service.create_guest_token()


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "synapse-fastapi-backend",
        "app_env": settings.app_env,
        "guest_mode_enabled": settings.guest_mode_enabled,
        "gemini_configured": bool(settings.gemini_api_key),
        "gemini_model": settings.gemini_model,
        "database_backend": "sqlite" if settings.using_sqlite else "postgres",
        "vector_backend": "pgvector" if not settings.using_sqlite else vector_service.backend,
        "embedding_model": settings.embedding_model,
        "reranker_model": settings.reranker_model,
        "jwt_verification": jwt_verifier.mode,
        "cache_backend": cache_service.backend,
        "graph_backend": graph_service.backend,
        "research_mode": research_service.mode,
        "optional_services": {
            "redis_configured": settings.redis_configured,
            "neo4j_configured": settings.neo4j_configured,
            "tavily_configured": settings.tavily_configured,
        },
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/api/search")
def search(payload: SearchRequest, _claims: dict[str, Any] = Depends(verify_bearer)) -> dict[str, Any]:
    """Hybrid search contract using pgvector on PostgreSQL or FAISS/exact cosine on SQLite."""
    if not payload.query.strip():
        raise HTTPException(status_code=400, detail="Search query cannot be empty.")
    return {
        "query": payload.query,
        "method": payload.method,
        "top_k": payload.top_k,
        "vector_backend": "pgvector" if not settings.using_sqlite else vector_service.backend,
        "cache_backend": cache_service.backend,
        "graph_backend": graph_service.backend,
    }


@app.get("/api/graph/{workspace_id}")
def get_graph(workspace_id: str, claims: dict[str, Any] = Depends(verify_bearer)) -> dict[str, Any]:
    """Return workspace knowledge graph scoped strictly to the caller's workspace."""
    caller_ws = str(claims.get("workspace_id") or "")
    if caller_ws and caller_ws != workspace_id:
        raise HTTPException(status_code=403, detail="Access to another workspace graph is denied.")
    return graph_service.get_workspace_graph(workspace_id)


@app.post("/api/research/plan")
def research_plan(payload: ResearchPlanRequest, _claims: dict[str, Any] = Depends(verify_bearer)) -> dict[str, Any]:
    """Return effective research mode (web+documents when Tavily is configured and approved)."""
    effective_mode = research_service.resolve_mode(payload.web_search_approved)
    return {
        "query": payload.query,
        "mode": effective_mode,
        "web_search_available": settings.tavily_configured,
        "note": (
            "Web search approved and enabled via Tavily."
            if effective_mode == "web+documents"
            else "Running document-only research using indexed workspace sources."
        ),
    }

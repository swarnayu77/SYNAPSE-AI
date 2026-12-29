"""Graceful service adapters: in-memory cache fallback, PostgreSQL graph store, document-only research, and Supabase JWKS JWT verifier."""

from __future__ import annotations

import logging
import threading
import time
from typing import Any, Optional

import httpx
from fastapi import HTTPException
from jose import JWTError, jwt
from sqlalchemy import text
from sqlalchemy.engine import Engine

from .config import Settings

logger = logging.getLogger("synapse.services")


class CacheService:
    """Uses Redis when REDIS_URL is configured and reachable; otherwise thread-safe in-memory TTL cache."""

    def __init__(self, settings: Settings) -> None:
        self._ttl = max(1, settings.cache_ttl_seconds)
        self._lock = threading.RLock()
        self._memory: dict[str, tuple[float, str]] = {}
        self._redis: Any = None
        self.backend = "memory"

        if settings.redis_configured:
            try:
                import redis  # Optional at runtime

                client = redis.Redis.from_url(
                    settings.redis_url,
                    socket_connect_timeout=1.5,
                    socket_timeout=1.5,
                    decode_responses=True,
                )
                client.ping()
                self._redis = client
                self.backend = "redis"
                logger.info("Cache backend initialized: redis")
            except Exception as exc:
                logger.warning("Redis unavailable (%s); falling back to in-memory cache.", exc.__class__.__name__)
                self._redis = None
                self.backend = "memory"
        else:
            logger.info("REDIS_URL not set; using in-memory cache.")

    def get(self, key: str) -> Optional[str]:
        if self._redis is not None:
            try:
                return self._redis.get(key)
            except Exception:
                self._fallback_to_memory()

        with self._lock:
            entry = self._memory.get(key)
            if not entry:
                return None
            expires_at, value = entry
            if time.monotonic() >= expires_at:
                self._memory.pop(key, None)
                return None
            return value

    def set(self, key: str, value: str, ttl_seconds: Optional[int] = None) -> None:
        ttl = max(1, ttl_seconds if ttl_seconds is not None else self._ttl)
        if self._redis is not None:
            try:
                self._redis.setex(key, ttl, value)
                return
            except Exception:
                self._fallback_to_memory()

        with self._lock:
            self._memory[key] = (time.monotonic() + ttl, value)

    def invalidate_prefix(self, prefix: str) -> int:
        deleted = 0
        if self._redis is not None:
            try:
                keys = list(self._redis.scan_iter(match=f"{prefix}*"))
                if keys:
                    deleted += int(self._redis.delete(*keys))
            except Exception:
                self._fallback_to_memory()

        with self._lock:
            stale = [k for k in self._memory if k.startswith(prefix)]
            for k in stale:
                self._memory.pop(k, None)
                deleted += 1
        return deleted

    def _fallback_to_memory(self) -> None:
        self._redis = None
        self.backend = "memory"


class GraphStoreService:
    """Uses Neo4j when configured, PostgreSQL when DATABASE_URL is set, otherwise NetworkX with local JSON persistence."""

    def __init__(self, settings: Settings, engine: Optional[Engine] = None) -> None:
        self._settings = settings
        self._engine = engine
        self._neo4j_driver: Any = None
        self._graph_path = settings.local_graph_path
        self._lock = threading.RLock()
        self._nx_graph: Any = None
        self.backend = "postgres" if (engine is not None and not settings.using_sqlite) else "networkx-local"

        if settings.neo4j_configured:
            try:
                from neo4j import GraphDatabase

                driver = GraphDatabase.driver(
                    settings.neo4j_uri,
                    auth=(settings.neo4j_user, settings.neo4j_password),
                    connection_timeout=2.0,
                )
                driver.verify_connectivity()
                self._neo4j_driver = driver
                self.backend = "neo4j+postgres" if (engine is not None and not settings.using_sqlite) else "neo4j+networkx"
                logger.info("Knowledge graph backend initialized: %s", self.backend)
            except Exception as exc:
                logger.warning("Neo4j unavailable (%s); using local fallback.", exc.__class__.__name__)
                self._neo4j_driver = None
        else:
            logger.info("Neo4j not configured; using %s for knowledge graph storage.", self.backend)

        if "networkx" in self.backend:
            self._load_nx_graph()

    def _load_nx_graph(self) -> None:
        import json
        from pathlib import Path

        try:
            import networkx as nx

            g = nx.DiGraph()
            path = Path(self._graph_path)
            if path.exists():
                payload = json.loads(path.read_text(encoding="utf-8"))
                for node in payload.get("nodes", []):
                    nid = node.get("id")
                    if nid:
                        g.add_node(nid, **node)
                for edge in payload.get("edges", []):
                    src, tgt = edge.get("source_id"), edge.get("target_id")
                    if src and tgt:
                        g.add_edge(src, tgt, **edge)
            self._nx_graph = g
        except Exception as exc:
            logger.warning("NetworkX unavailable (%s); graph will use empty in-memory structure.", exc.__class__.__name__)
            self._nx_graph = None

    def _save_nx_graph(self) -> None:
        import json
        from pathlib import Path

        if self._nx_graph is None:
            return
        path = Path(self._graph_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "nodes": [dict(attrs) for _, attrs in self._nx_graph.nodes(data=True)],
            "edges": [dict(attrs) for _, _, attrs in self._nx_graph.edges(data=True)],
        }
        path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    def close(self) -> None:
        if self._neo4j_driver is not None:
            try:
                self._neo4j_driver.close()
            except Exception:
                pass

    def get_workspace_graph(self, workspace_id: str) -> dict[str, Any]:
        """Read canonical entities and evidence-backed relationships from PostgreSQL or local NetworkX."""
        if self._engine is not None and not self._settings.using_sqlite:
            with self._engine.connect() as conn:
                entities_rows = conn.execute(
                    text(
                        """
                        SELECT id::text, name, entity_type AS type, COALESCE(description, '') AS description
                        FROM entities
                        WHERE workspace_id = CAST(:ws_id AS uuid)
                        ORDER BY name ASC
                        """
                    ),
                    {"ws_id": workspace_id},
                ).mappings().all()

                rel_rows = conn.execute(
                    text(
                        """
                        SELECT r.id::text, r.source_id::text AS source_id, r.target_id::text AS target_id,
                               r.label, r.chunk_id::text AS chunk_id, r.document_id::text AS document_id,
                               r.evidence_quote, r.confidence
                        FROM relationships r
                        WHERE r.workspace_id = CAST(:ws_id AS uuid)
                        """
                    ),
                    {"ws_id": workspace_id},
                ).mappings().all()

            return {
                "backend": self.backend,
                "entities": [dict(r) for r in entities_rows],
                "relationships": [dict(r) for r in rel_rows],
            }

        with self._lock:
            if self._nx_graph is None:
                return {"backend": self.backend, "entities": [], "relationships": []}
            entities = [
                {k: v for k, v in attrs.items() if k != "workspace_id"}
                for _, attrs in self._nx_graph.nodes(data=True)
                if attrs.get("workspace_id") == workspace_id
            ]
            relationships = [
                {k: v for k, v in attrs.items() if k != "workspace_id"}
                for _, _, attrs in self._nx_graph.edges(data=True)
                if attrs.get("workspace_id") == workspace_id
            ]
            return {
                "backend": self.backend,
                "entities": entities,
                "relationships": relationships,
            }

    def add_relation_nx(self, workspace_id: str, source: dict[str, Any], target: dict[str, Any], edge: dict[str, Any]) -> None:
        """Persist an evidence-backed edge into the local NetworkX graph store."""
        if self._nx_graph is None:
            return
        with self._lock:
            self._nx_graph.add_node(source["id"], **{**source, "workspace_id": workspace_id})
            self._nx_graph.add_node(target["id"], **{**target, "workspace_id": workspace_id})
            self._nx_graph.add_edge(source["id"], target["id"], **{**edge, "workspace_id": workspace_id})
            self._save_nx_graph()


class VectorIndexService:
    """Uses FAISS when installed, otherwise exact cosine similarity over workspace vectors."""

    def __init__(self) -> None:
        self.backend = "cosine-python"
        self._faiss: Any = None
        try:
            import faiss  # type: ignore

            self._faiss = faiss
            self.backend = "faiss"
        except Exception:
            self.backend = "cosine-python"

    def search(self, query_vec: list[float], candidates: list[tuple[str, list[float]]], top_k: int = 6) -> list[tuple[str, float]]:
        if not candidates or not query_vec:
            return []
        if self._faiss is not None:
            try:
                import numpy as np

                dim = len(query_vec)
                matrix = np.array([vec for _, vec in candidates], dtype="float32")
                q = np.array([query_vec], dtype="float32")
                self._faiss.normalize_L2(matrix)
                self._faiss.normalize_L2(q)
                index = self._faiss.IndexFlatIP(dim)
                index.add(matrix)
                scores, indices = index.search(q, min(top_k, len(candidates)))
                return [
                    (candidates[int(idx)][0], float(score))
                    for score, idx in zip(scores[0], indices[0])
                    if idx >= 0
                ]
            except Exception:
                pass

        # Exact normalized cosine similarity fallback
        import math

        q_norm = math.sqrt(sum(x * x for x in query_vec)) or 1.0
        scored: list[tuple[str, float]] = []
        for item_id, vec in candidates:
            v_norm = math.sqrt(sum(x * x for x in vec)) or 1.0
            dot = sum(a * b for a, b in zip(query_vec, vec))
            scored.append((item_id, dot / (q_norm * v_norm)))
        scored.sort(key=lambda pair: pair[1], reverse=True)
        return scored[:top_k]


class GuestSessionService:
    """Signs and verifies isolated HMAC-SHA256 guest session tokens with zero external auth setup."""

    def __init__(self) -> None:
        import os
        import secrets

        self._secret = (os.getenv("SESSION_SECRET") or "").strip().encode("utf-8") or secrets.token_bytes(32)

    def create_guest_token(self) -> dict[str, Any]:
        import base64
        import hashlib
        import hmac
        import json
        import secrets

        suffix = secrets.token_hex(8)
        payload = {
            "sub": f"usr_guest_{suffix}",
            "workspace_id": f"ws_guest_{suffix}",
            "name": "Guest Researcher",
            "is_guest": True,
            "exp": int(time.time()) + 7 * 24 * 3600,
        }
        encoded = base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).rstrip(b"=")
        sig = base64.urlsafe_b64encode(hmac.new(self._secret, encoded, hashlib.sha256).digest()).rstrip(b"=")
        return {"token": f"{encoded.decode()}.{sig.decode()}", "user": payload}

    def verify_token(self, token: str) -> Optional[dict[str, Any]]:
        import base64
        import hashlib
        import hmac
        import json

        parts = token.split(".")
        if len(parts) != 2:
            return None
        encoded_s, sig_s = parts
        expected = base64.urlsafe_b64encode(
            hmac.new(self._secret, encoded_s.encode("utf-8"), hashlib.sha256).digest()
        ).rstrip(b"=").decode()
        if not hmac.compare_digest(sig_s, expected):
            return None
        try:
            padded = encoded_s + "=" * (-len(encoded_s) % 4)
            payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
            if not payload.get("sub") or not payload.get("workspace_id") or int(payload.get("exp", 0)) < int(time.time()):
                return None
            return payload
        except Exception:
            return None


class ResearchSearchService:
    """Uses Tavily web search only when TAVILY_API_KEY is configured and user approves; otherwise document-only."""

    def __init__(self, settings: Settings) -> None:
        self._api_key = settings.tavily_api_key
        self.mode = "web+documents" if settings.tavily_configured else "document-only"

    def resolve_mode(self, web_search_approved: bool) -> str:
        if self._api_key and web_search_approved:
            return "web+documents"
        return "document-only"

    async def web_search(self, query: str, max_results: int = 5) -> list[dict[str, Any]]:
        if not self._api_key:
            return []
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                "https://api.tavily.com/search",
                json={
                    "api_key": self._api_key,
                    "query": query,
                    "max_results": min(max(1, max_results), 8),
                    "search_depth": "basic",
                },
            )
            resp.raise_for_status()
            payload = resp.json()
            return [
                {
                    "title": item.get("title", ""),
                    "url": item.get("url", ""),
                    "content": item.get("content", ""),
                }
                for item in payload.get("results", [])
                if isinstance(item, dict) and item.get("url")
            ]


class SupabaseJWTVerifier:
    """Verifies Supabase JWTs using Supabase JWKS (ES256/RS256) with optional legacy HS256 secret fallback."""

    def __init__(self, settings: Settings) -> None:
        self._jwks_url = settings.supabase_jwks_url
        self._issuer = settings.supabase_issuer
        self._audience = settings.supabase_jwt_audience
        self._legacy_secret = settings.supabase_jwt_secret
        self._cache_ttl = max(60, settings.jwks_cache_ttl_seconds)
        self._lock = threading.RLock()
        self._keys_by_kid: dict[str, dict[str, Any]] = {}
        self._fetched_at = 0.0

    @property
    def mode(self) -> str:
        if self._jwks_url and self._legacy_secret:
            return "jwks+hs256"
        if self._jwks_url:
            return "jwks"
        if self._legacy_secret:
            return "hs256"
        return "unconfigured"

    def _fetch_jwks(self, force: bool = False) -> dict[str, dict[str, Any]]:
        if not self._jwks_url:
            return {}
        now = time.monotonic()
        with self._lock:
            if not force and self._keys_by_kid and (now - self._fetched_at) < self._cache_ttl:
                return self._keys_by_kid

        with httpx.Client(timeout=5.0) as client:
            resp = client.get(self._jwks_url)
            resp.raise_for_status()
            data = resp.json()

        keys = data.get("keys", [])
        mapped: dict[str, dict[str, Any]] = {}
        for jwk in keys:
            if isinstance(jwk, dict) and jwk.get("kid"):
                mapped[str(jwk["kid"])] = jwk

        with self._lock:
            self._keys_by_kid = mapped
            self._fetched_at = time.monotonic()
        return mapped

    def verify(self, token: str) -> dict[str, Any]:
        if self.mode == "unconfigured":
            raise HTTPException(
                status_code=503,
                detail="Supabase authentication is not configured. Set SUPABASE_URL to enable JWKS JWT verification.",
            )

        try:
            header = jwt.get_unverified_header(token)
        except JWTError as exc:
            raise HTTPException(status_code=401, detail="Invalid authentication token header.") from exc

        alg = str(header.get("alg", ""))
        kid = header.get("kid")

        # Prefer Supabase JWKS for asymmetric tokens (ES256, RS256, EdDSA)
        if alg in {"ES256", "RS256", "ES384", "RS384"} and self._jwks_url:
            if not kid:
                raise HTTPException(status_code=401, detail="Token is missing key ID (kid).")
            try:
                jwks = self._fetch_jwks(force=False)
                jwk = jwks.get(str(kid))
                if jwk is None:
                    # Key rotation: refresh JWKS once
                    jwks = self._fetch_jwks(force=True)
                    jwk = jwks.get(str(kid))
            except httpx.HTTPError as exc:
                raise HTTPException(
                    status_code=503,
                    detail="Unable to fetch Supabase JWKS keys for token verification.",
                ) from exc

            if jwk is None:
                raise HTTPException(status_code=401, detail="Signing key not found in Supabase JWKS.")

            try:
                return jwt.decode(
                    token,
                    jwk,
                    algorithms=[alg],
                    audience=self._audience,
                    issuer=self._issuer,
                )
            except JWTError as exc:
                raise HTTPException(status_code=401, detail="Invalid or expired token.") from exc

        # Legacy HS256 fallback only when SUPABASE_JWT_SECRET is explicitly configured
        if alg == "HS256" and self._legacy_secret:
            try:
                return jwt.decode(
                    token,
                    self._legacy_secret,
                    algorithms=["HS256"],
                    audience=self._audience,
                    issuer=self._issuer if self._issuer else None,
                )
            except JWTError as exc:
                raise HTTPException(status_code=401, detail="Invalid or expired HS256 token.") from exc

        raise HTTPException(status_code=401, detail=f"Unsupported JWT algorithm: {alg or 'unknown'}.")

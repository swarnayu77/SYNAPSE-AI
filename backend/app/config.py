"""Synapse AI — Centralized settings with built-in non-sensitive defaults and optional external services."""

from __future__ import annotations

import os
from functools import lru_cache
from typing import Optional
from urllib.parse import urlparse

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _empty_to_none(value: object) -> object:
    if isinstance(value, str) and not value.strip():
        return None
    if isinstance(value, str):
        return value.strip()
    return value


def _default_cors_origins() -> str:
    origins = ["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:5173"]
    app_url = os.getenv("APP_URL", "").strip()
    if app_url:
        parsed = urlparse(app_url)
        if parsed.scheme and parsed.netloc:
            origin = f"{parsed.scheme}://{parsed.netloc}"
            if origin not in origins:
                origins.append(origin)
    return ",".join(origins)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # --- Non-sensitive defaults (no manual configuration required) ---
    app_name: str = "Synapse AI"
    app_env: str = "development"
    port: int = 8000
    cors_origins: str = Field(default_factory=_default_cors_origins)

    gemini_model: str = "gemini-3.1-flash-lite"
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    reranker_model: str = "BAAI/bge-reranker-base"
    chunk_target_tokens: int = 500
    chunk_overlap_tokens: int = 75

    daily_query_limit: int = 30
    daily_token_ceiling: int = 100000
    monthly_budget_inr: int = 500
    gemini_input_price_per_m: float = Field(
        default=0.25,
        validation_alias=AliasChoices("GEMINI_INPUT_PRICE_PER_M", "GEMINI_INPUT_PRICE_PER_MILLION"),
    )
    gemini_output_price_per_m: float = Field(
        default=1.50,
        validation_alias=AliasChoices("GEMINI_OUTPUT_PRICE_PER_M", "GEMINI_OUTPUT_PRICE_PER_MILLION"),
    )
    usd_to_inr: float = 100.0
    cache_ttl_seconds: int = 3600
    jwks_cache_ttl_seconds: int = 600

    # --- Server-side credentials (only required when using the corresponding feature) ---
    gemini_api_key: Optional[str] = None
    database_url: Optional[str] = None
    supabase_url: Optional[str] = None
    supabase_anon_key: Optional[str] = None
    supabase_service_role_key: Optional[str] = None
    supabase_jwt_audience: str = "authenticated"
    supabase_jwt_secret: Optional[str] = None  # Legacy HS256 fallback only

    # --- Optional external services ---
    redis_url: Optional[str] = None
    neo4j_uri: Optional[str] = None
    neo4j_user: Optional[str] = None
    neo4j_password: Optional[str] = None
    tavily_api_key: Optional[str] = None

    @field_validator(
        "gemini_api_key",
        "database_url",
        "supabase_url",
        "supabase_anon_key",
        "supabase_service_role_key",
        "supabase_jwt_secret",
        "redis_url",
        "neo4j_uri",
        "neo4j_user",
        "neo4j_password",
        "tavily_api_key",
        mode="before",
    )
    @classmethod
    def normalize_optional(cls, v: object) -> object:
        return _empty_to_none(v)

    @property
    def allowed_origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    @property
    def redis_configured(self) -> bool:
        return bool(self.redis_url)

    @property
    def neo4j_configured(self) -> bool:
        return bool(self.neo4j_uri and self.neo4j_user and self.neo4j_password)

    @property
    def tavily_configured(self) -> bool:
        return bool(self.tavily_api_key)

    @property
    def supabase_jwks_url(self) -> Optional[str]:
        if not self.supabase_url:
            return None
        return f"{self.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"

    @property
    def supabase_issuer(self) -> Optional[str]:
        if not self.supabase_url:
            return None
        return f"{self.supabase_url.rstrip('/')}/auth/v1"

    # --- Zero-config local fallbacks (SQLite, NetworkX, guest sessions) ---
    guest_mode_enabled: bool = True
    sqlite_db_path: str = "./.data/synapse_python.sqlite"
    local_graph_path: str = "./.data/synapse_graph.json"

    @property
    def effective_database_url(self) -> str:
        return self.database_url or f"sqlite:///{self.sqlite_db_path}"

    @property
    def using_sqlite(self) -> bool:
        return not bool(self.database_url)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()

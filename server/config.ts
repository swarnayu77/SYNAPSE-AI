/**
 * Synapse AI — Centralized Backend Configuration
 * All non-sensitive settings carry built-in defaults directly in code.
 * External services (Redis, Neo4j, Tavily) are strictly optional.
 */

function parseNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseOptional(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function buildAllowedOrigins(): string[] {
  const configured = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (configured.length > 0) {
    return Array.from(new Set(configured));
  }

  const defaults = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
  ]);

  const appUrl = parseOptional(process.env.APP_URL);
  if (appUrl) {
    try {
      defaults.add(new URL(appUrl).origin);
    } catch {
      // ignore malformed URL
    }
  }

  return Array.from(defaults);
}

export const backendConfig = {
  // Non-sensitive defaults
  appEnv: parseOptional(process.env.APP_ENV) || 'development',
  port: parseNumber(process.env.PORT, 3000),
  geminiModel: parseOptional(process.env.GEMINI_MODEL) || 'gemini-3.1-flash-lite',
  embeddingModel: parseOptional(process.env.EMBEDDING_MODEL) || 'BAAI/bge-small-en-v1.5',
  rerankerModel: parseOptional(process.env.RERANKER_MODEL) || 'BAAI/bge-reranker-base',
  chunkTargetTokens: parseNumber(process.env.CHUNK_TARGET_TOKENS, 500),
  chunkOverlapTokens: parseNumber(process.env.CHUNK_OVERLAP_TOKENS, 75),
  cacheTtlSeconds: parseNumber(process.env.CACHE_TTL_SECONDS, 3600),
  jwksCacheTtlSeconds: parseNumber(process.env.JWKS_CACHE_TTL_SECONDS, 600),
  supabaseJwtAudience: parseOptional(process.env.SUPABASE_JWT_AUDIENCE) || 'authenticated',

  dailyQueryLimit: parseNumber(process.env.DAILY_QUERY_LIMIT, 30),
  dailyTokenCeiling: parseNumber(process.env.DAILY_TOKEN_CEILING, 100000),
  monthlyBudgetInr: parseNumber(process.env.MONTHLY_BUDGET_INR, 500),
  geminiInputPricePerM: parseNumber(
    process.env.GEMINI_INPUT_PRICE_PER_M ?? process.env.GEMINI_INPUT_PRICE_PER_MILLION,
    0.25
  ),
  geminiOutputPricePerM: parseNumber(
    process.env.GEMINI_OUTPUT_PRICE_PER_M ?? process.env.GEMINI_OUTPUT_PRICE_PER_MILLION,
    1.5
  ),
  usdToInr: parseNumber(process.env.USD_TO_INR, 100),

  // CORS allowlist derived from actual APP_URL / CORS_ORIGINS (never wildcard)
  allowedOrigins: buildAllowedOrigins(),

  // Server-side optional credentials (never exposed to browser)
  get geminiApiKey(): string | null {
    return parseOptional(process.env.GEMINI_API_KEY);
  },
  get supabaseUrl(): string | null {
    const raw = parseOptional(process.env.SUPABASE_URL);
    return raw ? raw.replace(/\/+$/, '') : null;
  },
  get supabaseJwtSecret(): string | null {
    return parseOptional(process.env.SUPABASE_JWT_SECRET);
  },
  get redisUrl(): string | null {
    return parseOptional(process.env.REDIS_URL);
  },
  get neo4jUri(): string | null {
    return parseOptional(process.env.NEO4J_URI);
  },
  get neo4jUser(): string | null {
    return parseOptional(process.env.NEO4J_USER);
  },
  get neo4jPassword(): string | null {
    return parseOptional(process.env.NEO4J_PASSWORD);
  },
  get tavilyApiKey(): string | null {
    return parseOptional(process.env.TAVILY_API_KEY);
  },
  get redisConfigured(): boolean {
    return Boolean(this.redisUrl);
  },
  get neo4jConfigured(): boolean {
    return Boolean(this.neo4jUri && this.neo4jUser && this.neo4jPassword);
  },
  get tavilyConfigured(): boolean {
    return Boolean(this.tavilyApiKey);
  },
};

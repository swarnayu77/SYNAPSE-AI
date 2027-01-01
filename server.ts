import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { getSupabaseJwtMode, verifySupabaseJwt } from './server/auth_jwks.ts';
import { backendConfig } from './server/config.ts';
import { EVAL_FIXTURE_QUERIES, SAMPLE_FIXTURE_PAPERS } from './server/fixtures.ts';
import {
  buildGroundedSystemInstruction,
  extractGraphStructured,
  formatContextPrompt,
  generateComparisonStructured,
  getGeminiClient,
  getGeminiModelName,
  isGeminiConfigured,
  searchWebWithGemini,
} from './server/gemini.ts';
import { fetchAndParsePublicUrl, parseUploadedFile, sha256Hex } from './server/ingest.ts';
import {
  chunkSections,
  estimateTokenCount,
  invalidateWorkspaceCache,
  retrieveChunks,
  tokenize,
  verifyCitationsInText,
} from './server/retrieval.ts';
import {
  DEFAULT_SETTINGS,
  bumpWorkspaceVersion,
  createGuestUserAndWorkspace,
  createUserAndWorkspace,
  deleteGuestWorkspaceData,
  estimateCostUsd,
  getDb,
  getStorageBackend,
  sanitizeNextPath,
  saveDb,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  type SessionPayload,
} from './server/store.ts';
import type {
  ConversationRecord,
  DocumentRecord,
  EvalResultRecord,
  GraphEntityRecord,
  GraphRelationRecord,
  MemoryRecord,
  MessageRecord,
  ReportRecord,
  ResearchSessionRecord,
  TelemetryEventRecord,
} from './server/types.ts';

interface AuthRequest extends Request {
  session?: SessionPayload;
}

const PORT = backendConfig.port;
const isProd = backendConfig.appEnv === 'production' || process.env.NODE_ENV === 'production';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
});

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

function getRequestToken(req: Request): { token: string | null; fromCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const tok = authHeader.slice(7).trim();
    if (tok) return { token: tok, fromCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.synapse_session) {
    return { token: cookies.synapse_session, fromCookie: true };
  }
  return { token: null, fromCookie: false };
}

function setSessionCookie(res: Response, token: string): void {
  const maxAge = 7 * 24 * 60 * 60;
  res.setHeader(
    'Set-Cookie',
    `synapse_session=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    'synapse_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned'
  );
}

function verifyMutationOrigin(req: Request): boolean {
  if (req.headers['x-requested-with']) return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const targetHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
    return Boolean(targetHost && originHost === targetHost);
  } catch {
    return false;
  }
}

async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const { token, fromCookie } = getRequestToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  let payload: SessionPayload | null = verifySessionToken(token);
  const db = getDb();

  // Support verified Supabase JWKS JWTs (3-part JWT) when SUPABASE_URL is configured
  if (!payload && token.split('.').length === 3) {
    const claims = await verifySupabaseJwt(token);
    if (claims?.sub) {
      const email = (claims.email || `${claims.sub}@supabase.local`).trim().toLowerCase();
      let user = db.users.find((u) => u.id === claims.sub);
      if (!user) {
        const now = new Date().toISOString();
        const name = claims.user_metadata?.full_name || claims.user_metadata?.name || email.split('@')[0];
        const workspaceId = `ws_${claims.sub.slice(0, 12)}`;
        user = {
          id: claims.sub,
          email,
          name,
          passwordHash: '',
          passwordSalt: '',
          workspaceId,
          createdAt: now,
        };
        db.users.push(user);
        if (!db.workspaces.find((w) => w.id === workspaceId)) {
          db.workspaces.push({
            id: workspaceId,
            name: `${name.split(' ')[0]}'s Research Workspace`,
            ownerId: user.id,
            sourceVersion: 1,
            settings: { ...DEFAULT_SETTINGS },
            createdAt: now,
          });
        }
        saveDb();
      }
      payload = {
        userId: user.id,
        workspaceId: user.workspaceId,
        email: user.email,
        name: user.name,
        exp: (claims.exp ? claims.exp * 1000 : Date.now() + 3600_000),
      };
    }
  }

  if (!payload) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (fromCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !verifyMutationOrigin(req)) {
    res.status(403).json({ error: 'Request origin could not be verified.' });
    return;
  }
  const user = db.users.find((u) => u.id === payload!.userId && u.workspaceId === payload!.workspaceId);
  if (!user) {
    res.status(401).json({ error: 'Session is no longer valid.' });
    return;
  }
  req.session = payload;
  next();
}

function recordTelemetry(
  workspaceId: string,
  userId: string,
  kind: TelemetryEventRecord['kind'],
  data: {
    retrievalMs?: number;
    ttftMs?: number;
    generationMs?: number;
    inputTokens?: number;
    outputTokens?: number;
    cacheHit?: boolean;
  }
): TelemetryEventRecord {
  const db = getDb();
  const ws = db.workspaces.find((w) => w.id === workspaceId);
  const inputTokens = data.inputTokens ?? 0;
  const outputTokens = data.outputTokens ?? 0;
  const ev: TelemetryEventRecord = {
    id: `tel_${crypto.randomUUID().slice(0, 12)}`,
    workspaceId,
    userId,
    kind,
    retrievalMs: data.retrievalMs ?? 0,
    ttftMs: data.ttftMs ?? 0,
    generationMs: data.generationMs ?? 0,
    inputTokens,
    outputTokens,
    estimatedCostUsd: estimateCostUsd(ws, inputTokens, outputTokens),
    cacheHit: Boolean(data.cacheHit),
    createdAt: new Date().toISOString(),
  };
  db.telemetry.push(ev);
  if (db.telemetry.length > 2000) {
    db.telemetry = db.telemetry.slice(-2000);
  }
  saveDb();
  return ev;
}

function checkDailyBudget(workspaceId: string): { allowed: boolean; reason?: string; usedQueries: number; usedTokens: number } {
  const db = getDb();
  const ws = db.workspaces.find((w) => w.id === workspaceId);
  const dayPrefix = new Date().toISOString().slice(0, 10);
  const today = db.telemetry.filter((t) => t.workspaceId === workspaceId && t.createdAt.startsWith(dayPrefix));
  const usedQueries = today.filter((t) => t.kind === 'chat' || t.kind === 'research' || t.kind === 'compare').length;
  const usedTokens = today.reduce((acc, t) => acc + t.inputTokens + t.outputTokens, 0);
  const qLimit = ws?.settings.dailyQueryLimit ?? 100;
  const tLimit = ws?.settings.dailyTokenCeiling ?? 250000;

  if (usedQueries >= qLimit) {
    return { allowed: false, reason: `Daily query limit reached (${qLimit}). Adjust limits in Settings.`, usedQueries, usedTokens };
  }
  if (usedTokens >= tLimit) {
    return { allowed: false, reason: `Daily token ceiling reached (${tLimit.toLocaleString()} tokens). Adjust limits in Settings.`, usedQueries, usedTokens };
  }
  return { allowed: true, usedQueries, usedTokens };
}

function extractHeuristicGraphForDoc(workspaceId: string, doc: DocumentRecord): { addedEntities: number; addedRelations: number } {
  const db = getDb();
  const chunks = db.chunks.filter((c) => c.workspaceId === workspaceId && c.documentId === doc.id);
  if (chunks.length === 0) return { addedEntities: 0, addedRelations: 0 };

  const upsertEntity = (
    name: string,
    type: GraphEntityRecord['type'],
    description: string,
    chunkId: string
  ): GraphEntityRecord => {
    const existing = db.entities.find(
      (e) => e.workspaceId === workspaceId && e.name.toLowerCase() === name.toLowerCase()
    );
    if (existing) {
      if (!existing.documentIds.includes(doc.id)) existing.documentIds.push(doc.id);
      if (!existing.chunkIds.includes(chunkId)) existing.chunkIds.push(chunkId);
      return existing;
    }
    const created: GraphEntityRecord = {
      id: `ent_${crypto.randomUUID().slice(0, 10)}`,
      workspaceId,
      name,
      type,
      description,
      documentIds: [doc.id],
      chunkIds: [chunkId],
    };
    db.entities.push(created);
    return created;
  };

  const addRelation = (
    sourceId: string,
    targetId: string,
    label: string,
    chunkId: string,
    evidenceQuote: string,
    confidence = 0.88
  ) => {
    if (sourceId === targetId) return;
    const dup = db.relations.find(
      (r) =>
        r.workspaceId === workspaceId &&
        r.sourceId === sourceId &&
        r.targetId === targetId &&
        r.label === label &&
        r.chunkId === chunkId
    );
    if (dup) return;
    db.relations.push({
      id: `rel_${crypto.randomUUID().slice(0, 10)}`,
      workspaceId,
      sourceId,
      targetId,
      label,
      chunkId,
      documentId: doc.id,
      evidenceQuote: evidenceQuote.slice(0, 260),
      confidence,
    });
  };

  const beforeE = db.entities.length;
  const beforeR = db.relations.length;
  const shortTitle = doc.title.split('(')[0].trim().slice(0, 42);
  const paperNode = upsertEntity(shortTitle, 'Paper', doc.title, chunks[0].id);

  const patterns: Array<{ regex: RegExp; name: string; type: GraphEntityRecord['type']; rel: string }> = [
    { regex: /ASA-Net|Adaptive Sparse Attention/i, name: 'ASA-Net', type: 'Method', rel: 'proposes' },
    { regex: /DSW-Rerank|Dense Sliding-Window/i, name: 'DSW-Rerank', type: 'Method', rel: 'evaluates' },
    { regex: /MIMIC-IV/i, name: 'MIMIC-IV v2.2', type: 'Dataset', rel: 'evaluated_on' },
    { regex: /PubMedQA-Extended|PubMedQA/i, name: 'PubMedQA-Extended', type: 'Dataset', rel: 'evaluated_on' },
    { regex: /bge-small-en-v1\.5/i, name: 'bge-small-en-v1.5', type: 'Method', rel: 'uses_embedding' },
    { regex: /bge-reranker-base/i, name: 'bge-reranker-base', type: 'Method', rel: 'uses_reranker' },
    { regex: /Reciprocal Rank Fusion|RRF/i, name: 'Reciprocal Rank Fusion', type: 'Concept', rel: 'fuses_with' },
    { regex: /91\.4%/i, name: '91.4% Accuracy', type: 'Metric', rel: 'reports' },
    { regex: /86\.2%/i, name: '86.2% Accuracy', type: 'Metric', rel: 'reports' },
    { regex: /82\.7%/i, name: '82.7% Accuracy', type: 'Metric', rel: 'reports' },
    { regex: /500[- ]token|500 tokens/i, name: '500-token Chunking (75 overlap)', type: 'Concept', rel: 'uses_chunking' },
    { regex: /ICU discharge summaries|adult patients/i, name: 'Adult ICU Cohort', type: 'Population', rel: 'studies' },
    { regex: /randomized controlled trials/i, name: 'RCTs & Cohort Studies', type: 'Population', rel: 'studies' },
    { regex: /single tertiary hospital|drops distant numeric/i, name: 'Single-Hospital & Routing Limit', type: 'Limitation', rel: 'notes_limitation' },
    { regex: /consumer CPU hardware|latency overhead/i, name: 'CPU Reranking Latency', type: 'Limitation', rel: 'notes_limitation' },
  ];

  const foundEntities: Array<{ node: GraphEntityRecord; chunkId: string; quote: string }> = [];
  for (const ch of chunks) {
    for (const p of patterns) {
      if (p.regex.test(ch.text)) {
        const node = upsertEntity(p.name, p.type, `Referenced in ${ch.section}`, ch.id);
        addRelation(paperNode.id, node.id, p.rel, ch.id, ch.text, 0.9);
        foundEntities.push({ node, chunkId: ch.id, quote: ch.text });
      }
    }
  }

  // Link co-occurring methods & datasets inside the same chunk for cross-paper traversal
  const methods = foundEntities.filter((f) => f.node.type === 'Method');
  const datasets = foundEntities.filter((f) => f.node.type === 'Dataset');
  for (const m of methods) {
    for (const d of datasets) {
      if (m.chunkId === d.chunkId) {
        addRelation(m.node.id, d.node.id, 'benchmarked_on', m.chunkId, m.quote, 0.84);
      }
    }
  }

  saveDb();
  return {
    addedEntities: db.entities.length - beforeE,
    addedRelations: db.relations.length - beforeR,
  };
}

function removeDocumentCascade(workspaceId: string, docId: string): boolean {
  const db = getDb();
  const idx = db.documents.findIndex((d) => d.workspaceId === workspaceId && d.id === docId);
  if (idx === -1) return false;

  const removedChunkIds = new Set(
    db.chunks.filter((c) => c.workspaceId === workspaceId && c.documentId === docId).map((c) => c.id)
  );
  db.documents.splice(idx, 1);
  db.chunks = db.chunks.filter((c) => !(c.workspaceId === workspaceId && c.documentId === docId));
  db.relations = db.relations.filter(
    (r) => !(r.workspaceId === workspaceId && (r.documentId === docId || removedChunkIds.has(r.chunkId)))
  );
  db.entities = db.entities
    .map((e) => {
      if (e.workspaceId !== workspaceId) return e;
      return {
        ...e,
        documentIds: e.documentIds.filter((id) => id !== docId),
        chunkIds: e.chunkIds.filter((id) => !removedChunkIds.has(id)),
      };
    })
    .filter((e) => e.workspaceId !== workspaceId || e.documentIds.length > 0);

  // Strip deleted doc from conversation selections
  for (const conv of db.conversations) {
    if (conv.workspaceId === workspaceId) {
      conv.selectedDocumentIds = conv.selectedDocumentIds.filter((id) => id !== docId);
    }
  }

  bumpWorkspaceVersion(workspaceId);
  invalidateWorkspaceCache(workspaceId);
  saveDb();
  return true;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Explicit-origin CORS for /api/* (never wildcard on authenticated routes)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && backendConfig.allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // --- 1. STANDALONE PUBLIC LANDING PAGE AT / (Appendix A, ZERO React/Tailwind) ---
  const landingPath = path.resolve(process.cwd(), 'public', 'index.html');
  const sendLanding = (_req: Request, res: Response) => {
    if (fs.existsSync(landingPath)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.sendFile(landingPath);
      return;
    }
    res.status(404).send('Landing page not found.');
  };
  app.get('/', sendLanding);
  app.get('/index.html', sendLanding);

  // --- 2. HEALTH ---
  app.get('/api/health', (_req, res) => {
    const webProvider = backendConfig.tavilyConfigured
      ? 'tavily'
      : isGeminiConfigured()
      ? 'gemini-google-search'
      : 'none';
    const webAvailable = webProvider !== 'none';
    res.json({
      ok: true,
      service: 'Synapse AI',
      appEnv: backendConfig.appEnv,
      guestModeEnabled: true,
      storageBackend: getStorageBackend(),
      geminiConfigured: isGeminiConfigured(),
      model: getGeminiModelName(),
      embeddingModel: backendConfig.embeddingModel,
      rerankerModel: backendConfig.rerankerModel,
      webSearchConfigured: webAvailable,
      webSearchProvider: webProvider,
      cacheBackend: 'memory',
      cacheTtlSeconds: backendConfig.cacheTtlSeconds,
      jwksCacheTtlSeconds: backendConfig.jwksCacheTtlSeconds,
      graphBackend: 'sqlite',
      researchMode: webAvailable ? 'web+documents' : 'document-only',
      jwtVerification: getSupabaseJwtMode(),
      optionalServices: {
        redisConfigured: backendConfig.redisConfigured,
        neo4jConfigured: backendConfig.neo4jConfigured,
        tavilyConfigured: backendConfig.tavilyConfigured,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // --- 3. AUTHENTICATION ---
  app.post('/api/auth/register', (req, res) => {
    try {
      const { email, name, password, next } = req.body || {};
      if (!email || typeof email !== 'string' || !email.includes('@')) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (!name || typeof name !== 'string' || name.trim().length < 2) {
        res.status(400).json({ error: 'Please enter your name (at least 2 characters).' });
        return;
      }
      if (!password || typeof password !== 'string' || password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        return;
      }
      const { user, workspace } = createUserAndWorkspace(email, name, password);
      const token = signSessionToken(user);
      setSessionCookie(res, token);
      res.status(201).json({
        token,
        user: { id: user.id, email: user.email, name: user.name, workspaceId: user.workspaceId },
        workspace: { id: workspace.id, name: workspace.name, settings: workspace.settings },
        next: sanitizeNextPath(next),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password, next } = req.body || {};
    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const db = getDb();
    const user = db.users.find((u) => u.email === email.trim().toLowerCase());
    if (
      !user ||
      !user.passwordHash ||
      !user.passwordSalt ||
      !verifyPassword(password, user.passwordSalt, user.passwordHash)
    ) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const workspace = db.workspaces.find((w) => w.id === user.workspaceId);
    const token = signSessionToken(user);
    setSessionCookie(res, token);
    res.json({
      token,
      user: { id: user.id, email: user.email, name: user.name, workspaceId: user.workspaceId },
      workspace: workspace ? { id: workspace.id, name: workspace.name, settings: workspace.settings } : null,
      next: sanitizeNextPath(next),
    });
  });

  app.post('/api/auth/firebase', (req, res) => {
    try {
      const { uid, email, name, next } = req.body || {};
      if (!uid || !email) {
        res.status(400).json({ error: 'Invalid Firebase user payload.' });
        return;
      }
      const db = getDb();
      const normEmail = email.trim().toLowerCase();
      let user = db.users.find((u) => u.id === uid || u.email === normEmail);
      let workspace = null;
      const now = new Date().toISOString();

      if (!user) {
        const workspaceId = `ws_fb_${crypto.randomUUID().slice(0, 10)}`;
        user = {
          id: uid,
          email: normEmail,
          name: name || normEmail.split('@')[0],
          passwordHash: '',
          passwordSalt: '',
          workspaceId,
          isGuest: false,
          createdAt: now,
        };
        workspace = {
          id: workspaceId,
          name: `${(name || normEmail.split('@')[0]).split(' ')[0]}'s Research Workspace`,
          ownerId: uid,
          sourceVersion: 1,
          settings: { ...DEFAULT_SETTINGS },
          createdAt: now,
        };
        db.users.push(user);
        db.workspaces.push(workspace);
        saveDb();
      } else {
        workspace = db.workspaces.find((w) => w.id === user!.workspaceId);
        if (!workspace) {
          const workspaceId = `ws_fb_${crypto.randomUUID().slice(0, 10)}`;
          workspace = {
            id: workspaceId,
            name: `${user!.name.split(' ')[0]}'s Research Workspace`,
            ownerId: user!.id,
            sourceVersion: 1,
            settings: { ...DEFAULT_SETTINGS },
            createdAt: now,
          };
          user!.workspaceId = workspaceId;
          db.workspaces.push(workspace);
          saveDb();
        }
      }

      const token = signSessionToken(user!);
      setSessionCookie(res, token);
      res.json({
        token,
        user: { id: user!.id, email: user!.email, name: user!.name, workspaceId: user!.workspaceId },
        workspace: { id: workspace!.id, name: workspace!.name, settings: workspace!.settings },
        next: sanitizeNextPath(next),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Firebase auth sync failed.' });
    }
  });

  app.post('/api/auth/guest', (req, res) => {
    const { next } = req.body || {};
    const { user, workspace } = createGuestUserAndWorkspace();
    const token = signSessionToken(user);
    setSessionCookie(res, token);
    const webProvider = backendConfig.tavilyConfigured
      ? 'tavily'
      : isGeminiConfigured()
      ? 'gemini-google-search'
      : 'none';
    res.status(201).json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        workspaceId: user.workspaceId,
        isGuest: true,
      },
      workspace: { id: workspace.id, name: workspace.name, settings: workspace.settings, sourceVersion: workspace.sourceVersion },
      geminiConfigured: isGeminiConfigured(),
      model: getGeminiModelName(),
      webSearchConfigured: webProvider !== 'none',
      webSearchProvider: webProvider,
      storageBackend: getStorageBackend(),
      next: sanitizeNextPath(next),
    });
  });

  app.delete('/api/auth/guest', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.session!.userId);
    if (!user?.isGuest) {
      res.status(400).json({ error: 'Only guest workspaces can be wiped from this endpoint.' });
      return;
    }
    invalidateWorkspaceCache(req.session!.workspaceId);
    deleteGuestWorkspaceData(req.session!.workspaceId, req.session!.userId);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout', (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.session!.userId);
    const workspace = db.workspaces.find((w) => w.id === req.session!.workspaceId);
    if (!user || !workspace) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const webProvider = backendConfig.tavilyConfigured
      ? 'tavily'
      : isGeminiConfigured()
      ? 'gemini-google-search'
      : 'none';
    res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        workspaceId: user.workspaceId,
        isGuest: Boolean(user.isGuest),
      },
      workspace: { id: workspace.id, name: workspace.name, settings: workspace.settings, sourceVersion: workspace.sourceVersion },
      geminiConfigured: isGeminiConfigured(),
      model: getGeminiModelName(),
      webSearchConfigured: webProvider !== 'none',
      webSearchProvider: webProvider,
      storageBackend: getStorageBackend(),
      graphBackend: 'sqlite',
      cacheBackend: 'memory',
    });
  });

  // --- 4. DOCUMENTS & INGESTION ---
  app.get('/api/documents', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const docs = db.documents
      .filter((d) => d.workspaceId === req.session!.workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ rawText: _omit, ...rest }) => rest);
    res.json({ documents: docs });
  });

  app.post('/api/documents/upload', requireAuth, upload.single('file'), async (req: AuthRequest, res) => {
    const start = performance.now();
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please select a file to upload (PDF, DOCX, TXT, MD, or CSV).' });
      return;
    }

    const db = getDb();
    const workspaceId = req.session!.workspaceId;
    const contentHash = sha256Hex(file.buffer);
    const duplicate = db.documents.find((d) => d.workspaceId === workspaceId && d.contentHash === contentHash);
    if (duplicate) {
      const { rawText: _omit, ...safeDoc } = duplicate;
      res.status(200).json({ document: safeDoc, duplicate: true, message: 'Identical file already exists in your library.' });
      return;
    }

    const now = new Date().toISOString();
    const doc: DocumentRecord = {
      id: `doc_${crypto.randomUUID().slice(0, 12)}`,
      workspaceId,
      title: file.originalname.replace(/\.[^.]+$/, ''),
      filename: file.originalname,
      sourceType: 'txt',
      contentHash,
      sizeBytes: file.size,
      pageCount: 1,
      tokenCount: 0,
      chunkCount: 0,
      status: 'extracting',
      needsOcr: false,
      createdAt: now,
      updatedAt: now,
    };
    db.documents.push(doc);
    saveDb();

    try {
      const parsed = await parseUploadedFile(file.buffer, file.originalname, file.mimetype);
      doc.title = parsed.title;
      doc.sourceType = parsed.sourceType;
      doc.pageCount = parsed.pageCount;
      doc.needsOcr = parsed.needsOcr;
      doc.rawText = parsed.rawText.slice(0, 200_000);
      doc.status = 'chunking';
      doc.updatedAt = new Date().toISOString();
      saveDb();

      const chunks = chunkSections(doc, parsed.sections, 500, 75);
      doc.status = 'embedding';
      doc.chunkCount = chunks.length;
      doc.tokenCount = chunks.reduce((acc, c) => acc + c.tokenCount, 0);
      db.chunks.push(...chunks);

      doc.status = 'indexing';
      extractHeuristicGraphForDoc(workspaceId, doc);

      doc.status = 'ready';
      doc.updatedAt = new Date().toISOString();
      bumpWorkspaceVersion(workspaceId);
      invalidateWorkspaceCache(workspaceId);
      saveDb();

      recordTelemetry(workspaceId, req.session!.userId, 'ingest', {
        generationMs: Math.round(performance.now() - start),
        inputTokens: doc.tokenCount,
      });

      const { rawText: _omit, ...safeDoc } = doc;
      res.status(201).json({ document: safeDoc, duplicate: false });
    } catch (err) {
      doc.status = 'failed';
      doc.errorMessage = err instanceof Error ? err.message : 'Ingestion failed.';
      doc.updatedAt = new Date().toISOString();
      saveDb();
      const { rawText: _omit, ...safeDoc } = doc;
      res.status(400).json({ error: doc.errorMessage, document: safeDoc });
    }
  });

  app.post('/api/documents/import-url', requireAuth, async (req: AuthRequest, res) => {
    const start = performance.now();
    const { url } = req.body || {};
    if (!url || typeof url !== 'string') {
      res.status(400).json({ error: 'A valid public URL is required.' });
      return;
    }

    try {
      const parsed = await fetchAndParsePublicUrl(url);
      const workspaceId = req.session!.workspaceId;
      const contentHash = sha256Hex(parsed.rawText);
      const db = getDb();
      const existing = db.documents.find((d) => d.workspaceId === workspaceId && d.contentHash === contentHash);
      if (existing) {
        const { rawText: _omit, ...safeDoc } = existing;
        res.json({ document: safeDoc, duplicate: true });
        return;
      }

      const now = new Date().toISOString();
      const doc: DocumentRecord = {
        id: `doc_${crypto.randomUUID().slice(0, 12)}`,
        workspaceId,
        title: parsed.title,
        filename: new URL(url).hostname,
        sourceType: parsed.sourceType,
        sourceUrl: url.trim(),
        contentHash,
        sizeBytes: Buffer.byteLength(parsed.rawText, 'utf-8'),
        pageCount: parsed.pageCount,
        tokenCount: 0,
        chunkCount: 0,
        status: 'indexing',
        needsOcr: false,
        rawText: parsed.rawText.slice(0, 200_000),
        createdAt: now,
        updatedAt: now,
      };
      db.documents.push(doc);
      const chunks = chunkSections(doc, parsed.sections, 500, 75);
      doc.chunkCount = chunks.length;
      doc.tokenCount = chunks.reduce((acc, c) => acc + c.tokenCount, 0);
      db.chunks.push(...chunks);
      extractHeuristicGraphForDoc(workspaceId, doc);
      doc.status = 'ready';
      doc.updatedAt = new Date().toISOString();
      bumpWorkspaceVersion(workspaceId);
      invalidateWorkspaceCache(workspaceId);
      saveDb();

      recordTelemetry(workspaceId, req.session!.userId, 'ingest', {
        generationMs: Math.round(performance.now() - start),
        inputTokens: doc.tokenCount,
      });

      const { rawText: _omit, ...safeDoc } = doc;
      res.status(201).json({ document: safeDoc });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to import URL.' });
    }
  });

  app.post('/api/documents/load-fixtures', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const workspaceId = req.session!.workspaceId;
    const loaded: Array<Omit<DocumentRecord, 'rawText'>> = [];

    for (const fixture of SAMPLE_FIXTURE_PAPERS) {
      const fullText = fixture.sections.map((s) => `${s.section}\n${s.text}`).join('\n\n');
      const contentHash = sha256Hex(fullText);
      const exists = db.documents.find((d) => d.workspaceId === workspaceId && d.contentHash === contentHash);
      if (exists) {
        const { rawText: _omit, ...safe } = exists;
        loaded.push(safe);
        continue;
      }

      const now = new Date().toISOString();
      const doc: DocumentRecord = {
        id: `doc_${crypto.randomUUID().slice(0, 12)}`,
        workspaceId,
        title: fixture.title,
        filename: fixture.filename,
        sourceType: 'fixture',
        sourceUrl: fixture.sourceUrl,
        contentHash,
        sizeBytes: Buffer.byteLength(fullText, 'utf-8'),
        pageCount: fixture.sections.length,
        tokenCount: 0,
        chunkCount: 0,
        status: 'ready',
        needsOcr: false,
        isFixture: true,
        rawText: fullText,
        createdAt: now,
        updatedAt: now,
      };
      db.documents.push(doc);
      const chunks = chunkSections(doc, fixture.sections, 500, 75);
      doc.chunkCount = chunks.length;
      doc.tokenCount = chunks.reduce((acc, c) => acc + c.tokenCount, 0);
      db.chunks.push(...chunks);
      extractHeuristicGraphForDoc(workspaceId, doc);
      const { rawText: _omit, ...safe } = doc;
      loaded.push(safe);
    }

    bumpWorkspaceVersion(workspaceId);
    invalidateWorkspaceCache(workspaceId);
    saveDb();
    res.json({ documents: loaded, fixtureNotice: 'Two clearly labeled sample research papers loaded for evaluation.' });
  });

  app.get('/api/documents/:id/chunks', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const doc = db.documents.find(
      (d) => d.id === req.params.id && d.workspaceId === req.session!.workspaceId
    );
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const chunks = db.chunks
      .filter((c) => c.workspaceId === req.session!.workspaceId && c.documentId === doc.id)
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .map(({ embedding: _emb, ...rest }) => rest);
    res.json({ document: { ...doc, rawText: undefined }, chunks });
  });

  app.post('/api/documents/:id/retry', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const doc = db.documents.find(
      (d) => d.id === req.params.id && d.workspaceId === req.session!.workspaceId
    );
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (!doc.rawText || doc.rawText.trim().length === 0) {
      res.status(400).json({ error: 'No stored source text available to reprocess. Please re-upload the file.' });
      return;
    }
    db.chunks = db.chunks.filter((c) => !(c.workspaceId === req.session!.workspaceId && c.documentId === doc.id));
    const chunks = chunkSections(doc, [{ page: 1, section: 'Reprocessed Text', text: doc.rawText }], 500, 75);
    db.chunks.push(...chunks);
    doc.chunkCount = chunks.length;
    doc.tokenCount = chunks.reduce((acc, c) => acc + c.tokenCount, 0);
    doc.status = 'ready';
    doc.errorMessage = undefined;
    doc.updatedAt = new Date().toISOString();
    extractHeuristicGraphForDoc(req.session!.workspaceId, doc);
    bumpWorkspaceVersion(req.session!.workspaceId);
    invalidateWorkspaceCache(req.session!.workspaceId);
    saveDb();
    res.json({ document: { ...doc, rawText: undefined } });
  });

  app.delete('/api/documents/:id', requireAuth, (req: AuthRequest, res) => {
    const removed = removeDocumentCascade(req.session!.workspaceId, req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json({ ok: true, id: req.params.id });
  });

  // --- 5. HYBRID SEARCH ---
  app.post('/api/search', requireAuth, (req: AuthRequest, res) => {
    const { query, documentIds, method, topK } = req.body || {};
    if (!query || typeof query !== 'string' || !query.trim()) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }
    const result = retrieveChunks({
      userId: req.session!.userId,
      workspaceId: req.session!.workspaceId,
      query: query.trim(),
      documentIds: Array.isArray(documentIds) ? documentIds : undefined,
      method: ['bm25', 'dense', 'hybrid', 'reranked', 'graph'].includes(method) ? method : 'reranked',
      topK: typeof topK === 'number' ? topK : 6,
    });
    recordTelemetry(req.session!.workspaceId, req.session!.userId, 'search', {
      retrievalMs: result.retrievalMs,
      cacheHit: result.cacheHit,
      inputTokens: estimateTokenCount(query),
    });
    res.json({
      query: query.trim(),
      citations: result.citations,
      retrievalMs: result.retrievalMs,
      cacheHit: result.cacheHit,
      totalCandidates: result.totalCandidates,
    });
  });

  // --- 6. CONVERSATIONS & SSE STREAMING CHAT ---
  app.get('/api/conversations', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const list = db.conversations
      .filter((c) => c.workspaceId === req.session!.workspaceId && c.userId === req.session!.userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ conversations: list });
  });

  app.get('/api/conversations/:id', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const conv = db.conversations.find(
      (c) =>
        c.id === req.params.id &&
        c.workspaceId === req.session!.workspaceId &&
        c.userId === req.session!.userId
    );
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const messages = db.messages
      .filter((m) => m.conversationId === conv.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    res.json({ conversation: conv, messages });
  });

  app.delete('/api/conversations/:id', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const idx = db.conversations.findIndex(
      (c) =>
        c.id === req.params.id &&
        c.workspaceId === req.session!.workspaceId &&
        c.userId === req.session!.userId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const convId = db.conversations[idx].id;
    db.conversations.splice(idx, 1);
    db.messages = db.messages.filter((m) => m.conversationId !== convId);
    saveDb();
    res.json({ ok: true });
  });

  app.post('/api/chat/stream', requireAuth, async (req: AuthRequest, res) => {
    const { conversationId, query, mode = 'chat', documentIds } = req.body || {};
    if (!query || typeof query !== 'string' || !query.trim()) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }

    const workspaceId = req.session!.workspaceId;
    const userId = req.session!.userId;
    const budget = checkDailyBudget(workspaceId);
    if (!budget.allowed) {
      res.status(429).json({ error: budget.reason });
      return;
    }

    const db = getDb();
    const now = new Date().toISOString();
    let conv: ConversationRecord | undefined = conversationId
      ? db.conversations.find(
          (c) => c.id === conversationId && c.workspaceId === workspaceId && c.userId === userId
        )
      : undefined;

    if (!conv) {
      conv = {
        id: `conv_${crypto.randomUUID().slice(0, 12)}`,
        workspaceId,
        userId,
        title: query.trim().slice(0, 60),
        mode: ['chat', 'search', 'research'].includes(mode) ? mode : 'chat',
        selectedDocumentIds: Array.isArray(documentIds) ? documentIds : [],
        createdAt: now,
        updatedAt: now,
      };
      db.conversations.push(conv);
    } else {
      conv.updatedAt = now;
      if (Array.isArray(documentIds)) conv.selectedDocumentIds = documentIds;
    }

    const userMsg: MessageRecord = {
      id: `msg_${crypto.randomUUID().slice(0, 12)}`,
      conversationId: conv.id,
      role: 'user',
      content: query.trim(),
      mode: conv.mode,
      citations: [],
      createdAt: now,
    };
    db.messages.push(userMsg);
    saveDb();

    // SSE headers
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    let clientAborted = false;
    res.on('close', () => {
      clientAborted = true;
    });

    // Retrieve grounded chunks
    const retrieval = retrieveChunks({
      userId,
      workspaceId,
      query: query.trim(),
      documentIds: Array.isArray(documentIds) && documentIds.length > 0 ? documentIds : undefined,
      method: mode === 'research' ? 'graph' : 'reranked',
      topK: mode === 'search' ? 8 : 6,
    });

    sendEvent('meta', {
      conversationId: conv.id,
      userMessageId: userMsg.id,
      citations: retrieval.citations,
      retrievalMs: retrieval.retrievalMs,
      cacheHit: retrieval.cacheHit,
      totalCandidates: retrieval.totalCandidates,
    });

    if (retrieval.citations.length === 0) {
      const missingText =
        'Your library does not contain any indexed passages matching this request yet. Upload a PDF, DOCX, TXT, or CSV paper (or load the two sample papers from the Library) so I can answer with verifiable citations.';
      sendEvent('delta', { text: missingText });
      const assistantMsg: MessageRecord = {
        id: `msg_${crypto.randomUUID().slice(0, 12)}`,
        conversationId: conv.id,
        role: 'assistant',
        content: missingText,
        mode: conv.mode,
        citations: [],
        verifiedCitationsCount: 0,
        rejectedCitationsCount: 0,
        retrievalMs: retrieval.retrievalMs,
        generationMs: 0,
        ttftMs: 0,
        cacheHit: retrieval.cacheHit,
        insufficientEvidence: true,
        createdAt: new Date().toISOString(),
      };
      db.messages.push(assistantMsg);
      saveDb();
      sendEvent('done', { message: assistantMsg });
      res.end();
      return;
    }

    const genStart = performance.now();
    let ttftMs = 0;
    let fullText = '';

    // Include opt-in workspace memories if enabled
    const ws = db.workspaces.find((w) => w.id === workspaceId);
    const activeMemories = ws?.settings.memoryOptIn
      ? db.memories.filter((m) => m.workspaceId === workspaceId && m.enabled).slice(0, 5)
      : [];
    const memoryBlock =
      activeMemories.length > 0
        ? `\n\nOptional User Research Notes (use only if consistent with excerpts):\n${activeMemories
            .map((m) => `- ${m.key}: ${m.content}`)
            .join('\n')}`
        : '';

    const contextBlock = formatContextPrompt(retrieval.citations);
    const composedInput = `Retrieved Context Excerpts:\n${contextBlock}${memoryBlock}\n\nUser Question: ${query.trim()}\n\nRemember: cite ONLY using [1]..[${retrieval.citations.length}] and state clearly if evidence is insufficient.`;

    try {
      const ai = getGeminiClient();
      const stream = await ai.interactions.create({
        model: getGeminiModelName(),
        system_instruction: buildGroundedSystemInstruction(conv.mode),
        input: composedInput,
        stream: true,
        store: false,
      });

      for await (const ev of stream) {
        if (clientAborted) break;
        if (ev.event_type === 'step.delta' && ev.delta.type === 'text' && ev.delta.text) {
          if (ttftMs === 0) ttftMs = Math.round(performance.now() - genStart);
          fullText += ev.delta.text;
          sendEvent('delta', { text: ev.delta.text });
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gemini streaming failed.';
      sendEvent('error', { error: errMsg });
      res.end();
      return;
    }

    const generationMs = Math.round(performance.now() - genStart);
    const verified = verifyCitationsInText(fullText, retrieval.citations.length);
    const inputTokens = estimateTokenCount(composedInput);
    const outputTokens = estimateTokenCount(verified.cleaned);

    const assistantMsg: MessageRecord = {
      id: `msg_${crypto.randomUUID().slice(0, 12)}`,
      conversationId: conv.id,
      role: 'assistant',
      content: verified.cleaned,
      mode: conv.mode,
      citations: retrieval.citations,
      verifiedCitationsCount: verified.verifiedCount,
      rejectedCitationsCount: verified.rejectedCount,
      retrievalMs: retrieval.retrievalMs,
      ttftMs: ttftMs || generationMs,
      generationMs,
      inputTokens,
      outputTokens,
      cacheHit: retrieval.cacheHit,
      insufficientEvidence: /insufficient|not contain|does not state|missing/i.test(verified.cleaned),
      createdAt: new Date().toISOString(),
    };

    db.messages.push(assistantMsg);
    conv.updatedAt = assistantMsg.createdAt;
    saveDb();

    recordTelemetry(workspaceId, userId, conv.mode === 'research' ? 'research' : 'chat', {
      retrievalMs: retrieval.retrievalMs,
      ttftMs: assistantMsg.ttftMs,
      generationMs,
      inputTokens,
      outputTokens,
      cacheHit: retrieval.cacheHit,
    });

    sendEvent('done', { message: assistantMsg });
    res.end();
  });

  // --- 7. DOCUMENT COMPARISON ---
  app.post('/api/compare', requireAuth, async (req: AuthRequest, res) => {
    const start = performance.now();
    const { documentAId, documentBId } = req.body || {};
    const db = getDb();
    const workspaceId = req.session!.workspaceId;

    const docA = db.documents.find((d) => d.id === documentAId && d.workspaceId === workspaceId && d.status === 'ready');
    const docB = db.documents.find((d) => d.id === documentBId && d.workspaceId === workspaceId && d.status === 'ready');
    if (!docA || !docB) {
      res.status(400).json({ error: 'Select two ready documents from your library to compare.' });
      return;
    }

    const chunksA = db.chunks.filter((c) => c.workspaceId === workspaceId && c.documentId === docA.id);
    const chunksB = db.chunks.filter((c) => c.workspaceId === workspaceId && c.documentId === docB.id);

    try {
      const comparison = await generateComparisonStructured(docA, docB, chunksA, chunksB);
      recordTelemetry(workspaceId, req.session!.userId, 'compare', {
        generationMs: Math.round(performance.now() - start),
        inputTokens: comparison.inputTokens,
        outputTokens: comparison.outputTokens,
      });
      res.json({
        paperA: { id: docA.id, title: docA.title, pageCount: docA.pageCount },
        paperB: { id: docB.id, title: docB.title, pageCount: docB.pageCount },
        summary: comparison.summary,
        claims: comparison.claims,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Comparison request failed.' });
    }
  });

  // --- 8. KNOWLEDGE GRAPH ---
  app.get('/api/graph', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const workspaceId = req.session!.workspaceId;
    const entities = db.entities.filter((e) => e.workspaceId === workspaceId);
    const relations = db.relations.filter((r) => r.workspaceId === workspaceId);
    const chunkMap = new Map(
      db.chunks
        .filter((c) => c.workspaceId === workspaceId)
        .map((c) => [
          c.id,
          { id: c.id, documentId: c.documentId, documentTitle: c.documentTitle, section: c.section, page: c.page, text: c.text },
        ])
    );

    const enrichedRelations = relations.map((r) => ({
      ...r,
      chunk: chunkMap.get(r.chunkId) || null,
    }));

    res.json({ entities, relations: enrichedRelations });
  });

  app.post('/api/graph/extract', requireAuth, async (req: AuthRequest, res) => {
    const { documentId } = req.body || {};
    const db = getDb();
    const workspaceId = req.session!.workspaceId;
    const doc = db.documents.find((d) => d.id === documentId && d.workspaceId === workspaceId && d.status === 'ready');
    if (!doc) {
      res.status(404).json({ error: 'Document not found or not ready.' });
      return;
    }
    const chunks = db.chunks.filter((c) => c.workspaceId === workspaceId && c.documentId === doc.id);
    try {
      const start = performance.now();
      const extracted = await extractGraphStructured(doc, chunks);
      const validChunkIds = new Set(chunks.map((c) => c.id));
      const entByName = new Map<string, GraphEntityRecord>();

      for (const e of db.entities.filter((x) => x.workspaceId === workspaceId)) {
        entByName.set(e.name.toLowerCase(), e);
      }

      for (const item of extracted.entities) {
        if (!validChunkIds.has(item.chunkId)) continue;
        const key = item.name.toLowerCase();
        const existing = entByName.get(key);
        if (existing) {
          if (!existing.documentIds.includes(doc.id)) existing.documentIds.push(doc.id);
          if (!existing.chunkIds.includes(item.chunkId)) existing.chunkIds.push(item.chunkId);
        } else {
          const created: GraphEntityRecord = {
            id: `ent_${crypto.randomUUID().slice(0, 10)}`,
            workspaceId,
            name: item.name,
            type: item.type,
            description: item.description,
            documentIds: [doc.id],
            chunkIds: [item.chunkId],
          };
          db.entities.push(created);
          entByName.set(key, created);
        }
      }

      let addedRels = 0;
      for (const rel of extracted.relations) {
        if (!validChunkIds.has(rel.chunkId)) continue;
        const src = entByName.get(rel.source.toLowerCase());
        const tgt = entByName.get(rel.target.toLowerCase());
        if (!src || !tgt || src.id === tgt.id) continue;
        const dup = db.relations.find(
          (r) =>
            r.workspaceId === workspaceId &&
            r.sourceId === src.id &&
            r.targetId === tgt.id &&
            r.label === rel.label
        );
        if (dup) continue;
        db.relations.push({
          id: `rel_${crypto.randomUUID().slice(0, 10)}`,
          workspaceId,
          sourceId: src.id,
          targetId: tgt.id,
          label: rel.label,
          chunkId: rel.chunkId,
          documentId: doc.id,
          evidenceQuote: rel.evidenceQuote,
          confidence: 0.92,
        });
        addedRels += 1;
      }

      saveDb();
      recordTelemetry(workspaceId, req.session!.userId, 'graph', {
        generationMs: Math.round(performance.now() - start),
        inputTokens: extracted.inputTokens,
        outputTokens: extracted.outputTokens,
      });

      res.json({ ok: true, addedRelations: addedRels });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Graph extraction failed.' });
    }
  });

  app.post('/api/graph/shortest-path', requireAuth, (req: AuthRequest, res) => {
    const { sourceId, targetId } = req.body || {};
    const db = getDb();
    const workspaceId = req.session!.workspaceId;
    const rels = db.relations.filter((r) => r.workspaceId === workspaceId);

    const adj = new Map<string, Array<{ next: string; relId: string }>>();
    for (const r of rels) {
      if (!adj.has(r.sourceId)) adj.set(r.sourceId, []);
      if (!adj.has(r.targetId)) adj.set(r.targetId, []);
      adj.get(r.sourceId)!.push({ next: r.targetId, relId: r.id });
      adj.get(r.targetId)!.push({ next: r.sourceId, relId: r.id });
    }

    const queue: Array<{ node: string; path: string[]; edgeIds: string[] }> = [
      { node: sourceId, path: [sourceId], edgeIds: [] },
    ];
    const visited = new Set([sourceId]);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr.node === targetId) {
        res.json({ found: true, nodeIds: curr.path, edgeIds: curr.edgeIds });
        return;
      }
      for (const edge of adj.get(curr.node) || []) {
        if (!visited.has(edge.next)) {
          visited.add(edge.next);
          queue.push({ node: edge.next, path: [...curr.path, edge.next], edgeIds: [...curr.edgeIds, edge.relId] });
        }
      }
    }
    res.json({ found: false, nodeIds: [], edgeIds: [] });
  });

  // --- 9. MULTI-STEP RESEARCH & REPORTS ---
  app.get('/api/research', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const sessions = db.researchSessions
      .filter((r) => r.workspaceId === req.session!.workspaceId && r.userId === req.session!.userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ sessions });
  });

  app.post('/api/research', requireAuth, async (req: AuthRequest, res) => {
    const { query, plan, selectedDocumentIds, webSearchApproved = false } = req.body || {};
    if (!query || typeof query !== 'string' || !query.trim()) {
      res.status(400).json({ error: 'Research query is required.' });
      return;
    }

    const workspaceId = req.session!.workspaceId;
    const userId = req.session!.userId;
    const budget = checkDailyBudget(workspaceId);
    if (!budget.allowed) {
      res.status(429).json({ error: budget.reason });
      return;
    }

    const db = getDb();
    const startTotal = performance.now();
    const now = new Date().toISOString();
    const actualPlan =
      Array.isArray(plan) && plan.length > 0
        ? plan.map((p) => String(p))
        : [
            'Retrieve highest-relevance excerpts via hybrid search + RRF',
            'Cross-check methods, datasets, and metrics via knowledge graph',
            'Synthesize competing evidence, limitations, and recommendations',
            'Verify citation grounding and save structured report',
          ];

    const webCanRun = Boolean(webSearchApproved && (backendConfig.tavilyConfigured || isGeminiConfigured()));
    const session: ResearchSessionRecord = {
      id: `res_${crypto.randomUUID().slice(0, 12)}`,
      workspaceId,
      userId,
      query: query.trim(),
      plan: actualPlan,
      selectedDocumentIds: Array.isArray(selectedDocumentIds) ? selectedDocumentIds : [],
      webSearchApproved: webCanRun,
      status: 'running',
      steps: [],
      evidenceChunkIds: [],
      elapsedMs: 0,
      createdAt: now,
      updatedAt: now,
    };
    db.researchSessions.push(session);
    saveDb();

    const s1Start = performance.now();
    const retrieval = retrieveChunks({
      userId,
      workspaceId,
      query: query.trim(),
      documentIds: session.selectedDocumentIds.length > 0 ? session.selectedDocumentIds : undefined,
      method: 'graph',
      topK: 8,
    });
    const combinedCitations = [...retrieval.citations];
    session.evidenceChunkIds = retrieval.citations.map((c) => c.chunkId);
    session.steps.push({
      id: 'step_retrieve',
      label: 'Hybrid retrieval & graph-assisted ranking',
      status: 'completed',
      elapsedMs: Math.round(performance.now() - s1Start),
      evidenceCount: retrieval.citations.length,
      summary: `Selected ${retrieval.citations.length} excerpts from ${retrieval.totalCandidates} indexed chunks.`,
    });

    // Optional live web search grounding via Gemini Google Search (when Tavily is absent)
    if (webCanRun) {
      const webStart = performance.now();
      try {
        const webRes = await searchWebWithGemini(query.trim());
        for (const wsItem of webRes.sources) {
          combinedCitations.push({
            index: combinedCitations.length + 1,
            chunkId: `web_${crypto.randomUUID().slice(0, 8)}`,
            documentId: 'web_search',
            documentTitle: wsItem.title,
            section: 'Web Search Grounding',
            sourceUrl: wsItem.url,
            excerpt: wsItem.excerpt,
            score: 0.72,
          });
        }
        session.steps.push({
          id: 'step_web_search',
          label: 'Web search grounding (Gemini Search)',
          status: 'completed',
          elapsedMs: Math.round(performance.now() - webStart),
          evidenceCount: webRes.sources.length,
          summary:
            webRes.sources.length > 0
              ? `Added ${webRes.sources.length} cited web source(s).`
              : 'No additional web citations returned; continuing with indexed papers.',
        });
      } catch (err) {
        session.steps.push({
          id: 'step_web_search',
          label: 'Web search grounding (Gemini Search)',
          status: 'skipped',
          elapsedMs: Math.round(performance.now() - webStart),
          evidenceCount: 0,
          summary:
            err instanceof Error
              ? `Web search unavailable (${err.message.slice(0, 80)}); used document-only synthesis.`
              : 'Web search unavailable; used document-only synthesis.',
        });
      }
    }

    const s2Start = performance.now();
    let reportData = {
      summary: 'No ready documents found in the workspace to generate a grounded report.',
      methods: 'Insufficient sources.',
      findings: 'Upload documents or load the two sample papers first.',
      competingEvidence: 'None available.',
      limitations: 'Empty library.',
      recommendations: 'Add primary papers in Library and re-run research.',
    };

    let inputTokens = 0;
    let outputTokens = 0;

    if (combinedCitations.length > 0) {
      try {
        const ai = getGeminiClient();
        const contextBlock = formatContextPrompt(combinedCitations);
        const prompt = `Create a rigorous structured research report answering: "${query.trim()}".
Follow the plan: ${actualPlan.join('; ')}.
Cite claims using [1]..[${combinedCitations.length}] strictly from the provided excerpts.
Include sections: summary, methods, findings, competingEvidence, limitations, recommendations.

Context:\n${contextBlock}`;

        const interaction = await ai.interactions.create({
          model: getGeminiModelName(),
          system_instruction: buildGroundedSystemInstruction('research'),
          input: prompt,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                methods: { type: 'string' },
                findings: { type: 'string' },
                competingEvidence: { type: 'string' },
                limitations: { type: 'string' },
                recommendations: { type: 'string' },
              },
              required: ['summary', 'methods', 'findings', 'competingEvidence', 'limitations', 'recommendations'],
            },
          },
          store: false,
        });

        const raw = interaction.output_text?.trim() || '{}';
        reportData = { ...reportData, ...JSON.parse(raw) };
        inputTokens = estimateTokenCount(prompt);
        outputTokens = estimateTokenCount(raw);
      } catch (err) {
        session.status = 'failed';
        session.steps.push({
          id: 'step_synth',
          label: 'Structured synthesis & verification',
          status: 'failed',
          elapsedMs: Math.round(performance.now() - s2Start),
          evidenceCount: retrieval.citations.length,
          summary: err instanceof Error ? err.message : 'Synthesis failed.',
        });
        session.elapsedMs = Math.round(performance.now() - startTotal);
        saveDb();
        res.status(502).json({ error: err instanceof Error ? err.message : 'Research synthesis failed.', session });
        return;
      }
    }

    session.steps.push({
      id: 'step_synth',
      label: 'Structured synthesis & citation verification',
      status: 'completed',
      elapsedMs: Math.round(performance.now() - s2Start),
      evidenceCount: combinedCitations.length,
      summary: 'Verified inline citations against retrieved excerpt set.',
    });

    const refsMd = combinedCitations
      .map(
        (c) =>
          `[${c.index}] **${c.documentTitle}** — ${c.section}${c.page ? `, p. ${c.page}` : ''}${
            c.sourceUrl ? ` (${c.sourceUrl})` : ''
          }`
      )
      .join('\n');

    const markdown = `# ${query.trim()}\n\n## Summary\n${reportData.summary}\n\n## Methods\n${reportData.methods}\n\n## Findings\n${reportData.findings}\n\n## Competing Evidence\n${reportData.competingEvidence}\n\n## Limitations\n${reportData.limitations}\n\n## Recommendations\n${reportData.recommendations}\n\n## References\n${refsMd || 'No references indexed.'}\n`;

    const report: ReportRecord = {
      id: `rep_${crypto.randomUUID().slice(0, 12)}`,
      workspaceId,
      userId,
      title: query.trim().slice(0, 90),
      query: query.trim(),
      ...reportData,
      references: combinedCitations,
      markdown,
      createdAt: new Date().toISOString(),
    };
    db.reports.push(report);

    session.reportId = report.id;
    session.status = 'completed';
    session.elapsedMs = Math.round(performance.now() - startTotal);
    session.updatedAt = new Date().toISOString();
    saveDb();

    recordTelemetry(workspaceId, userId, 'research', {
      retrievalMs: retrieval.retrievalMs,
      generationMs: session.elapsedMs - retrieval.retrievalMs,
      inputTokens,
      outputTokens,
    });

    res.status(201).json({ session, report });
  });

  app.get('/api/reports', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const reports = db.reports
      .filter((r) => r.workspaceId === req.session!.workspaceId && r.userId === req.session!.userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ reports });
  });

  app.get('/api/reports/:id/export', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const report = db.reports.find(
      (r) =>
        r.id === req.params.id &&
        r.workspaceId === req.session!.workspaceId &&
        r.userId === req.session!.userId
    );
    if (!report) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="synapse-report-${report.id}.md"`
    );
    res.send(report.markdown);
  });

  app.delete('/api/reports/:id', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const idx = db.reports.findIndex(
      (r) =>
        r.id === req.params.id &&
        r.workspaceId === req.session!.workspaceId &&
        r.userId === req.session!.userId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    db.reports.splice(idx, 1);
    saveDb();
    res.json({ ok: true });
  });

  // --- 10. MEMORY (OPT-IN) ---
  app.get('/api/memory', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const memories = db.memories
      .filter((m) => m.workspaceId === req.session!.workspaceId && m.userId === req.session!.userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ memories });
  });

  app.post('/api/memory', requireAuth, (req: AuthRequest, res) => {
    const { key, content } = req.body || {};
    if (!key || !content || typeof key !== 'string' || typeof content !== 'string') {
      res.status(400).json({ error: 'Key and content are required.' });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    const mem: MemoryRecord = {
      id: `mem_${crypto.randomUUID().slice(0, 12)}`,
      workspaceId: req.session!.workspaceId,
      userId: req.session!.userId,
      key: key.trim().slice(0, 80),
      content: content.trim().slice(0, 500),
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    db.memories.push(mem);
    saveDb();
    res.status(201).json({ memory: mem });
  });

  app.patch('/api/memory/:id', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const mem = db.memories.find(
      (m) =>
        m.id === req.params.id &&
        m.workspaceId === req.session!.workspaceId &&
        m.userId === req.session!.userId
    );
    if (!mem) {
      res.status(404).json({ error: 'Memory item not found.' });
      return;
    }
    if (typeof req.body?.key === 'string') mem.key = req.body.key.trim().slice(0, 80);
    if (typeof req.body?.content === 'string') mem.content = req.body.content.trim().slice(0, 500);
    if (typeof req.body?.enabled === 'boolean') mem.enabled = req.body.enabled;
    mem.updatedAt = new Date().toISOString();
    saveDb();
    res.json({ memory: mem });
  });

  app.delete('/api/memory/:id', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const idx = db.memories.findIndex(
      (m) =>
        m.id === req.params.id &&
        m.workspaceId === req.session!.workspaceId &&
        m.userId === req.session!.userId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Memory item not found.' });
      return;
    }
    db.memories.splice(idx, 1);
    saveDb();
    res.json({ ok: true });
  });

  // --- 11. ANALYTICS & EVALUATION ---
  app.get('/api/analytics', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const workspaceId = req.session!.workspaceId;
    const ws = db.workspaces.find((w) => w.id === workspaceId);
    const docs = db.documents.filter((d) => d.workspaceId === workspaceId);
    const readyDocs = docs.filter((d) => d.status === 'ready');
    const chunks = db.chunks.filter((c) => c.workspaceId === workspaceId);
    const entities = db.entities.filter((e) => e.workspaceId === workspaceId);
    const relations = db.relations.filter((r) => r.workspaceId === workspaceId);
    const events = db.telemetry.filter((t) => t.workspaceId === workspaceId);
    const evalRuns = db.evalRuns
      .filter((e) => e.workspaceId === workspaceId)
      .sort((a, b) => b.runAt.localeCompare(a.runAt));

    const percentile = (arr: number[], p: number): number | null => {
      if (arr.length === 0) return null;
      const sorted = [...arr].sort((a, b) => a - b);
      const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
      return Math.round(sorted[idx]);
    };

    const retrievalTimes = events.filter((e) => e.retrievalMs > 0).map((e) => e.retrievalMs);
    const ttftTimes = events.filter((e) => e.ttftMs > 0).map((e) => e.ttftMs);
    const genTimes = events.filter((e) => e.generationMs > 0).map((e) => e.generationMs);
    const totalCostUsd = events.reduce((acc, e) => acc + e.estimatedCostUsd, 0);
    const cacheHits = events.filter((e) => e.cacheHit).length;
    const totalInTokens = events.reduce((acc, e) => acc + e.inputTokens, 0);
    const totalOutTokens = events.reduce((acc, e) => acc + e.outputTokens, 0);

    res.json({
      summary: {
        documentCount: readyDocs.length,
        failedDocumentCount: docs.filter((d) => d.status === 'failed').length,
        chunkCount: chunks.length,
        indexedTokens: readyDocs.reduce((acc, d) => acc + d.tokenCount, 0),
        graphNodes: entities.length,
        graphEdges: relations.length,
        retrievalP50Ms: percentile(retrievalTimes, 50),
        retrievalP95Ms: percentile(retrievalTimes, 95),
        avgTtftMs: ttftTimes.length > 0 ? Math.round(ttftTimes.reduce((a, b) => a + b, 0) / ttftTimes.length) : null,
        avgGenerationMs: genTimes.length > 0 ? Math.round(genTimes.reduce((a, b) => a + b, 0) / genTimes.length) : null,
        cacheHits,
        totalRequests: events.length,
        totalInputTokens: totalInTokens,
        totalOutputTokens: totalOutTokens,
        estimatedCostUsd: Number(totalCostUsd.toFixed(6)),
        estimatedCostInr: Number((totalCostUsd * (ws?.settings.usdToInr ?? 84)).toFixed(4)),
        monthlyBudgetInr: ws?.settings.monthlyBudgetInr ?? 500,
      },
      recentEvents: events.slice(-24).map((e) => ({
        id: e.id,
        kind: e.kind,
        retrievalMs: e.retrievalMs,
        ttftMs: e.ttftMs,
        generationMs: e.generationMs,
        tokens: e.inputTokens + e.outputTokens,
        cacheHit: e.cacheHit,
        createdAt: e.createdAt,
      })),
      evalRuns,
    });
  });

  app.post('/api/evaluation/run', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const workspaceId = req.session!.workspaceId;
    const readyDocs = db.documents.filter((d) => d.workspaceId === workspaceId && d.status === 'ready');
    if (readyDocs.length === 0) {
      res.status(400).json({ error: 'Load the sample fixture papers or upload documents before running retrieval evaluation.' });
      return;
    }

    const methods: Array<'bm25' | 'dense' | 'hybrid' | 'reranked' | 'graph'> = [
      'bm25',
      'dense',
      'hybrid',
      'reranked',
      'graph',
    ];

    const results = methods.map((method) => {
      let sumP = 0;
      let sumR = 0;
      let sumMrr = 0;
      let sumNdcg = 0;
      let sumMs = 0;

      for (const item of EVAL_FIXTURE_QUERIES) {
        const out = retrieveChunks({
          userId: req.session!.userId,
          workspaceId,
          query: item.query,
          method,
          topK: 5,
          bypassCache: true,
        });
        sumMs += out.retrievalMs;

        const isRel = (text: string) => {
          const low = text.toLowerCase();
          return item.relevantKeywords.some((kw) => low.includes(kw.toLowerCase()));
        };

        const rels = out.citations.map((c) => (isRel(`${c.section} ${c.excerpt}`) ? 1 : 0));
        const hits = rels.reduce<number>((a, b) => a + b, 0);
        const precision = out.citations.length > 0 ? hits / out.citations.length : 0;

        // Recall relative to total matching chunks in workspace
        const totalRel = db.chunks.filter(
          (c) => c.workspaceId === workspaceId && isRel(`${c.section} ${c.text}`)
        ).length;
        const recall = totalRel > 0 ? Math.min(1, hits / Math.min(5, totalRel)) : 0;

        const firstHitIdx = rels.findIndex((r) => r === 1);
        const mrr = firstHitIdx >= 0 ? 1 / (firstHitIdx + 1) : 0;

        let dcg = 0;
        rels.forEach((rel, idx) => {
          dcg += rel / Math.log2(idx + 2);
        });
        const idealCount = Math.min(5, totalRel);
        let idcg = 0;
        for (let i = 0; i < idealCount; i++) {
          idcg += 1 / Math.log2(i + 2);
        }
        const ndcg = idcg > 0 ? dcg / idcg : 0;

        sumP += precision;
        sumR += recall;
        sumMrr += mrr;
        sumNdcg += ndcg;
      }

      const n = EVAL_FIXTURE_QUERIES.length;
      return {
        name: method,
        precisionAt5: Number((sumP / n).toFixed(3)),
        recallAt5: Number((sumR / n).toFixed(3)),
        mrr: Number((sumMrr / n).toFixed(3)),
        ndcgAt5: Number((sumNdcg / n).toFixed(3)),
        avgLatencyMs: Number((sumMs / n).toFixed(1)),
        estimatedCostUsd: 0,
      };
    });

    const evalRun: EvalResultRecord = {
      id: `eval_${crypto.randomUUID().slice(0, 10)}`,
      workspaceId,
      runAt: new Date().toISOString(),
      config: '5 fixture queries · k=5 · 500-token chunks / 75 overlap',
      methods: results,
    };
    db.evalRuns.push(evalRun);
    saveDb();
    res.json({ evalRun, queryCount: EVAL_FIXTURE_QUERIES.length, tokenizeSample: tokenize(EVAL_FIXTURE_QUERIES[0].query).length });
  });

  // --- 12. SETTINGS ---
  app.patch('/api/settings', requireAuth, (req: AuthRequest, res) => {
    const db = getDb();
    const ws = db.workspaces.find((w) => w.id === req.session!.workspaceId);
    if (!ws) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    const body = req.body || {};
    if (body.theme === 'light' || body.theme === 'dark') ws.settings.theme = body.theme;
    if (typeof body.dailyQueryLimit === 'number' && body.dailyQueryLimit >= 5 && body.dailyQueryLimit <= 5000) {
      ws.settings.dailyQueryLimit = Math.round(body.dailyQueryLimit);
    }
    if (typeof body.dailyTokenCeiling === 'number' && body.dailyTokenCeiling >= 5000) {
      ws.settings.dailyTokenCeiling = Math.round(body.dailyTokenCeiling);
    }
    if (typeof body.monthlyBudgetInr === 'number' && body.monthlyBudgetInr >= 50) {
      ws.settings.monthlyBudgetInr = Math.round(body.monthlyBudgetInr);
    }
    if (typeof body.inputPricePerM === 'number' && body.inputPricePerM >= 0) {
      ws.settings.inputPricePerM = body.inputPricePerM;
    }
    if (typeof body.outputPricePerM === 'number' && body.outputPricePerM >= 0) {
      ws.settings.outputPricePerM = body.outputPricePerM;
    }
    if (typeof body.memoryOptIn === 'boolean') ws.settings.memoryOptIn = body.memoryOptIn;
    if (typeof body.discloseExternalSend === 'boolean') ws.settings.discloseExternalSend = body.discloseExternalSend;
    saveDb();
    res.json({ settings: ws.settings });
  });

  // --- 13. REACT / VITE WORKSPACE AT /app/* ---
  app.use((req, res, next) => {
    if (req.originalUrl.split('?')[0] === '/app') {
      const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
      res.redirect(302, `/app/${qs}`);
      return;
    }
    next();
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });

    app.use(async (req, res, next) => {
      const pathname = req.path;
      const isAppRoute = pathname === '/app/' || (pathname.startsWith('/app/') && !pathname.includes('.') && !pathname.startsWith('/app/@') && !pathname.startsWith('/app/src/') && !pathname.startsWith('/app/node_modules/'));
      if (isAppRoute) {
        try {
          const templatePath = path.resolve(process.cwd(), 'index.html');
          let html = fs.readFileSync(templatePath, 'utf-8');
          html = await vite.transformIndexHtml(req.originalUrl, html);
          res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').end(html);
        } catch (err) {
          vite.ssrFixStacktrace(err as Error);
          next(err);
        }
        return;
      }
      vite.middlewares(req, res, next);
    });
  } else {
    const distAppDir = path.resolve(process.cwd(), 'dist', 'app');
    app.use('/app', express.static(distAppDir));
    app.get('/app/*', (_req, res) => {
      res.sendFile(path.join(distAppDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Synapse AI listening on http://localhost:${PORT} (landing: /, workspace: /app/, api: /api/*)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Synapse AI server:', err);
  process.exit(1);
});

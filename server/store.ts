import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backendConfig } from './config.ts';
import type { DatabaseSchema, UserRecord, WorkspaceRecord, WorkspaceSettings } from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const SQLITE_PATH = path.join(DATA_DIR, 'synapse.sqlite');
const LEGACY_JSON_PATH = path.join(DATA_DIR, 'synapse_store.json');

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length > 0
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const DEFAULT_SETTINGS: WorkspaceSettings = {
  theme: 'light',
  dailyQueryLimit: backendConfig.dailyQueryLimit,
  dailyTokenCeiling: backendConfig.dailyTokenCeiling,
  monthlyBudgetInr: backendConfig.monthlyBudgetInr,
  inputPricePerM: backendConfig.geminiInputPricePerM,
  outputPricePerM: backendConfig.geminiOutputPricePerM,
  usdToInr: backendConfig.usdToInr,
  memoryOptIn: false,
  discloseExternalSend: true,
};

function createEmptyDb(): DatabaseSchema {
  return {
    users: [],
    workspaces: [],
    documents: [],
    chunks: [],
    conversations: [],
    messages: [],
    entities: [],
    relations: [],
    memories: [],
    researchSessions: [],
    reports: [],
    telemetry: [],
    evalRuns: [],
  };
}

let sqliteDb: DatabaseSync | null = null;
let cachedDb: DatabaseSchema | null = null;

function ensureSqlite(): DatabaseSync {
  if (sqliteDb) return sqliteDb;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const db = new DatabaseSync(SQLITE_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      workspace_id TEXT NOT NULL,
      is_guest INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_workspace ON users(workspace_id);

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      status TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_documents_ws ON documents(workspace_id);

    CREATE TABLE IF NOT EXISTS chunks (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      document_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chunks_ws_doc ON chunks(workspace_id, document_id);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conv_ws_user ON conversations(workspace_id, user_id);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id);

    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_entities_ws ON entities(workspace_id);

    CREATE TABLE IF NOT EXISTS relations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      document_id TEXT NOT NULL,
      chunk_id TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_relations_ws ON relations(workspace_id);

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memories_ws_user ON memories(workspace_id, user_id);

    CREATE TABLE IF NOT EXISTS research_sessions (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_research_ws_user ON research_sessions(workspace_id, user_id);

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reports_ws_user ON reports(workspace_id, user_id);

    CREATE TABLE IF NOT EXISTS telemetry (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_ws ON telemetry(workspace_id);

    CREATE TABLE IF NOT EXISTS eval_runs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      run_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_eval_ws ON eval_runs(workspace_id);
  `);

  sqliteDb = db;
  return db;
}

function loadTable<T>(db: DatabaseSync, table: string): T[] {
  const rows = db.prepare(`SELECT payload_json FROM ${table}`).all() as Array<{ payload_json: string }>;
  const items: T[] = [];
  for (const row of rows) {
    try {
      items.push(JSON.parse(row.payload_json) as T);
    } catch {
      // Skip corrupted row rather than crashing startup
    }
  }
  return items;
}

function writeSnapshotToSqlite(db: DatabaseSync, data: DatabaseSchema): void {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const tables = [
      'users',
      'workspaces',
      'documents',
      'chunks',
      'conversations',
      'messages',
      'entities',
      'relations',
      'memories',
      'research_sessions',
      'reports',
      'telemetry',
      'eval_runs',
    ];
    for (const table of tables) {
      db.exec(`DELETE FROM ${table}`);
    }

    const insUser = db.prepare(
      'INSERT INTO users (id, email, workspace_id, is_guest, created_at, payload_json) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const u of data.users) {
      insUser.run(u.id, u.email, u.workspaceId, u.isGuest ? 1 : 0, u.createdAt, JSON.stringify(u));
    }

    const insWs = db.prepare(
      'INSERT INTO workspaces (id, owner_id, created_at, payload_json) VALUES (?, ?, ?, ?)'
    );
    for (const w of data.workspaces) {
      insWs.run(w.id, w.ownerId, w.createdAt, JSON.stringify(w));
    }

    const insDoc = db.prepare(
      'INSERT INTO documents (id, workspace_id, status, content_hash, created_at, payload_json) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const d of data.documents) {
      insDoc.run(d.id, d.workspaceId, d.status, d.contentHash, d.createdAt, JSON.stringify(d));
    }

    const insChunk = db.prepare(
      'INSERT INTO chunks (id, workspace_id, document_id, chunk_index, payload_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const c of data.chunks) {
      insChunk.run(c.id, c.workspaceId, c.documentId, c.chunkIndex, JSON.stringify(c));
    }

    const insConv = db.prepare(
      'INSERT INTO conversations (id, workspace_id, user_id, updated_at, payload_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const c of data.conversations) {
      insConv.run(c.id, c.workspaceId, c.userId, c.updatedAt, JSON.stringify(c));
    }

    const insMsg = db.prepare(
      'INSERT INTO messages (id, conversation_id, created_at, payload_json) VALUES (?, ?, ?, ?)'
    );
    for (const m of data.messages) {
      insMsg.run(m.id, m.conversationId, m.createdAt, JSON.stringify(m));
    }

    const insEnt = db.prepare(
      'INSERT INTO entities (id, workspace_id, name, payload_json) VALUES (?, ?, ?, ?)'
    );
    for (const e of data.entities) {
      insEnt.run(e.id, e.workspaceId, e.name, JSON.stringify(e));
    }

    const insRel = db.prepare(
      'INSERT INTO relations (id, workspace_id, document_id, chunk_id, payload_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const r of data.relations) {
      insRel.run(r.id, r.workspaceId, r.documentId, r.chunkId, JSON.stringify(r));
    }

    const insMem = db.prepare(
      'INSERT INTO memories (id, workspace_id, user_id, updated_at, payload_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const m of data.memories) {
      insMem.run(m.id, m.workspaceId, m.userId, m.updatedAt, JSON.stringify(m));
    }

    const insRes = db.prepare(
      'INSERT INTO research_sessions (id, workspace_id, user_id, created_at, payload_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const s of data.researchSessions) {
      insRes.run(s.id, s.workspaceId, s.userId, s.createdAt, JSON.stringify(s));
    }

    const insRep = db.prepare(
      'INSERT INTO reports (id, workspace_id, user_id, created_at, payload_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const r of data.reports) {
      insRep.run(r.id, r.workspaceId, r.userId, r.createdAt, JSON.stringify(r));
    }

    const insTel = db.prepare(
      'INSERT INTO telemetry (id, workspace_id, user_id, created_at, payload_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const t of data.telemetry) {
      insTel.run(t.id, t.workspaceId, t.userId, t.createdAt, JSON.stringify(t));
    }

    const insEval = db.prepare(
      'INSERT INTO eval_runs (id, workspace_id, run_at, payload_json) VALUES (?, ?, ?, ?)'
    );
    for (const e of data.evalRuns) {
      insEval.run(e.id, e.workspaceId, e.runAt, JSON.stringify(e));
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function getStorageBackend(): 'sqlite' {
  ensureSqlite();
  return 'sqlite';
}

export function getSqlitePath(): string {
  return SQLITE_PATH;
}

export function getDb(): DatabaseSchema {
  if (cachedDb) return cachedDb;

  const db = ensureSqlite();
  const userCountRow = db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number } | undefined;
  const docCountRow = db.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number } | undefined;
  const hasRows = (userCountRow?.c ?? 0) > 0 || (docCountRow?.c ?? 0) > 0;

  // One-time automatic migration from legacy JSON store if SQLite is empty
  if (!hasRows && fs.existsSync(LEGACY_JSON_PATH)) {
    try {
      const raw = fs.readFileSync(LEGACY_JSON_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      const migrated = { ...createEmptyDb(), ...parsed };
      writeSnapshotToSqlite(db, migrated);
      cachedDb = migrated;
      return cachedDb;
    } catch {
      // Proceed with clean SQLite database
    }
  }

  cachedDb = {
    users: loadTable(db, 'users'),
    workspaces: loadTable(db, 'workspaces'),
    documents: loadTable(db, 'documents'),
    chunks: loadTable(db, 'chunks'),
    conversations: loadTable(db, 'conversations'),
    messages: loadTable(db, 'messages'),
    entities: loadTable(db, 'entities'),
    relations: loadTable(db, 'relations'),
    memories: loadTable(db, 'memories'),
    researchSessions: loadTable(db, 'research_sessions'),
    reports: loadTable(db, 'reports'),
    telemetry: loadTable(db, 'telemetry'),
    evalRuns: loadTable(db, 'eval_runs'),
  };
  return cachedDb;
}

export function saveDb(): void {
  if (!cachedDb) return;
  try {
    const db = ensureSqlite();
    writeSnapshotToSqlite(db, cachedDb);
  } catch (err) {
    console.error('Failed to persist SQLite store:', err);
  }
}

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash, salt: actualSalt };
}

export function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export interface SessionPayload {
  userId: string;
  workspaceId: string;
  email: string;
  name: string;
  isGuest?: boolean;
  exp: number;
}

export function signSessionToken(user: UserRecord): string {
  const payload: SessionPayload = {
    userId: user.id,
    workspaceId: user.workspaceId,
    email: user.email,
    name: user.name,
    isGuest: Boolean(user.isGuest),
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as SessionPayload;
    if (!payload.userId || !payload.workspaceId || payload.exp < Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function createUserAndWorkspace(email: string, name: string, password: string): {
  user: UserRecord;
  workspace: WorkspaceRecord;
} {
  const db = getDb();
  const normalizedEmail = email.trim().toLowerCase();
  const existing = db.users.find((u) => u.email === normalizedEmail);
  if (existing) {
    throw new Error('An account with this email already exists.');
  }

  const now = new Date().toISOString();
  const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
  const workspaceId = `ws_${crypto.randomUUID().slice(0, 12)}`;
  const { hash, salt } = hashPassword(password);

  const user: UserRecord = {
    id: userId,
    email: normalizedEmail,
    name: name.trim(),
    passwordHash: hash,
    passwordSalt: salt,
    workspaceId,
    isGuest: false,
    createdAt: now,
  };

  const workspace: WorkspaceRecord = {
    id: workspaceId,
    name: `${name.trim().split(' ')[0]}'s Research Workspace`,
    ownerId: userId,
    sourceVersion: 1,
    settings: { ...DEFAULT_SETTINGS },
    createdAt: now,
  };

  db.users.push(user);
  db.workspaces.push(workspace);
  saveDb();
  return { user, workspace };
}

export function createGuestUserAndWorkspace(): {
  user: UserRecord;
  workspace: WorkspaceRecord;
} {
  const db = getDb();
  const now = new Date().toISOString();
  const tokenPart = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const userId = `usr_guest_${tokenPart}`;
  const workspaceId = `ws_guest_${tokenPart}`;

  // Guest accounts have empty password credentials so password login can never access them.
  const user: UserRecord = {
    id: userId,
    email: `guest-${tokenPart}@local.synapse`,
    name: 'Guest Researcher',
    passwordHash: '',
    passwordSalt: '',
    workspaceId,
    isGuest: true,
    createdAt: now,
  };

  const workspace: WorkspaceRecord = {
    id: workspaceId,
    name: 'Private Guest Workspace',
    ownerId: userId,
    sourceVersion: 1,
    settings: { ...DEFAULT_SETTINGS },
    createdAt: now,
  };

  db.users.push(user);
  db.workspaces.push(workspace);
  saveDb();
  return { user, workspace };
}

export function deleteGuestWorkspaceData(workspaceId: string, userId: string): void {
  const db = getDb();
  const convIds = new Set(
    db.conversations
      .filter((c) => c.workspaceId === workspaceId && c.userId === userId)
      .map((c) => c.id)
  );
  db.messages = db.messages.filter((m) => !convIds.has(m.conversationId));
  db.conversations = db.conversations.filter((c) => !(c.workspaceId === workspaceId && c.userId === userId));
  db.documents = db.documents.filter((d) => d.workspaceId !== workspaceId);
  db.chunks = db.chunks.filter((c) => c.workspaceId !== workspaceId);
  db.entities = db.entities.filter((e) => e.workspaceId !== workspaceId);
  db.relations = db.relations.filter((r) => r.workspaceId !== workspaceId);
  db.memories = db.memories.filter((m) => m.workspaceId !== workspaceId);
  db.researchSessions = db.researchSessions.filter((s) => s.workspaceId !== workspaceId);
  db.reports = db.reports.filter((r) => r.workspaceId !== workspaceId);
  db.telemetry = db.telemetry.filter((t) => t.workspaceId !== workspaceId);
  db.evalRuns = db.evalRuns.filter((e) => e.workspaceId !== workspaceId);
  db.workspaces = db.workspaces.filter((w) => w.id !== workspaceId);
  db.users = db.users.filter((u) => !(u.id === userId && u.isGuest));
  saveDb();
}

export function sanitizeNextPath(raw: string | undefined | null): string {
  const ALLOWLIST = new Set([
    '/',
    '/?mode=search',
    '/?mode=research',
    '/library',
    '/compare',
    '/graph',
    '/research',
    '/reports',
    '/history',
    '/analytics',
    '/memory',
    '/settings',
  ]);
  if (!raw || typeof raw !== 'string') return '/';
  const cleaned = raw.trim();
  if (ALLOWLIST.has(cleaned)) return cleaned;
  return '/';
}

export function bumpWorkspaceVersion(workspaceId: string): void {
  const db = getDb();
  const ws = db.workspaces.find((w) => w.id === workspaceId);
  if (ws) {
    ws.sourceVersion += 1;
    saveDb();
  }
}

export function estimateCostUsd(
  workspace: WorkspaceRecord | undefined,
  inputTokens: number,
  outputTokens: number
): number {
  const inRate = workspace?.settings.inputPricePerM ?? DEFAULT_SETTINGS.inputPricePerM;
  const outRate = workspace?.settings.outputPricePerM ?? DEFAULT_SETTINGS.outputPricePerM;
  return (inputTokens / 1_000_000) * inRate + (outputTokens / 1_000_000) * outRate;
}

export { DEFAULT_SETTINGS };

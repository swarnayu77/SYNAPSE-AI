import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { backendConfig } from './config.ts';
import type { DatabaseSchema, UserRecord, WorkspaceRecord, WorkspaceSettings } from './types.ts';

let DATA_DIR = path.resolve(process.cwd(), '.data');
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const testFile = path.join(DATA_DIR, '.write_test');
  fs.writeFileSync(testFile, 'ok');
  fs.unlinkSync(testFile);
} catch {
  DATA_DIR = path.resolve('/tmp', 'synapse_data');
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

const STORE_FILE_PATH = path.join(DATA_DIR, 'synapse_store.json');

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

let cachedDb: DatabaseSchema | null = null;

export function getStorageBackend(): 'json' {
  return 'json';
}

export function getSqlitePath(): string {
  return STORE_FILE_PATH;
}

export function getDb(): DatabaseSchema {
  if (cachedDb) return cachedDb;

  if (fs.existsSync(STORE_FILE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      cachedDb = { ...createEmptyDb(), ...parsed };
      return cachedDb;
    } catch {
      // fallback
    }
  }

  cachedDb = createEmptyDb();
  saveDb();
  return cachedDb;
}

export function saveDb(): void {
  if (!cachedDb) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempPath = `${STORE_FILE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(cachedDb, null, 2), 'utf-8');
    fs.renameSync(tempPath, STORE_FILE_PATH);
  } catch (err) {
    console.error('Failed to save store JSON:', err);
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

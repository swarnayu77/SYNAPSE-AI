/**
 * Synapse AI — Browser-side IndexedDB Persistence Layer
 * Keys every record by workspaceId so guest and account workspaces stay strictly isolated.
 * Used as an instant local cache & draft store alongside the backend SQLite database.
 */

const DB_NAME = 'synapse_ai_local_v1';
const DB_VERSION = 1;

const STORES = ['documents', 'conversations', 'messages', 'reports', 'drafts'] as const;
type StoreName = (typeof STORES)[number];

interface ScopedRecord<T> {
  key: string;
  workspaceId: string;
  entityId: string;
  data: T;
  updatedAt: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const storeName of STORES) {
          if (!db.objectStoreNames.contains(storeName)) {
            const store = db.createObjectStore(storeName, { keyPath: 'key' });
            store.createIndex('workspaceId', 'workspaceId', { unique: false });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function putScoped<T>(
  storeName: StoreName,
  workspaceId: string,
  entityId: string,
  data: T
): Promise<void> {
  if (!workspaceId) return;
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const record: ScopedRecord<T> = {
        key: `${workspaceId}::${entityId}`,
        workspaceId,
        entityId,
        data,
        updatedAt: new Date().toISOString(),
      };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function getScoped<T>(
  storeName: StoreName,
  workspaceId: string,
  entityId: string
): Promise<T | null> {
  if (!workspaceId) return null;
  const db = await openDb();
  if (!db) return null;

  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(`${workspaceId}::${entityId}`);
      req.onsuccess = () => {
        const rec = req.result as ScopedRecord<T> | undefined;
        resolve(rec ? rec.data : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function listScoped<T>(storeName: StoreName, workspaceId: string): Promise<T[]> {
  if (!workspaceId) return [];
  const db = await openDb();
  if (!db) return [];

  return new Promise<T[]>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const idx = store.index('workspaceId');
      const req = idx.getAll(workspaceId);
      req.onsuccess = () => {
        const recs = (req.result || []) as Array<ScopedRecord<T>>;
        resolve(recs.map((r) => r.data));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function saveWorkspaceDraft(workspaceId: string, scope: string, value: string): Promise<void> {
  await putScoped('drafts', workspaceId, scope, value);
}

export async function loadWorkspaceDraft(workspaceId: string, scope: string): Promise<string> {
  return (await getScoped<string>('drafts', workspaceId, scope)) || '';
}

export async function cacheWorkspaceList<T extends { id: string }>(
  storeName: Exclude<StoreName, 'drafts' | 'messages'>,
  workspaceId: string,
  items: T[]
): Promise<void> {
  if (!workspaceId) return;
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const idx = store.index('workspaceId');
      const keyReq = idx.getAllKeys(workspaceId);
      keyReq.onsuccess = () => {
        for (const k of keyReq.result || []) {
          store.delete(k);
        }
        const now = new Date().toISOString();
        for (const item of items) {
          const rec: ScopedRecord<T> = {
            key: `${workspaceId}::${item.id}`,
            workspaceId,
            entityId: item.id,
            data: item,
            updatedAt: now,
          };
          store.put(rec);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readWorkspaceList<T>(
  storeName: Exclude<StoreName, 'drafts' | 'messages'>,
  workspaceId: string
): Promise<T[]> {
  return listScoped<T>(storeName, workspaceId);
}

export async function cacheConversationMessages<T>(
  workspaceId: string,
  conversationId: string,
  messages: T[]
): Promise<void> {
  await putScoped('messages', workspaceId, conversationId, messages);
}

export async function readConversationMessages<T>(
  workspaceId: string,
  conversationId: string
): Promise<T[] | null> {
  return getScoped<T[]>('messages', workspaceId, conversationId);
}

export async function clearWorkspaceIndexedDb(workspaceId: string): Promise<void> {
  if (!workspaceId) return;
  const db = await openDb();
  if (!db) return;

  for (const storeName of STORES) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const idx = store.index('workspaceId');
        const req = idx.getAllKeys(workspaceId);
        req.onsuccess = () => {
          for (const key of req.result || []) {
            store.delete(key);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

export function isIndexedDbAvailable(): boolean {
  return typeof window !== 'undefined' && 'indexedDB' in window;
}

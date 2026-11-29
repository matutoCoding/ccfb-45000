// IndexedDB 封装：手写轻量 ORM，无外部依赖

const DB_NAME = 'inkfit-studio';
const DB_VERSION = 1;

export const STORES = {
  clients: 'clients',
  bodies: 'bodies',
  artworks: 'artworks',
  fits: 'fits',
  sessions: 'sessions',
  stencils: 'stencils',
  coverups: 'coverups',
} as const;

export type StoreName = (typeof STORES)[keyof typeof STORES];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath: 'id' });
          if (name !== 'stencils' && name !== 'sessions' && name !== 'fits') {
            store.createIndex('clientId', 'clientId', { unique: false });
          } else {
            store.createIndex('clientId', 'clientId', { unique: false });
          }
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        const req = fn(s);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function put<T extends { id: string }>(store: StoreName, value: T): Promise<T> {
  await tx(store, 'readwrite', (s) => s.put(value));
  return value;
}

export async function putMany<T extends { id: string }>(store: StoreName, values: T[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const v of values) s.put(v);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function get<T>(store: StoreName, id: string): Promise<T | undefined> {
  return tx<T | undefined>(store, 'readonly', (s) => s.get(id));
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll());
}

export async function getAllByClient<T>(store: StoreName, clientId: string): Promise<T[]> {
  const db = await openDb();
  return new Promise<T[]>((resolve, reject) => {
    const t = db.transaction(store, 'readonly');
    const s = t.objectStore(store);
    const idx = s.index('clientId');
    const req = idx.getAll(clientId);
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

export async function del(store: StoreName, id: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(id));
}

export async function clearStore(store: StoreName): Promise<void> {
  await tx(store, 'readwrite', (s) => s.clear());
}

/** 级联删除某客户端在指定 store 的所有记录 */
export async function deleteByClient(store: StoreName, clientId: string): Promise<void> {
  const rows = await getAllByClient<{ id: string }>(store, clientId);
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const r of rows) s.delete(r.id);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export function newId(prefix = 'id'): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rnd}`;
}

export async function exportAll(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const name of Object.values(STORES)) {
    out[name] = await getAll(name);
  }
  return out;
}

export async function importAll(data: Record<string, unknown[]>): Promise<void> {
  for (const name of Object.values(STORES)) {
    const rows = (data[name] ?? []) as Array<{ id: string }>;
    if (rows.length) await putMany(name, rows);
  }
}

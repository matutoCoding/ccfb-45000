import type { Artwork, BodyModelParams, ClientProfile } from '../types';

const DB_NAME = 'tattoo-wrap-studio';
const DB_VERSION = 1;
const STORES = ['clients', 'models', 'artworks', 'blobs'] as const;
type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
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
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function idbPut<T>(store: StoreName, key: string, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(value, key));
}

export async function idbGet<T>(store: StoreName, key: string): Promise<T | undefined> {
  return tx(store, 'readonly', (s) => s.get(key) as IDBRequest<T>);
}

export async function idbGetAll<T>(store: StoreName): Promise<T[]> {
  return tx(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export async function idbDelete(store: StoreName, key: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(key));
}

export async function idbKeys(store: StoreName): Promise<string[]> {
  return tx(store, 'readonly', (s) => s.getAllKeys() as IDBRequest<IDBValidKey[]>).then((keys) =>
    keys.map(String),
  );
}

// ---- 业务级快捷方法 ----

export const db = {
  async saveModel(m: BodyModelParams): Promise<void> {
    await idbPut('models', m.id, m);
  },
  async listModels(): Promise<BodyModelParams[]> {
    return idbGetAll<BodyModelParams>('models');
  },
  async getModel(id: string): Promise<BodyModelParams | undefined> {
    return idbGet<BodyModelParams>('models', id);
  },
  async deleteModel(id: string): Promise<void> {
    await idbDelete('models', id);
  },

  async saveArtwork(a: Artwork): Promise<void> {
    await idbPut('artworks', a.id, a);
  },
  async listArtworks(): Promise<Artwork[]> {
    return idbGetAll<Artwork>('artworks');
  },
  async getArtwork(id: string): Promise<Artwork | undefined> {
    return idbGet<Artwork>('artworks', id);
  },
  async deleteArtwork(id: string): Promise<void> {
    const a = await this.getArtwork(id);
    if (a) for (const l of a.layers) if (l.imageKey) await idbDelete('blobs', l.imageKey);
    await idbDelete('artworks', id);
  },

  async saveBlob(key: string, blob: Blob): Promise<void> {
    await idbPut('blobs', key, blob);
  },
  async getBlob(key: string): Promise<Blob | undefined> {
    return idbGet<Blob>('blobs', key);
  },
  async deleteBlob(key: string): Promise<void> {
    await idbDelete('blobs', key);
  },

  async saveClient(c: ClientProfile): Promise<void> {
    c.updatedAt = Date.now();
    await idbPut('clients', c.id, c);
  },
  async listClients(): Promise<ClientProfile[]> {
    return idbGetAll<ClientProfile>('clients');
  },
  async getClient(id: string): Promise<ClientProfile | undefined> {
    return idbGet<ClientProfile>('clients', id);
  },
  async deleteClient(id: string): Promise<void> {
    await idbDelete('clients', id);
  },
};

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

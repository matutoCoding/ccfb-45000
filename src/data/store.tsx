// 全局应用状态：客户端 / 人体模型 / 图稿 / 贴合 / 会话 / 转印 / 遮盖
// 用 React context + 简单的 reducer，所有持久化走 IndexedDB。

import { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type {
  Artwork,
  BodyModel,
  ClientProfile,
  CoverUpPlan,
  FitPreview,
  StencilSheet,
  TattooSession,
} from './types.ts';
import * as db from './db.ts';
import { seedDemoData } from './seed.ts';

export type PageId = 'clients' | 'body' | 'artwork' | 'fit' | 'plan' | 'stencil';

interface AppState {
  ready: boolean;
  error: string | null;
  clients: ClientProfile[];
  bodies: BodyModel[];
  artworks: Artwork[];
  fits: FitPreview[];
  sessions: TattooSession[];
  stencils: StencilSheet[];
  coverups: CoverUpPlan[];
  activeClientId: string | null;
  page: PageId;
  /** 当前编辑的贴合预览 id */
  activeFitId: string | null;
}

interface AppActions {
  setPage: (p: PageId) => void;
  setActiveClient: (id: string | null) => void;
  setActiveFit: (id: string | null) => void;
  refresh: () => Promise<void>;
  saveClient: (c: ClientProfile) => Promise<void>;
  deleteClient: (id: string) => Promise<void>;
  saveBody: (b: BodyModel) => Promise<void>;
  deleteBody: (id: string) => Promise<void>;
  saveArtwork: (a: Artwork) => Promise<void>;
  deleteArtwork: (id: string) => Promise<void>;
  saveFit: (f: FitPreview) => Promise<void>;
  deleteFit: (id: string) => Promise<void>;
  saveSessions: (list: TattooSession[]) => Promise<void>;
  saveStencil: (s: StencilSheet) => Promise<void>;
  saveCoverup: (c: CoverUpPlan) => Promise<void>;
  exportData: () => Promise<void>;
}

const Ctx = createContext<(AppState & AppActions) | null>(null);

export function useApp(): AppState & AppActions {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp 必须在 AppProvider 内使用');
  return v;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AppState>({
    ready: false,
    error: null,
    clients: [],
    bodies: [],
    artworks: [],
    fits: [],
    sessions: [],
    stencils: [],
    coverups: [],
    activeClientId: null,
    page: 'clients',
    activeFitId: null,
  });

  const loadAll = useCallback(async () => {
    try {
      const [clients, bodies, artworks, fits, sessions, stencils, coverups] = await Promise.all([
        db.getAll<ClientProfile>('clients'),
        db.getAll<BodyModel>('bodies'),
        db.getAll<Artwork>('artworks'),
        db.getAll<FitPreview>('fits'),
        db.getAll<TattooSession>('sessions'),
        db.getAll<StencilSheet>('stencils'),
        db.getAll<CoverUpPlan>('coverups'),
      ]);
      setState((s) => ({
        ...s,
        ready: true,
        error: null,
        clients: clients.sort((a, b) => b.updatedAt - a.updatedAt),
        bodies,
        artworks: artworks.sort((a, b) => b.updatedAt - a.updatedAt),
        fits,
        sessions,
        stencils,
        coverups,
        activeClientId: s.activeClientId ?? clients[0]?.id ?? null,
        activeFitId: s.activeFitId ?? fits[0]?.id ?? null,
      }));
    } catch (e) {
      setState((s) => ({ ...s, ready: true, error: e instanceof Error ? e.message : String(e) }));
    }
  }, []);

  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    (async () => {
      try {
        await seedDemoData();
      } catch (e) {
        console.warn('示例数据初始化失败', e);
      }
      await loadAll();
    })();
  }, [loadAll]);

  const actions = useMemo<AppActions>(
    () => ({
      setPage: (page) => setState((s) => ({ ...s, page })),
      setActiveClient: (id) => setState((s) => ({ ...s, activeClientId: id, activeFitId: null })),
      setActiveFit: (id) => setState((s) => ({ ...s, activeFitId: id })),
      refresh: loadAll,
      saveClient: async (c) => {
        await db.put('clients', { ...c, updatedAt: Date.now() });
        await loadAll();
        setState((s) => ({ ...s, activeClientId: c.id }));
      },
      deleteClient: async (id) => {
        await db.del('clients', id);
        await db.deleteByClient('bodies', id);
        await db.deleteByClient('artworks', id);
        await db.deleteByClient('fits', id);
        await db.deleteByClient('sessions', id);
        await db.deleteByClient('stencils', id);
        await db.deleteByClient('coverups', id);
        await loadAll();
      },
      saveBody: async (b) => {
        await db.put('bodies', { ...b, updatedAt: Date.now() });
        await loadAll();
      },
      deleteBody: async (id) => {
        await db.del('bodies', id);
        await loadAll();
      },
      saveArtwork: async (a) => {
        await db.put('artworks', { ...a, updatedAt: Date.now() });
        await loadAll();
      },
      deleteArtwork: async (id) => {
        await db.del('artworks', id);
        await loadAll();
      },
      saveFit: async (f) => {
        await db.put('fits', { ...f, updatedAt: Date.now() });
        await loadAll();
        setState((s) => ({ ...s, activeFitId: f.id }));
      },
      deleteFit: async (id) => {
        await db.del('fits', id);
        await loadAll();
      },
      saveSessions: async (list) => {
        await db.putMany('sessions', list);
        await loadAll();
      },
      saveStencil: async (s) => {
        await db.put('stencils', s);
        await loadAll();
      },
      saveCoverup: async (c) => {
        await db.put('coverups', c);
        await loadAll();
      },
      exportData: async () => {
        const all = await db.exportAll();
        const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `inkfit-export-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      },
    }),
    [loadAll],
  );

  const value = useMemo(() => ({ ...state, ...actions }), [state, actions]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useActiveClient(): ClientProfile | null {
  const { clients, activeClientId } = useApp();
  return useMemo(() => clients.find((c) => c.id === activeClientId) ?? null, [clients, activeClientId]);
}

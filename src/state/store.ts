import { db, uid } from '../db/database';
import type {
  Artwork,
  BodyModelParams,
  ClientProfile,
  InkStage,
  LimbKind,
  Placement,
  PoseParams,
  TattooSession,
} from '../types';
import { buildLimbConfig, LimbSurface } from '../geometry/LimbSurface';

export type PageId = 'clients' | 'model' | 'artwork' | 'preview' | 'sessions' | 'transfer';

interface AppState {
  clients: ClientProfile[];
  models: BodyModelParams[];
  artworks: Artwork[];
  currentClientId: string | null;
  currentLimb: LimbKind;
  page: PageId;
}

type Listener = () => void;

/** 全局状态中心（极简发布订阅） */
class Store {
  private state: AppState = {
    clients: [],
    models: [],
    artworks: [],
    currentClientId: null,
    currentLimb: 'arm',
    page: 'clients',
  };
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get snapshot(): Readonly<AppState> {
    return this.state;
  }

  async loadAll(): Promise<void> {
    const [clients, models, artworks] = await Promise.all([
      db.listClients(),
      db.listModels(),
      db.listArtworks(),
    ]);
    this.state = {
      ...this.state,
      clients: clients.sort((a, b) => b.updatedAt - a.updatedAt),
      models,
      artworks: artworks.sort((a, b) => b.createdAt - a.createdAt),
    };
    if (!this.state.currentClientId && clients[0]) this.state.currentClientId = clients[0].id;
    this.emit();
  }

  goto(page: PageId): void {
    this.state = { ...this.state, page };
    this.emit();
  }

  setLimb(limb: LimbKind): void {
    this.state = { ...this.state, currentLimb: limb };
    this.emit();
  }

  selectClient(id: string): void {
    this.state = { ...this.state, currentClientId: id };
    this.emit();
  }

  currentClient(): ClientProfile | undefined {
    return this.state.clients.find((c) => c.id === this.state.currentClientId);
  }

  currentModel(): BodyModelParams | undefined {
    const c = this.currentClient();
    return this.state.models.find((m) => m.id === c?.bodyModelId);
  }

  /** 当前肢体的参数化曲面 */
  currentSurface(): LimbSurface | null {
    const model = this.currentModel();
    if (!model) return null;
    return new LimbSurface(buildLimbConfig(this.state.currentLimb, model));
  }

  // ---- 客户 ----
  async createClient(name: string, modelId: string): Promise<ClientProfile> {
    const now = Date.now();
    const c: ClientProfile = {
      id: uid('cli'),
      name,
      bodyModelId: modelId,
      existingTattoos: [],
      placements: [],
      sessions: [],
      pose: { elbowBend: 0, muscleFlex: 0, kneeBend: 0 },
      inkStage: 'healed',
      createdAt: now,
      updatedAt: now,
    };
    await db.saveClient(c);
    await this.loadAll();
    this.selectClient(c.id);
    return c;
  }

  async deleteClient(id: string): Promise<void> {
    await db.deleteClient(id);
    if (this.state.currentClientId === id) this.state.currentClientId = null;
    await this.loadAll();
  }

  async updateClient(patch: Partial<ClientProfile>): Promise<void> {
    const c = this.currentClient();
    if (!c) return;
    await db.saveClient({ ...c, ...patch });
    await this.loadAll();
  }

  // ---- 模型 ----
  async updateModel(patch: Partial<BodyModelParams>): Promise<void> {
    const m = this.currentModel();
    if (!m) return;
    await db.saveModel({ ...m, ...patch, updatedAt: Date.now() });
    await this.loadAll();
  }

  async createModel(name: string): Promise<BodyModelParams> {
    const m: BodyModelParams = {
      id: uid('mdl'),
      name,
      height: 1750,
      weight: 70,
      armCircumference: 310,
      forearmCircumference: 270,
      calfCircumference: 370,
      wristCircumference: 170,
      ankleCircumference: 220,
      updatedAt: Date.now(),
    };
    await db.saveModel(m);
    await this.loadAll();
    return m;
  }

  // ---- 图稿放置 ----
  async addPlacement(p: Omit<Placement, 'id'>): Promise<void> {
    const c = this.currentClient();
    if (!c) return;
    await db.saveClient({ ...c, placements: [...c.placements, { ...p, id: uid('plc') }] });
    await this.loadAll();
  }

  async removePlacement(id: string): Promise<void> {
    const c = this.currentClient();
    if (!c) return;
    await db.saveClient({ ...c, placements: c.placements.filter((p) => p.id !== id) });
    await this.loadAll();
  }

  async setPose(pose: PoseParams): Promise<void> {
    const c = this.currentClient();
    if (!c) return;
    await db.saveClient({ ...c, pose });
    await this.loadAll();
  }

  /** 静默持久化：写 IndexedDB 并更新内存态，但不触发整页重渲染（供高频滑块使用） */
  async persistPoseSilent(pose: PoseParams): Promise<void> {
    const c = this.currentClient();
    if (!c) return;
    const next = { ...c, pose, updatedAt: Date.now() };
    await db.saveClient(next);
    const idx = this.state.clients.findIndex((x) => x.id === c.id);
    if (idx >= 0) {
      this.state.clients[idx] = next;
    }
  }

  async setInkStage(stage: InkStage): Promise<void> {
    const c = this.currentClient();
    if (!c) return;
    await db.saveClient({ ...c, inkStage: stage });
    await this.loadAll();
  }

  async setSessions(sessions: TattooSession[]): Promise<void> {
    const c = this.currentClient();
    if (!c) return;
    await db.saveClient({ ...c, sessions });
    await this.loadAll();
  }

  async addArtwork(a: Artwork): Promise<void> {
    await db.saveArtwork(a);
    await this.loadAll();
  }

  async deleteArtwork(id: string): Promise<void> {
    await db.deleteArtwork(id);
    await this.loadAll();
  }
}

export const store = new Store();

// 初始示例数据：一名示例客户、一只手臂模型、一条小腿模型、四张图稿。

import { ClientProfile, BodyModel, Artwork, FitPreview } from './types.ts';
import { newId, put, getAll, clearStore } from './db.ts';
import { generateArtwork, toArtwork, composeArtworkSvg, svgDataUrl } from '../core/svgArt.ts';

const AVATAR_COLORS = ['#c2703f', '#4f7cac', '#7a5c9e', '#3f8a6e', '#b0473c', '#a3813c'];

export function avatarColorFor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export interface SeedResult {
  client: ClientProfile;
  armModel: BodyModel;
  legModel: BodyModel;
  artworks: Artwork[];
  fit: FitPreview;
}

const SEED_VERSION = '4';
function seedVersionOk(): boolean {
  try {
    return localStorage.getItem('inkfit_seed_version') === SEED_VERSION;
  } catch {
    return false;
  }
}
function markSeedVersion(): void {
  try {
    localStorage.setItem('inkfit_seed_version', SEED_VERSION);
  } catch {
    /* ignore */
  }
}

export async function seedDemoData(force = false): Promise<SeedResult> {
  const existing = await getAll<ClientProfile>('clients');
  const needReseed = force || (existing.length > 0 && !seedVersionOk());
  if (needReseed) {
    // 示例数据版本升级：清除旧示例，避免图稿/模型过期
    for (const store of ['clients', 'bodies', 'artworks', 'fits', 'sessions', 'stencils', 'coverups'] as const) {
      await clearStore(store);
    }
    markSeedVersion();
    return seedDemoDataFresh();
  }
  if (existing.length && !force) {
    markSeedVersion();
    const clients = existing;
    const bodies = await getAll<BodyModel>('bodies');
    const artworks = await getAll<Artwork>('artworks');
    const fits = await getAll<FitPreview>('fits');
    return {
      client: clients[0],
      armModel: bodies.find((b) => b.kind === 'arm') ?? bodies[0],
      legModel: bodies.find((b) => b.kind === 'leg') ?? bodies[0],
      artworks,
      fit: fits[0],
    };
  }
  return seedDemoDataFresh();
}

async function seedDemoDataFresh(): Promise<SeedResult> {
  const now = Date.now();
  const client: ClientProfile = {
    id: newId('cli'),
    name: '林知夏',
    phone: '138-0000-0000',
    note: '左臂花臂（日本传统风），怕疼，分次做。',
    allergies: '酒精过敏（消毒用碘伏）',
    skinTone: 'medium',
    createdAt: now,
    updatedAt: now,
    avatarColor: avatarColorFor('林知夏'),
  };
  await put('clients', client);

  const armModel: BodyModel = {
    id: newId('body'),
    clientId: client.id,
    name: '左臂 · 参数模型',
    kind: 'arm',
    params: { kind: 'arm', heightCm: 168, weightKg: 56, limbCircCm: 28, muscle: 0.45, fat: 0.35 },
    createdAt: now,
    updatedAt: now,
  };
  const legModel: BodyModel = {
    id: newId('body'),
    clientId: client.id,
    name: '右小腿 · 参数模型',
    kind: 'leg',
    params: { kind: 'leg', heightCm: 168, weightKg: 56, limbCircCm: 48, muscle: 0.4, fat: 0.4 },
    createdAt: now,
    updatedAt: now,
  };
  await put('bodies', armModel);
  await put('bodies', legModel);

  const seeds = [
    generateArtwork('tribal', '几何部落 · 上臂', 180, 360, 11),
    generateArtwork('mandala', '曼陀罗 · 花臂主图', 150, 320, 23),
    generateArtwork('wave', '浮世波浪 · 前臂', 120, 260, 37),
    generateArtwork('oldtiger', '旧纹身 · 虎头（遮盖素材）', 90, 90, 5),
  ];
  const artworks: Artwork[] = [];
  for (const seed of seeds) {
    const art = toArtwork(seed, client.id, newId('art'));
    // 缩略图
    try {
      art.thumbnail = svgDataUrl(composeArtworkSvg(art));
    } catch {
      art.thumbnail = '';
    }
    await put('artworks', art);
    artworks.push(art);
  }

  const fit: FitPreview = {
    id: newId('fit'),
    clientId: client.id,
    bodyModelId: armModel.id,
    artworkId: artworks[1].id,
    placement: {
      centerU: 0,
      centerV: 0.5,
      widthMm: 150,
      heightMm: 320,
      rotationDeg: 0,
      flipX: false,
      uSpanDeg: 300,
      vFrom: 0.04,
      vTo: 0.96,
      conformal: false,
    },
    pose: { elbowDeg: 0, fist: 0, flex: 0 },
    ink: { ageYears: 0.5, healed: true, spread: 0.2, saturation: 0.9 },
    createdAt: now,
    updatedAt: now,
  };
  await put('fits', fit);
  markSeedVersion();

  return { client, armModel, legModel, artworks, fit };
}

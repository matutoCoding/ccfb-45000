import { db, uid } from '../db/database';
import type { Artwork, BodyModelParams, ClientProfile } from '../types';
import { TAU } from '../geometry/mathUtils';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

async function saveLayerImage(artworkId: string, layerId: string, canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
  const key = `img:${artworkId}:${layerId}`;
  await db.saveBlob(key, blob);
  return key;
}

/** 图稿1：日式鲤鱼（线稿层 + 阴影层） */
async function makeKoi(): Promise<Artwork> {
  const id = uid('art');
  const W = 900;
  const H = 700;
  const art: Artwork = { id, name: '日式鲤鱼', width: W, height: H, layers: [], createdAt: Date.now() };

  const [lineC, lctx] = canvas(W, H);
  lctx.strokeStyle = '#1a1a1a';
  lctx.lineWidth = 5;
  lctx.lineCap = 'round';
  // 鱼身
  lctx.beginPath();
  lctx.ellipse(W * 0.45, H * 0.5, W * 0.28, H * 0.16, -0.15, 0, TAU);
  lctx.stroke();
  // 鱼尾
  lctx.beginPath();
  lctx.moveTo(W * 0.18, H * 0.5);
  lctx.quadraticCurveTo(W * 0.05, H * 0.32, W * 0.1, H * 0.46);
  lctx.quadraticCurveTo(W * 0.04, H * 0.55, W * 0.18, H * 0.54);
  lctx.stroke();
  // 鳞片弧线
  for (let i = 0; i < 5; i++) {
    lctx.beginPath();
    lctx.arc(W * (0.36 + i * 0.07), H * 0.5, 26 + i * 4, -1.1, 1.1);
    lctx.stroke();
  }
  // 鱼眼
  lctx.beginPath();
  lctx.arc(W * 0.66, H * 0.46, 9, 0, TAU);
  lctx.stroke();
  // 水波
  lctx.lineWidth = 3;
  for (let i = 0; i < 4; i++) {
    lctx.beginPath();
    const yy = H * (0.72 + i * 0.06);
    lctx.moveTo(W * 0.2, yy);
    lctx.bezierCurveTo(W * 0.4, yy - 18, W * 0.6, yy + 18, W * 0.82, yy);
    lctx.stroke();
  }

  const [shadeC, sctx] = canvas(W, H);
  sctx.fillStyle = 'rgba(20,20,20,0.35)';
  sctx.beginPath();
  sctx.ellipse(W * 0.42, H * 0.55, W * 0.2, H * 0.08, -0.15, 0, TAU);
  sctx.fill();
  sctx.fillStyle = 'rgba(20,20,20,0.22)';
  sctx.beginPath();
  sctx.ellipse(W * 0.3, H * 0.42, W * 0.06, H * 0.1, 0.3, 0, TAU);
  sctx.fill();

  const lineId = uid('lay');
  const shadeId = uid('lay');
  art.layers = [
    { id: lineId, name: '线稿', kind: 'line', visible: true, opacity: 1, width: W, height: H, imageKey: await saveLayerImage(id, lineId, lineC) },
    { id: shadeId, name: '阴影', kind: 'shading', visible: true, opacity: 0.9, width: W, height: H, imageKey: await saveLayerImage(id, shadeId, shadeC) },
  ];
  return art;
}

/** 图稿2：几何曼陀罗（整圈花臂用，纯线条） */
async function makeMandala(): Promise<Artwork> {
  const id = uid('art');
  const W = 1024;
  const H = 512;
  const art: Artwork = { id, name: '几何曼陀罗', width: W, height: H, layers: [], createdAt: Date.now() };
  const [c, ctx] = canvas(W, H);
  ctx.strokeStyle = '#151515';
  ctx.lineWidth = 3;
  const cx = W / 2;
  const cy = H / 2;
  for (let ring = 1; ring <= 4; ring++) {
    const r = 40 + ring * 48;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();
    const petals = 12 + ring * 4;
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * TAU;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.5);
      ctx.lineTo(cx + Math.cos(a) * (r + 22), cy + Math.sin(a) * (r + 11));
      ctx.stroke();
    }
  }
  // 水平延伸的装饰带（保证左右接缝可连续）
  ctx.lineWidth = 2;
  for (const yy of [60, H - 60]) {
    ctx.beginPath();
    ctx.moveTo(0, yy);
    for (let x = 0; x <= W; x += 32) {
      ctx.lineTo(x + 16, yy + ((x / 32) % 2 === 0 ? 8 : -8));
    }
    ctx.stroke();
  }
  const layerId = uid('lay');
  art.layers = [{ id: layerId, name: '线稿', kind: 'line', visible: true, opacity: 1, width: W, height: H, imageKey: await saveLayerImage(id, layerId, c) }];
  return art;
}

/** 图稿3：写实玫瑰（线稿+阴影+色彩三层） */
async function makeRose(): Promise<Artwork> {
  const id = uid('art');
  const W = 640;
  const H = 640;
  const art: Artwork = { id, name: '写实玫瑰', width: W, height: H, layers: [], createdAt: Date.now() };

  const [lineC, lctx] = canvas(W, H);
  lctx.strokeStyle = '#161616';
  lctx.lineWidth = 4;
  for (let i = 0; i < 6; i++) {
    lctx.beginPath();
    lctx.ellipse(W / 2, H / 2, 60 + i * 34, 30 + i * 22, (i * TAU) / 6, 0.3, TAU - 0.3);
    lctx.stroke();
  }
  lctx.beginPath();
  lctx.moveTo(W / 2, H * 0.78);
  lctx.quadraticCurveTo(W * 0.55, H * 0.92, W * 0.62, H * 0.98);
  lctx.stroke();

  const [shadeC, sctx] = canvas(W, H);
  for (let i = 0; i < 5; i++) {
    sctx.fillStyle = `rgba(15,15,15,${0.28 - i * 0.04})`;
    sctx.beginPath();
    sctx.ellipse(W / 2 - 20 + i * 12, H / 2 + 10, 50 + i * 26, 24 + i * 14, (i * TAU) / 6, 0, TAU);
    sctx.fill();
  }

  const [colorC, cctx] = canvas(W, H);
  for (let i = 0; i < 5; i++) {
    cctx.fillStyle = `rgba(${180 - i * 12},${30 + i * 8},${45 + i * 6},0.55)`;
    cctx.beginPath();
    cctx.ellipse(W / 2, H / 2, 46 + i * 30, 22 + i * 18, (i * TAU) / 6, 0, TAU);
    cctx.fill();
  }
  cctx.strokeStyle = 'rgba(30,80,40,0.8)';
  cctx.lineWidth = 10;
  cctx.beginPath();
  cctx.moveTo(W / 2, H * 0.8);
  cctx.quadraticCurveTo(W * 0.56, H * 0.9, W * 0.6, H * 0.97);
  cctx.stroke();

  const ids = [uid('lay'), uid('lay'), uid('lay')];
  art.layers = [
    { id: ids[0], name: '线稿', kind: 'line', visible: true, opacity: 1, width: W, height: H, imageKey: await saveLayerImage(id, ids[0], lineC) },
    { id: ids[1], name: '阴影', kind: 'shading', visible: true, opacity: 0.85, width: W, height: H, imageKey: await saveLayerImage(id, ids[1], shadeC) },
    { id: ids[2], name: '色彩', kind: 'color', visible: true, opacity: 0.9, width: W, height: H, imageKey: await saveLayerImage(id, ids[2], colorC) },
  ];
  return art;
}

/** 图稿4：部落图腾（纯黑实心，适合遮盖旧纹身演示） */
async function makeTribal(): Promise<Artwork> {
  const id = uid('art');
  const W = 800;
  const H = 500;
  const art: Artwork = { id, name: '部落图腾', width: W, height: H, layers: [], createdAt: Date.now() };
  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#101010';
  ctx.beginPath();
  ctx.moveTo(0, H * 0.5);
  ctx.bezierCurveTo(W * 0.2, H * 0.2, W * 0.35, H * 0.8, W * 0.55, H * 0.45);
  ctx.bezierCurveTo(W * 0.7, H * 0.2, W * 0.85, H * 0.7, W, H * 0.5);
  ctx.lineTo(W, H * 0.62);
  ctx.bezierCurveTo(W * 0.8, H * 0.82, W * 0.66, H * 0.4, W * 0.5, H * 0.62);
  ctx.bezierCurveTo(W * 0.32, H * 0.86, W * 0.18, H * 0.38, 0, H * 0.62);
  ctx.closePath();
  ctx.fill();
  // 尖刺
  for (let i = 0; i < 7; i++) {
    const x = W * (0.12 + i * 0.12);
    const up = i % 2 === 0;
    ctx.beginPath();
    ctx.moveTo(x, up ? H * 0.42 : H * 0.62);
    ctx.lineTo(x + 26, up ? H * 0.2 : H * 0.82);
    ctx.lineTo(x + 52, up ? H * 0.44 : H * 0.6);
    ctx.closePath();
    ctx.fill();
  }
  const layerId = uid('lay');
  art.layers = [{ id: layerId, name: '实心黑色', kind: 'line', visible: true, opacity: 1, width: W, height: H, imageKey: await saveLayerImage(id, layerId, c) }];
  return art;
}

/** 旧纹身占位图（发蓝褪色的旧图案） */
export async function makeOldTattooImage(): Promise<string> {
  const [c, ctx] = canvas(500, 400);
  ctx.fillStyle = 'rgba(40,60,90,0.5)';
  ctx.font = 'bold 120px serif';
  ctx.fillText('OLD', 90, 200);
  ctx.strokeStyle = 'rgba(40,60,90,0.5)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(250, 280, 70, 0, TAU);
  ctx.stroke();
  const blob = await new Promise<Blob>((resolve) => c.toBlob((b) => resolve(b!), 'image/png'));
  const key = `img:old:${uid('x')}`;
  await db.saveBlob(key, blob);
  return key;
}

export interface SeedResult {
  models: BodyModelParams[];
  artworks: Artwork[];
  clients: ClientProfile[];
}

/** 生成全部演示数据：两只肢体模型 + 4 张图稿 + 2 个客户 */
export async function seedDemoData(): Promise<SeedResult> {
  const armModel: BodyModelParams = {
    id: uid('mdl'),
    name: '标准手臂模型（175cm/70kg）',
    height: 1750,
    weight: 70,
    armCircumference: 310,
    forearmCircumference: 270,
    calfCircumference: 370,
    wristCircumference: 170,
    ankleCircumference: 220,
    updatedAt: Date.now(),
  };
  const legModel: BodyModelParams = {
    id: uid('mdl'),
    name: '小腿模型（168cm/58kg）',
    height: 1680,
    weight: 58,
    armCircumference: 280,
    forearmCircumference: 245,
    calfCircumference: 350,
    wristCircumference: 155,
    ankleCircumference: 205,
    updatedAt: Date.now(),
  };
  await db.saveModel(armModel);
  await db.saveModel(legModel);

  const artworks = await Promise.all([makeKoi(), makeMandala(), makeRose(), makeTribal()]);
  for (const a of artworks) await db.saveArtwork(a);

  const oldImage = await makeOldTattooImage();
  const now = Date.now();
  const clientA: ClientProfile = {
    id: uid('cli'),
    name: '演示客人·林先生',
    phone: '138****0000',
    notes: '花臂整臂计划，上臂有一处旧纹身需要遮盖',
    bodyModelId: armModel.id,
    existingTattoos: [
      {
        id: uid('old'),
        description: '上臂外侧旧字母纹身（发蓝晕色）',
        imageKey: oldImage,
        sRange: [60, 130],
        thetaRange: [-0.6, 0.6],
        coverPlan: '用部落图腾实心黑色块整体遮盖，外围加曼陀罗线条过渡',
      },
    ],
    placements: [],
    sessions: [],
    pose: { elbowBend: 0, muscleFlex: 0, kneeBend: 0 },
    inkStage: 'healed',
    createdAt: now,
    updatedAt: now,
  };
  const clientB: ClientProfile = {
    id: uid('cli'),
    name: '演示客人·陈女士',
    phone: '139****1111',
    notes: '小腿玫瑰+鲤鱼拼接',
    bodyModelId: legModel.id,
    existingTattoos: [],
    placements: [],
    sessions: [],
    pose: { elbowBend: 0, muscleFlex: 0, kneeBend: 0 },
    inkStage: 'fresh',
    createdAt: now,
    updatedAt: now,
  };
  await db.saveClient(clientA);
  await db.saveClient(clientB);

  return { models: [armModel, legModel], artworks, clients: [clientA, clientB] };
}

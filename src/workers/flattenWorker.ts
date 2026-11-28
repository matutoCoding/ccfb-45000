/// <reference lib="webworker" />
import { LimbSurface } from '../geometry/LimbSurface';
import type { LimbConfig } from '../geometry/LimbSurface';
import { verifyRoundtrip, verifyEdgeDistortion } from '../geometry/accuracy';
import type { AccuracyReport, InkStage, PoseParams, TransferPage } from '../types';

export interface AccuracyRequest {
  type: 'accuracy';
  config: LimbConfig;
  pose: PoseParams;
}
export interface WarpRequest {
  type: 'warp';
  config: LimbConfig;
  bitmap: ImageBitmap;
  s0: number;
  sLength: number;
  thetaCenter: number;
  thetaSpan: number;
  wrap: boolean;
  pxPerMm: number;
  compensate: boolean;
}
export interface InkRequest {
  type: 'ink';
  bitmap: ImageBitmap;
  stage: InkStage;
  bleedMm: number;
  pxPerMm: number;
}
export interface FlattenRequest {
  type: 'flatten';
  config: LimbConfig;
  bitmap: ImageBitmap;
  pxPerMm: number;
  pageWidthPx: number;
  pageHeightPx: number;
  overlapPx: number;
}

export type WorkerRequest = AccuracyRequest | WarpRequest | InkRequest | FlattenRequest;

export interface FlattenResult {
  pages: { pageIndex: number; bitmap: ImageBitmap; spec: TransferPage }[];
  totalWidthPx: number;
  totalHeightPx: number;
}
export type WorkerResponse =
  | { type: 'accuracy'; report: AccuracyReport; edges: ReturnType<typeof verifyEdgeDistortion> }
  | { type: 'warp'; bitmap: ImageBitmap }
  | { type: 'ink'; bitmap: ImageBitmap }
  | { type: 'flatten'; result: FlattenResult }
  | { type: 'error'; message: string };

/** 可分离高斯模糊（墨色晕染），原地修改 */
function gaussianBlur(data: Uint8ClampedArray, w: number, h: number, radiusPx: number): void {
  if (radiusPx <= 0.5) return;
  const radius = Math.min(Math.round(radiusPx), 64);
  const sigma = Math.max(radiusPx / 2, 0.5);
  const kernel: number[] = [];
  let kSum = 0;
  for (let i = -radius; i <= radius; i++) {
    const k = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel.push(k);
    kSum += k;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= kSum;

  const src = new Uint8ClampedArray(data);
  // 横向：src → data
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = Math.min(w - 1, Math.max(0, x + k));
        const p = (y * w + xx) * 4;
        const wt = kernel[k + radius];
        r += src[p] * wt;
        g += src[p + 1] * wt;
        b += src[p + 2] * wt;
        a += src[p + 3] * wt;
      }
      const o = (y * w + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = a;
    }
  }
  // 纵向：data → src（临时缓冲）再写回
  src.set(data);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = Math.min(h - 1, Math.max(0, y + k));
        const p = (yy * w + x) * 4;
        const wt = kernel[k + radius];
        r += src[p] * wt;
        g += src[p + 1] * wt;
        b += src[p + 2] * wt;
        a += src[p + 3] * wt;
      }
      const o = (y * w + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = a;
    }
  }
}

/** 墨水阶段调色 + 晕开 */
function applyInkStage(source: ImageBitmap, stage: InkStage, bleedMm: number, pxPerMm: number): ImageBitmap {
  const w = source.width;
  const h = source.height;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;

  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    if (a < 0.01) continue;
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];
    if (stage === 'fresh') {
      // 新鲜：墨水浓黑，皮肤泛红
      r = r * 0.85 + 40 * a;
      g = g * 0.78;
      b = b * 0.82;
    } else if (stage === 'healed') {
      // 愈合：沉入真皮，偏蓝黑
      r = r * 0.92;
      g = g * 0.95 + 6 * a;
      b = b * 1.02 + 10 * a;
    } else {
      // 五年：色素被巨噬细胞带走，整体明显变浅、偏青灰、对比下降
      const fade = 0.42;
      r = r * fade + 96 * (1 - fade) * a;
      g = g * fade + 104 * (1 - fade) * a;
      b = b * fade + 110 * (1 - fade) * a;
      d[i + 3] = d[i + 3] * 0.72;
    }
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
  }
  ctx.putImageData(img, 0, 0);

  const bleed = stage === 'fresh' ? 0 : stage === 'healed' ? bleedMm * 0.35 : bleedMm;
  if (bleed > 0) {
    const blurred = ctx.getImageData(0, 0, w, h);
    const bd = blurred.data;
    // 预乘 alpha：避免透明像素的黑色 RGB 被卷积进墨色边缘
    for (let i = 0; i < bd.length; i += 4) {
      const a = bd[i + 3] / 255;
      bd[i] *= a;
      bd[i + 1] *= a;
      bd[i + 2] *= a;
    }
    gaussianBlur(bd, w, h, bleed * pxPerMm);
    for (let i = 0; i < bd.length; i += 4) {
      const a = bd[i + 3];
      if (a > 0) {
        const inv = 255 / a;
        bd[i] = Math.min(255, bd[i] * inv);
        bd[i + 1] = Math.min(255, bd[i + 1] * inv);
        bd[i + 2] = Math.min(255, bd[i + 2] * inv);
      }
    }
    ctx.putImageData(blurred, 0, 0);
  }
  return canvas.transferToImageBitmap();
}

/**
 * 曲率补偿变形：
 * 平面稿直接贴圆柱会在周向被按 r(s) 拉伸。平面端按目标半径逐条带
 * 预重采样（v' = r(s)·θ），贴回曲面后线条间距恢复设计值。
 * wrap 模式在周向接缝处羽化，保证接口连续。
 */
function warpForSurface(req: WarpRequest): ImageBitmap {
  const surface = new LimbSurface(req.config);
  const rMid = surface.restRadius(surface.sToST(req.s0 + req.sLength / 2));
  const outW = Math.max(2, Math.round(req.sLength * req.pxPerMm));
  const outH = Math.max(2, Math.round(req.thetaSpan * rMid * req.pxPerMm));
  const canvas = new OffscreenCanvas(outW, outH);
  const ctx = canvas.getContext('2d')!;
  const srcW = req.bitmap.width;
  const srcH = req.bitmap.height;

  const strips = Math.max(48, outW);
  for (let i = 0; i < strips; i++) {
    const u0 = (i / strips) * outW;
    const u1 = ((i + 1) / strips) * outW;
    const sMid = req.s0 + ((i + 0.5) / strips) * req.sLength;
    const r = surface.restRadius(surface.sToST(sMid));
    const sx0 = (i / strips) * srcW;
    const sx1 = ((i + 1) / strips) * srcW;
    if (!req.compensate) {
      ctx.drawImage(req.bitmap, sx0, 0, sx1 - sx0, srcH, u0, 0, u1 - u0 + 0.6, outH);
      continue;
    }
    const scaleV = req.wrap ? r / rMid : 1;
    const targetH = outH * scaleV;
    const v0 = (outH - targetH) / 2;
    ctx.drawImage(req.bitmap, sx0, 0, sx1 - sx0, srcH, u0, v0, u1 - u0 + 0.6, targetH);
  }

  if (req.wrap) {
    const feather = Math.min(6, Math.floor(outH / 8));
    if (feather > 0) {
      const tmp = new OffscreenCanvas(outW, outH);
      const tctx = tmp.getContext('2d')!;
      tctx.drawImage(canvas, 0, 0);
      tctx.globalCompositeOperation = 'destination-in';
      const grad = tctx.createLinearGradient(0, 0, 0, feather);
      grad.addColorStop(0, 'rgba(0,0,0,0.55)');
      grad.addColorStop(1, 'rgba(0,0,0,1)');
      tctx.fillStyle = grad;
      tctx.fillRect(0, 0, outW, feather);
      const grad2 = tctx.createLinearGradient(0, outH - feather, 0, outH);
      grad2.addColorStop(0, 'rgba(0,0,0,1)');
      grad2.addColorStop(1, 'rgba(0,0,0,0.55)');
      tctx.fillStyle = grad2;
      tctx.fillRect(0, outH - feather, outW, feather);
      tctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, outW, outH);
      ctx.drawImage(tmp, 0, 0);
    }
  }
  return canvas.transferToImageBitmap();
}

/** 转印稿分页 + 定位标记 */
function buildFlattenPages(req: FlattenRequest): FlattenResult {
  const totalW = req.bitmap.width;
  const totalH = req.bitmap.height;
  const pages: FlattenResult['pages'] = [];
  const overlap = req.overlapPx;
  const pw = req.pageWidthPx;
  const ph = req.pageHeightPx;

  let pageIndex = 0;
  // 先用源图判断每个分页区域是否含墨色内容，跳过全白页
  const srcCtx = (() => {
    const c = new OffscreenCanvas(totalW, totalH);
    const cc = c.getContext('2d')!;
    cc.drawImage(req.bitmap, 0, 0);
    return cc;
  })();
  const regionHasInk = (x: number, y: number, w: number, h: number): boolean => {
    const data = srcCtx.getImageData(x, y, w, h).data;
    // 步长采样：非白（任一通道 <245）即视为有内容
    for (let i = 0; i < data.length; i += 16) {
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return true;
    }
    return false;
  };

  for (let y = 0; y < totalH; y += ph - overlap) {
    const h = Math.min(ph, totalH - y);
    for (let x = 0; x < totalW; x += pw - overlap) {
      const w = Math.min(pw, totalW - x);
      if (!regionHasInk(x, y, w, h)) continue;
      const page = new OffscreenCanvas(pw, ph);
      const pctx = page.getContext('2d')!;
      pctx.fillStyle = '#ffffff';
      pctx.fillRect(0, 0, pw, ph);
      pctx.drawImage(req.bitmap, x, y, w, h, 0, 0, w, h);

      pctx.strokeStyle = '#d22';
      pctx.lineWidth = 1.5;
      const tick = 10;
      const corners: [number, number][] = [
        [12, 12],
        [pw - 12, 12],
        [12, ph - 12],
        [pw - 12, ph - 12],
      ];
      for (const [cx, cy] of corners) {
        pctx.beginPath();
        pctx.moveTo(cx - tick, cy);
        pctx.lineTo(cx + tick, cy);
        pctx.moveTo(cx, cy - tick);
        pctx.lineTo(cx, cy + tick);
        pctx.stroke();
      }
      const uMm = x / req.pxPerMm;
      const vMm = y / req.pxPerMm;
      const pageNo = pages.length;
      pctx.fillStyle = '#d22';
      pctx.font = '12px monospace';
      pctx.fillText(`s=${uMm.toFixed(1)}mm  v=${vMm.toFixed(1)}mm  页${pageNo + 1}`, 16, ph - 18);
      pctx.fillStyle = '#999';
      for (let mm = 0; mm * req.pxPerMm < w; mm += 50) {
        const gx = mm * req.pxPerMm;
        pctx.fillRect(gx, 0, 1, 6);
        pctx.fillText(`${mm + Math.round(uMm)}`, gx + 2, 12);
      }
      pages.push({
        pageIndex: pageNo,
        bitmap: page.transferToImageBitmap(),
        spec: { pageIndex: pageNo, sx: x, sy: y, width: w, height: h },
      });
      pageIndex++;
      if (w < pw) break;
    }
    if (h < ph) break;
  }
  return { pages, totalWidthPx: totalW, totalHeightPx: totalH };
}

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = async (ev: MessageEvent<WorkerRequest & { seq?: number }>) => {
  const req = ev.data;
  const seq = req.seq ?? 0;
  try {
    if (req.type === 'accuracy') {
      const surface = new LimbSurface(req.config);
      const report: AccuracyReport = verifyRoundtrip(surface);
      const edges = verifyEdgeDistortion(surface, req.pose);
      const res: WorkerResponse = { type: 'accuracy', report, edges };
      worker.postMessage({ ...res, seq });
    } else if (req.type === 'warp') {
      const bitmap = warpForSurface(req);
      const res: WorkerResponse = { type: 'warp', bitmap };
      worker.postMessage({ ...res, seq }, [bitmap]);
    } else if (req.type === 'ink') {
      const bitmap = applyInkStage(req.bitmap, req.stage, req.bleedMm, req.pxPerMm);
      const res: WorkerResponse = { type: 'ink', bitmap };
      worker.postMessage({ ...res, seq }, [bitmap]);
    } else {
      const result = buildFlattenPages(req);
      const transfer = result.pages.map((p) => p.bitmap);
      const res: WorkerResponse = { type: 'flatten', result };
      worker.postMessage({ ...res, seq }, transfer);
    }
  } catch (err) {
    const res: WorkerResponse = { type: 'error', message: err instanceof Error ? err.message : String(err) };
    worker.postMessage({ ...res, seq });
  }
};

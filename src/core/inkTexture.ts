// 墨水纹理后处理：把图稿按墨水状态渲染成"皮肤里的墨"。
// 新纹：边缘锐利、墨色浓
// 愈合：略淡、边缘柔
// 五年后：晕开（高斯模糊）、去饱和、偏冷蓝
//
// 在浏览器里用 canvas 2D 处理，结果作为贴图。纯 CPU，无额外依赖。

import type { InkLook } from './ink.ts';

export interface InkTextureOptions {
  /** 源图 dataURL（SVG 或 PNG） */
  src: string;
  /** 像素宽高（纹理分辨率） */
  width: number;
  height: number;
  look: InkLook;
  /** 图片加载完成后的回调（因为需异步） */
  signal?: AbortSignal;
}

const cache = new Map<string, HTMLCanvasElement>();
const loadCache = new Map<string, Promise<HTMLImageElement>>();

function loadImage(src: string): Promise<HTMLImageElement> {
  const hit = loadCache.get(src);
  if (hit) return hit;
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
  });
  loadCache.set(src, p);
  return p;
}

/** 把图稿按墨水状态绘制成纹理（canvas），返回 dataURL 与新画布 */
export async function renderInkTexture(opts: InkTextureOptions): Promise<{ dataUrl: string; canvas: HTMLCanvasElement } | null> {
  const key = `${opts.src}|${opts.width}x${opts.height}|${opts.look.color}|${opts.look.spreadMm.toFixed(2)}|${opts.look.alpha.toFixed(2)}`;
  const cached = cache.get(key);
  if (cached) return { dataUrl: cached.toDataURL('image/png'), canvas: cached };

  let img: HTMLImageElement;
  try {
    img = await loadImage(opts.src);
  } catch {
    return null;
  }
  const { width: W, height: H, look } = opts;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // 1) 绘制原图
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(img, 0, 0, W, H);

  // 2) 取像素：把暗部当作"墨"，染成目标墨色，并按老化程度淡化
  const imageData = ctx.getImageData(0, 0, W, H);
  const data = imageData.data;
  const [tr, tg, tb] = parseColor(look.color);
  // 老化 → 墨量衰减 + 对比降低
  const ageAtten = 1 - Math.min(0.55, look.spreadMm * 0.32);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 8) continue;
    const lum = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
    const inkAmount = 1 - lum; // 越黑墨越多
    const aNorm = a / 255;
    const strength = Math.min(1, inkAmount * aNorm * ageAtten * (0.5 + 0.5 * look.alpha) + 0.04);
    // 老化时墨色略偏灰（融入皮肤）
    const grey = 120;
    const mixOld = Math.min(0.28, look.spreadMm * 0.12);
    data[i] = Math.round(tr * (1 - mixOld) + grey * mixOld);
    data[i + 1] = Math.round(tg * (1 - mixOld) + grey * mixOld);
    data[i + 2] = Math.round(tb * (1 - mixOld) + grey * mixOld);
    data[i + 3] = Math.round(255 * strength);
  }
  ctx.putImageData(imageData, 0, 0);

  // 3) 弥散：老化越久，模糊 + 稀释越明显，模拟墨在真皮层扩散
  if (look.spreadMm > 0.08) {
    const blur = Math.min(9, Math.max(0.4, look.spreadMm * 1.4));
    const tmp = document.createElement('canvas');
    tmp.width = W;
    tmp.height = H;
    const tctx = tmp.getContext('2d')!;
    tctx.filter = `blur(${blur.toFixed(2)}px)`;
    tctx.drawImage(canvas, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(tmp, 0, 0);
  }
  cache.set(key, canvas);
  return { dataUrl: canvas.toDataURL('image/png'), canvas };
}

function parseColor(c: string): [number, number, number] {
  const m = c.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (m) return [+m[1], +m[2], +m[3]];
  if (/^#[0-9a-f]{6}$/i.test(c)) {
    return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  }
  return [30, 26, 38];
}

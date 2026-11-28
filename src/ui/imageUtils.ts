import { db } from '../db/database';
import type { Artwork, ArtworkLayer, Placement } from '../types';

export async function blobToBitmap(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob);
}

export async function layerBitmap(layer: ArtworkLayer): Promise<ImageBitmap | null> {
  if (!layer.imageKey) return null;
  const blob = await db.getBlob(layer.imageKey);
  return blob ? blobToBitmap(blob) : null;
}

/** 把图稿可见图层合成为一张位图（用于贴图/变形） */
export async function compositeArtwork(artwork: Artwork, placement?: Placement): Promise<ImageBitmap> {
  const canvas = document.createElement('canvas');
  canvas.width = artwork.width;
  canvas.height = artwork.height;
  const ctx = canvas.getContext('2d')!;
  for (const layer of artwork.layers) {
    const state = placement?.layerStates.find((s) => s.layerId === layer.id);
    const visible = state ? state.visible : layer.visible;
    const opacity = state ? state.opacity : layer.opacity;
    if (!visible) continue;
    const bmp = await layerBitmap(layer);
    if (!bmp) continue;
    ctx.globalAlpha = opacity;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
  }
  ctx.globalAlpha = 1;
  return createImageBitmap(canvas);
}

/** 图稿缩略图 dataURL（列表用） */
export async function artworkThumb(artwork: Artwork): Promise<string> {
  const bmp = await compositeArtwork(artwork);
  const c = document.createElement('canvas');
  c.width = artwork.width;
  c.height = artwork.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return c.toDataURL('image/png');
}

export async function fileToBitmap(file: File): Promise<{ bitmap: ImageBitmap; width: number; height: number }> {
  const bmp = await createImageBitmap(file);
  return { bitmap: bmp, width: bmp.width, height: bmp.height };
}

/** 位图转 PNG Blob */
export async function bitmapToPng(bitmap: ImageBitmap): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = bitmap.width;
  c.height = bitmap.height;
  c.getContext('2d')!.drawImage(bitmap, 0, 0);
  return new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob 失败'))), 'image/png'),
  );
}

/** SVG 字符串栅格化 */
export async function rasterizeSvg(svg: string, width: number, height: number): Promise<ImageBitmap> {
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('SVG 解析失败'));
      img.src = url;
    });
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, width, height);
    return createImageBitmap(c);
  } finally {
    URL.revokeObjectURL(url);
  }
}

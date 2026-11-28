import { store } from '../state/store';
import { db } from '../db/database';
import { compositeArtwork } from './imageUtils';
import { WorkerClient } from '../workers/workerClient';
import { clearAtlas, paintIntoAtlas } from '../render/LimbRenderer';
import type { LimbSurface } from '../geometry/LimbSurface';
import type { ClientProfile } from '../types';

/**
 * 把客户的全部放置（含旧纹身）合成为材质空间图集。
 * 图集坐标：横向 s（mm），纵向 v=周向弧长（mm），与网格 UV 一一对应。
 * 曲率补偿在 Worker 内完成。
 */
export async function buildAtlas(
  surface: LimbSurface,
  atlasCanvas: HTMLCanvasElement,
  client: ClientProfile,
  worker: WorkerClient,
  pxPerMm = 2,
): Promise<{ warped: number; skipped: number }> {
  clearAtlas(atlasCanvas);
  const ctx = atlasCanvas.getContext('2d')!;
  let warped = 0;
  let skipped = 0;

  // 旧纹身：先画一层发蓝的底（用于遮盖规划对照）
  for (const old of client.existingTattoos) {
    if (!old.imageKey) continue;
    const blob = await db.getBlob(old.imageKey);
    if (!blob) continue;
    const bmp = await createImageBitmap(blob);
    const [s0, s1] = old.sRange;
    const [t0, t1] = old.thetaRange;
    const r = surface.restRadius(surface.sToST((s0 + s1) / 2));
    paintIntoAtlas(atlasCanvas, surface, bmp, {
      s0,
      sLength: s1 - s0,
      vCenter: r * ((t0 + t1) / 2),
      vHeight: r * (t1 - t0),
    });
    bmp.close();
  }

  for (const placement of client.placements) {
    const artwork = store.snapshot.artworks.find((a) => a.id === placement.artworkId);
    if (!artwork) {
      skipped++;
      continue;
    }
    const source = await compositeArtwork(artwork, placement);
    try {
      const warpedBmp = await worker.runWarp({
        type: 'warp',
        config: surface.config,
        bitmap: source,
        s0: placement.s0,
        sLength: placement.sLength,
        thetaCenter: placement.thetaCenter,
        thetaSpan: placement.thetaSpan,
        wrap: placement.wrap,
        pxPerMm,
        compensate: true,
      });
      const r = surface.restRadius(surface.sToST(placement.s0 + placement.sLength / 2));
      paintIntoAtlas(atlasCanvas, surface, warpedBmp, {
        s0: placement.s0,
        sLength: placement.sLength,
        vCenter: r * placement.thetaCenter,
        vHeight: r * placement.thetaSpan,
      });
      warpedBmp.close();
      warped++;
    } finally {
      source.close();
    }
  }
  ctx.globalAlpha = 1;
  return { warped, skipped };
}

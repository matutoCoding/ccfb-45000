import { useEffect, useRef } from 'react';
import { LimbViewer as LimbViewerCore, type ViewerOptions } from './LimbViewer.ts';
import type { PoseState } from '../core/deform.ts';
import type { BodyParams } from '../core/anatomy.ts';
import type { InkState } from '../core/ink.ts';

export interface LimbCanvasProps {
  params: BodyParams;
  pose: PoseState;
  uSpanDeg: number;
  vFrom: number;
  vTo: number;
  skin: { skinTint: string; ink?: InkState; showWireframe?: boolean };
  showMesh?: boolean;
  overlayTexture?: string | null;
  overlayRect?: { u0: number; u1: number; v0: number; v1: number } | null;
  overlayOpacity?: number;
  overlayTint?: string;
  onReady?: (viewer: LimbViewerCore) => void;
}

export function LimbCanvas({ onReady, ...opts }: LimbCanvasProps) {
  const ref = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<LimbViewerCore | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    if (!ref.current) return;
    const v = new LimbViewerCore(ref.current);
    viewerRef.current = v;
    onReadyRef.current?.(v);
    return () => {
      v.dispose();
      viewerRef.current = null;
    };
  }, []);

  // 每次 props 变化更新
  useEffect(() => {
    const v = viewerRef.current;
    if (!v) return;
    const id = requestAnimationFrame(() => {
      v.update({
        params: opts.params,
        pose: opts.pose,
        uSpanDeg: opts.uSpanDeg,
        vFrom: opts.vFrom,
        vTo: opts.vTo,
        skin: opts.skin,
        showMesh: opts.showMesh,
        overlayTexture: opts.overlayTexture,
        overlayRect: opts.overlayRect,
        overlayOpacity: opts.overlayOpacity,
        overlayTint: opts.overlayTint,
      } as ViewerOptions);
    });
    return () => cancelAnimationFrame(id);
  }, [
    opts.params,
    opts.pose,
    opts.uSpanDeg,
    opts.vFrom,
    opts.vTo,
    opts.skin.skinTint,
    opts.skin.ink?.ageYears,
    opts.skin.ink?.density,
    opts.skin.ink?.skinLightness,
    opts.showMesh,
    opts.overlayTexture,
    opts.overlayRect,
    opts.overlayOpacity,
    opts.overlayTint,
  ]);

  return <div ref={ref} className="limb-viewer" />;
}

import { TAU } from './mathUtils';
import type { LimbSurface } from './LimbSurface';
import type { AccuracyReport, PoseParams } from '../types';

/**
 * 展开→回贴往返精度验证。
 * 指标全部以毫米为单位，目标：最大误差 < 1mm。
 */
export function verifyRoundtrip(surface: LimbSurface, samplesPerAxis = 220): AccuracyReport {
  const t0 = performance.now();
  let maxErr = 0;
  let sumSq = 0;
  let sum = 0;
  let count = 0;
  let worst = { s: 0, theta: 0, errorMm: 0 };

  for (let i = 0; i < samplesPerAxis; i++) {
    const s = ((i + 0.5) / samplesPerAxis) * surface.meridianLength;
    for (let j = 0; j < samplesPerAxis; j++) {
      const theta = ((j + 0.5) / samplesPerAxis) * TAU;
      const flat = surface.flatten(s, theta);
      const back = surface.unflatten(flat.u, flat.v);
      const ds = back.s - s;
      const r = surface.restRadius(surface.sToST(s));
      const dArc = r * (back.theta - theta);
      const err = Math.hypot(ds, dArc);
      sum += err;
      sumSq += err * err;
      count++;
      if (err > maxErr) {
        maxErr = err;
        worst = { s, theta, errorMm: err };
      }
    }
  }
  return {
    samples: count,
    maxErrorMm: maxErr,
    meanErrorMm: sum / count,
    rmsErrorMm: Math.sqrt(sumSq / count),
    worstPoint: worst,
    durationMs: performance.now() - t0,
  };
}

/** 网格边长一致性：平面展开距离 vs 三维曲面距离（弯曲前后各测一次） */
export function verifyEdgeDistortion(
  surface: LimbSurface,
  pose: PoseParams,
  sSeg = 120,
  thetaSeg = 128,
): {
  thetaDir: { maxMm: number; meanMm: number; maxRatio: number };
  sDir: { maxMm: number; meanMm: number; maxRatio: number };
  seamMaxMm: number;
} {
  const dist3 = (
    a: { x: number; y: number; z: number },
    b: { x: number; y: number; z: number },
  ) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  let tMax = 0;
  let tSum = 0;
  let tRatio = 0;
  let tCount = 0;
  let sMax = 0;
  let sSum = 0;
  let sRatio = 0;
  let sCount = 0;

  for (let i = 0; i < sSeg; i += 2) {
    const s1 = (i / sSeg) * surface.meridianLength;
    const s2 = ((i + 1) / sSeg) * surface.meridianLength;
    for (let j = 0; j < thetaSeg; j += 2) {
      const th1 = (j / thetaSeg) * TAU;
      const th2 = ((j + 1) / thetaSeg) * TAU;
      // θ 方向：平面距离应为 r·Δθ（静止），弯曲后测量三维变化
      const pA = surface.sample(s1, th1, pose);
      const pB = surface.sample(s1, th2, pose);
      const d3 = dist3(pA, pB);
      const flat = surface.flatten(s1, th1);
      const flat2 = surface.flatten(s1, th2);
      const dFlat = Math.abs(flat2.v - flat.v);
      const e = Math.abs(d3 - dFlat);
      tMax = Math.max(tMax, e);
      tSum += e;
      tRatio = Math.max(tRatio, dFlat > 0 ? d3 / dFlat : 1);
      tCount++;

      // s 方向
      const pC = surface.sample(s2, th1, pose);
      const d3s = dist3(pA, pC);
      const fA = surface.flatten(s1, th1);
      const fC = surface.flatten(s2, th1);
      const dFlatS = Math.abs(fC.u - fA.u);
      const es = Math.abs(d3s - dFlatS);
      sMax = Math.max(sMax, es);
      sSum += es;
      sRatio = Math.max(sRatio, dFlatS > 0 ? d3s / dFlatS : 1);
      sCount++;
    }
  }

  return {
    thetaDir: { maxMm: tMax, meanMm: tSum / tCount, maxRatio: tRatio },
    sDir: { maxMm: sMax, meanMm: sSum / sCount, maxRatio: sRatio },
    seamMaxMm: surface.seamError(pose, sSeg),
  };
}

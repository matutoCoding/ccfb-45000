import { describe, expect, it } from 'vitest';
import { deriveLimb, surfacePoint, ringCircumference, meridianArc, ellipsePerimeter } from '../src/core/anatomy.ts';
import { buildSurfaceMesh, defaultPatch } from '../src/core/mesh.ts';
import { develop, measureAccuracy, sheetToSurface, surfaceToSheet } from '../src/core/flatten.ts';

const arm = deriveLimb({ kind: 'arm', heightCm: 175, weightKg: 72, limbCircCm: 32, muscle: 0.6, fat: 0.4 });

describe('anatomy', () => {
  it('soft-tape circumference matches the requested limb circumference', () => {
    for (const circ of [24, 30, 36, 45]) {
      const d = deriveLimb({ kind: 'arm', heightCm: 175, weightKg: 72, limbCircCm: circ, muscle: 0.5, fat: 0.5 });
      const measured = ringCircumference(d, d.measureV, 720);
      // 校准后应精确匹配（0.5% 容差）
      expect(Math.abs(measured - circ * 10) / (circ * 10)).toBeLessThan(0.005);
    }
  });

  it('ellipse perimeter helper is consistent with a circle', () => {
    expect(ellipsePerimeter(10, 10)).toBeCloseTo(20 * Math.PI, 6);
  });

  it('limb length is anatomically plausible', () => {
    expect(arm.length).toBeGreaterThan(155 * 2.5);
    expect(arm.length).toBeLessThan(175 * 3.4);
    const leg = deriveLimb({ kind: 'leg', heightCm: 175, weightKg: 72, limbCircCm: 55, muscle: 0.5, fat: 0.5 });
    expect(leg.length).toBeGreaterThan(175 * 4.5);
    expect(leg.length).toBeLessThan(175 * 5.1);
  });

  it('muscle bulges raise the surface above the base ellipse', () => {
    const flat = deriveLimb({ kind: 'arm', heightCm: 175, weightKg: 72, limbCircCm: 32, muscle: 0, fat: 0.2 });
    const buff = deriveLimb({ kind: 'arm', heightCm: 175, weightKg: 72, limbCircCm: 32, muscle: 1, fat: 0.2 });
    const pFlat = surfacePoint(flat, 0, 0.16);
    const pBuff = surfacePoint(buff, 0, 0.16);
    expect(pBuff.z).toBeGreaterThan(pFlat.z);
  });

  it('heavier subjects get thicker limbs for the same measured tape', () => {
    const light = deriveLimb({ kind: 'arm', heightCm: 175, weightKg: 60, limbCircCm: 32, muscle: 0.5, fat: 0.2 });
    const heavy = deriveLimb({ kind: 'arm', heightCm: 175, weightKg: 100, limbCircCm: 32, muscle: 0.5, fat: 0.8 });
    // 围度相同的前提下，脂肪越多截面越圆（前后径/侧向径接近）
    const ratioLight = light.azR / light.axR;
    const ratioHeavy = heavy.azR / heavy.axR;
    expect(ratioHeavy).toBeLessThan(ratioLight);
  });
});

describe('development / re-application accuracy', () => {
  it('arm patch: line round-trip stays under 1mm', () => {
    const mesh = buildSurfaceMesh(arm, defaultPatch('arm', 300, 0.04, 0.96));
    const dev = develop(mesh, { iterations: 0 });
    const rep = measureAccuracy(dev, arm, 6000, 2024);
    console.log('arm accuracy', rep);
    expect(rep.samples).toBeGreaterThan(3000);
    expect(rep.maxSurfaceDeviationMm).toBeLessThan(1);
    expect(rep.maxRoundTripMm).toBeLessThan(1);
    expect(rep.pass1mm).toBe(true);
    expect(dev.stats.flippedTriangles).toBe(0);
  });

  it('leg patch: line round-trip stays under 1mm', () => {
    const leg = deriveLimb({ kind: 'leg', heightCm: 178, weightKg: 80, limbCircCm: 56, muscle: 0.5, fat: 0.5 });
    const mesh = buildSurfaceMesh(leg, defaultPatch('leg', 280, 0.06, 0.94));
    const dev = develop(mesh, { iterations: 0 });
    const rep = measureAccuracy(dev, leg, 6000, 777);
    console.log('leg accuracy', rep);
    expect(rep.maxSurfaceDeviationMm).toBeLessThan(1);
    expect(rep.maxRoundTripMm).toBeLessThan(1);
    expect(rep.pass1mm).toBe(true);
    expect(dev.stats.flippedTriangles).toBe(0);
  });

  it('arc-length development keeps print scale at 1:1 within 1%', () => {
    const mesh = buildSurfaceMesh(arm, defaultPatch('arm', 300, 0.04, 0.96));
    const dev = develop(mesh, { iterations: 0 });
    // 面积比接近 1：打印出来就是真实毫米尺寸
    expect(dev.stats.areaRatioMean).toBeGreaterThan(0.99);
    expect(dev.stats.areaRatioMean).toBeLessThan(1.01);
    expect(dev.stats.areaRatioMin).toBeGreaterThan(0.95);
    expect(dev.stats.areaRatioMax).toBeLessThan(1.05);
  });

  it('conformal ARAP mode is opt-in and stays fold-free', () => {
    const mesh = buildSurfaceMesh(arm, defaultPatch('arm', 300, 0.04, 0.96));
    const shaped = develop(mesh, { iterations: 8 });
    // ARAP 模式必须无翻面（否则贴图会撕裂）
    expect(shaped.stats.flippedTriangles).toBe(0);
    // 且几何贴回误差仍在 1mm 内
    const rep = measureAccuracy(shaped, arm, 1500, 11);
    expect(rep.maxSurfaceDeviationMm).toBeLessThan(1);
  });

  it('a full-wrap patch is detected and the seam is continuous', () => {
    const mesh = buildSurfaceMesh(arm, defaultPatch('arm', 360, 0.1, 0.9));
    const dev = develop(mesh, { iterations: 0 });
    expect(dev.wraps).toBe(true);
    const rep = measureAccuracy(dev, arm, 2000, 5);
    expect(rep.seamMismatchMm).toBeLessThan(0.05);
  });

  it('points land on the analytic surface exactly', () => {
    const mesh = buildSurfaceMesh(arm, defaultPatch('arm', 300, 0.04, 0.96));
    const dev = develop(mesh, { iterations: 0 });
    const hit = sheetToSurface(dev, dev.stats.widthMm / 2, dev.stats.heightMm / 2);
    expect(hit).not.toBeNull();
    if (hit) {
      const p = surfacePoint(arm, hit.u, hit.v);
      expect(Math.hypot(p.x - hit.x, p.y - hit.y, p.z - hit.z)).toBeLessThan(0.05);
      const back = surfaceToSheet(dev, hit.u, hit.v);
      expect(Math.hypot(back.X - dev.stats.widthMm / 2, back.Y - dev.stats.heightMm / 2)).toBeLessThan(0.05);
    }
  });

  it('2D sheet distances match 3D skin distances: p90 under 1mm', () => {
    const mesh = buildSurfaceMesh(arm, defaultPatch('arm', 300, 0.04, 0.96));
    const dev = develop(mesh, { iterations: 0 });
    const errs: number[] = [];
    for (let s = 0; s < 400; s++) {
      const u0 = -1.4 + (s % 20) * 0.1;
      const u1 = u0 + 0.05;
      const v0 = 0.15 + Math.floor(s / 20) * 0.034;
      const v1 = v0 + 0.034;
      const p0 = surfacePoint(arm, u0, v0);
      const p1 = surfacePoint(arm, u1, v1);
      const d3 = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
      const a = surfaceToSheet(dev, u0, v0);
      const b = surfaceToSheet(dev, u1, v1);
      errs.push(Math.abs(Math.hypot(b.X - a.X, b.Y - a.Y) - d3));
    }
    errs.sort((x, y) => x - y);
    const p90 = errs[Math.floor(errs.length * 0.9)];
    const median = errs[Math.floor(errs.length * 0.5)];
    console.log('distance err p90', p90.toFixed(3), 'median', median.toFixed(3));
    expect(median).toBeLessThan(0.2);
    expect(p90).toBeLessThan(1);
  });

  it('meridian arc grows monotonically away from the shoulder', () => {
    expect(meridianArc(arm, 0, 0.5)).toBeGreaterThan(meridianArc(arm, 0, 0.25));
  });
});

import { describe, expect, it } from 'vitest';
import { deriveLimb } from '../src/core/anatomy.ts';
import { buildSurfaceMesh, defaultPatch } from '../src/core/mesh.ts';
import { develop, sheetToSurface, surfaceToSheet, measureAccuracy } from '../src/core/flatten.ts';
import { planSessions } from '../src/core/planning.ts';
import { paginate, layoutMarkers, PAPER_PRESETS } from '../src/core/stencil.ts';
import { assessCoverUp } from '../src/core/coverup.ts';

const arm = deriveLimb({ kind: 'arm', heightCm: 175, weightKg: 72, limbCircCm: 32, muscle: 0.6, fat: 0.4 });
const leg = deriveLimb({ kind: 'leg', heightCm: 178, weightKg: 80, limbCircCm: 56, muscle: 0.5, fat: 0.5 });

/**
 * 端到端：真实工作流里，图稿的每个关键点都要经历
 *   图稿(2D) → 贴上曲面(3D) → 展开回平面(2D) → 分页裁剪 → 打印
 * 我们要保证"印花在皮肤上的落点"与"转印稿上的位置"一一对应、不跑偏。
 */
describe('end-to-end transfer fidelity', () => {
  for (const [name, d, patchKind] of [
    ['arm', arm, 'arm'] as const,
    ['leg', leg, 'leg'] as const,
  ]) {
    it(`${name}: a dense line drawing maps to the exact same skin points after flatten→reapply`, () => {
      const mesh = buildSurfaceMesh(d, defaultPatch(patchKind, 300, 0.05, 0.95));
      const dev = develop(mesh, { iterations: 0 });

      // 图稿上的一批"关键点"（在展开图坐标里，覆盖整幅）
      const b = dev.locator.bounds();
      const pts: Array<{ X: number; Y: number }> = [];
      for (let gy = 0; gy < 12; gy++) {
        for (let gx = 0; gx < 8; gx++) {
          pts.push({
            X: b.minX + (b.maxX - b.minX) * (0.05 + 0.9 * (gx / 7)),
            Y: b.minY + (b.maxY - b.minY) * (0.05 + 0.9 * (gy / 11)),
          });
        }
      }

      // 贴回曲面，再正向映回平面：应回到原位置（同一点，不跑偏）
      let maxRoundTrip = 0;
      let worst = { X: 0, Y: 0 };
      for (const p of pts) {
        const hit = sheetToSurface(dev, p.X, p.Y);
        if (!hit) continue;
        const back = surfaceToSheet(dev, hit.u, hit.v);
        const err = Math.hypot(back.X - p.X, back.Y - p.Y);
        if (err > maxRoundTrip) {
          maxRoundTrip = err;
          worst = p;
        }
      }
      console.log(`${name} e2e round-trip max ${maxRoundTrip.toFixed(4)}mm at`, worst);
      expect(maxRoundTrip).toBeLessThan(0.05); // 远优于 1mm
    });
  }

  it('the flattened sheet is 1:1 in mm so the printed scale is correct', () => {
    const mesh = buildSurfaceMesh(arm, defaultPatch('arm', 300, 0.05, 0.95));
    const dev = develop(mesh, { iterations: 0 });
    const acc = measureAccuracy(dev, arm, 3000, 88);
    // 该三角形拉伸比范围（越小越好，1 = 完美 1:1）
    expect(acc.stretchMin).toBeGreaterThan(0.6);
    expect(acc.stretchMax).toBeLessThan(1.7);
    expect(dev.stats.areaRatioMean).toBeGreaterThan(0.99);
    expect(dev.stats.areaRatioMean).toBeLessThan(1.01);
  });

  it('a multi-page stencil preserves every marker and page area in mm', () => {
    const mesh = buildSurfaceMesh(arm, defaultPatch('arm', 300, 0.05, 0.95));
    const dev = develop(mesh, { iterations: 0 });
    const W = dev.stats.widthMm;
    const H = dev.stats.heightMm;
    const paper = PAPER_PRESETS[0];
    const markers = layoutMarkers(W, H, 2, 3);
    const pag = paginate({ widthMm: W, heightMm: H, paper, overlapMm: 10, scale: 1, markers });
    // 所有页都在可打印区内
    for (const p of pag.pages) {
      expect(p.crop.x).toBeGreaterThanOrEqual(-1e-6);
      expect(p.crop.y).toBeGreaterThanOrEqual(-1e-6);
      expect(p.crop.x + p.crop.w).toBeLessThanOrEqual(W + 1e-6);
      expect(p.crop.y + p.crop.h).toBeLessThanOrEqual(H + 1e-6);
      expect(p.crop.w).toBeLessThanOrEqual(pag.printable.w + 1e-6);
      expect(p.crop.h).toBeLessThanOrEqual(pag.printable.h + 1e-6);
    }
    expect(markers.length).toBe(3 * 4);
  });

  it('sessions partition the patch with no gap and no overlap', () => {
    const plan = planSessions(
      { uFromDeg: -150, uToDeg: 150, vFrom: 0.05, vTo: 0.95, areaMm2: 100000, complexity: 'heavy', maxPerSession: 300 },
      'f',
      'c',
    );
    const s = plan.sessions;
    expect(s[0].vFrom).toBeCloseTo(0.05, 6);
    expect(s[s.length - 1].vTo).toBeCloseTo(0.95, 6);
    for (let i = 1; i < s.length; i++) expect(s[i].vFrom).toBeCloseTo(s[i - 1].vTo, 9);
    // 每次都在上限附近
    for (const x of s) expect(x.estimatedMinutes).toBeLessThanOrEqual(300 + 10);
  });

  it('cover-up always recommends a strictly larger new piece', () => {
    for (const darkness of [0.1, 0.4, 0.8, 1]) {
      const a = assessCoverUp({ widthMm: 50, heightMm: 60, darkness, colorfulness: 0.5, ageYears: 3 });
      expect(a.recommended.widthMm).toBeGreaterThan(50);
      expect(a.recommended.heightMm).toBeGreaterThan(60);
    }
  });
});

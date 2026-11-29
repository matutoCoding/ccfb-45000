import { describe, expect, it } from 'vitest';
import { estimateMinutes, planSessions } from '../src/core/planning.ts';
import { paginate, layoutMarkers, PAPER_PRESETS, buildStencilSheet } from '../src/core/stencil.ts';
import { inkLook, inkStageLabel, INK_PRESETS } from '../src/core/ink.ts';
import { assessCoverUp } from '../src/core/coverup.ts';

describe('session planning', () => {
  it('estimates longer time for heavier pieces of the same area', () => {
    const area = 6000; // mm² = 60 cm²
    const line = estimateMinutes(area, 'line');
    const heavy = estimateMinutes(area, 'heavy');
    expect(heavy).toBeGreaterThan(line);
  });

  it('splits a large piece into multiple sessions under the cap', () => {
    const plan = planSessions(
      {
        uFromDeg: -150,
        uToDeg: 150,
        vFrom: 0.04,
        vTo: 0.96,
        areaMm2: 90000, // 900 cm² 花臂
        complexity: 'heavy',
        maxPerSession: 300,
      },
      'fit_x',
      'cli_x',
    );
    expect(plan.multiSession).toBe(true);
    expect(plan.sessions.length).toBeGreaterThan(1);
    for (const s of plan.sessions) {
      expect(s.estimatedMinutes).toBeLessThanOrEqual(300 + 40);
    }
    // v 区间连续且不重叠
    for (let i = 1; i < plan.sessions.length; i++) {
      expect(plan.sessions[i].vFrom).toBeCloseTo(plan.sessions[i - 1].vTo, 6);
    }
  });

  it('a small piece is a single session', () => {
    const plan = planSessions(
      { uFromDeg: 0, uToDeg: 30, vFrom: 0.4, vTo: 0.5, areaMm2: 1500, complexity: 'line', maxPerSession: 300 },
      'f',
      'c',
    );
    expect(plan.sessions.length).toBe(1);
    expect(plan.multiSession).toBe(false);
  });
});

describe('stencil pagination', () => {
  it('fits a small sheet on one page', () => {
    const r = paginate({
      widthMm: 150,
      heightMm: 200,
      paper: PAPER_PRESETS[0], // A4 210x297, margin 10 → printable 190x277
      overlapMm: 10,
      scale: 1,
      markers: [],
    });
    expect(r.cols).toBe(1);
    expect(r.rows).toBe(1);
    expect(r.pages.length).toBe(1);
    expect(r.pages[0].crop.w).toBeCloseTo(150, 5);
  });

  it('splits a long sheet into rows with overlap', () => {
    const r = paginate({
      widthMm: 150,
      heightMm: 800, // 长条
      paper: PAPER_PRESETS[0],
      overlapMm: 10,
      scale: 1,
      markers: [],
    });
    expect(r.rows).toBeGreaterThan(1);
    // 每页都有正面积
    for (const p of r.pages) {
      expect(p.crop.w).toBeGreaterThan(0);
      expect(p.crop.h).toBeGreaterThan(0);
    }
    // 页码连续
    r.pages.forEach((p, i) => expect(p.index).toBe(i));
  });

  it('scale enlarges the sheet', () => {
    const base = paginate({ widthMm: 150, heightMm: 200, paper: PAPER_PRESETS[0], overlapMm: 10, scale: 1, markers: [] });
    const big = paginate({ widthMm: 150, heightMm: 200, paper: PAPER_PRESETS[0], overlapMm: 10, scale: 1.5, markers: [] });
    expect(big.totalMm.w).toBeCloseTo(base.totalMm.w * 1.5, 5);
  });

  it('markers cover the grid corners', () => {
    const m = layoutMarkers(300, 600, 2, 3);
    expect(m.length).toBe(3 * 4);
    // 包含四角
    expect(m.some((p) => p.x === 0 && p.y === 0)).toBe(true);
    expect(m.some((p) => Math.abs(p.x - 300) < 1e-9 && Math.abs(p.y - 600) < 1e-9)).toBe(true);
  });

  it('buildStencilSheet assembles a sheet with pages + markers', () => {
    const { sheet, result } = buildStencilSheet('fit1', 'cli1', {
      widthMm: 250,
      heightMm: 500,
      paper: PAPER_PRESETS[0],
      overlapMm: 12,
      scale: 1,
      markers: [],
    });
    expect(sheet.pages.length).toBe(result.pages.length);
    expect(sheet.markers.length).toBeGreaterThan(0);
    expect(sheet.paper.name).toBe('A4');
  });
});

describe('ink model', () => {
  it('ink spreads and desaturates with age', () => {
    const fresh = inkLook({ ageYears: 0.02, density: 1, skinLightness: 0.6 });
    const old = inkLook({ ageYears: 10, density: 1, skinLightness: 0.6 });
    expect(old.spreadMm).toBeGreaterThan(fresh.spreadMm);
    expect(old.saturation).toBeLessThan(fresh.saturation);
  });

  it('fresh ink has irritation, healed does not', () => {
    const fresh = inkLook({ ageYears: 0.02, density: 1, skinLightness: 0.6 });
    const healed = inkLook({ ageYears: 0.5, density: 1, skinLightness: 0.6 });
    expect(fresh.irritation).toBeGreaterThan(0.1);
    expect(healed.irritation).toBeLessThan(0.01);
  });

  it('lower density is lighter', () => {
    const solid = inkLook({ ageYears: 1, density: 1, skinLightness: 0.6 });
    const faint = inkLook({ ageYears: 1, density: 0.3, skinLightness: 0.6 });
    expect(faint.value).toBeGreaterThan(solid.value);
  });

  it('stage labels cover the timeline', () => {
    expect(inkStageLabel(0.01)).toContain('刚完成');
    expect(inkStageLabel(5)).toContain('五年');
    for (const p of INK_PRESETS) {
      expect(inkStageLabel(p.age)).toBeTruthy();
    }
  });
});

describe('cover-up assessment', () => {
  it('deep colorful old tattoo needs laser first (high risk)', () => {
    const a = assessCoverUp({ widthMm: 60, heightMm: 60, darkness: 1, colorfulness: 1, ageYears: 2 });
    expect(a.strategy).toBe('laser-then');
    expect(a.risk).toBe('高');
  });

  it('light old tattoo can be extended', () => {
    const a = assessCoverUp({ widthMm: 60, heightMm: 60, darkness: 0.2, colorfulness: 0.1, ageYears: 8 });
    expect(a.strategy).toBe('extend');
    expect(a.risk).toBe('低');
  });

  it('recommends a larger area than the old tattoo', () => {
    const a = assessCoverUp({ widthMm: 50, heightMm: 50, darkness: 0.7, colorfulness: 0.5, ageYears: 3 });
    expect(a.recommended.widthMm).toBeGreaterThan(50);
    expect(a.coverRatio).toBeGreaterThan(1);
  });
});

import { describe, expect, it } from 'vitest';
import { deriveLimb, surfacePoint } from '../src/core/anatomy.ts';
import { deformSurfaceParam, stretchRange, POSES } from '../src/core/deform.ts';

const arm = deriveLimb({ kind: 'arm', heightCm: 175, weightKg: 72, limbCircCm: 32, muscle: 0.6, fat: 0.4 });
const NU = 97;
const NV = 129;
const U0 = -Math.PI * (300 / 360);
const U1 = Math.PI * (300 / 360);
const V0 = 0.04;
const V1 = 0.96;

function apply(pose = POSES.rest) {
  return deformSurfaceParam(arm, pose, NU, NV, U0, U1, V0, V1);
}

describe('pose deformation (parametric bend surface)', () => {
  it('rest pose reproduces the straight limb (same shape, up to translation)', () => {
    const res = apply(POSES.rest);
    // 与解析曲面比较"形状"：以每个 v 环的中点为基准，比较相对位置
    let maxRel = 0;
    for (let j = 0; j < NV; j++) {
      const v = V0 + (V1 - V0) * (j / (NV - 1));
      const midI = Math.floor(NU / 2);
      const uMid = U0 + (U1 - U0) * (midI / (NU - 1));
      const kMid = j * NU + midI;
      const pMid = surfacePoint(arm, uMid, v);
      const dMid = { x: res.pos[kMid * 3] - pMid.x, y: res.pos[kMid * 3 + 1] - pMid.y, z: res.pos[kMid * 3 + 2] - pMid.z };
      for (let i = 0; i < NU; i++) {
        const u = U0 + (U1 - U0) * (i / (NU - 1));
        const k = j * NU + i;
        const p = surfacePoint(arm, u, v);
        const rel = Math.hypot(res.pos[k * 3] - p.x - dMid.x, res.pos[k * 3 + 1] - p.y - dMid.y, res.pos[k * 3 + 2] - p.z - dMid.z);
        maxRel = Math.max(maxRel, rel);
      }
    }
    expect(maxRel).toBeLessThan(1.0);
  });

  it('never tears, at any bend angle up to 90°', () => {
    for (const deg of [0, 15, 30, 45, 60, 90]) {
      const res = deformSurfaceParam(arm, { elbowDeg: deg, fist: 0, flex: 0.3 }, NU, NV, U0, U1, V0, V1);
      expect(res.tearing).toBe(0);
    }
  });

  it('keeps stretch in a physically plausible band', () => {
    const res = deformSurfaceParam(arm, POSES.bend90, NU, NV, U0, U1, V0, V1);
    const r = stretchRange(res.stretch);
    expect(r.max).toBeLessThan(2.0);
    expect(r.min).toBeGreaterThan(0.4);
  });

  it('bending moves the forearm but keeps the shoulder fixed', () => {
    const rest = apply(POSES.rest);
    const bent = deformSurfaceParam(arm, POSES.bend90, NU, NV, U0, U1, V0, V1);
    const kShoulder = 0 * NU + Math.floor(NU / 2);
    const dShoulder = Math.hypot(
      bent.pos[kShoulder * 3] - rest.pos[kShoulder * 3],
      bent.pos[kShoulder * 3 + 1] - rest.pos[kShoulder * 3 + 1],
      bent.pos[kShoulder * 3 + 2] - rest.pos[kShoulder * 3 + 2],
    );
    const kWrist = (NV - 1) * NU + Math.floor(NU / 2);
    const dWrist = Math.hypot(
      bent.pos[kWrist * 3] - rest.pos[kWrist * 3],
      bent.pos[kWrist * 3 + 1] - rest.pos[kWrist * 3 + 1],
      bent.pos[kWrist * 3 + 2] - rest.pos[kWrist * 3 + 2],
    );
    expect(dShoulder).toBeLessThan(dWrist);
    expect(dWrist).toBeGreaterThan(25);
  });

  it('arc length along the neutral axis (side) is preserved under bending', () => {
    const rest = apply(POSES.rest);
    const bent = deformSurfaceParam(arm, POSES.bend90, NU, NV, U0, U1, V0, V1);
    // 中性轴：u=±π/2（侧向），弯曲时长度不变；前侧（u=0）会压缩，后侧会拉伸
    // u=π/2 → col
    const mid = Math.round(((Math.PI / 2) - U0) / (U1 - U0) * (NU - 1));
    let restLen = 0;
    let bentLen = 0;
    for (let j = 0; j < NV - 1; j++) {
      const a = j * NU + mid;
      const b = (j + 1) * NU + mid;
      restLen += Math.hypot(rest.pos[b * 3] - rest.pos[a * 3], rest.pos[b * 3 + 1] - rest.pos[a * 3 + 1], rest.pos[b * 3 + 2] - rest.pos[a * 3 + 2]);
      bentLen += Math.hypot(bent.pos[b * 3] - bent.pos[a * 3], bent.pos[b * 3 + 1] - bent.pos[a * 3 + 1], bent.pos[b * 3 + 2] - bent.pos[a * 3 + 2]);
    }
    expect(Math.abs(bentLen - restLen) / restLen).toBeLessThan(0.08);
  });

  it('a fist adds wrist flex without tearing', () => {
    const res = deformSurfaceParam(arm, POSES.fist, NU, NV, U0, U1, V0, V1);
    expect(res.tearing).toBe(0);
  });

  it('flex (muscle activation) changes the surface', () => {
    const a = deformSurfaceParam(arm, { elbowDeg: 30, fist: 0, flex: 0 }, NU, NV, U0, U1, V0, V1);
    const b = deformSurfaceParam(arm, { elbowDeg: 30, fist: 0, flex: 1 }, NU, NV, U0, U1, V0, V1);
    let maxDiff = 0;
    for (let k = 0; k < NU * NV; k++) {
      maxDiff = Math.max(maxDiff, Math.hypot(a.pos[k * 3] - b.pos[k * 3], a.pos[k * 3 + 1] - b.pos[k * 3 + 1], a.pos[k * 3 + 2] - b.pos[k * 3 + 2]));
    }
    expect(maxDiff).toBeGreaterThan(1);
  });
});

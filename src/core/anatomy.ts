// 参数化肢体曲面：身高/体重/围度/肌肉/脂肪 → 连续可微曲面 S(u,v)
//
// 坐标约定（右手系，Y 向下为沿肢体的方向）：
//   u ∈ [-π, π)：u=0 前侧(+Z)，u=π/2 外侧(+X)，u=±π 后侧(-Z)，u=-π/2 内侧(-X)
//   v ∈ [0, 1]：0 为近端（肩/髋），1 为远端（腕/踝）
//   全部单位 = 毫米

import {
  Vec3,
  catmull1D,
  clamp,
  lerp,
  v3,
  vcross,
  vnorm,
  vscale,
} from './math.ts';

export type LimbKind = 'arm' | 'leg';

export interface BodyParams {
  kind: LimbKind;
  heightCm: number;
  weightKg: number;
  limbCircCm: number; // 测量位置：上臂中段 / 大腿中段
  muscle: number; // 0..1
  fat: number; // 0..1
}

export interface BulgeLobe {
  u0: number;
  v0: number;
  su: number;
  sv: number;
  amp: number;
  /** 属于哪个屈肌分组，用于"发力"时额外隆起 */
  flexGroup?: 'biceps' | 'forearm' | 'calf' | null;
}

export interface LimbDerived {
  kind: LimbKind;
  params: BodyParams;
  length: number;
  jointV: number;
  wristV: number;
  measureV: number;
  axR: number;
  azR: number;
  keyV: number[];
  keyAx: number[];
  keyAz: number[];
  lobes: BulgeLobe[];
  /** 每 mm² 的体型因子，用于估算面积 */
  sizeScale: number;
}

/** 椭圆周长（Ramanujan 近似） */
export function ellipsePerimeter(a: number, b: number): number {
  const h = ((a - b) / (a + b)) ** 2;
  return Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
}

/** 由椭圆周长与轴比反解侧向半径 a（b = k·a） */
export function radiusFromPerimeter(perimeter: number, k: number): number {
  // 二分求解，稳健且与周长定义严格一致
  let lo = perimeter / (2 * Math.PI * Math.max(1, k)) * 0.5;
  let hi = perimeter / (2 * Math.PI) * 4;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const p = ellipsePerimeter(mid, mid * k);
    if (p < perimeter) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const ARM_KEY_V = [0, 0.08, 0.18, 0.3, 0.355, 0.4, 0.5, 0.65, 0.8, 0.92, 1.0];
const ARM_KEY_AX = [1.0, 1.03, 1.0, 0.9, 0.865, 0.93, 0.9, 0.77, 0.66, 0.56, 0.52];
const ARM_KEY_AZ = [1.0, 1.05, 1.0, 0.9, 0.86, 0.94, 0.92, 0.78, 0.67, 0.56, 0.5];

const LEG_KEY_V = [0, 0.1, 0.22, 0.34, 0.45, 0.5, 0.54, 0.62, 0.68, 0.78, 0.88, 1.0];
const LEG_KEY_AX = [1.04, 1.07, 1.0, 0.91, 0.81, 0.77, 0.79, 0.83, 0.8, 0.62, 0.49, 0.45];
const LEG_KEY_AZ = [1.05, 1.09, 1.0, 0.9, 0.8, 0.75, 0.78, 0.86, 0.84, 0.64, 0.5, 0.44];

export function deriveLimb(p: BodyParams): LimbDerived {
  const hMm = clamp(p.heightCm, 140, 215) * 10;
  const kind = p.kind;
  const circMm = p.limbCircCm * 10;

  // 脂肪越少，前后径/侧向径比例越大（更"扁"）
  const k = kind === 'arm' ? lerp(1.1, 1.03, clamp(p.fat, 0, 1)) : lerp(1.14, 1.05, clamp(p.fat, 0, 1));
  const axR = radiusFromPerimeter(circMm, k);
  const azR = axR * k;

  const length =
    kind === 'arm'
      ? 0.328 * hMm * lerp(0.975, 1.02, clamp((p.heightCm - 150) / 60, 0, 1))
      : 0.491 * hMm;

  const jointV = kind === 'arm' ? 0.355 : 0.5;
  const measureV = kind === 'arm' ? 0.18 : 0.22;

  const muscleGain = lerp(0.5, 1.3, clamp(p.muscle, 0, 1));
  const fatSoften = lerp(1.0, 0.5, clamp(p.fat, 0, 1));
  const bulgeScale = muscleGain * fatSoften;

  const weightNudge = clamp((p.weightKg - 70) / 60, -0.35, 0.5);
  const softScale = 1 + Math.max(0, weightNudge) * 0.05 * (1 - clamp(p.muscle, 0, 1) * 0.5);

  const armLobes: BulgeLobe[] = [
    { u0: 0.0, v0: 0.16, su: 0.85, sv: 0.1, amp: 0.155, flexGroup: 'biceps' },
    { u0: -0.55, v0: 0.19, su: 0.65, sv: 0.09, amp: 0.07, flexGroup: 'biceps' },
    { u0: Math.PI, v0: 0.17, su: 0.95, sv: 0.11, amp: 0.135, flexGroup: null },
    { u0: Math.PI / 2, v0: 0.08, su: 0.9, sv: 0.08, amp: 0.12, flexGroup: null },
    { u0: -Math.PI / 2, v0: 0.1, su: 0.8, sv: 0.07, amp: 0.06, flexGroup: null },
    { u0: Math.PI / 2, v0: 0.27, su: 0.55, sv: 0.07, amp: 0.05, flexGroup: null },
    { u0: -0.62, v0: 0.52, su: 0.75, sv: 0.1, amp: 0.2, flexGroup: 'forearm' },
    { u0: 0.4, v0: 0.5, su: 0.6, sv: 0.09, amp: 0.1, flexGroup: 'forearm' },
    { u0: Math.PI / 2, v0: 0.45, su: 0.6, sv: 0.08, amp: 0.115, flexGroup: null },
    { u0: 2.1, v0: 0.48, su: 0.7, sv: 0.1, amp: 0.1, flexGroup: null },
    { u0: Math.PI, v0: 0.355, su: 0.42, sv: 0.035, amp: 0.06, flexGroup: null },
  ];

  const legLobes: BulgeLobe[] = [
    { u0: 0.0, v0: 0.22, su: 0.9, sv: 0.14, amp: 0.14, flexGroup: null },
    { u0: Math.PI / 2, v0: 0.16, su: 0.75, sv: 0.12, amp: 0.19, flexGroup: null },
    { u0: Math.PI, v0: 0.18, su: 1.0, sv: 0.13, amp: 0.11, flexGroup: null },
    { u0: 0.0, v0: 0.49, su: 0.5, sv: 0.04, amp: 0.07, flexGroup: null },
    { u0: -0.9, v0: 0.66, su: 0.75, sv: 0.09, amp: 0.2, flexGroup: 'calf' },
    { u0: 1.0, v0: 0.63, su: 0.65, sv: 0.08, amp: 0.12, flexGroup: null },
    { u0: 0.0, v0: 0.74, su: 0.45, sv: 0.1, amp: -0.045, flexGroup: null },
  ];

  const baseLobes = kind === 'arm' ? armLobes : legLobes;
  const lobes = baseLobes.map((l) => ({ ...l, amp: l.amp * bulgeScale }));

  const d0: LimbDerived = {
    kind,
    params: p,
    length,
    jointV,
    wristV: 1,
    measureV,
    axR,
    azR,
    keyV: kind === 'arm' ? ARM_KEY_V : LEG_KEY_V,
    keyAx: (kind === 'arm' ? ARM_KEY_AX : LEG_KEY_AX).map((x) => x * axR * softScale),
    keyAz: (kind === 'arm' ? ARM_KEY_AZ : LEG_KEY_AZ).map((x) => x * azR * softScale),
    lobes,
    sizeScale: 1,
  };

  // 校准：软尺在"测量位置"绕一圈会包含肌肉隆起，因此参数剖面的基础半径
  // 需要按 (目标围度 / 当前实测围度) 缩放，使实测围度精确等于输入围度。
  const measured = ringCircumference(d0, measureV, 360);
  const calib = circMm / Math.max(measured, 1e-6);
  // 只缩放半径（不改隆起形状），一次缩放即可，因为围度与半径近似线性
  return {
    ...d0,
    axR: axR * calib,
    azR: azR * calib,
    keyAx: d0.keyAx.map((x) => x * calib),
    keyAz: d0.keyAz.map((x) => x * calib),
  };
}

/** 沿 v 的截面半径（Catmull-Rom 平滑） */
export function radiiAt(d: LimbDerived, v: number): { ax: number; az: number } {
  return {
    ax: Math.max(2, catmull1D(d.keyAx, v)),
    az: Math.max(2, catmull1D(d.keyAz, v)),
  };
}

export function bulgeAt(d: LimbDerived, u: number, v: number, flex = 0): number {
  let b = 0;
  for (const l of d.lobes) {
    const du = Math.atan2(Math.sin(u - l.u0), Math.cos(u - l.u0));
    const dv = v - l.v0;
    const w = Math.exp(-0.5 * ((du / l.su) ** 2 + (dv / l.sv) ** 2));
    const flexBoost = l.flexGroup && flex > 0 ? 1 + flex * 0.55 : 1;
    b += l.amp * flexBoost * w;
  }
  return b;
}

/** 中心线（沿 Y 负方向），带极小自然曲度 */
export function centerline(d: LimbDerived, v: number): Vec3 {
  const t = clamp(v, -0.15, 1.15);
  const z = 3.0 * Math.sin(Math.PI * t) * (d.kind === 'arm' ? 1 : 0.6);
  const x = d.kind === 'leg' ? 1.5 * Math.sin(Math.PI * t) : 0;
  return v3(x, -d.length * t, z);
}

export function centerTangent(d: LimbDerived, v: number): Vec3 {
  const e = 1e-4;
  const a = centerline(d, Math.max(0, v - e));
  const b = centerline(d, Math.min(1, v + e));
  return vnorm({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z });
}

export function surfacePoint(d: LimbDerived, u: number, v: number, flex = 0): Vec3 {
  const { ax, az } = radiiAt(d, v);
  const m = 1 + bulgeAt(d, u, v, flex);
  const c = centerline(d, v);
  return {
    x: c.x + ax * m * Math.sin(u),
    y: c.y,
    z: c.z + az * m * Math.cos(u),
  };
}

export function surfaceNormal(d: LimbDerived, u: number, v: number): Vec3 {
  const eu = 1e-3;
  const ev = 2e-4;
  const pu = surfacePoint(d, u + eu, v);
  const mu = surfacePoint(d, u - eu, v);
  const pv = surfacePoint(d, u, Math.min(1, v + ev));
  const mv = surfacePoint(d, u, Math.max(0, v - ev));
  const du = vnorm({ x: pu.x - mu.x, y: pu.y - mu.y, z: pu.z - mu.z });
  const dv = vnorm({ x: pv.x - mv.x, y: pv.y - mv.y, z: pv.z - mv.z });
  let n = vnorm(vcross(du, dv));
  const radial = v3(Math.sin(u), 0, Math.cos(u));
  if (n.x * radial.x + n.z * radial.z < 0) n = vscale(n, -1);
  return n;
}

/** 沿母线的皮肤弧长（v0 → v1） */
export function meridianArc(d: LimbDerived, v0: number, v1: number, u = 0, samples = 96): number {
  let acc = 0;
  let prev = surfacePoint(d, u, v0);
  for (let i = 1; i <= samples; i++) {
    const v = lerp(v0, v1, i / samples);
    const p = surfacePoint(d, u, v);
    acc += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
    prev = p;
  }
  return acc;
}

/** 某一 v 处整圈周长（数值） */
export function ringCircumference(d: LimbDerived, v: number, samples = 256): number {
  let acc = 0;
  let prev = surfacePoint(d, -Math.PI, v);
  for (let i = 1; i <= samples; i++) {
    const u = -Math.PI + (2 * Math.PI * i) / samples;
    const p = surfacePoint(d, u, v);
    acc += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
    prev = p;
  }
  return acc;
}

/** 肢体表面积估计（mm²） */
export function limbArea(d: LimbDerived, v0 = 0, v1 = 1, nu = 64, nv = 64): number {
  let area = 0;
  const p = (u: number, v: number) => surfacePoint(d, u, v);
  for (let j = 0; j < nv; j++) {
    const va = lerp(v0, v1, j / nv);
    const vb = lerp(v0, v1, (j + 1) / nv);
    for (let i = 0; i < nu; i++) {
      const ua = -Math.PI + (2 * Math.PI * i) / nu;
      const ub = -Math.PI + (2 * Math.PI * (i + 1)) / nu;
      const a = p(ua, va);
      const b = p(ub, va);
      const c = p(ub, vb);
      const e = p(ua, vb);
      const t1 = vcross({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z });
      const t2 = vcross({ x: c.x - a.x, y: c.y - a.y, z: c.z - a.z }, { x: e.x - a.x, y: e.y - a.y, z: e.z - a.z });
      area += (Math.hypot(t1.x, t1.y, t1.z) + Math.hypot(t2.x, t2.y, t2.z)) / 2;
    }
  }
  return area;
}

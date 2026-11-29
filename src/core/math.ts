// 轻量向量 / 矩阵工具（核心几何不依赖 three.js，便于在 Worker 与测试中复用）

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export const vadd = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const vsub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const vscale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const vdot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const vcross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const vlen = (a: Vec3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
export const vdist = (a: Vec3, b: Vec3): number => vlen(vsub(a, b));
export const vlerp = (a: Vec3, b: Vec3, t: number): Vec3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});
export function vnorm(a: Vec3): Vec3 {
  const l = vlen(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0 || 1e-9), 0, 1);
  return t * t * (3 - 2 * t);
};
export const deg = (d: number): number => (d * Math.PI) / 180;

/** 角度归一化到 (-PI, PI] */
export function wrapPi(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x <= -Math.PI) x += Math.PI * 2;
  return x;
}

// ---------------------------------------------------------------------------
// 4x4 矩阵，行主序：m[row * 4 + col]
// ---------------------------------------------------------------------------
export type Mat4 = Float64Array;

export function matIdentity(): Mat4 {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function matMul(a: Mat4, b: Mat4): Mat4 {
  const o = new Float64Array(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      o[r * 4 + c] = s;
    }
  }
  return o;
}

export function matTranslate(x: number, y: number, z: number): Mat4 {
  const m = matIdentity();
  m[3] = x;
  m[7] = y;
  m[11] = z;
  return m;
}

export function matRotAxis(axis: Vec3, angle: number): Mat4 {
  const a = vnorm(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  const { x, y, z } = a;
  const m = new Float64Array(16);
  m[0] = t * x * x + c;
  m[1] = t * x * y - s * z;
  m[2] = t * x * z + s * y;
  m[4] = t * x * y + s * z;
  m[5] = t * y * y + c;
  m[6] = t * y * z - s * x;
  m[8] = t * x * z - s * y;
  m[9] = t * y * z + s * x;
  m[10] = t * z * z + c;
  m[15] = 1;
  return m;
}

/** 绕通过 pivot 的轴旋转 */
export function matRotAxisAt(axis: Vec3, angle: number, pivot: Vec3): Mat4 {
  return matMul(
    matTranslate(pivot.x, pivot.y, pivot.z),
    matMul(matRotAxis(axis, angle), matTranslate(-pivot.x, -pivot.y, -pivot.z)),
  );
}

export function matTransformPoint(m: Mat4, p: Vec3): Vec3 {
  const x = p.x;
  const y = p.y;
  const z = p.z;
  const w = m[12] * x + m[13] * y + m[14] * z + m[15] || 1;
  return {
    x: (m[0] * x + m[1] * y + m[2] * z + m[3]) / w,
    y: (m[4] * x + m[5] * y + m[6] * z + m[7]) / w,
    z: (m[8] * x + m[9] * y + m[10] * z + m[11]) / w,
  };
}

/** 变换方向（忽略平移） */
export function matTransformDir(m: Mat4, d: Vec3): Vec3 {
  return {
    x: m[0] * d.x + m[1] * d.y + m[2] * d.z,
    y: m[4] * d.x + m[5] * d.y + m[6] * d.z,
    z: m[8] * d.x + m[9] * d.y + m[10] * d.z,
  };
}

/** 对 3x3 部分做纯旋转插值用的混合（线性混合后归一化不精确，用于顶点 LBS 足够） */
export function matLerpPoint(a: Mat4, b: Mat4, wa: number, wb: number, p: Vec3): Vec3 {
  const pa = matTransformPoint(a, p);
  const pb = matTransformPoint(b, p);
  return { x: pa.x * wa + pb.x * wb, y: pa.y * wa + pb.y * wb, z: pa.z * wa + pb.z * wb };
}

/** Catmull-Rom 一维插值，用于沿长度方向的半径剖面 */
export function catmull1D(values: number[], t: number): number {
  const n = values.length;
  if (n === 0) return 0;
  if (n === 1) return values[0];
  const x = clamp(t, 0, 1) * (n - 1);
  const i = Math.min(Math.floor(x), n - 2);
  const f = x - i;
  const p0 = values[Math.max(i - 1, 0)];
  const p1 = values[i];
  const p2 = values[i + 1];
  const p3 = values[Math.min(i + 2, n - 1)];
  const f2 = f * f;
  const f3 = f2 * f;
  return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f3);
}

/** 平滑的周期高斯（角度） */
export function angGauss(dTheta: number, width: number): number {
  const d = wrapPi(dTheta);
  const k = d / width;
  return Math.exp(-0.5 * k * k);
}

// ---------------------------------------------------------------------------
// 四元数与双四元数（用于消除 LBS 关节塌陷的"糖果纸效应"）
// ---------------------------------------------------------------------------

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const quatIdentity = (): Quat => ({ x: 0, y: 0, z: 0, w: 1 });

export function quatFromAxisAngle(axis: Vec3, angle: number): Quat {
  const a = vnorm(axis);
  const h = angle / 2;
  const s = Math.sin(h);
  return { x: a.x * s, y: a.y * s, z: a.z * s, w: Math.cos(h) };
}

export function quatMul(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatNorm(q: Quat): Quat {
  const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}

export function quatConj(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

export function quatDot(a: Quat, b: Quat): number {
  return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
}

export function quatRotate(q: Quat, v: Vec3): Vec3 {
  // q * v * q^-1，用高效展开式
  const qv = v3(q.x, q.y, q.z);
  const t = vscale(vcross(qv, v), 2);
  return vadd(vadd(v, vscale(t, q.w)), vcross(qv, t));
}

/** 双四元数：实部 = 旋转，对偶部 = 平移耦合 */
export interface DualQuat {
  real: Quat;
  dual: Quat;
}

export function dqFromRotationTranslation(q: Quat, t: Vec3): DualQuat {
  const dual = {
    x: 0.5 * (t.x * q.w + t.y * q.z - t.z * q.y),
    y: 0.5 * (-t.x * q.z + t.y * q.w + t.z * q.x),
    z: 0.5 * (t.x * q.y - t.y * q.x + t.z * q.w),
    w: 0.5 * (-t.x * q.x - t.y * q.y - t.z * q.z),
  };
  return { real: q, dual };
}

export function dqFromMat4(m: Mat4): DualQuat {
  // 从行主序 4x4 提取旋转四元数 + 平移
  const m00 = m[0];
  const m01 = m[1];
  const m02 = m[2];
  const m10 = m[4];
  const m11 = m[5];
  const m12 = m[6];
  const m20 = m[8];
  const m21 = m[9];
  const m22 = m[10];
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = { w: 0.25 * s, x: (m12 - m21) / s, y: (m20 - m02) / s, z: (m01 - m10) / s };
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = { w: (m12 - m21) / s, x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s };
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = { w: (m20 - m02) / s, x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s };
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = { w: (m01 - m10) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s };
  }
  q = quatNorm(q);
  const t = v3(m[3], m[7], m[11]);
  return dqFromRotationTranslation(q, t);
}

export function dqAdd(a: DualQuat, b: DualQuat, wa: number, wb: number): DualQuat {
  return {
    real: {
      x: a.real.x * wa + b.real.x * wb,
      y: a.real.y * wa + b.real.y * wb,
      z: a.real.z * wa + b.real.z * wb,
      w: a.real.w * wa + b.real.w * wb,
    },
    dual: {
      x: a.dual.x * wa + b.dual.x * wb,
      y: a.dual.y * wa + b.dual.y * wb,
      z: a.dual.z * wa + b.dual.z * wb,
      w: a.dual.w * wa + b.dual.w * wb,
    },
  };
}

export function dqNormalize(dq: DualQuat): DualQuat {
  const l = Math.hypot(dq.real.x, dq.real.y, dq.real.z, dq.real.w) || 1;
  return {
    real: { x: dq.real.x / l, y: dq.real.y / l, z: dq.real.z / l, w: dq.real.w / l },
    dual: { x: dq.dual.x / l, y: dq.dual.y / l, z: dq.dual.z / l, w: dq.dual.w / l },
  };
}

/** 应用双四元数到一个点 */
export function dqTransformPoint(dq: DualQuat, p: Vec3): Vec3 {
  const q = dq.real;
  const d = dq.dual;
  // 平移 = 2 * (dual * conj(real)) 的向量部
  const tq = quatMul(d, quatConj(q));
  const t = v3(2 * tq.x, 2 * tq.y, 2 * tq.z);
  return vadd(quatRotate(q, p), t);
}

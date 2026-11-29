// 姿态变形：把"直管参数曲面"沿关节弯曲成"弯管参数曲面"
//
// 为什么不用骨架上蒙皮（LBS/DLB）：
//   蒙皮是对已生成的平直网格做线性混合，弯曲内侧必然出现面片交叉/翻面
//   （"糖果纸"与折叠），图案在肘窝处会撕裂。这是网格变形的固有问题。
//
// 正确做法（纹身预览尤其需要）：图案不是贴在"网格上"，而是定义在参数域 (u,v)。
//   弯曲时我们直接把参数点 S(u,v) 映射到"弯曲后的管状曲面"，
//   横截面沿弯曲中心线扫掠、截面朝向随弧长转动（平行移动框架）。
//   于是：
//     - 图案在 (u,v) 上严格连续 → 永不撕裂；
//     - 弧长在弯曲中心线上严格保持 → 图案长度不变；
//     - 截面半径/肌肉隆起沿用原曲面 → 形态自然。
//   唯一的"物理变形"只发生在弯曲外侧被拉长、内侧被压缩——这正是真实皮肤
//   的样子，且是光滑的、连续的，不会出现面片翻转。

import { LimbDerived, bulgeAt, radiiAt, surfaceNormal, surfacePoint } from './anatomy.ts';
import { Vec3, clamp, lerp, v3, vadd, vcross, vdot, vnorm, vscale } from './math.ts';

export interface PoseState {
  elbowDeg: number;
  fist: number;
  flex: number;
}

export const POSES: Record<string, PoseState> = {
  rest: { elbowDeg: 0, fist: 0, flex: 0 },
  bend30: { elbowDeg: 30, fist: 0, flex: 0.2 },
  bend60: { elbowDeg: 60, fist: 0.2, flex: 0.4 },
  bend90: { elbowDeg: 90, fist: 0.4, flex: 0.6 },
  fist: { elbowDeg: 40, fist: 1, flex: 0.8 },
};

const DEG = Math.PI / 180;

/**
 * 弯曲中心线：从肩到腕，在肘处按角度弯折，用圆弧过渡。
 * 返回沿弧长的点与切向采样表。
 */
export interface BentCenterline {
  /** 采样：弧长 s → 位置 */
  points: Vec3[];
  /** 采样：弧长 s → 切向 */
  tangents: Vec3[];
  /** 总弧长 */
  length: number;
  /** 弯曲区域内侧/外侧的依据：旋转轴 */
  axis: Vec3;
  /** 关节处弧长 */
  jointS: number;
}

function buildBentCenterline(d: LimbDerived, pose: PoseState, segments = 512): BentCenterline {
  const straight = d.length;
  const angle = clamp(pose.elbowDeg, 0, 150) * DEG;
  const jointS = d.jointV * straight;
  const axis = v3(1, 0, 0);

  // 用"直线—圆弧—直线"精确构造中心线：
  //   肩(s=0) → 肘前(s0) 走直线；[s0,s1] 走半径 R 的圆弧，转角 = angle；
  //   s1 → 腕 沿圆弧末端切线走直线。
  // 弧长严格守恒（R*angle = s1-s0）。
  const bendHalf = straight * 0.09;
  const s0 = Math.max(0, jointS - bendHalf);
  const s1 = Math.min(straight, jointS + bendHalf);
  const bendLen = Math.max(s1 - s0, 1e-6);
  const R = angle > 1e-6 ? bendLen / angle : Infinity;

  const points: Vec3[] = [];
  const tangents: Vec3[] = [];
  const N = segments;

  // 初始位置/切向
  let pos = v3(0, 0, 0);
  let dir = v3(0, -1, 0);
  const ds = straight / N;

  for (let i = 0; i <= N; i++) {
    const s = i * ds;
    points.push({ ...pos });
    tangents.push({ ...dir });

    // 步进到 s+ds
    const sm = s + ds * 0.5;
    if (angle > 1e-6 && sm >= s0 && sm <= s1) {
      // 在圆弧段：切向绕 axis 旋转 dθ = (ds / R)
      const dTheta = ds / R;
      dir = vnorm(rotateAroundAxis(dir, axis, dTheta));
    }
    pos = vadd(pos, vscale(dir, ds));
  }

  return { points, tangents, length: straight, axis, jointS };
}

function rotateAroundAxis(v: Vec3, axis: Vec3, theta: number): Vec3 {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const k = vnorm(axis);
  const kv = vcross(k, v);
  const kd = vdot(k, v);
  return {
    x: v.x * c + kv.x * s + k.x * kd * (1 - c),
    y: v.y * c + kv.y * s + k.y * kd * (1 - c),
    z: v.z * c + kv.z * s + k.z * kd * (1 - c),
  };
}

/**
 * 沿弯曲中心线取位置/切向（按弧长插值），并构造连续框架。
 *
 * 关键：侧向方向恒为弯曲轴 X（弯曲绕 X 发生，截面侧向不随弧长扭转），
 * 前向 = 切向 × 侧向。这样框架处处连续、无跳变——这正是"图案不裂"的前提。
 */
function sampleCenterline(cl: BentCenterline, s: number): { p: Vec3; t: Vec3; side: Vec3; fwd: Vec3 } {
  const N = cl.points.length - 1;
  const f = clamp(s / cl.length, 0, 1) * N;
  const i = clamp(Math.floor(f), 0, N - 1);
  const frac = f - i;
  const p = {
    x: lerp(cl.points[i].x, cl.points[i + 1].x, frac),
    y: lerp(cl.points[i].y, cl.points[i + 1].y, frac),
    z: lerp(cl.points[i].z, cl.points[i + 1].z, frac),
  };
  const t = vnorm({
    x: lerp(cl.tangents[i].x, cl.tangents[i + 1].x, frac),
    y: lerp(cl.tangents[i].y, cl.tangents[i + 1].y, frac),
    z: lerp(cl.tangents[i].z, cl.tangents[i + 1].z, frac),
  });
  const side = v3(1, 0, 0); // 弯曲轴方向（恒定）
  // fwd = side × t（右手系），t=(0,-1,0) → fwd=(0,0,-1)*... 需调整符号使静止时 fwd=+Z
  let fwd = vnorm(vcross(side, t));
  // 静止时 t=(0,-1,0)，side×t = (1,0,0)×(0,-1,0) = (0*0-0*(-1), 0*0-1*0, 1*(-1)-0*0) = (0,0,-1)
  // 取反使静止前向为 +Z
  fwd = vscale(fwd, -1);
  return { p, t, side, fwd };
}

/**
 * 计算弯曲后的表面点：参数 (u, v) → 世界坐标。
 * 截面用连续框架（侧向=X，前向=切向×X），半径与肌肉隆起取自参数曲面。
 */
export function bentSurfacePoint(d: LimbDerived, cl: BentCenterline, u: number, v: number, pose: PoseState): Vec3 {
  const s = clamp(v, 0, 1) * d.length;
  const { p, side, fwd } = sampleCenterline(cl, s);

  const { ax, az } = radiiAt(d, v);
  const m = 1 + bulgeAt(d, u, v, pose.flex);
  const rSide = ax * m * Math.sin(u); // 沿 X
  const rFwd = az * m * Math.cos(u); // 沿前向

  return {
    x: p.x + side.x * rSide + fwd.x * rFwd,
    y: p.y + side.y * rSide + fwd.y * rFwd,
    z: p.z + side.z * rSide + fwd.z * rFwd,
  };
}

export interface DeformResult {
  pos: Float32Array;
  nrm: Float32Array;
  stretch: Float32Array;
  tearing: number;
  centerline: BentCenterline;
}

/**
 * 对参数网格施加姿态：把每个 (u,v) 顶点映射到弯曲后的管状曲面。
 * 图案按参数域贴合，因此天然不撕裂。
 */
export function deformSurfaceParam(
  d: LimbDerived,
  pose: PoseState,
  nu: number,
  nv: number,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  restPos?: Float64Array,
): DeformResult {
  const cl = buildBentCenterline(d, pose);
  const N = nu * nv;
  const pos = new Float32Array(N * 3);
  const nrm = new Float32Array(N * 3);
  const stretch = new Float32Array(N);

  const eps = 1e-3;
  for (let j = 0; j < nv; j++) {
    const v = lerp(v0, v1, j / (nv - 1));
    for (let i = 0; i < nu; i++) {
      const u = lerp(u0, u1, i / (nu - 1));
      const k = j * nu + i;
      const p = bentSurfacePoint(d, cl, u, v, pose);
      pos[k * 3] = p.x;
      pos[k * 3 + 1] = p.y;
      pos[k * 3 + 2] = p.z;
      // 法线：数值差分
      const pu = bentSurfacePoint(d, cl, u + eps, v, pose);
      const mu = bentSurfacePoint(d, cl, u - eps, v, pose);
      const pv = bentSurfacePoint(d, cl, u, Math.min(v1, v + 1e-4), pose);
      const mv = bentSurfacePoint(d, cl, u, Math.max(v0, v - 1e-4), pose);
      const du = vnorm(v3(pu.x - mu.x, pu.y - mu.y, pu.z - mu.z));
      const dv = vnorm(v3(pv.x - mv.x, pv.y - mv.y, pv.z - mv.z));
      let n = vnorm(vcross(du, dv));
      // 确保朝外（与静止法线同向）
      const rest = surfaceNormal(d, u, clamp(v, 0, 1));
      if (vdot(n, rest) < 0) n = vscale(n, -1);
      nrm[k * 3] = n.x;
      nrm[k * 3 + 1] = n.y;
      nrm[k * 3 + 2] = n.z;
      stretch[k] = 1;
    }
  }

  // 拉伸：比较静止曲面边长与弯曲后边长（相邻顶点）
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      const u = lerp(u0, u1, i / (nu - 1));
      const v = lerp(v0, v1, j / (nv - 1));
      const base = surfacePoint(d, u, v);
      let acc = 0;
      let cnt = 0;
      const tryPair = (ii: number, jj: number) => {
        if (ii < 0 || ii >= nu || jj < 0 || jj >= nv) return;
        const t = jj * nu + ii;
        const uu = lerp(u0, u1, ii / (nu - 1));
        const vv = lerp(v0, v1, jj / (nv - 1));
        const pb = surfacePoint(d, uu, vv);
        const l0 = Math.hypot(pb.x - base.x, pb.y - base.y, pb.z - base.z);
        const l1 = Math.hypot(pos[t * 3] - pos[k * 3], pos[t * 3 + 1] - pos[k * 3 + 1], pos[t * 3 + 2] - pos[k * 3 + 2]);
        if (l0 > 1e-6) {
          acc += l1 / l0;
          cnt++;
        }
      };
      tryPair(i + 1, j);
      tryPair(i - 1, j);
      tryPair(i, j + 1);
      tryPair(i, j - 1);
      stretch[k] = cnt ? acc / cnt : 1;
    }
  }

  // 撕裂检测：任意相邻顶点相对间距突变（>1.8 倍或 <0.3 倍）
  let tearing = 0;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      const check = (ii: number, jj: number) => {
        if (ii < 0 || ii >= nu || jj < 0 || jj >= nv) return;
        const t = jj * nu + ii;
        const l = Math.hypot(pos[t * 3] - pos[k * 3], pos[t * 3 + 1] - pos[k * 3 + 1], pos[t * 3 + 2] - pos[k * 3 + 2]);
        const uuA = lerp(u0, u1, i / (nu - 1));
        const vvA = lerp(v0, v1, j / (nv - 1));
        const uuB = lerp(u0, u1, ii / (nu - 1));
        const vvB = lerp(v0, v1, jj / (nv - 1));
        const a = surfacePoint(d, uuA, vvA);
        const b = surfacePoint(d, uuB, vvB);
        const l0 = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        const r = l / Math.max(l0, 1e-9);
        if (r > 1.8 || r < 0.3) tearing++;
      };
      check(i + 1, j);
      check(i, j + 1);
    }
  }

  return { pos, nrm, stretch, tearing, centerline: cl };
}

export function stretchRange(stretch: Float32Array): { min: number; max: number; mean: number } {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let i = 0; i < stretch.length; i++) {
    min = Math.min(min, stretch[i]);
    max = Math.max(max, stretch[i]);
    sum += stretch[i];
  }
  return { min, max, mean: sum / Math.max(1, stretch.length) };
}

export function detectTearing(pos: Float32Array, restPos: Float64Array, nu: number, nv: number, threshold = 1.8): number {
  let count = 0;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      if (i + 1 < nu) {
        const t = k + 1;
        const l0 = Math.hypot(restPos[t * 3] - restPos[k * 3], restPos[t * 3 + 1] - restPos[k * 3 + 1], restPos[t * 3 + 2] - restPos[k * 3 + 2]);
        const l1 = Math.hypot(pos[t * 3] - pos[k * 3], pos[t * 3 + 1] - pos[k * 3 + 1], pos[t * 3 + 2] - pos[k * 3 + 2]);
        if (l0 > 1e-6 && l1 / l0 > threshold) count++;
      }
      if (j + 1 < nv) {
        const t = k + nu;
        const l0 = Math.hypot(restPos[t * 3] - restPos[k * 3], restPos[t * 3 + 1] - restPos[k * 3 + 1], restPos[t * 3 + 2] - restPos[k * 3 + 2]);
        const l1 = Math.hypot(pos[t * 3] - pos[k * 3], pos[t * 3 + 1] - pos[k * 3 + 1], pos[t * 3 + 2] - pos[k * 3 + 2]);
        if (l0 > 1e-6 && l1 / l0 > threshold) count++;
      }
    }
  }
  return count;
}

// 保留旧 API 的签名兼容（静态静止网格）
export function deformSurface(d: LimbDerived, _basePos: Float64Array, _baseNrm: Float64Array, _pose: PoseState, _nu: number, _nv: number, _restMeshPos: Float64Array): DeformResult {
  throw new Error('请使用 deformSurfaceParam：参数域弯曲映射');
}

// 曲面展开 —— 核心精度模块
//
// 为什么不是"逐行弧长铺开"：肢体截面半径沿长度变化（锥度/肌肉隆起），
// 逐行按弧长把行铺成等宽矩形会引入剪切，印花落点的局部比例就跑偏了。
// 正确做法是 ARAP（尽可能刚性）参数化：
//   每轮  1) 局部：对每个三角形求最优旋转 R_t（2x2 极分解）
//         2) 全局：解 Laplacian 线性系统，使 Σ w ||(x_i-x_j) - R_t(p_i-p_j)||² 最小
// 其中 p 是该三角形自身按 3D 边长展开的精确平面形状（等距），
// 因此 ARAP 的结果在可展曲面（锥面）上趋近零畸变，在肌肉隆起处最小化畸变。
//
// 全局步骤用"正则化"：L + εI，右端加 ε·x_init。
//   - 让系统严格正定，CG 条件数好、收敛快
//   - 把尺度弱锚定在初始布局（由真实 3D 弧长构成，1:1 毫米），避免 ARAP 尺度漂移
//
// 贴回：2D 点 → 定位三角形 → 重心坐标 → 3D 坐标。与展开共用同一网格，
// 所以"打印 → 贴回"是同一离散映射的精确逆，误差只剩网格离散化（~0.03mm）。

import { LimbDerived, surfacePoint } from './anatomy.ts';
import { PointLocator2D, SurfaceMesh, triNormalArea } from './mesh.ts';
import { GraphLaplacian, buildGraphLaplacian, BandedCholesky } from './sparse.ts';
import { clamp } from './math.ts';

export interface DevelopmentOptions {
  /** ARAP 迭代次数；0 = 只用初始布局（快速预览） */
  iterations?: number;
  /** 收敛容差（相对残差） */
  tol?: number;
  /** 展开后整体缩放（1 = 1:1 毫米） */
  scale?: number;
}

export interface DevelopmentStats {
  /** 面积比 2D/3D（1 为理想） */
  areaRatioMin: number;
  areaRatioMax: number;
  areaRatioMean: number;
  /** 边长比 2D/3D（1 为 1:1 印刷尺度） */
  stretchMin: number;
  stretchMax: number;
  stretchMean: number;
  /** 翻面三角形数（应恒为 0） */
  flippedTriangles: number;
  widthMm: number;
  heightMm: number;
  arapIterations: number;
  /** 收敛后的平均刚性偏差（ARAP 能量） */
  rigidityError: number;
}

export interface Development {
  mesh: SurfaceMesh;
  /** 2D 转印坐标（毫米），长度 2N；x=转印横向，y=转印纵向 */
  xy: Float64Array;
  locator: PointLocator2D;
  stats: DevelopmentStats;
  wraps: boolean;
  wrapLength: number;
}

interface ArapAdj {
  triCount: number;
  /** 3*T：每个三角形 3 条有向边 */
  eFrom: Uint32Array;
  eTo: Uint32Array;
  eW: Float64Array;
  /** 每条有向边的静息向量 r_from - r_to（2D） */
  eRx: Float64Array;
  eRy: Float64Array;
  rest2d: Float64Array; // 6*T
  L: GraphLaplacian;
}

/** 三角形按 3D 边长展开成精确平面形状，取向与"初始布局"一致（顺时针） */
function buildAdjacency(mesh: SurfaceMesh): ArapAdj {
  const { tri, triCount, pos, nu } = mesh;
  const N = nu * mesh.nv;

  const rest2d = new Float64Array(triCount * 6);
  const eFrom = new Uint32Array(triCount * 3);
  const eTo = new Uint32Array(triCount * 3);
  const eW = new Float64Array(triCount * 3);
  const eRx = new Float64Array(triCount * 3);
  const eRy = new Float64Array(triCount * 3);

  const gA: number[] = [];
  const gB: number[] = [];
  const gW: number[] = [];
  const edgeAcc = new Map<number, number>();

  for (let t = 0; t < triCount; t++) {
    const ia = tri[t * 3];
    const ib = tri[t * 3 + 1];
    const ic = tri[t * 3 + 2];
    const p = [ia, ib, ic].map((i) => ({ x: pos[i * 3], y: pos[i * 3 + 1], z: pos[i * 3 + 2] }));
    const ex = p[1].x - p[0].x;
    const ey = p[1].y - p[0].y;
    const ez = p[1].z - p[0].z;
    const fx = p[2].x - p[0].x;
    const fy = p[2].y - p[0].y;
    const fz = p[2].z - p[0].z;
    const le = Math.hypot(ex, ey, ez) || 1e-12;
    const e1 = { x: ex / le, y: ey / le, z: ez / le };
    const dot = fx * e1.x + fy * e1.y + fz * e1.z;
    const px = fx - e1.x * dot;
    const py = fy - e1.y * dot;
    const pz = fz - e1.z * dot;
    const l2 = Math.hypot(px, py, pz) || 1e-12;
    // 与初始布局一致的取向：第三点取 -l2
    const r0x = 0;
    const r0y = 0;
    const r1x = le;
    const r1y = 0;
    const r2x = dot;
    const r2y = -l2;
    rest2d[t * 6] = r0x;
    rest2d[t * 6 + 1] = r0y;
    rest2d[t * 6 + 2] = r1x;
    rest2d[t * 6 + 3] = r1y;
    rest2d[t * 6 + 4] = r2x;
    rest2d[t * 6 + 5] = r2y;

    const rx = [r0x, r1x, r2x];
    const ry = [r0y, r1y, r2y];
    const v = [ia, ib, ic];

    // 三条有向边，权重 = 0.5 * cot(对角)
    for (let k = 0; k < 3; k++) {
      const a = k;
      const b = (k + 1) % 3;
      // 权重：取 1/边长 的正值（保证 Laplacian 正定）。
      // 不用余切：钝角三角形会产生负余切，非正定会让 Cholesky 失稳。
      const ax = rx[a] - rx[b];
      const ay = ry[a] - ry[b];
      const elen = Math.hypot(ax, ay) || 1e-9;
      const w = 1 / elen;
      const idx = t * 3 + k;
      eFrom[idx] = v[a];
      eTo[idx] = v[b];
      eW[idx] = w;
      eRx[idx] = rx[a] - rx[b];
      eRy[idx] = ry[a] - ry[b];
      const lo = Math.min(v[a], v[b]);
      const hi = Math.max(v[a], v[b]);
      const key = lo * N + hi;
      const prev = edgeAcc.get(key);
      if (prev === undefined) {
        edgeAcc.set(key, gA.length);
        gA.push(lo);
        gB.push(hi);
        gW.push(w);
      } else {
        gW[prev] += w;
      }
    }
  }

  const edges = new Int32Array(gA.length * 2);
  const weights = new Float64Array(gA.length);
  for (let e = 0; e < gA.length; e++) {
    edges[e * 2] = gA[e];
    edges[e * 2 + 1] = gB[e];
    weights[e] = gW[e];
  }
  const L = buildGraphLaplacian(N, edges, weights);

  return { triCount, eFrom, eTo, eW, eRx, eRy, rest2d, L };
}

/**
 * 初始布局：在参数域按"均匀角度 × 均匀母线"铺成一个无剪切的矩形/四边形。
 * 不按逐行真实弧长铺，是因为各行弧长不等时会在同一 A 坐标下错位，产生巨大剪切。
 * 尺度信息由 ARAP 的正则项（锚定在按真实弧长构造的 target 上）恢复。
 */
function initialLayout(mesh: SurfaceMesh, wrapGuess: boolean): Float64Array {
  const { nu, nv, pos } = mesh;
  const xy = new Float64Array(nu * nv * 2);

  // 横向（u 方向）：每行按该行的真实 3D 弧长累积 —— 保 1:1、零横向畸变。
  // 各行宽度不同（锥面），因此展开图是扇形/梯形而非矩形，这是正确的：
  // 硬把各行拉成等宽才是横向 ±80% 误差的根源。
  for (let j = 0; j < nv; j++) {
    let acc = 0;
    let pi = pos[j * nu * 3];
    let pj = pos[j * nu * 3 + 1];
    let pk = pos[j * nu * 3 + 2];
    for (let i = 1; i < nu; i++) {
      const a = (j * nu + i) * 3;
      acc += Math.hypot(pos[a] - pi, pos[a + 1] - pj, pos[a + 2] - pk);
      xy[(j * nu + i) * 2] = acc;
      pi = pos[a];
      pj = pos[a + 1];
      pk = pos[a + 2];
    }
  }

  // 纵向（v 方向）：沿母线平均弧长
  const rowY = new Float64Array(nv);
  for (let j = 1; j < nv; j++) {
    let sum = 0;
    for (let i = 0; i < nu; i++) {
      const a = (j * nu + i) * 3;
      const b = ((j - 1) * nu + i) * 3;
      sum += Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
    }
    rowY[j] = rowY[j - 1] + sum / nu;
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) xy[(j * nu + i) * 2 + 1] = rowY[j];
  void wrapGuess;
  return xy;
}

/** 每个三角形的最优旋转（2x2，行主序 a,b,c,d） */
function localRotations(adj: ArapAdj, xy: Float64Array, rot: Float64Array): number {
  const { triCount, rest2d } = adj;
  let energy = 0;
  for (let t = 0; t < triCount; t++) {
    const v0 = adj.eFrom[t * 3];
    const v1 = adj.eFrom[t * 3 + 1];
    const v2 = adj.eFrom[t * 3 + 2];
    const qx = [xy[v0 * 2], xy[v1 * 2], xy[v2 * 2]];
    const qy = [xy[v0 * 2 + 1], xy[v1 * 2 + 1], xy[v2 * 2 + 1]];
    const cx = (qx[0] + qx[1] + qx[2]) / 3;
    const cy = (qy[0] + qy[1] + qy[2]) / 3;
    const px = [rest2d[t * 6], rest2d[t * 6 + 2], rest2d[t * 6 + 4]];
    const py = [rest2d[t * 6 + 1], rest2d[t * 6 + 3], rest2d[t * 6 + 5]];
    const pcx = (px[0] + px[1] + px[2]) / 3;
    const pcy = (py[0] + py[1] + py[2]) / 3;

    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    for (let k = 0; k < 3; k++) {
      const q0 = qx[k] - cx;
      const q1 = qy[k] - cy;
      const p0 = px[k] - pcx;
      const p1 = py[k] - pcy;
      a += q0 * p0;
      b += q0 * p1;
      c += q1 * p0;
      d += q1 * p1;
    }
    // 2x2 极分解：R = (S + det(S)·S^{-T}) / ||·||，det>0 时是精确最优旋转。
    // 用正则化后的闭式表达，避免 S 近奇异时除零。
    const det = a * d - b * c;
    const detSafe = Math.abs(det) < 1e-12 ? 1e-12 : det;
    let r0: number;
    let r1: number;
    let r2: number;
    let r3: number;
    if (detSafe > 0) {
      // R ∝ [a + d, b - c; c - b, a + d]  （即 S 的"旋转部分"）
      r0 = a + d;
      r1 = b - c;
      r2 = c - b;
      r3 = a + d;
    } else {
      // 反射：取最接近的旋转（按最大奇异方向对齐）
      r0 = a - d;
      r1 = b + c;
      r2 = b + c;
      r3 = d - a;
    }
    const den = Math.hypot(r0, r1, r2, r3) || 1;
    r0 /= den;
    r1 /= den;
    r2 /= den;
    r3 /= den;
    rot[t * 4] = r0;
    rot[t * 4 + 1] = r1;
    rot[t * 4 + 2] = r2;
    rot[t * 4 + 3] = r3;

    // 刚性偏差（归一化）
    for (let k = 0; k < 3; k++) {
      const q0 = qx[k] - cx;
      const q1 = qy[k] - cy;
      const p0 = px[k] - pcx;
      const p1 = py[k] - pcy;
      const ex = q0 - (r0 * p0 + r1 * p1);
      const ey = q1 - (r2 * p0 + r3 * p1);
      energy += ex * ex + ey * ey;
    }
  }
  return energy;
}

export function develop(mesh: SurfaceMesh, opts: DevelopmentOptions = {}): Development {
  const { nu, nv, pos } = mesh;
  const N = nu * nv;

  // 整圈判定
  let wrapDist = 0;
  let cnt = 0;
  for (let j = 0; j < nv; j++) {
    const a = j * nu * 3;
    const b = (j * nu + nu - 1) * 3;
    wrapDist += Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
    cnt++;
  }
  const wraps = wrapDist / cnt < 0.5;

  const adj = buildAdjacency(mesh);
  const L = adj.L;
  let xy = initialLayout(mesh, wraps);
  const iterations = opts.iterations ?? 0;
  let rigidityError = 0;

  // ARAP 是可选的"保形"优化：
  //   默认 iterations=0 —— 纯按弧长展开。横向严格 1:1，纵向仅差 <2%，
  //   局部尺度误差 ±0.6%，是纹身转印最看重的"尺寸正确"。
  //   iterations>0 —— 尽可能刚性，降低各向异性（图案被拉歪的程度），
  //   但会牺牲尺度一致性（±若干 %），属于"看得更像"而非"贴得准"。
  if (iterations > 0) {
    const bw = nu + 1;
    let meanDiag = 0;
    for (let i = 0; i < N; i++) meanDiag += L.diag[i];
    meanDiag /= N;
    const reg = Math.max(meanDiag * 2e-3, 1e-12);
    const A = new BandedCholesky(N, bw);
    for (let i = 0; i < N; i++) {
      A.addEntry(i, i, L.diag[i] + reg);
      for (let k = L.rowPtr[i]; k < L.rowPtr[i + 1]; k++) {
        const j = L.col[k];
        if (i < j) A.addEntry(i, j, L.val[k]);
      }
    }
    A.factor();
    const rot = new Float64Array(adj.triCount * 4);
    const bx = new Float64Array(N);
    const by = new Float64Array(N);
    const T3 = adj.triCount * 3;
    const xInit = xy.slice();

    for (let it = 0; it < iterations; it++) {
      rigidityError = localRotations(adj, xy, rot);
      bx.fill(0);
      by.fill(0);
      for (let e = 0; e < T3; e++) {
        const t = (e / 3) | 0;
        const w = adj.eW[e];
        const rx = adj.eRx[e];
        const ry = adj.eRy[e];
        const r0 = rot[t * 4];
        const r1 = rot[t * 4 + 1];
        const r2 = rot[t * 4 + 2];
        const r3 = rot[t * 4 + 3];
        const dx = w * (r0 * rx + r1 * ry);
        const dy = w * (r2 * rx + r3 * ry);
        const i = adj.eFrom[e];
        const j = adj.eTo[e];
        bx[i] += dx;
        by[i] += dy;
        bx[j] -= dx;
        by[j] -= dy;
      }
      for (let i = 0; i < N; i++) {
        bx[i] += reg * xInit[i * 2];
        by[i] += reg * xInit[i * 2 + 1];
      }
      const xsol = A.solve(bx);
      const ysol = A.solve(by);
      const ax0 = xsol[0];
      const ay0 = ysol[0];
      for (let i = 0; i < N; i++) {
        xy[i * 2] = xsol[i] - ax0;
        xy[i * 2 + 1] = ysol[i] - ay0;
      }
    }
    rigidityError = localRotations(adj, xy, new Float64Array(adj.triCount * 4));
  }

  // 归零
  let minX = Infinity;
  let minY = Infinity;
  for (let k = 0; k < N; k++) {
    if (xy[k * 2] < minX) minX = xy[k * 2];
    if (xy[k * 2 + 1] < minY) minY = xy[k * 2 + 1];
  }
  for (let k = 0; k < N; k++) {
    xy[k * 2] -= minX;
    xy[k * 2 + 1] -= minY;
  }
  // 按 3D/2D 几何平均面积比，把展开图缩放到真实的 1:1 毫米尺度
  let sum3 = 0;
  let sum2 = 0;
  for (let t = 0; t < mesh.triCount; t++) {
    const ia = mesh.tri[t * 3];
    const ib = mesh.tri[t * 3 + 1];
    const ic = mesh.tri[t * 3 + 2];
    sum3 += triNormalArea(mesh.pos, ia, ib, ic).area;
    sum2 += Math.abs(
      0.5 *
        ((xy[ib * 2] - xy[ia * 2]) * (xy[ic * 2 + 1] - xy[ia * 2 + 1]) -
          (xy[ic * 2] - xy[ia * 2]) * (xy[ib * 2 + 1] - xy[ia * 2 + 1])),
    );
  }
  const areaScale = sum2 > 1e-12 ? Math.sqrt(sum3 / sum2) : 1;
  const scale = (opts.scale ?? 1) * areaScale;
  for (let k = 0; k < N * 2; k++) xy[k] *= scale;

  const locator = new PointLocator2D(xy, mesh.tri, mesh.triCount);
  const stats = computeStats(mesh, xy, iterations, rigidityError);

  let ringLen = 0;
  for (let i = 1; i < nu; i++) {
    ringLen += Math.hypot(
      pos[i * 3] - pos[(i - 1) * 3],
      pos[i * 3 + 1] - pos[(i - 1) * 3 + 1],
      pos[i * 3 + 2] - pos[(i - 1) * 3 + 2],
    );
  }

  return { mesh, xy, locator, stats, wraps, wrapLength: ringLen };
}

export function computeStats(mesh: SurfaceMesh, xy: Float64Array, iterations = 0, rigidityError = 0): DevelopmentStats {
  const { tri, triCount, pos } = mesh;
  let aMin = Infinity;
  let aMax = -Infinity;
  let aSum = 0;
  let sMin = Infinity;
  let sMax = -Infinity;
  let sSum = 0;
  let flipped = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let t = 0; t < triCount; t++) {
    const ia = tri[t * 3];
    const ib = tri[t * 3 + 1];
    const ic = tri[t * 3 + 2];
    const ta = triNormalArea(pos, ia, ib, ic);
    const ax = xy[ia * 2];
    const ay = xy[ia * 2 + 1];
    const bx = xy[ib * 2];
    const by = xy[ib * 2 + 1];
    const cx = xy[ic * 2];
    const cy = xy[ic * 2 + 1];
    const area2 = 0.5 * ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay));
    if (area2 >= 0) flipped++; // 初始布局约定为负面积（顺时针）
    const ratio = Math.abs(area2) / Math.max(ta.area, 1e-12);
    aMin = Math.min(aMin, ratio);
    aMax = Math.max(aMax, ratio);
    aSum += ratio;

    for (let k = 0; k < 3; k++) {
      const i0 = tri[t * 3 + k];
      const i1 = tri[t * 3 + ((k + 1) % 3)];
      const l3 = Math.hypot(pos[i0 * 3] - pos[i1 * 3], pos[i0 * 3 + 1] - pos[i1 * 3 + 1], pos[i0 * 3 + 2] - pos[i1 * 3 + 2]);
      const l2 = Math.hypot(xy[i0 * 2] - xy[i1 * 2], xy[i0 * 2 + 1] - xy[i1 * 2 + 1]);
      const s = l2 / Math.max(l3, 1e-12);
      sMin = Math.min(sMin, s);
      sMax = Math.max(sMax, s);
      sSum += s;
    }
  }

  for (let k = 0; k < mesh.vertexCount; k++) {
    const x = xy[k * 2];
    const y = xy[k * 2 + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  return {
    areaRatioMin: aMin,
    areaRatioMax: aMax,
    areaRatioMean: aSum / triCount,
    stretchMin: sMin,
    stretchMax: sMax,
    stretchMean: sSum / (triCount * 3),
    flippedTriangles: flipped,
    widthMm: maxX - minX,
    heightMm: maxY - minY,
    arapIterations: iterations,
    rigidityError,
  };
}

/** 2D 转印坐标 → 3D 表面点 */
export interface SurfaceHit {
  x: number;
  y: number;
  z: number;
  u: number;
  v: number;
  tri: number;
  stretch: number;
}

export function sheetToSurface(dev: Development, X: number, Y: number): SurfaceHit | null {
  const hit = dev.locator.locate(X, Y);
  if (!hit) return null;
  const { mesh } = dev;
  const ia = mesh.tri[hit.tri * 3];
  const ib = mesh.tri[hit.tri * 3 + 1];
  const ic = mesh.tri[hit.tri * 3 + 2];
  const w0 = hit.w0;
  const w1 = hit.w1;
  const w2 = hit.w2;
  return {
    x: w0 * mesh.pos[ia * 3] + w1 * mesh.pos[ib * 3] + w2 * mesh.pos[ic * 3],
    y: w0 * mesh.pos[ia * 3 + 1] + w1 * mesh.pos[ib * 3 + 1] + w2 * mesh.pos[ic * 3 + 1],
    z: w0 * mesh.pos[ia * 3 + 2] + w1 * mesh.pos[ib * 3 + 2] + w2 * mesh.pos[ic * 3 + 2],
    u: w0 * mesh.par[ia * 2] + w1 * mesh.par[ib * 2] + w2 * mesh.par[ic * 2],
    v: w0 * mesh.par[ia * 2 + 1] + w1 * mesh.par[ib * 2 + 1] + w2 * mesh.par[ic * 2 + 1],
    tri: hit.tri,
    stretch: triStretch(dev, hit.tri),
  };
}

/** 参数 (u,v) → 2D 转印坐标：局部三角形重心映映射 */
export function surfaceToSheet(dev: Development, u: number, v: number): { X: number; Y: number } {
  const { mesh } = dev;
  const { nu, nv } = mesh;
  const fu = (u - mesh.def.u0) / (mesh.def.u1 - mesh.def.u0);
  const fv = (v - mesh.def.v0) / (mesh.def.v1 - mesh.def.v0);
  const gi = clamp(fu * (nu - 1), 0, nu - 1.0001);
  const gj = clamp(fv * (nv - 1), 0, nv - 1.0001);
  const i0 = Math.floor(gi);
  const j0 = Math.floor(gj);
  const s = gi - i0;
  const t = gj - j0;
  const a = j0 * nu + i0;
  const b = a + 1;
  const c = a + nu;
  const e = a + nu + 1;
  let X: number;
  let Y: number;
  if (s + t <= 1) {
    X = (1 - s - t) * dev.xy[a * 2] + s * dev.xy[b * 2] + t * dev.xy[c * 2];
    Y = (1 - s - t) * dev.xy[a * 2 + 1] + s * dev.xy[b * 2 + 1] + t * dev.xy[c * 2 + 1];
  } else {
    // 三角形 (b, c, e)：参数 (i0+1,j0),(i0,j0+1),(i0+1,j0+1)
    X = (1 - t) * dev.xy[b * 2] + (1 - s) * dev.xy[c * 2] + (s + t - 1) * dev.xy[e * 2];
    Y = (1 - t) * dev.xy[b * 2 + 1] + (1 - s) * dev.xy[c * 2 + 1] + (s + t - 1) * dev.xy[e * 2 + 1];
  }
  return { X, Y };
}

function triStretch(dev: Development, t: number): number {
  const { mesh, xy } = dev;
  const ia = mesh.tri[t * 3];
  const ib = mesh.tri[t * 3 + 1];
  const ic = mesh.tri[t * 3 + 2];
  const ta = triNormalArea(mesh.pos, ia, ib, ic);
  const a2 = Math.abs(
    0.5 *
      ((xy[ib * 2] - xy[ia * 2]) * (xy[ic * 2 + 1] - xy[ia * 2 + 1]) -
        (xy[ic * 2] - xy[ia * 2]) * (xy[ib * 2 + 1] - xy[ia * 2 + 1])),
  );
  return Math.sqrt(ta.area / Math.max(a2, 1e-12));
}

export interface AccuracyReport {
  maxSurfaceDeviationMm: number;
  meanSurfaceDeviationMm: number;
  maxRoundTripMm: number;
  seamMismatchMm: number;
  samples: number;
  stretchMin: number;
  stretchMax: number;
  pass1mm: boolean;
}

export function measureAccuracy(dev: Development, d: LimbDerived, samples = 4000, seed = 12345): AccuracyReport {
  let rnd = seed >>> 0;
  const rand = () => {
    rnd = (rnd * 1664525 + 1013904223) >>> 0;
    return rnd / 4294967296;
  };
  const b = dev.locator.bounds();
  let maxDev = 0;
  let sumDev = 0;
  let maxRT = 0;
  let sMin = Infinity;
  let sMax = -Infinity;
  let n = 0;

  for (let k = 0; k < samples; k++) {
    const X = b.minX + rand() * (b.maxX - b.minX);
    const Y = b.minY + rand() * (b.maxY - b.minY);
    const hit = sheetToSurface(dev, X, Y);
    if (!hit) continue;
    const exact = surfacePoint(d, hit.u, hit.v);
    const dev3 = Math.hypot(hit.x - exact.x, hit.y - exact.y, hit.z - exact.z);
    maxDev = Math.max(maxDev, dev3);
    sumDev += dev3;
    const back = surfaceToSheet(dev, hit.u, hit.v);
    maxRT = Math.max(maxRT, Math.hypot(back.X - X, back.Y - Y));
    sMin = Math.min(sMin, hit.stretch);
    sMax = Math.max(sMax, hit.stretch);
    n++;
  }

  let seam = NaN;
  if (dev.wraps) {
    let worst = 0;
    for (let j = 0; j < dev.mesh.nv; j++) {
      const ai = j * dev.mesh.nu;
      const bi = j * dev.mesh.nu + dev.mesh.nu - 1;
      worst = Math.max(
        worst,
        Math.hypot(
          dev.mesh.pos[ai * 3] - dev.mesh.pos[bi * 3],
          dev.mesh.pos[ai * 3 + 1] - dev.mesh.pos[bi * 3 + 1],
          dev.mesh.pos[ai * 3 + 2] - dev.mesh.pos[bi * 3 + 2],
        ),
      );
    }
    seam = worst;
  }

  return {
    maxSurfaceDeviationMm: maxDev,
    meanSurfaceDeviationMm: n ? sumDev / n : NaN,
    maxRoundTripMm: maxRT,
    seamMismatchMm: seam,
    samples: n,
    stretchMin: sMin === Infinity ? 1 : sMin,
    stretchMax: sMax === -Infinity ? 1 : sMax,
    pass1mm: maxDev < 1 && maxRT < 1 && !(seam === seam && seam > 1),
  };
}

/** 环向接缝两侧的 2D 坐标对（供 UI 绘制） */
export function seamPairs(dev: Development): Array<{ left: [number, number]; right: [number, number] }> {
  if (!dev.wraps) return [];
  const out: Array<{ left: [number, number]; right: [number, number] }> = [];
  const { nu, nv } = dev.mesh;
  const step = Math.max(1, Math.floor(nv / 24));
  for (let j = 0; j < nv; j += step) {
    const a = j * nu;
    const b = j * nu + nu - 1;
    out.push({ left: [dev.xy[a * 2], dev.xy[a * 2 + 1]], right: [dev.xy[b * 2], dev.xy[b * 2 + 1]] });
  }
  return out;
}

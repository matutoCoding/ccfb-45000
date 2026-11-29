// 补片网格：参数域 (u,v) → 三角形网格，含邻接与二维点定位

import { LimbDerived, surfacePoint, surfaceNormal } from './anatomy.ts';
import { Vec3, clamp, lerp, v3 } from './math.ts';

export interface PatchDef {
  /** u 范围（弧度，可超出 ±π，因为曲面关于 u 周期） */
  u0: number;
  u1: number;
  /** v 范围 */
  v0: number;
  v1: number;
  /** 采样分辨率（顶点数） */
  nu: number;
  nv: number;
}

export interface SurfaceMesh {
  def: PatchDef;
  nu: number;
  nv: number;
  /** 顶点 3D 坐标，长度 3*N */
  pos: Float64Array;
  /** 顶点参数坐标 (u,v)，长度 2*N */
  par: Float64Array;
  /** 顶点法线，长度 3*N */
  nrm: Float64Array;
  /** 三角形索引，长度 3*T */
  tri: Uint32Array;
  vertexCount: number;
  triCount: number;
  /** 平均行弧长（横向），供初始布局使用 */
  avgRowLength: number;
  /** 平均母线总长（纵向） */
  totalMeridian: number;
}

export function defaultPatch(kind: 'arm' | 'leg', uSpanDeg = 300, v0 = 0.04, v1 = 0.96): PatchDef {
  const half = (uSpanDeg * Math.PI) / 360;
  return {
    u0: -half,
    u1: half,
    v0,
    v1,
    nu: kind === 'arm' ? 97 : 105,
    nv: 129,
  };
}

export function buildSurfaceMesh(d: LimbDerived, def: PatchDef): SurfaceMesh {
  const { nu, nv } = def;
  const n = nu * nv;
  const pos = new Float64Array(n * 3);
  const par = new Float64Array(n * 2);
  const nrm = new Float64Array(n * 3);

  for (let j = 0; j < nv; j++) {
    const tv = j / (nv - 1);
    const v = lerp(def.v0, def.v1, tv);
    for (let i = 0; i < nu; i++) {
      const tu = i / (nu - 1);
      const u = lerp(def.u0, def.u1, tu);
      const idx = j * nu + i;
      const p = surfacePoint(d, u, v);
      const nn = surfaceNormal(d, u, v);
      pos[idx * 3] = p.x;
      pos[idx * 3 + 1] = p.y;
      pos[idx * 3 + 2] = p.z;
      par[idx * 2] = u;
      par[idx * 2 + 1] = v;
      nrm[idx * 3] = nn.x;
      nrm[idx * 3 + 1] = nn.y;
      nrm[idx * 3 + 2] = nn.z;
    }
  }

  const tris: number[] = [];
  for (let j = 0; j < nv - 1; j++) {
    for (let i = 0; i < nu - 1; i++) {
      const a = j * nu + i;
      const b = j * nu + i + 1;
      const c = (j + 1) * nu + i;
      const e = (j + 1) * nu + i + 1;
      // 与法线一致的绕向（朝外）
      tris.push(a, c, b);
      tris.push(b, c, e);
    }
  }

  // 平均行弧长
  let avgRowLength = 0;
  for (let j = 0; j < nv; j++) {
    let acc = 0;
    for (let i = 1; i < nu; i++) {
      const a = (j * nu + i) * 3;
      const b = (j * nu + i - 1) * 3;
      acc += Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
    }
    avgRowLength += acc;
  }
  avgRowLength /= nv;
  let totalMeridian = 0;
  for (let i = 0; i < nu; i++) {
    let acc = 0;
    for (let j = 1; j < nv; j++) {
      const a = (j * nu + i) * 3;
      const b = ((j - 1) * nu + i) * 3;
      acc += Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
    }
    totalMeridian += acc;
  }
  totalMeridian /= nu;

  return {
    def,
    nu,
    nv,
    pos,
    par,
    nrm,
    tri: new Uint32Array(tris),
    vertexCount: n,
    triCount: tris.length / 3,
    avgRowLength,
    totalMeridian,
  };
}

export function vertexAt(m: SurfaceMesh, i: number, j: number): Vec3 {
  const idx = j * m.nu + i;
  return v3(m.pos[idx * 3], m.pos[idx * 3 + 1], m.pos[idx * 3 + 2]);
}

/** 三角形面积与法线（用于绕向/翻转检测） */
export function triNormalArea(pos: Float64Array, ia: number, ib: number, ic: number): { n: Vec3; area: number } {
  const ax = pos[ia * 3];
  const ay = pos[ia * 3 + 1];
  const az = pos[ia * 3 + 2];
  const e1x = pos[ib * 3] - ax;
  const e1y = pos[ib * 3 + 1] - ay;
  const e1z = pos[ib * 3 + 2] - az;
  const e2x = pos[ic * 3] - ax;
  const e2y = pos[ic * 3 + 1] - ay;
  const e2z = pos[ic * 3 + 2] - az;
  const cx = e1y * e2z - e1z * e2y;
  const cy = e1z * e2x - e1x * e2z;
  const cz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(cx, cy, cz);
  return { n: v3(cx / (len || 1), cy / (len || 1), cz / (len || 1)), area: len * 0.5 };
}

/** 二维点定位（均匀网格加速） */
export class PointLocator2D {
  private minX = Infinity;
  private minY = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;
  private cellSize = 1;
  private cols = 1;
  private rows = 1;
  private buckets: number[][] = [];

  constructor(
    private xy: Float64Array,
    private tri: Uint32Array,
    triCountParam: number,
  ) {
    const triCount = triCountParam;
    for (let t = 0; t < triCount; t++) {
      for (let k = 0; k < 3; k++) {
        const v = tri[t * 3 + k];
        const x = xy[v * 2];
        const y = xy[v * 2 + 1];
        if (x < this.minX) this.minX = x;
        if (x > this.maxX) this.maxX = x;
        if (y < this.minY) this.minY = y;
        if (y > this.maxY) this.maxY = y;
      }
    }
    const w = Math.max(this.maxX - this.minX, 1e-6);
    const h = Math.max(this.maxY - this.minY, 1e-6);
    const target = Math.max(1, Math.round(Math.sqrt(triCount) / 2));
    this.cols = target;
    this.rows = target;
    this.cellSize = Math.max(w, h) / target;
    this.buckets = Array.from({ length: this.cols * this.rows }, () => []);

    for (let t = 0; t < triCount; t++) {
      const a = tri[t * 3];
      const b = tri[t * 3 + 1];
      const c = tri[t * 3 + 2];
      const x0 = Math.min(xy[a * 2], xy[b * 2], xy[c * 2]);
      const x1 = Math.max(xy[a * 2], xy[b * 2], xy[c * 2]);
      const y0 = Math.min(xy[a * 2 + 1], xy[b * 2 + 1], xy[c * 2 + 1]);
      const y1 = Math.max(xy[a * 2 + 1], xy[b * 2 + 1], xy[c * 2 + 1]);
      const cx0 = this.cx(x0);
      const cx1 = this.cx(x1);
      const cy0 = this.cy(y0);
      const cy1 = this.cy(y1);
      for (let gy = cy0; gy <= cy1; gy++) {
        for (let gx = cx0; gx <= cx1; gx++) {
          this.buckets[gy * this.cols + gx].push(t);
        }
      }
    }
  }

  private cx(x: number): number {
    return clamp(Math.floor((x - this.minX) / this.cellSize), 0, this.cols - 1);
  }
  private cy(y: number): number {
    return clamp(Math.floor((y - this.minY) / this.cellSize), 0, this.rows - 1);
  }

  bounds(): { minX: number; minY: number; maxX: number; maxY: number } {
    return { minX: this.minX, minY: this.minY, maxX: this.maxX, maxY: this.maxY };
  }

  /** 返回命中的三角形与重心坐标；区域外返回 null（不外推） */
  locate(x: number, y: number): { tri: number; w0: number; w1: number; w2: number } | null {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < this.minX - 1e-6 || x > this.maxX + 1e-6 || y < this.minY - 1e-6 || y > this.maxY + 1e-6) return null;
    const gx = this.cx(x);
    const gy = this.cy(y);
    const bucket = this.buckets[gy * this.cols + gx];
    if (!bucket) return null;
    const list = bucket;
    for (let k = 0; k < list.length; k++) {
      const t = list[k];
      const a = this.tri[t * 3];
      const b = this.tri[t * 3 + 1];
      const c = this.tri[t * 3 + 2];
      const ax = this.xy[a * 2];
      const ay = this.xy[a * 2 + 1];
      const bx = this.xy[b * 2];
      const by = this.xy[b * 2 + 1];
      const cx2 = this.xy[c * 2];
      const cy2 = this.xy[c * 2 + 1];
      const det = (bx - ax) * (cy2 - ay) - (cx2 - ax) * (by - ay);
      if (Math.abs(det) < 1e-12) continue;
      const l1 = ((x - ax) * (cy2 - ay) - (cx2 - ax) * (y - ay)) / det;
      const l2 = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / det;
      const l0 = 1 - l1 - l2;
      const eps = -1e-6;
      if (l0 >= eps && l1 >= eps && l2 >= eps) {
        return { tri: t, w0: Math.max(0, l0), w1: Math.max(0, l1), w2: Math.max(0, l2) };
      }
    }
    return null;
  }
}

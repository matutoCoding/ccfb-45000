// 稀疏图 Laplacian + 共轭梯度，用于 ARAP 展开的全局步骤

/** 对称图 Laplacian，CSR 存储（对角含所有 -w 之和） */
export interface GraphLaplacian {
  n: number;
  rowPtr: Int32Array;
  col: Int32Array;
  val: Float64Array;
  /** 每个顶点的邻接权重和（对角） */
  diag: Float64Array;
}

export function buildGraphLaplacian(n: number, edges: Int32Array, weights: Float64Array): GraphLaplacian {
  const deg = new Int32Array(n + 1);
  const E = weights.length;
  for (let e = 0; e < E; e++) {
    deg[edges[e * 2] + 1]++;
    deg[edges[e * 2 + 1] + 1]++;
  }
  const rowPtr = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) rowPtr[i + 1] = rowPtr[i] + deg[i + 1];
  const col = new Int32Array(E * 2);
  const val = new Float64Array(E * 2);
  const cursor = rowPtr.slice(0, n);
  const diag = new Float64Array(n);
  for (let e = 0; e < E; e++) {
    const a = edges[e * 2];
    const b = edges[e * 2 + 1];
    const w = weights[e];
    col[cursor[a]] = b;
    val[cursor[a]++] = -w;
    col[cursor[b]] = a;
    val[cursor[b]++] = -w;
    diag[a] += w;
    diag[b] += w;
  }
  return { n, rowPtr, col, val, diag };
}

/** y = L x （对角另加） */
export function lapMul(L: GraphLaplacian, x: Float64Array, out: Float64Array): void {
  const { n, rowPtr, col, val, diag } = L;
  for (let i = 0; i < n; i++) {
    let s = diag[i] * x[i];
    for (let k = rowPtr[i]; k < rowPtr[i + 1]; k++) s += val[k] * x[col[k]];
    out[i] = s;
  }
}

/**
 * 求解 L x = b，已知 N 个固定顶点的值。
 * 返回全量解（固定点直接填其值）。
 */
export function solveWithConstraints(
  L: GraphLaplacian,
  b: Float64Array,
  fixed: ArrayLike<number>,
  fixedVals: ArrayLike<number>,
  opts: { maxIter?: number; tol?: number } = {},
): Float64Array {
  const n = L.n;
  const isFixed = new Uint8Array(n);
  const x = new Float64Array(n);
  const F = fixed.length;
  for (let k = 0; k < F; k++) {
    isFixed[fixed[k]] = 1;
    x[fixed[k]] = fixedVals[k];
  }
  // 自由顶点编号
  const freeIdx = new Int32Array(n).fill(-1);
  let nf = 0;
  for (let i = 0; i < n; i++) if (!isFixed[i]) freeIdx[i] = nf++;
  if (nf === 0) return x;

  const rhs = new Float64Array(nf);
  const { rowPtr, col, val, diag } = L;
  for (let i = 0; i < n; i++) {
    if (isFixed[i]) continue;
    let s = b[i];
    // 减去固定邻居的贡献
    for (let k = rowPtr[i]; k < rowPtr[i + 1]; k++) {
      const j = col[k];
      if (isFixed[j]) s -= val[k] * x[j];
    }
    rhs[freeIdx[i]] = s;
  }

  // 自由块的矩阵-向量乘（只遍历自由-自由边）
  const mulFree = (vec: Float64Array, out: Float64Array) => {
    for (let i = 0; i < n; i++) {
      if (isFixed[i]) continue;
      let s = diag[i] * vec[freeIdx[i]];
      for (let k = rowPtr[i]; k < rowPtr[i + 1]; k++) {
        const j = col[k];
        if (!isFixed[j]) s += val[k] * vec[freeIdx[j]];
      }
      out[freeIdx[i]] = s;
    }
  };

  // Jacobi 预条件
  const invDiag = new Float64Array(nf);
  for (let i = 0; i < n; i++) if (!isFixed[i]) invDiag[freeIdx[i]] = 1 / Math.max(diag[i], 1e-12);

  const tol = opts.tol ?? 1e-9;
  const maxIter = opts.maxIter ?? Math.max(200, Math.min(4000, nf * 2));
  const r = rhs.slice();
  const z = new Float64Array(nf);
  const p = new Float64Array(nf);
  const Ap = new Float64Array(nf);
  for (let i = 0; i < nf; i++) z[i] = r[i] * invDiag[i];
  p.set(z);
  let rz = 0;
  for (let i = 0; i < nf; i++) rz += r[i] * z[i];
  let bNorm = 0;
  for (let i = 0; i < nf; i++) bNorm += rhs[i] * rhs[i];
  bNorm = Math.sqrt(bNorm) || 1;

  for (let it = 0; it < maxIter; it++) {
    mulFree(p, Ap);
    let pAp = 0;
    for (let i = 0; i < nf; i++) pAp += p[i] * Ap[i];
    if (Math.abs(pAp) < 1e-30) break;
    const alpha = rz / pAp;
    let rNorm = 0;
    for (let i = 0; i < nf; i++) {
      r[i] -= alpha * Ap[i];
      rNorm += r[i] * r[i];
    }
    for (let i = 0; i < nf; i++) x[freeIdx[i]] += alpha * p[i];
    if (Math.sqrt(rNorm) / bNorm < tol) break;
    for (let i = 0; i < nf; i++) z[i] = r[i] * invDiag[i];
    let rzNew = 0;
    for (let i = 0; i < nf; i++) rzNew += r[i] * z[i];
    const beta = rzNew / rz;
    rz = rzNew;
    for (let i = 0; i < nf; i++) p[i] = z[i] + beta * p[i];
  }

  return x;
}

/** 2x2 对称矩阵的特征分解，返回特征值降序 */export function eig2(a00: number, a01: number, a11: number): { l1: number; l2: number; v1x: number; v1y: number; v2x: number; v2y: number } {
  const tr = a00 + a11;
  const det = a00 * a11 - a01 * a01;
  const disc = Math.max(0, (tr * tr) / 4 - det);
  const sq = Math.sqrt(disc);
  const l1 = tr / 2 + sq;
  const l2 = tr / 2 - sq;
  // 特征向量
  let v1x: number;
  let v1y: number;
  if (Math.abs(a01) > 1e-14) {
    v1x = l1 - a11;
    v1y = a01;
  } else if (a00 >= a11) {
    v1x = 1;
    v1y = 0;
  } else {
    v1x = 0;
    v1y = 1;
  }
  const ln = Math.hypot(v1x, v1y) || 1;
  v1x /= ln;
  v1y /= ln;
  return { l1, l2, v1x, v1y, v2x: -v1y, v2y: v1x };
}

/**
 * 求解 (L + eps*I) x = b，其中若干顶点固定，用 Jacobi 预条件共轭梯度。
 * warm：热启动初值（长度 n）。返回全量解。
 */
export function solveShifted(
  L: GraphLaplacian,
  eps: number,
  b: Float64Array,
  fixed: ArrayLike<number>,
  fixedVals: ArrayLike<number>,
  warm?: Float64Array,
): Float64Array {
  const n = L.n;
  const isFixed = new Uint8Array(n);
  const x = new Float64Array(n);
  for (let k = 0; k < fixed.length; k++) {
    const f = fixed[k];
    isFixed[f] = 1;
    x[f] = fixedVals[k];
  }
  if (warm) for (let i = 0; i < n; i++) if (!isFixed[i]) x[i] = warm[i];

  const freeIdx = new Int32Array(n).fill(-1);
  let nf = 0;
  for (let i = 0; i < n; i++) if (!isFixed[i]) freeIdx[i] = nf++;
  if (nf === 0) return x;

  // 反查表：free 序号 → 原顶点
  const rev = new Int32Array(nf);
  for (let i = 0; i < n; i++) if (freeIdx[i] >= 0) rev[freeIdx[i]] = i;

  const { rowPtr, col, val, diag } = L;
  const rhs = new Float64Array(nf);
  for (let i = 0; i < n; i++) {
    if (isFixed[i]) continue;
    let s = b[i];
    for (let k = rowPtr[i]; k < rowPtr[i + 1]; k++) {
      const j = col[k];
      if (isFixed[j]) s -= val[k] * x[j];
    }
    rhs[freeIdx[i]] = s;
  }

  const mulFree = (vec: Float64Array, out: Float64Array) => {
    for (let i = 0; i < n; i++) {
      if (isFixed[i]) continue;
      let s = (diag[i] + eps) * vec[freeIdx[i]];
      for (let k = rowPtr[i]; k < rowPtr[i + 1]; k++) {
        const j = col[k];
        if (!isFixed[j]) s += val[k] * vec[freeIdx[j]];
      }
      out[freeIdx[i]] = s;
    }
  };

  const invDiag = new Float64Array(nf);
  for (let i = 0; i < n; i++) if (!isFixed[i]) invDiag[freeIdx[i]] = 1 / Math.max(diag[i] + eps, 1e-12);

  const xf = new Float64Array(nf);
  for (let i = 0; i < nf; i++) xf[i] = x[rev[i]];

  const Axx = new Float64Array(nf);
  mulFree(xf, Axx);
  const r = new Float64Array(nf);
  const z = new Float64Array(nf);
  const p = new Float64Array(nf);
  const Ap = new Float64Array(nf);
  let bNorm = 0;
  for (let i = 0; i < nf; i++) {
    r[i] = rhs[i] - Axx[i];
    bNorm += rhs[i] * rhs[i];
  }
  bNorm = Math.sqrt(bNorm) || 1;
  let rNorm = 0;
  for (let i = 0; i < nf; i++) rNorm += r[i] * r[i];
  if (Math.sqrt(rNorm) / bNorm < 1e-9) {
    for (let i = 0; i < nf; i++) x[rev[i]] = xf[i];
    return x;
  }
  for (let i = 0; i < nf; i++) z[i] = r[i] * invDiag[i];
  p.set(z);
  let rz = 0;
  for (let i = 0; i < nf; i++) rz += r[i] * z[i];

  const tol = 1e-7;
  const maxIter = Math.max(500, Math.min(6000, nf * 3));
  for (let it = 0; it < maxIter; it++) {
    mulFree(p, Ap);
    let pAp = 0;
    for (let i = 0; i < nf; i++) pAp += p[i] * Ap[i];
    if (!(Math.abs(pAp) > 1e-300)) break;
    const alpha = rz / pAp;
    let rn = 0;
    for (let i = 0; i < nf; i++) {
      r[i] -= alpha * Ap[i];
      rn += r[i] * r[i];
      xf[i] += alpha * p[i];
    }
    if (Math.sqrt(rn) / bNorm < tol) break;
    for (let i = 0; i < nf; i++) z[i] = r[i] * invDiag[i];
    let rzNew = 0;
    for (let i = 0; i < nf; i++) rzNew += r[i] * z[i];
    const beta = rzNew / rz;
    rz = rzNew;
    for (let i = 0; i < nf; i++) p[i] = z[i] + beta * p[i];
  }

  for (let i = 0; i < nf; i++) x[rev[i]] = xf[i];
  return x;
}

/**
 * 带状对称正定 Cholesky（A = L Lᵀ），只存下三角带。
 * 存储：L[kd*(bw+1) + (j - kd + bw)] = L(j,kd)，其中 j 为行、kd 为列，j-kd ∈ [0,bw]。
 * 这正是 LAPACK dpbtrf 的列主带存储，便于按列消元且行内访问连续。
 * 一次分解，多次求解 O(N·bw²)、O(N·bw)。
 */
export class BandedCholesky {
  readonly n: number;
  readonly bw: number;
  /** 列主带存储，长度 n*(bw+1) */
  private ab: Float64Array;
  private ok = false;

  constructor(n: number, bw: number) {
    this.n = n;
    this.bw = Math.min(bw, n - 1);
    this.ab = new Float64Array(n * (this.bw + 1));
  }

  private idx(row: number, col: number): number {
    // col 为列，row 为行，row >= col，row-col <= bw
    return col * (this.bw + 1) + (row - col);
  }

  /** 累加 A[i,j]（对称） */
  addEntry(i: number, j: number, v: number): void {
    const row = Math.max(i, j);
    const col = Math.min(i, j);
    if (row - col > this.bw) throw new Error(`bandwidth exceeded: (${i},${j}) bw=${this.bw}`);
    this.ab[this.idx(row, col)] += v;
    this.ok = false;
  }

  static fromCSR(n: number, bw: number, rowPtr: Int32Array, col: Int32Array, val: Float64Array, shift = 0): BandedCholesky {
    const s = new BandedCholesky(n, bw);
    for (let i = 0; i < n; i++) {
      let d = shift;
      for (let k = rowPtr[i]; k < rowPtr[i + 1]; k++) {
        const j = col[k];
        if (j === i) {
          d += val[k];
          continue;
        }
        const row = Math.max(i, j);
        const c = Math.min(i, j);
        if (row - c <= s.bw) s.ab[s.idx(row, c)] += val[k];
      }
      s.ab[s.idx(i, i)] += d;
    }
    return s;
  }

  /** 原地 Cholesky 分解（按列） */
  factor(): boolean {
    if (this.ok) return true;
    const n = this.n;
    const bw = this.bw;
    const ab = this.ab;
    const stride = bw + 1;
    for (let j = 0; j < n; j++) {
      // 对角元 L[j,j] = sqrt(A[j,j] - Σ_{k<j} L[j,k]²)
      let d = ab[j * stride]; // (j,j) 位于 k=j 列、偏移 0
      const kmin = Math.max(0, j - bw);
      for (let k = kmin; k < j; k++) {
        const ljk = ab[k * stride + (j - k)];
        d -= ljk * ljk;
      }
      if (!(d > 0)) d = 1e-12; // 兜底保证正定
      const djj = Math.sqrt(d);
      ab[j * stride] = djj;

      // 本列下方各行：L[i,j] = (A[i,j] - Σ_{k} L[i,k] L[j,k]) / L[j,j]
      const imax = Math.min(n - 1, j + bw);
      for (let i = j + 1; i <= imax; i++) {
        let s = ab[j * stride + (i - j)]; // A[i,j] 的原始值
        const kstart = Math.max(kmin, i - bw);
        for (let k = kstart; k < j; k++) {
          const ljk = ab[k * stride + (j - k)];
          const lik = ab[k * stride + (i - k)];
          s -= ljk * lik;
        }
        ab[j * stride + (i - j)] = s / djj;
      }
    }
    this.ok = true;
    return true;
  }

  /** 求解 A x = b */
  solve(b: Float64Array): Float64Array {
    if (!this.ok) this.factor();
    const n = this.n;
    const bw = this.bw;
    const ab = this.ab;
    const stride = bw + 1;
    const y = new Float64Array(n);
    // 前代 L y = b（按行）
    for (let i = 0; i < n; i++) {
      let s = b[i];
      const kmin = Math.max(0, i - bw);
      for (let k = kmin; k < i; k++) s -= ab[k * stride + (i - k)] * y[k];
      y[i] = s / ab[i * stride];
    }
    // 回代 Lᵀ x = y（按行逆序）
    const x = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) {
      let s = y[i];
      const kmax = Math.min(n - 1, i + bw);
      for (let k = i + 1; k <= kmax; k++) s -= ab[i * stride + (k - i)] * x[k];
      x[i] = s / ab[i * stride];
    }
    return x;
  }
}

/**
 * 对"带状存储"的对称正定矩阵做 Jacobi 预条件 CG。
 * 不依赖 Cholesky 分解，对条件数差（~1e8）的 Laplacian 更稳健。
 */
export class BandedSPD {
  readonly n: number;
  readonly bw: number;
  private ab: Float64Array;
  constructor(n: number, bw: number) {
    this.n = n;
    this.bw = Math.min(bw, n - 1);
    this.ab = new Float64Array(n * (this.bw + 1));
  }
  private idx(row: number, col: number): number {
    return col * (this.bw + 1) + (row - col);
  }
  addEntry(i: number, j: number, v: number): void {
    const row = Math.max(i, j);
    const col = Math.min(i, j);
    if (row - col > this.bw) return; // 越界忽略（不应发生）
    this.ab[this.idx(row, col)] += v;
  }
  /** y = A x */
  mul(x: Float64Array, y: Float64Array): void {
    const { n, bw, ab } = this;
    const stride = bw + 1;
    for (let i = 0; i < n; i++) y[i] = 0;
    for (let col = 0; col < n; col++) {
      const imax = Math.min(n - 1, col + bw);
      for (let row = col; row <= imax; row++) {
        const v = ab[col * stride + (row - col)];
        if (v === 0) continue;
        y[row] += v * x[col];
        if (row !== col) y[col] += v * x[row];
      }
    }
  }
  /** 解 A x = b（CG），fixed 为固定顶点，其值直接填入 */
  solveCG(b: Float64Array, fixed: Uint8Array): Float64Array {
    const { n, bw, ab } = this;
    const stride = bw + 1;
    const x = new Float64Array(n); // 初值 0，固定点已在 b 中处理
    const r = new Float64Array(n);
    const z = new Float64Array(n);
    const p = new Float64Array(n);
    const Ap = new Float64Array(n);
    const invD = new Float64Array(n);
    for (let i = 0; i < n; i++) invD[i] = 1 / Math.max(Math.abs(ab[i * stride]), 1e-12);

    // 只解自由块：把固定点看作已知（初值 0，用 out 投影）
    // 简化：整个系统用 mask 投影的 CG（固定点强制 x=0 且不更新）
    this.mul(x, Ap);
    for (let i = 0; i < n; i++) r[i] = fixed[i] ? 0 : b[i] - Ap[i];
    for (let i = 0; i < n; i++) z[i] = fixed[i] ? 0 : r[i] * invD[i];
    p.set(z);
    let rz = 0;
    for (let i = 0; i < n; i++) rz += r[i] * z[i];
    let bNorm = 0;
    for (let i = 0; i < n; i++) bNorm += b[i] * b[i];
    bNorm = Math.sqrt(bNorm) || 1;
    const maxIter = Math.min(8000, n * 4);
    for (let it = 0; it < maxIter; it++) {
      this.mul(p, Ap);
      for (let i = 0; i < n; i++) if (fixed[i]) Ap[i] = 0;
      let pAp = 0;
      for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
      if (!(Math.abs(pAp) > 1e-300)) break;
      const alpha = rz / pAp;
      let rn = 0;
      for (let i = 0; i < n; i++) {
        r[i] -= alpha * Ap[i];
        x[i] += alpha * p[i];
        rn += r[i] * r[i];
      }
      if (Math.sqrt(rn) / bNorm < 1e-10) break;
      for (let i = 0; i < n; i++) z[i] = fixed[i] ? 0 : r[i] * invD[i];
      let rzNew = 0;
      for (let i = 0; i < n; i++) rzNew += r[i] * z[i];
      const beta = rzNew / rz;
      rz = rzNew;
      for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
    }
    return x;
  }
}

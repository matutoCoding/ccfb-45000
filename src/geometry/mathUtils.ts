// 数值工具

export const TAU = Math.PI * 2;

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** 余弦插值（导数连续的平滑轮廓） */
export function cosineInterp(a: number, b: number, t: number): number {
  const k = (1 - Math.cos(Math.PI * clamp(t, 0, 1))) / 2;
  return lerp(a, b, k);
}

/** 高斯隆起 */
export function gaussian(s: number, center: number, width: number): number {
  const d = (s - center) / width;
  return Math.exp(-d * d);
}

/** 自适应辛普森积分 */
export function integrate(
  f: (x: number) => number,
  a: number,
  b: number,
  steps = 64,
): number {
  const h = (b - a) / steps;
  let sum = f(a) + f(b);
  for (let i = 1; i < steps; i++) {
    sum += (i % 2 === 0 ? 2 : 4) * f(a + i * h);
  }
  return (sum * h) / 3;
}

/** 单调递增函数反演：已知 y=f(x)，求 x（二分法） */
export function invertMonotone(
  f: (x: number) => number,
  y: number,
  xLo: number,
  xHi: number,
  tol = 1e-9,
): number {
  let lo = xLo;
  let hi = xHi;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < y) lo = mid;
    else hi = mid;
    if (hi - lo < tol) break;
  }
  return (lo + hi) / 2;
}

/** 等间距采样表上的线性插值，xs 必须单调递增 */
export function interpTable(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = (x - xs[lo]) / (xs[hi] - xs[lo]);
  return lerp(ys[lo], ys[hi], t);
}

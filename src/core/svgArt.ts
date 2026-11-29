// 自造测试图稿：生成适合条带状肢体（手臂/小腿）的纹身构图。
// 每条构图都填满画布，线条密度与真实纹身相仿。

import { Artwork, ArtworkLayer } from '../data/types.ts';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const f = (n: number) => n.toFixed(2);

/** 1) 几何部落：沿中轴的对称尖刺 + 实心块，铺满整幅 */
function tribalGeometry(seed: number, w: number, h: number): { line: string; shade: string } {
  const rnd = mulberry32(seed);
  const line: string[] = [];
  const shade: string[] = [];
  const cx = w / 2;
  const rows = 11;
  // 中轴
  line.push(`M ${f(cx)} 0 L ${f(cx)} ${f(h)}`);
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    const y = h * (0.03 + 0.94 * t);
    // 包络：中部最宽
    const env = 0.35 + 0.62 * Math.sin(Math.PI * Math.min(1, t * 1.05)) * (0.75 + 0.25 * rnd());
    const len = (w / 2) * Math.min(1, env) * 0.94;
    const hook = len * (0.3 + 0.25 * rnd());
    // 左右对称的尖刺（三段折线，带钩）
    for (const s of [-1, 1]) {
      line.push(
        `M ${f(cx)} ${f(y)} ` +
          `Q ${f(cx + s * len * 0.45)} ${f(y - hook)} ${f(cx + s * len)} ${f(y - hook * 0.3)} ` +
          `Q ${f(cx + s * len * 0.5)} ${f(y + len * 0.32)} ${f(cx + s * len * 0.22)} ${f(y + len * 0.16)}`,
      );
    }
    // 实心胶囊（阴影）
    if (i % 2 === 0) {
      const bw = w * (0.05 + 0.03 * rnd());
      const bh = h * 0.035;
      shade.push(`<rect x="${f(cx - bw / 2)}" y="${f(y - bh / 2)}" width="${f(bw)}" height="${f(bh)}" rx="${f(bh / 2)}"/>`);
    }
  }
  // 外缘连续螺纹
  for (const s of [-1, 1]) {
    let d = `M ${f(cx)} 0`;
    for (let i = 1; i <= 40; i++) {
      const t = i / 40;
      const y = h * t;
      const x = cx + s * (w / 2) * (0.5 + 0.3 * Math.sin(t * Math.PI * 3)) * Math.sin(Math.PI * t) * 0.9;
      d += ` L ${f(x)} ${f(y)}`;
    }
    line.push(d);
  }
  return { line: line.join(' '), shade: shade.join('') };
}

/** 2) 曼陀罗：纵向排列的多个圆形花纹，铺满条带 */
function mandala(seed: number, w: number, h: number): { line: string; shade: string } {
  const rnd = mulberry32(seed);
  const line: string[] = [];
  const shade: string[] = [];
  const cx = w / 2;
  const count = 4;
  const cellH = h / count;
  for (let c = 0; c < count; c++) {
    const cy = cellH * (c + 0.5);
    const R = Math.min(w / 2, cellH / 2) * 0.92;
    const petals = 10 + (c % 3) * 2;
    // 外环
    line.push(`M ${f(cx + R)} ${f(cy)} A ${f(R)} ${f(R)} 0 1 1 ${f(cx - R)} ${f(cy)} A ${f(R)} ${f(R)} 0 1 1 ${f(cx + R)} ${f(cy)}`);
    // 花瓣
    for (let k = 0; k < petals; k++) {
      const a = (k / petals) * Math.PI * 2;
      const a2 = ((k + 0.5) / petals) * Math.PI * 2;
      const r1 = R * 0.98;
      const r2 = R * (0.5 + 0.08 * rnd());
      const p0x = cx + Math.cos(a) * r1;
      const p0y = cy + Math.sin(a) * r1;
      const ctrlx = cx + Math.cos(a2) * r1 * 1.06;
      const ctrly = cy + Math.sin(a2) * r1 * 1.06;
      const p1x = cx + Math.cos(a) * r2;
      const p1y = cy + Math.sin(a) * r2;
      line.push(`M ${f(p0x)} ${f(p0y)} Q ${f(ctrlx)} ${f(ctrly)} ${f(p1x)} ${f(p1y)}`);
    }
    // 内圈点纹
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      line.push(`M ${f(cx + Math.cos(a) * R * 0.32)} ${f(cy + Math.sin(a) * R * 0.32)} L ${f(cx + Math.cos(a) * R * 0.18)} ${f(cy + Math.sin(a) * R * 0.18)}`);
    }
    // 中心实心
    shade.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R * 0.1)}"/>`);
    // 连接下一环的藤蔓
    if (c < count - 1) {
      line.push(`M ${f(cx - R * 0.4)} ${f(cy + R * 0.7)} Q ${f(cx - R * 0.2)} ${f(cy + cellH * 0.4)} ${f(cx)} ${f(cy + R * 0.85)}`);
      line.push(`M ${f(cx + R * 0.4)} ${f(cy + R * 0.7)} Q ${f(cx + R * 0.2)} ${f(cy + cellH * 0.4)} ${f(cx)} ${f(cy + R * 0.85)}`);
    }
  }
  return { line: line.join(' '), shade: shade.join('') };
}

/** 3) 东方波浪 + 樱花：多层横向海浪铺满，点缀樱花 */
function waveSakura(seed: number, w: number, h: number): { line: string; shade: string } {
  const rnd = mulberry32(seed);
  const line: string[] = [];
  const shade: string[] = [];
  const layers = 8;
  for (let layer = 0; layer < layers; layer++) {
    const baseY = h * ((layer + 0.5) / layers);
    let d = `M 0 ${f(baseY)}`;
    const n = 4;
    for (let i = 0; i < n; i++) {
      const x0 = (w * i) / n;
      const x1 = (w * (i + 1)) / n;
      const amp = h * 0.045 * (1 + 0.3 * rnd());
      d += ` C ${f(x0 + (x1 - x0) * 0.3)} ${f(baseY - amp)} ${f(x0 + (x1 - x0) * 0.7)} ${f(baseY - amp)} ${f(x1)} ${f(baseY)}`;
      // 浪花卷
      d += ` C ${f(x1 - (x1 - x0) * 0.1)} ${f(baseY + amp * 0.6)} ${f(x1 - (x1 - x0) * 0.2)} ${f(baseY + amp * 0.4)} ${f(x1 - (x1 - x0) * 0.3)} ${f(baseY)}`;
    }
    line.push(d);
    // 浪花碎点
    for (let k = 0; k < 5; k++) {
      const x = w * (0.05 + 0.9 * rnd());
      shade.push(`<circle cx="${f(x)}" cy="${f(baseY - h * 0.02)}" r="${f(w * 0.008)}"/>`);
    }
  }
  // 樱花
  for (let fl = 0; fl < 7; fl++) {
    const fx = w * (0.15 + 0.7 * rnd());
    const fy = h * (0.08 + 0.84 * rnd());
    const rad = w * (0.035 + 0.02 * rnd());
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 - Math.PI / 2;
      const notch = a + Math.PI / 5;
      const px = fx + Math.cos(a) * rad;
      const py = fy + Math.sin(a) * rad;
      const nx = fx + Math.cos(notch) * rad * 0.55;
      const ny = fy + Math.sin(notch) * rad * 0.55;
      line.push(`M ${f(fx)} ${f(fy)} Q ${f(nx)} ${f(ny)} ${f(px)} ${f(py)} Q ${f(nx + Math.cos(notch + 0.3) * rad * 0.3)} ${f(ny + Math.sin(notch + 0.3) * rad * 0.3)} ${f(fx)} ${f(fy)}`);
    }
    shade.push(`<circle cx="${f(fx)}" cy="${f(fy)}" r="${f(rad * 0.16)}"/>`);
  }
  return { line: line.join(' '), shade: shade.join('') };
}

/** 4) 旧纹身：一只虎头正面，褪色感（用于遮盖演示） */
function oldTiger(seed: number, w: number, h: number): { line: string; shade: string } {
  const rnd = mulberry32(seed);
  const line: string[] = [];
  const shade: string[] = [];
  const cx = w / 2;
  const cy = h * 0.52;
  const R = Math.min(w, h) * 0.4;
  // 头部轮廓（带两耳）
  const head: string[] = [];
  const N = 60;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    let r = R * (1 + 0.12 * Math.cos(3 * a) + 0.06 * Math.cos(7 * a));
    // 耳朵：在上方两侧凸起
    const ear = Math.exp(-((Math.abs(a - Math.PI / 2) - 0.9) ** 2) / 0.02);
    r += R * 0.32 * ear;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r * 0.95;
    head.push(`${i === 0 ? 'M' : 'L'} ${f(x)} ${f(y)}`);
  }
  head.push('Z');
  line.push(head.join(' '));
  // 虎斑纹（额头的"王"字 + 脸颊条纹）
  for (let i = 0; i < 4; i++) {
    const yy = cy - R * (0.5 - i * 0.16);
    line.push(`M ${f(cx - R * (0.18 + i * 0.03))} ${f(yy)} L ${f(cx + R * (0.18 + i * 0.03))} ${f(yy)}`);
  }
  // 脸颊条纹
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 2 + s * (0.7 + i * 0.32);
      const x0 = cx + Math.cos(a) * R * 0.92;
      const y0 = cy + Math.sin(a) * R * 0.9;
      const x1 = cx + Math.cos(a) * R * 0.55;
      const y1 = cy + Math.sin(a) * R * 0.55;
      line.push(`M ${f(x0)} ${f(y0)} L ${f(x1)} ${f(y1)}`);
    }
  }
  // 眼、鼻
  for (const s of [-1, 1]) {
    line.push(`M ${f(cx + s * R * 0.32)} ${f(cy - R * 0.08)} Q ${f(cx + s * R * 0.22)} ${f(cy - R * 0.2)} ${f(cx + s * R * 0.12)} ${f(cy - R * 0.08)}`);
  }
  line.push(`M ${f(cx - R * 0.08)} ${f(cy + R * 0.18)} L ${f(cx)} ${f(cy + R * 0.32)} L ${f(cx + R * 0.08)} ${f(cy + R * 0.18)} Z`);
  // 褪色阴影块（模拟老墨）
  for (let i = 0; i < 7; i++) {
    const a = rnd() * Math.PI * 2;
    const rr = R * 0.6 * Math.sqrt(rnd());
    shade.push(`<circle cx="${f(cx + Math.cos(a) * rr)}" cy="${f(cy + Math.sin(a) * rr)}" r="${f(R * (0.06 + 0.05 * rnd()))}" opacity="0.5"/>`);
  }
  return { line: line.join(' '), shade: shade.join('') };
}

export interface SeedArtwork {
  key: string;
  name: string;
  widthMm: number;
  heightMm: number;
  svgLine: string;
  svgShade: string;
  complexity: 'line' | 'medium' | 'heavy';
}

const GENERATORS: Record<string, (s: number, w: number, h: number) => { line: string; shade: string }> = {
  tribal: tribalGeometry,
  mandala,
  wave: waveSakura,
  oldtiger: oldTiger,
};

export function generateArtwork(key: string, name: string, widthMm: number, heightMm: number, seed = 7): SeedArtwork {
  const gen = GENERATORS[key] ?? mandala;
  const { line, shade } = gen(seed, widthMm, heightMm);
  return {
    key,
    name,
    widthMm,
    heightMm,
    svgLine: line,
    svgShade: shade,
    complexity: key === 'tribal' ? 'heavy' : key === 'mandala' ? 'line' : 'medium',
  };
}

export function toArtwork(seed: SeedArtwork, clientId: string, id: string): Artwork {
  const { widthMm, heightMm } = seed;
  const layerLine: ArtworkLayer = {
    id: `${id}_line`,
    name: '线稿',
    kind: 'line',
    visible: true,
    svg: seed.svgLine,
    widthMm,
    heightMm,
    color: '#16121c',
    opacity: 1,
    offsetX: 0,
    offsetY: 0,
  };
  const layerShade: ArtworkLayer = {
    id: `${id}_shade`,
    name: '阴影',
    kind: 'shade',
    visible: true,
    svg: seed.svgShade,
    widthMm,
    heightMm,
    color: '#1e1826',
    opacity: 0.62,
    offsetX: 0,
    offsetY: 0,
  };
  return {
    id,
    clientId,
    name: seed.name,
    widthMm,
    heightMm,
    layers: [layerLine, layerShade],
    thumbnail: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function composeArtworkSvg(art: Artwork, opts: { showShade?: boolean; inkOpacity?: number } = {}): string {
  const { widthMm: w, heightMm: h } = art;
  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}mm" height="${h}mm">`];
  for (const layer of art.layers) {
    if (!layer.visible) continue;
    if (layer.kind === 'shade' && opts.showShade === false) continue;
    if (layer.kind === 'line') {
      parts.push(
        `<g fill="none" stroke="${layer.color}" stroke-width="${Math.max(1.2, w * 0.009).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="${layer.opacity}" transform="translate(${layer.offsetX} ${layer.offsetY})">`,
      );
      parts.push(`<path d="${layer.svg}" />`);
      parts.push('</g>');
    } else {
      parts.push(`<g fill="${layer.color}" opacity="${layer.opacity}" transform="translate(${layer.offsetX} ${layer.offsetY})">`);
      parts.push(layer.svg);
      parts.push('</g>');
    }
  }
  parts.push('</svg>');
  return parts.join('\n');
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

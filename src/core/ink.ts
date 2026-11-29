// 墨水显色模型：模拟墨水在皮肤中的光学表现
//   - 新纹：墨色浓、边缘锐利、有红肿胀感（轻微），带一点结痂暗红
//   - 愈合后：颜色稳定、略浅、边缘柔和
//   - 五年后：墨水在真皮层扩散，边缘晕开（blur 增大）、饱和度下降、略微泛蓝/灰
//   - 随年龄走的全部中间态，用于滑杆预览
//
// 这是"物理近似"而非真实光学，但能给出可信的视觉趋势，且参数与 tattoo
// 老化研究里的经验（spread ~ 0.1–0.4mm/年，saturation 衰减）对齐。

export interface InkState {
  /** 年数（0 = 刚做完，1 = 愈合完成，5、10 ……） */
  ageYears: number;
  /** 墨水总量（0..1） */
  density: number;
  /** 皮肤底色亮度（0=深，1=浅） */
  skinLightness: number;
}

export interface InkLook {
  /** 主墨色 sRGB */
  color: string;
  /** 边缘弥散半径（毫米） */
  spreadMm: number;
  /** 饱和度 0..1 */
  saturation: number;
  /** 明度 0..1 */
  value: number;
  /** 不透明度 0..1 */
  alpha: number;
  /** 是否显示愈合过程的红肿 */
  irritation: number;
  /** 墨水在真皮层的深度感（用于轻微内阴影） */
  depthShade: number;
  /** 色调偏移（+ 偏暖红 / - 偏冷蓝） */
  hueShift: number;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * 计算某一时刻的墨水观感。
 * @param baseHue 纹身师选的色相（0..360）
 */
export function inkLook(state: InkState, baseHue = 210): InkLook {
  const age = Math.max(0, state.ageYears);
  const density = clamp01(state.density);
  const skinL = clamp01(state.skinLightness);

  // 愈合：约 6 周（0.12 年）完成
  const healedT = clamp01(age / 0.12);
  const irritation = (1 - healedT) * 0.55 * density;

  // 弥散：愈合后开始缓慢扩散；扩散速度与墨水密度、皮肤厚度相关
  // 经验上 5 年约 0.8–1.8mm，取中等值
  const spreadMm = 0.10 + 0.14 * age + 0.03 * age * density; // 更明显的老化弥散

  // 饱和度：新做最浓（1.0），愈合后 0.92，之后每年缓慢下降
  const saturation = clamp01(0.98 - healedT * 0.04 - Math.min(0.62, age * 0.045) * density) * (0.6 + 0.4 * density);

  // 明度：墨水在浅色皮肤上显得深，深色皮肤上对比弱
  const baseValue = 0.18 + (1 - density) * 0.35;
  // 深色皮肤 → 墨水显得更淡（对比下降）
  const value = clamp01(baseValue + skinL * 0.05 + healedT * 0.02 + Math.min(0.15, age * 0.006));

  // 老化偏冷：黑墨随时间略泛蓝灰
  const hueShift = Math.min(18, age * 2.2) * (1 - density * 0.3);

  // 不透明度：弥散后略微变淡
  const alpha = clamp01(0.92 - Math.min(0.22, age * 0.012) - (1 - density) * 0.1);

  // 深度阴影：新纹更"浮"，老纹更深沉
  const depthShade = clamp01(0.12 + healedT * 0.06 + Math.min(0.2, age * 0.01));

  // 色相：黑墨默认偏冷（青蓝），避免纯黑的塑料感
  const hue = (baseHue + hueShift + 360) % 360;
  const rgb = hslToRgb(hue / 360, saturation, value);
  const color = `rgb(${Math.round(rgb[0] * 255)}, ${Math.round(rgb[1] * 255)}, ${Math.round(rgb[2] * 255)})`;

  return { color, spreadMm, saturation, value, alpha, irritation, depthShade, hueShift };
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  // h in [0,1), s,l in [0,1]
  if (s === 0) return [l, l, l];
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
}

/** 阶段描述，用于 UI 标签 */
export function inkStageLabel(ageYears: number): string {
  if (ageYears < 0.04) return '刚完成（当周）';
  if (ageYears < 0.2) return '愈合中（1–8 周）';
  if (ageYears < 1) return '已愈合（半年内）';
  if (ageYears < 3) return '稳定期（1–3 年）';
  if (ageYears < 7) return '五年左右';
  if (ageYears < 12) return '十年';
  return '十余年以上';
}

/** 预设 */
export const INK_PRESETS: Array<{ id: string; label: string; age: number; density: number }> = [
  { id: 'fresh', label: '新纹', age: 0.02, density: 1 },
  { id: 'healing', label: '愈合中', age: 0.1, density: 1 },
  { id: 'healed', label: '愈合后', age: 0.5, density: 1 },
  { id: 'y5', label: '五年', age: 5, density: 1 },
  { id: 'y10', label: '十年', age: 10, density: 1 },
];

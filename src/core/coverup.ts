// 遮盖方案（cover-up）规划
//
// 真实的遮盖原则：
//   - 旧纹身越深/越饱和，新图必须更深、更密、面积更大
//   - 覆盖面积建议比旧纹身大 1.5–2 倍（否则边缘会露出旧图）
//   - 浅色旧图可"重做/延展"，深色旧图需"先激光淡化再覆盖"
//   - 图案要利用旧图的形状（把旧图藏在暗部/纹理里）
//
// 这里给出可操作的方案评估与面积建议，并对参数做量化。

export interface OldTattooInput {
  /** 旧图在参数域的尺寸（毫米） */
  widthMm: number;
  heightMm: number;
  /** 旧图深浅 0..1（0=很淡，1=极深/纯黑） */
  darkness: number;
  /** 旧图颜色饱和度（彩色 vs 黑白） */
  colorfulness: number;
  /** 旧图年限（越老越模糊，反而更易融合） */
  ageYears: number;
}

export type CoverStrategy = 'darken' | 'rework' | 'laser-then' | 'extend';

export interface CoverAssessment {
  strategy: CoverStrategy;
  label: string;
  /** 建议新图最小覆盖尺寸（毫米） */
  recommended: { widthMm: number; heightMm: number };
  /** 建议覆盖倍数 */
  coverRatio: number;
  /** 新图需要的墨水密度（0..1） */
  inkDensity: number;
  /** 建议的色调倾向 */
  palette: string[];
  /** 风险等级 */
  risk: '低' | '中' | '高';
  /** 说明 */
  notes: string[];
}

const PALETTES: Record<string, string[]> = {
  dark: ['#0c0a12', '#1b1424', '#2c2036'], // 冷黑
  warm: ['#2a1410', '#3d1f14', '#5c2e1c'], // 暖褐
  color: ['#1f2a44', '#3a2340', '#5c3a2a'], // 低饱和彩色
};

export function assessCoverUp(input: OldTattooInput): CoverAssessment {
  const { darkness, colorfulness, ageYears } = input;
  const blurBoost = Math.min(0.25, ageYears * 0.02); // 越老越模糊，稍易融合

  // 有效难度：深色且彩色最难
  const difficulty = Math.min(1, darkness * 0.7 + colorfulness * 0.3 + 0.1 - blurBoost);

  let strategy: CoverStrategy;
  let label: string;
  let coverRatio: number;
  let risk: CoverAssessment['risk'];

  if (difficulty > 0.72) {
    strategy = 'laser-then';
    label = '先激光淡化，再覆盖';
    coverRatio = 1.35;
    risk = '高';
  } else if (difficulty > 0.5) {
    strategy = 'darken';
    label = '重墨覆盖（加大加深）';
    coverRatio = 1.8;
    risk = '中';
  } else if (difficulty > 0.28) {
    strategy = 'rework';
    label = '重做融合（利用旧图纹理）';
    coverRatio = 1.5;
    risk = '中';
  } else {
    strategy = 'extend';
    label = '延展改造（旧图作细节）';
    coverRatio = 1.25;
    risk = '低';
  }

  const inkDensity = Math.min(1, 0.55 + difficulty * 0.45);
  const palette = colorfulness > 0.5 ? PALETTES.color : darkness > 0.6 ? PALETTES.dark : PALETTES.warm;

  const notes: string[] = [];
  notes.push(`旧图覆盖倍数建议 ≥ ${coverRatio.toFixed(2)}×`);
  if (strategy === 'laser-then') notes.push('建议先做 2–4 次激光，把深度降到 40% 以下再动针');
  if (strategy === 'darken') notes.push('用大面积暗部把旧图"吃掉"，新图轮廓需超出旧图外缘 5–8mm');
  if (strategy === 'rework') notes.push('把旧图线条纳入新构图的纹理/阴影，避免生硬遮盖');
  if (strategy === 'extend') notes.push('旧图可作为新图的局部细节或旧物元素保留');
  if (colorfulness > 0.6) notes.push('彩色旧图即使淡化也可能残留红色，新图需用冷色压中和');

  return {
    strategy,
    label,
    recommended: {
      widthMm: Math.round(input.widthMm * coverRatio),
      heightMm: Math.round(input.heightMm * coverRatio),
    },
    coverRatio,
    inkDensity,
    palette,
    risk,
    notes,
  };
}

export const STRATEGY_LABEL: Record<CoverStrategy, string> = {
  darken: '重墨覆盖',
  rework: '重做融合',
  'laser-then': '激光后再覆盖',
  extend: '延展改造',
};

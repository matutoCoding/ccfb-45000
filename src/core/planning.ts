// 分次计划：把大面积花臂按部位拆成几次完成，并估算每次时长
//
// 纹身行业经验（保守中位数）：
//   - 实心/重度上色：约 8–14 cm²/小时
//   - 线条为主（线稿+少量阴影）：约 25–40 cm²/小时
//   - 综合中等：约 15–22 cm²/小时
// 单次会话上限（大多数客人）：4–5 小时。
// 估算 = 固定准备时间 + 面积/速度，并按单次上限拆分。

import { TattooSession } from '../data/types.ts';

export interface SessionEstimateInput {
  uFromDeg: number;
  uToDeg: number;
  vFrom: number;
  vTo: number;
  /** 补片表面面积（mm²） */
  areaMm2: number;
  complexity: 'line' | 'medium' | 'heavy';
  /** 每次上限（分钟） */
  maxPerSession: number;
}

const RATE_CM2_PER_HOUR: Record<string, number> = {
  line: 32,
  medium: 18,
  heavy: 11,
};

const PREP_MIN = 25;

/** 纯针时长（不含准备），分钟 */
export function needleMinutes(areaMm2: number, complexity: 'line' | 'medium' | 'heavy'): number {
  const areaCm2 = areaMm2 / 100;
  const rate = RATE_CM2_PER_HOUR[complexity] ?? 18;
  return (areaCm2 / rate) * 60;
}

/** 单块补片的总时长（含准备），分钟 */
export function estimateMinutes(areaMm2: number, complexity: 'line' | 'medium' | 'heavy', prepMinutes = PREP_MIN): number {
  return Math.round(prepMinutes + needleMinutes(areaMm2, complexity));
}

export interface SessionPlan {
  sessions: TattooSession[];
  totalMinutes: number;
  multiSession: boolean;
  notes: string[];
}

const PART_LABELS = [
  { upto: 0.25, name: '上臂近端' },
  { upto: 0.42, name: '上臂中段（近肘）' },
  { upto: 0.58, name: '肘部' },
  { upto: 0.8, name: '前臂近端' },
  { upto: 1.01, name: '前臂远端 / 腕' },
];

function partOf(v: number): string {
  for (const p of PART_LABELS) if (v < p.upto) return p.name;
  return PART_LABELS[PART_LABELS.length - 1].name;
}

/**
 * 按部位把补片纵向切成若干次。
 * 策略：每次上限内做尽量多；沿 v 等分（每刀面积相当，时长相近）。
 * 这样实际每次的针时长 = 总面积/次数，接近上限。
 */
export function planSessions(input: SessionEstimateInput, fitId: string, clientId: string): SessionPlan {
  const { vFrom, vTo, uFromDeg, uToDeg, areaMm2, complexity, maxPerSession } = input;
  const cap = Math.max(maxPerSession, PREP_MIN + 30);
  const needle = needleMinutes(areaMm2, complexity);
  const totalNeedleMin = Math.round(needle + PREP_MIN); // 总含一次准备

  // 每刀可用的纯针时长
  const perSessionNeedle = cap - PREP_MIN;
  const chunks = Math.max(1, Math.ceil(needle / perSessionNeedle));
  const span = vTo - vFrom;
  const sessions: TattooSession[] = [];
  const notes: string[] = [];

  for (let i = 0; i < chunks; i++) {
    const t0 = i / chunks;
    const t1 = (i + 1) / chunks;
    const v0 = vFrom + span * t0;
    const v1 = vFrom + span * t1;
    const share = areaMm2 * (t1 - t0);
    const minutes = Math.round(PREP_MIN + needleMinutes(share, complexity));
    const mid = (v0 + v1) / 2;
    const label = partOf(mid);
    const areaCm2 = share / 100;
    sessions.push({
      id: `${fitId}_s${i + 1}`,
      clientId,
      fitId,
      index: i + 1,
      title: label,
      vFrom: v0,
      vTo: v1,
      uFromDeg,
      uToDeg,
      estimatedMinutes: minutes,
      status: 'planned',
      note: `${areaCm2.toFixed(0)} cm² · ${i === 0 ? '首次先做线稿定位并留下对齐标记' : '接续上次，对齐接缝定位点'}`,
    });
    notes.push(`第 ${i + 1} 次：${label}，约 ${Math.floor(minutes / 60)}h${minutes % 60}m（${areaCm2.toFixed(0)} cm²）`);
  }

  return { sessions, totalMinutes: totalNeedleMin, multiSession: chunks > 1, notes };
}

export const COMPLEXITY_LABEL: Record<string, string> = {
  line: '线条为主',
  medium: '中等（线+阴影）',
  heavy: '重度（实心/超写实）',
};

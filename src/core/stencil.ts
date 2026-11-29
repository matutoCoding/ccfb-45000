// 转印稿分页：把展开图按打印机纸张尺寸切块、留边、定位点
//
// 实际转印纸（如 Spirit Thermal 纸）通常是 A4 / Letter 尺寸，纹身师打印后拼接。
// 关键：
//   - 每页有可打印区（扣除边距）
//   - 相邻页留重叠（overlap），便于对齐
//   - 在展开图上放置"定位点"（对齐十字），跨页共享，保证拼接后不跑偏
//   - 分页后若单页装不下整幅，标注页码与行列号

import { StencilPage, StencilSheet } from '../data/types.ts';

export interface PaperPreset {
  name: string;
  widthMm: number;
  heightMm: number;
  marginMm: number;
}

export const PAPER_PRESETS: PaperPreset[] = [
  { name: 'A4', widthMm: 210, heightMm: 297, marginMm: 10 },
  { name: 'A3', widthMm: 297, heightMm: 420, marginMm: 12 },
  { name: 'Letter', widthMm: 216, heightMm: 279, marginMm: 10 },
  { name: 'A4 横向', widthMm: 297, heightMm: 210, marginMm: 10 },
  { name: '转印纸 8.5×11', widthMm: 216, heightMm: 279, marginMm: 8 },
];

export interface PaginateInput {
  /** 展开图总宽高（毫米） */
  widthMm: number;
  heightMm: number;
  paper: PaperPreset;
  /** 相邻页重叠（毫米） */
  overlapMm: number;
  /** 缩放（1 = 1:1） */
  scale: number;
  /** 定位点在展开图坐标中的位置 */
  markers: Array<{ x: number; y: number; label: string }>;
}

export interface PaginateResult {
  pages: StencilPage[];
  cols: number;
  rows: number;
  /** 每页实际可打印区（毫米） */
  printable: { w: number; h: number };
  /** 拼接后总尺寸 */
  totalMm: { w: number; h: number };
}

export function paginate(input: PaginateInput): PaginateResult {
  const { paper, overlapMm } = input;
  const scale = input.scale;
  const W = input.widthMm * scale;
  const H = input.heightMm * scale;

  const printW = paper.widthMm - paper.marginMm * 2;
  const printH = paper.heightMm - paper.marginMm * 2;
  const stepW = Math.max(1, printW - overlapMm);
  const stepH = Math.max(1, printH - overlapMm);

  const cols = Math.max(1, Math.ceil((W - overlapMm) / stepW));
  const rows = Math.max(1, Math.ceil((H - overlapMm) / stepH));

  const pages: StencilPage[] = [];
  let idx = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      // 裁剪区域在展开图中的位置
      let x = c * stepW;
      let y = r * stepH;
      // 最后一列/行贴边
      if (c === cols - 1) x = Math.max(0, W - printW);
      if (r === rows - 1) y = Math.max(0, H - printH);
      const w = Math.min(printW, W - x);
      const h = Math.min(printH, H - y);
      pages.push({
        index: idx++,
        crop: { x, y, w, h },
        offset: { x: paper.marginMm, y: paper.marginMm },
      });
    }
  }

  return { pages, cols, rows, printable: { w: printW, h: printH }, totalMm: { w: W, h: H } };
}

/**
 * 自动布置定位点：沿展开图四周与中缝布置十字标记，
 * 保证相邻页至少共享 2 个定位点（拼接对齐用）。
 */
export function layoutMarkers(widthMm: number, heightMm: number, cols: number, rows: number): Array<{ x: number; y: number; label: string }> {
  const markers: Array<{ x: number; y: number; label: string }> = [];
  const colsX = cols + 1;
  const rowsY = rows + 1;
  let n = 1;
  for (let r = 0; r < rowsY; r++) {
    for (let c = 0; c < colsX; c++) {
      const x = (widthMm * c) / Math.max(1, cols);
      const y = (heightMm * r) / Math.max(1, rows);
      markers.push({ x, y, label: `M${n++}` });
    }
  }
  return markers;
}

export function buildStencilSheet(fitId: string, clientId: string, input: PaginateInput): { sheet: StencilSheet; result: PaginateResult } {
  const result = paginate(input);
  const markers = input.markers.length ? input.markers : layoutMarkers(input.widthMm * input.scale, input.heightMm * input.scale, result.cols, result.rows);
  const sheet: StencilSheet = {
    id: `${fitId}_stencil_${Date.now().toString(36)}`,
    clientId,
    fitId,
    paper: { name: input.paper.name, widthMm: input.paper.widthMm, heightMm: input.paper.heightMm, marginMm: input.paper.marginMm, overlapMm: input.overlapMm },
    pages: result.pages,
    markers,
    scale: input.scale,
    createdAt: Date.now(),
  };
  return { sheet, result };
}

/** 页码标签（Row A, Col 2） */
export function pageLabel(page: StencilPage, cols: number): string {
  const r = Math.floor(page.index / cols);
  const c = page.index % cols;
  return `第 ${page.index + 1} 页 · R${r + 1}C${c + 1}`;
}

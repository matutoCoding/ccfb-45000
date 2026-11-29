// 全局领域模型

import type { BodyParams, LimbKind } from '../core/anatomy.ts';

export type Id = string;

export interface ClientProfile {
  id: Id;
  name: string;
  phone: string;
  note: string;
  allergies: string;
  skinTone: string; // 肤色提示（用于墨水颜色预览）
  createdAt: number;
  updatedAt: number;
  avatarColor: string;
}

export interface BodyModel {
  id: Id;
  clientId: Id;
  name: string;
  kind: LimbKind;
  params: BodyParams;
  /** 扫描模型（可选）：GLB 的 DataURL 或顶点数组 */
  scan?: {
    fileName: string;
    dataUrl: string;
    kind: 'glb';
  };
  createdAt: number;
  updatedAt: number;
}

export type ArtworkLayerKind = 'line' | 'shade';

export interface ArtworkLayer {
  id: Id;
  name: string;
  kind: ArtworkLayerKind;
  visible: boolean;
  /** 归一化到 [0,1] 的 SVG 路径或 PNG 数据（保留原始矢量数据优先） */
  svg: string;
  widthMm: number;
  heightMm: number;
  color: string;
  opacity: number;
  /** 相对画稿的偏移（毫米），用于分层微调 */
  offsetX: number;
  offsetY: number;
}

export interface Artwork {
  id: Id;
  clientId: Id;
  name: string;
  /** 原始画稿宽高（毫米） */
  widthMm: number;
  heightMm: number;
  layers: ArtworkLayer[];
  thumbnail: string; // dataURL
  createdAt: number;
  updatedAt: number;
}

export interface FitPlacement {
  /** 在参数域中的位置：中心 u、v 及尺寸 */
  centerU: number;
  centerV: number;
  widthMm: number;
  heightMm: number;
  rotationDeg: number;
  flipX: boolean;
  /** 曲面补片参数 */
  uSpanDeg: number;
  vFrom: number;
  vTo: number;
  /** 是否做保形（ARAP）优化 */
  conformal: boolean;
}

export interface FitPreview {
  id: Id;
  clientId: Id;
  bodyModelId: Id;
  artworkId: Id;
  placement: FitPlacement;
  /** 姿态：肘弯曲角度、握拳程度 */
  pose: { elbowDeg: number; fist: number; flex: number };
  /** 墨水状态 */
  ink: { ageYears: number; healed: boolean; spread: number; saturation: number };
  createdAt: number;
  updatedAt: number;
}

export type SessionStatus = 'planned' | 'in-progress' | 'done';

export interface TattooSession {
  id: Id;
  clientId: Id;
  fitId: Id;
  index: number;
  title: string;
  /** 部位描述区间（v 范围） */
  vFrom: number;
  vTo: number;
  uFromDeg: number;
  uToDeg: number;
  estimatedMinutes: number;
  status: SessionStatus;
  note: string;
}

export interface StencilPage {
  index: number;
  /** 该页在整体展开图中的裁剪矩形（毫米） */
  crop: { x: number; y: number; w: number; h: number };
  /** 纸面上放置位置 */
  offset: { x: number; y: number };
}

export interface StencilSheet {
  id: Id;
  clientId: Id;
  fitId: Id;
  paper: { name: string; widthMm: number; heightMm: number; marginMm: number; overlapMm: number };
  pages: StencilPage[];
  markers: Array<{ x: number; y: number; label: string }>; // 定位点（展开图坐标）
  scale: number;
  createdAt: number;
}

export interface CoverUpPlan {
  id: Id;
  clientId: Id;
  /** 旧纹身图稿（PNG/SVG dataURL） */
  oldTattoo: string;
  /** 在参数域的位置与尺寸 */
  region: { centerU: number; centerV: number; widthMm: number; heightMm: number };
  strategy: 'darken' | 'rework' | 'laser-then' | 'extend';
  palette: string[];
  density: number;
  note: string;
  createdAt: number;
}

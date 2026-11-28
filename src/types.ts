// 全局领域类型定义

/** 肢体部位 */
export type LimbKind = 'arm' | 'forearm' | 'lowerLeg';

/** 墨水渲染阶段 */
export type InkStage = 'fresh' | 'healed' | 'aged5y';

/** 向量三元组 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 人体/肢体模型参数（单位：毫米） */
export interface BodyModelParams {
  id: string;
  name: string;
  /** 身高 mm */
  height: number;
  /** 体重 kg */
  weight: number;
  /** 臂围（上臂放松）mm */
  armCircumference: number;
  /** 前臂围 mm */
  forearmCircumference: number;
  /** 小腿围 mm */
  calfCircumference: number;
  /** 腕围 mm */
  wristCircumference: number;
  /** 踝围 mm */
  ankleCircumference: number;
  /** 外部扫描模型文件名（空=程序化生成） */
  scanFile?: string;
  updatedAt: number;
}

/** 图稿图层 */
export interface ArtworkLayer {
  id: string;
  name: string;
  kind: 'line' | 'shading' | 'color';
  visible: boolean;
  opacity: number;
  /** 位图数据句柄（IndexedDB 中的 key），SVG 图层可能为空 */
  imageKey?: string;
  width: number;
  height: number;
  svg?: string;
}

/** 图稿 */
export interface Artwork {
  id: string;
  name: string;
  width: number;
  height: number;
  layers: ArtworkLayer[];
  createdAt: number;
}

/** 图稿在肢体材质坐标 (s, theta) 上的放置区域，单位 mm/rad */
export interface Placement {
  id: string;
  artworkId: string;
  /** 轴向起点（沿弧长 s, mm） */
  s0: number;
  /** 轴向长度 mm */
  sLength: number;
  /** 周向中心角 rad */
  thetaCenter: number;
  /** 周向跨度 rad */
  thetaSpan: number;
  /** 周向是否环绕闭合（花臂整圈） */
  wrap: boolean;
  layerStates: { layerId: string; visible: boolean; opacity: number }[];
}

/** 姿态参数 */
export interface PoseParams {
  /** 肘部弯曲角 0=伸直, rad */
  elbowBend: number;
  /** 握拳/肌肉绷紧 0..1 */
  muscleFlex: number;
  /** 膝关节弯曲 rad（小腿模型用） */
  kneeBend: number;
}

/** 分次计划中的单次会话 */
export interface TattooSession {
  id: string;
  name: string;
  /** 覆盖的材质坐标区域 */
  sRange: [number, number];
  thetaRange: [number, number];
  /** 预估时长 分钟 */
  estimatedMinutes: number;
  color: string;
  done: boolean;
}

/** 客户档案 */
export interface ClientProfile {
  id: string;
  name: string;
  phone?: string;
  notes?: string;
  bodyModelId: string;
  /** 旧纹身记录 */
  existingTattoos: {
    id: string;
    description: string;
    imageKey?: string;
    sRange: [number, number];
    thetaRange: [number, number];
    /** 遮盖方案备注 */
    coverPlan?: string;
  }[];
  placements: Placement[];
  sessions: TattooSession[];
  pose: PoseParams;
  inkStage: InkStage;
  createdAt: number;
  updatedAt: number;
}

/** 转印稿分页 */
export interface TransferPage {
  pageIndex: number;
  /** 展开图上的像素区域 */
  sx: number;
  sy: number;
  width: number;
  height: number;
}

/** Worker 往返精度验证结果 */
export interface AccuracyReport {
  samples: number;
  maxErrorMm: number;
  meanErrorMm: number;
  rmsErrorMm: number;
  /** 最差采样点 */
  worstPoint: { s: number; theta: number; errorMm: number };
  durationMs: number;
}

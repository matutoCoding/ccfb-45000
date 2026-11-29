// Worker 协议：主线程 ↔ 几何 Worker
import type { BodyParams } from '../core/anatomy.ts';
import type { DevelopmentOptions, AccuracyReport, DevelopmentStats } from '../core/flatten.ts';

export interface FlattenRequest {
  kind: 'flatten';
  reqId: number;
  params: BodyParams;
  patch: { u0: number; u1: number; v0: number; v1: number; nu: number; nv: number };
  options: DevelopmentOptions;
  /** 采样精度（用于误差报告） */
  accuracySamples: number;
}

export interface FlattenMeshResult {
  nu: number;
  nv: number;
  /** 3D 顶点（Float32Array 传输） */
  pos: Float32Array;
  nrm: Float32Array;
  par: Float32Array;
  tri: Uint32Array;
  /** 展开 2D 坐标（毫米） */
  xy: Float32Array;
  stats: DevelopmentStats;
  accuracy: AccuracyReport;
  wraps: boolean;
  wrapLength: number;
}

export interface FlattenResponse {
  kind: 'flatten';
  ok: boolean;
  reqId: number;
  result?: FlattenMeshResult;
  error?: string;
  /** 进度 0..1 */
  progress?: number;
}

/** 试贴（把一张 2D 图稿的采样点贴回曲面，返回 3D 折线 + 拉伸） */
export interface ProjectRequest {
  kind: 'project';
  reqId: number;
  params: BodyParams;
  patch: { u0: number; u1: number; v0: number; v1: number; nu: number; nv: number };
  /** 一批 2D 点（毫米，展开图坐标） */
  points: number[];
}

export interface ProjectResponse {
  kind: 'project';
  ok: boolean;
  reqId: number;
  uv?: number[];
  /** 每个点的局部拉伸比（可用来做"会拉歪"提示） */
  stretch?: number[];
  error?: string;
}

export type WorkerRequest = FlattenRequest | ProjectRequest;
export type WorkerResponse = FlattenResponse | ProjectResponse;

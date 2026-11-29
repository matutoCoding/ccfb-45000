// 几何 Worker 的主线程封装：请求-响应、超时、复用。

import { deriveLimb } from '../core/anatomy.ts';
import { buildSurfaceMesh } from '../core/mesh.ts';
import { develop, measureAccuracy } from '../core/flatten.ts';
import type { BodyParams } from '../core/anatomy.ts';
import type { DevelopmentOptions } from '../core/flatten.ts';
import type { FlattenMeshResult, WorkerRequest, WorkerResponse } from './protocol.ts';
import { WorkerTransport } from './transport.ts';

export interface PatchSpec {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  nu: number;
  nv: number;
}

export class GeometryClient {
  private transport: WorkerTransport | null = null;
  private reqId = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

  constructor() {
    if (typeof Worker !== 'undefined') {
      try {
        this.transport = new WorkerTransport();
        this.transport.onMessage((data: WorkerResponse) => {
          const p = this.pending.get(data.reqId);
          if (!p) return;
          this.pending.delete(data.reqId);
          if (data.ok) p.resolve(data);
          else p.reject(new Error(data.error ?? 'worker error'));
        });
      } catch (e) {
        console.warn('几何 Worker 初始化失败，回退主线程', e);
      }
    }
  }

  get usesWorker(): boolean {
    return this.transport !== null;
  }

  private send(req: WorkerRequest, transfer?: Transferable[]): void {
    if (!this.transport) return;
    this.transport.postMessage(req, transfer ?? []);
  }

  private async fallbackFlatten(req: Omit<Extract<WorkerRequest, { kind: 'flatten' }>, 'reqId'>): Promise<FlattenMeshResult> {
    // 回退：主线程直接计算
    const d = deriveLimb(req.params);
    const mesh = buildSurfaceMesh(d, req.patch);
    const dev = develop(mesh, req.options);
    const accuracy = measureAccuracy(dev, d, req.accuracySamples, 31337);
    return {
      nu: mesh.nu,
      nv: mesh.nv,
      pos: new Float32Array(mesh.pos),
      nrm: new Float32Array(mesh.nrm),
      par: new Float32Array(mesh.par),
      tri: mesh.tri,
      xy: new Float32Array(dev.xy),
      stats: dev.stats,
      accuracy,
      wraps: dev.wraps,
      wrapLength: dev.wrapLength,
    };
  }

  async flatten(params: BodyParams, patch: PatchSpec, options: DevelopmentOptions, accuracySamples = 3000): Promise<FlattenMeshResult> {
    if (!this.transport) {
      return this.fallbackFlatten({ kind: 'flatten', params, patch, options, accuracySamples });
    }
    const reqId = ++this.reqId;
    return new Promise<FlattenMeshResult>((resolve, reject) => {
      this.pending.set(reqId, { resolve: (d: any) => resolve(d.result as FlattenMeshResult), reject });
      this.send({ kind: 'flatten', reqId, params, patch, options, accuracySamples });
      setTimeout(() => {
        if (this.pending.has(reqId)) {
          this.pending.delete(reqId);
          reject(new Error('展开计算超时'));
        }
      }, 30000);
    });
  }

  async project(params: BodyParams, patch: PatchSpec, points: number[]): Promise<{ uv: number[]; stretch: number[] }> {
    if (!this.transport) {
      return { uv: [], stretch: [] };
    }
    const reqId = ++this.reqId;
    return new Promise((resolve, reject) => {
      this.pending.set(reqId, {
        resolve: (d: any) => resolve({ uv: d.uv, stretch: d.stretch }),
        reject,
      });
      this.send({ kind: 'project', reqId, params, patch, points });
      setTimeout(() => {
        if (this.pending.has(reqId)) {
          this.pending.delete(reqId);
          reject(new Error('投影计算超时'));
        }
      }, 20000);
    });
  }

  dispose(): void {
    this.transport?.terminate();
    this.transport = null;
    this.pending.clear();
  }
}

let singleton: GeometryClient | null = null;
export function geometryClient(): GeometryClient {
  if (!singleton) singleton = new GeometryClient();
  return singleton;
}

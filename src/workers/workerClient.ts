import type { WorkerRequest, WorkerResponse, FlattenResult } from './flattenWorker';
import type { AccuracyReport, PoseParams } from '../types';
import type { LimbConfig } from '../geometry/LimbSurface';
import type { verifyEdgeDistortion } from '../geometry/accuracy';

type DistortionReport = ReturnType<typeof verifyEdgeDistortion>;
type SeqMessage = WorkerResponse & { seq: number };

/**
 * Worker 客户端：把消息封装成 Promise，自动管理 ImageBitmap 所有权。
 * 注意：传入的 bitmap 会被转移（neutered），调用方如需复用请重复创建。
 */
export class WorkerClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: SeqMessage) => void; reject: (e: Error) => void }>();

  private ensure(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./flattenWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<SeqMessage>) => {
        const msg = ev.data;
        const entry = this.pending.get(msg.seq);
        if (!entry) return;
        this.pending.delete(msg.seq);
        if (msg.type === 'error') entry.reject(new Error(msg.message));
        else entry.resolve(msg);
      };
      this.worker.onerror = (e) => {
        for (const { reject } of this.pending.values()) reject(new Error(e.message));
        this.pending.clear();
      };
    }
    return this.worker;
  }

  private call<M extends WorkerResponse['type']>(
    payload: WorkerRequest,
    transfer: Transferable[] = [],
  ): Promise<Extract<SeqMessage, { type: M }>> {
    const w = this.ensure();
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(seq, { resolve: resolve as (v: SeqMessage) => void, reject });
      w.postMessage({ ...payload, seq }, transfer);
    });
  }

  async runAccuracy(config: LimbConfig, pose: PoseParams): Promise<{ report: AccuracyReport; edges: DistortionReport }> {
    const m = await this.call<'accuracy'>({ type: 'accuracy', config, pose });
    return { report: m.report, edges: m.edges };
  }

  async runWarp(payload: Extract<WorkerRequest, { type: 'warp' }>): Promise<ImageBitmap> {
    const m = await this.call<'warp'>(payload, [payload.bitmap]);
    return m.bitmap;
  }

  async runInk(payload: Extract<WorkerRequest, { type: 'ink' }>): Promise<ImageBitmap> {
    const m = await this.call<'ink'>(payload, [payload.bitmap]);
    return m.bitmap;
  }

  async runFlatten(payload: Extract<WorkerRequest, { type: 'flatten' }>): Promise<FlattenResult> {
    const m = await this.call<'flatten'>(payload, [payload.bitmap]);
    return m.result;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}

export type { DistortionReport };

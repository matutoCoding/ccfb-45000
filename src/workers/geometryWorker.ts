/// <reference lib="webworker" />
// 几何 Worker：曲面展开、精度报告、点投影 —— 全部在此线程完成，不阻塞 UI。
import { deriveLimb } from '../core/anatomy.ts';
import { buildSurfaceMesh } from '../core/mesh.ts';
import { develop, measureAccuracy, sheetToSurface } from '../core/flatten.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function toF32(a: Float64Array | Float32Array): Float32Array {
  return a instanceof Float32Array ? a : new Float32Array(a);
}

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.kind === 'flatten') {
      const d = deriveLimb(msg.params);
      const mesh = buildSurfaceMesh(d, {
        u0: msg.patch.u0,
        u1: msg.patch.u1,
        v0: msg.patch.v0,
        v1: msg.patch.v1,
        nu: msg.patch.nu,
        nv: msg.patch.nv,
      });
      const dev = develop(mesh, msg.options);
      const accuracy = measureAccuracy(dev, d, msg.accuracySamples, 31337);
      const res = {
        nu: mesh.nu,
        nv: mesh.nv,
        pos: toF32(mesh.pos),
        nrm: toF32(mesh.nrm),
        par: toF32(mesh.par),
        tri: mesh.tri,
        xy: toF32(dev.xy),
        stats: dev.stats,
        accuracy,
        wraps: dev.wraps,
        wrapLength: dev.wrapLength,
      };
      const out: WorkerResponse = { kind: 'flatten', ok: true, reqId: msg.reqId, result: res };
      ctx.postMessage(out, [res.pos.buffer, res.nrm.buffer, res.par.buffer, res.tri.buffer, res.xy.buffer]);
      return;
    }
    if (msg.kind === 'project') {
      const d = deriveLimb(msg.params);
      const mesh = buildSurfaceMesh(d, {
        u0: msg.patch.u0,
        u1: msg.patch.u1,
        v0: msg.patch.v0,
        v1: msg.patch.v1,
        nu: msg.patch.nu,
        nv: msg.patch.nv,
      });
      const dev = develop(mesh, { iterations: 0 });
      const uv: number[] = [];
      const stretch: number[] = [];
      for (let i = 0; i < msg.points.length; i += 2) {
        const hit = sheetToSurface(dev, msg.points[i], msg.points[i + 1]);
        if (hit) {
          uv.push(hit.u, hit.v);
          stretch.push(hit.stretch);
        } else {
          uv.push(NaN, NaN);
          stretch.push(NaN);
        }
      }
      const out: WorkerResponse = { kind: 'project', ok: true, reqId: msg.reqId, uv, stretch };
      ctx.postMessage(out);
      return;
    }
  } catch (err) {
    const out: WorkerResponse = {
      kind: msg.kind === 'flatten' ? 'flatten' : 'project',
      ok: false,
      reqId: (msg as any).reqId,
      error: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err),
    };
    ctx.postMessage(out);
  }
};

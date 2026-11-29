// Worker 传输层：Vite 下用 new Worker(new URL(...), {type:'module'})
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

export class WorkerTransport {
  private worker: Worker;

  constructor() {
    this.worker = new Worker(new URL('./geometryWorker.ts', import.meta.url), { type: 'module' });
  }

  postMessage(req: WorkerRequest, transfer: Transferable[]): void {
    this.worker.postMessage(req, transfer);
  }

  onMessage(cb: (data: WorkerResponse) => void): void {
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => cb(ev.data);
  }

  terminate(): void {
    this.worker.terminate();
  }
}

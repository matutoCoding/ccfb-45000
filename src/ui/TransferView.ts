import { store } from '../state/store';
import { h, clear, button, labeledSlider, toast } from './dom';
import { buildLimbConfig, LimbSurface } from '../geometry/LimbSurface';
import { WorkerClient } from '../workers/workerClient';
import { buildAtlas } from './atlasService';
import type { FlattenResult } from '../workers/flattenWorker';

/** A4 常见打印精度（px），可由 DPI 切换 */
function paperSize(kind: 'A4' | 'A3', dpi: number): { w: number; h: number; label: string } {
  // 1 inch = 25.4mm；A4=210×297mm，A3=297×420mm，留 10mm 可打印边距
  const margin = 10;
  const dims = kind === 'A4' ? [210, 297] : [297, 420];
  const px = (mm: number) => Math.round(((mm - margin * 2) / 25.4) * dpi);
  return { w: px(dims[0]), h: px(dims[1]), label: `${kind} @${dpi}DPI（可打印 ${dims[0] - margin * 2}×${dims[1] - margin * 2}mm）` };
}

export function renderTransfer(root: HTMLElement): void {
  const s = store.snapshot;
  clear(root);
  const client = store.currentClient();
  const model = store.currentModel();
  if (!client || !model) {
    root.append(h('div', { class: 'empty' }, '请先选择客户与模型'));
    return;
  }
  const surface = new LimbSurface(buildLimbConfig(s.currentLimb, model));
  const worker = new WorkerClient();

  const side = h('div', { class: 'grid-side' });
  const main = h('div', { class: 'grid-main' });
  const pagesHost = h('div', { class: 'pages-wrap' });
  const status = h('div', { class: 'meta', style: 'font-size:12px' }, '配置参数后点击「生成转印稿」');

  let pxPerMm = 3;
  let paper = paperSize('A4', 150);
  let overlapMm = 8;
  let lastResult: FlattenResult | null = null;
  let fullCanvas: HTMLCanvasElement | null = null;

  const paperSeg = h('div', { class: 'seg' },
    ...['A4', 'A3'].map((k) => h('button', { class: k === 'A4' ? 'active' : '', onclick: () => { paper = paperSize(k as 'A4' | 'A3', 150); paperSeg.querySelectorAll('button').forEach((b, i) => b.className = ['A4', 'A3'][i] === k ? 'active' : ''); } }, k)),
  );

  side.append(
    h('div', { class: 'card' },
      h('h3', {}, '转印稿参数'),
      labeledSlider('输出精度', pxPerMm, 1, 6, 0.5, 'px/mm', (v) => { pxPerMm = v; }),
      h('label', { class: 'field' }, h('span', {}, '纸张'), paperSeg),
      labeledSlider('分页重叠', overlapMm, 0, 20, 1, 'mm', (v) => { overlapMm = v; }),
      h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '展开全幅尺寸'), h('span', { class: 'v' }, `${surface.meridianLength.toFixed(0)} × ${surface.maxPerimeter.toFixed(0)} mm`)),
      h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '全幅像素（估算）'), h('span', { class: 'v' }, `${Math.round(surface.meridianLength * pxPerMm)} × ${Math.round(surface.maxPerimeter * pxPerMm)} px`)),
      h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '纸张规格'), h('span', { class: 'v', style: 'font-size:11px' }, paper.label)),
      h('div', { class: 'btn-row', style: 'margin-top:12px' },
        button('生成转印稿（Worker 分页）', generate, 'primary'),
      ),
      status,
    ),
    h('div', { class: 'card', style: 'margin-top:14px' },
      h('h3', {}, '1:1 打印说明'),
      h('ul', { style: 'margin:0;padding-left:18px;color:var(--muted);font-size:12px;line-height:1.9' },
        h('li', {}, '打印时在浏览器打印对话框中关闭「适应页面/缩放」，选择 100% 实际大小'),
        h('li', {}, '每页四角红色十字为定位点，沿十字对齐贴回肢体'),
        h('li', {}, '页间保留重叠区，拼接时使两页同名刻度重合'),
        h('li', {}, '顶部每 50mm 一条刻度，可直接用尺校验打印比例'),
      ),
      h('div', { class: 'btn-row', style: 'margin-top:12px' },
        button('打印全部页面', () => window.print()),
        button('导出全幅 PNG', exportFull),
      ),
    ),
  );

  main.append(
    h('div', {},
      h('h3', { style: 'margin:0 0 10px' }, '分页预览（含定位点与毫米刻度）'),
    ),
    pagesHost,
  );

  async function generate(): Promise<void> {
    status.textContent = '正在合成材质图集并展开…';
    // 1) 全幅材质空间画布（按选定 px/mm）
    const fullW = Math.round(surface.meridianLength * pxPerMm);
    const fullH = Math.round(surface.maxPerimeter * pxPerMm);
    const atlasCanvas = document.createElement('canvas');
    atlasCanvas.width = fullW;
    atlasCanvas.height = fullH;
    const t0 = performance.now();
    await buildAtlas(surface, atlasCanvas, client!, worker, pxPerMm);

    // 2) 白底化（转印稿需要不透明白底）
    fullCanvas = document.createElement('canvas');
    fullCanvas.width = fullW;
    fullCanvas.height = fullH;
    const fctx = fullCanvas.getContext('2d')!;
    fctx.fillStyle = '#ffffff';
    fctx.fillRect(0, 0, fullW, fullH);
    fctx.drawImage(atlasCanvas, 0, 0);

    const bitmap = await createImageBitmap(fullCanvas);
    status.textContent = 'Worker 正在分页并标注定位点…';
    lastResult = await worker.runFlatten({
      type: 'flatten',
      config: surface.config,
      bitmap,
      pxPerMm,
      pageWidthPx: paper.w,
      pageHeightPx: paper.h,
      overlapPx: Math.round(overlapMm * pxPerMm),
    });
    bitmap.close();
    renderPages();
    status.textContent = `完成：${lastResult.pages.length} 页 · 全幅 ${fullW}×${fullH}px · 耗时 ${(performance.now() - t0).toFixed(0)}ms（全程 Worker 计算）`;
    toast('转印稿已生成');
  }

  function renderPages(): void {
    clear(pagesHost);
    if (!lastResult) return;
    for (const p of lastResult.pages) {
      const c = document.createElement('canvas');
      c.width = p.bitmap.width;
      c.height = p.bitmap.height;
      c.getContext('2d')!.drawImage(p.bitmap, 0, 0);
      p.bitmap.close();
      const wrap = h('div', { class: 'page-sheet' },
        c,
        h('div', { style: 'color:#333;font-size:12px;padding:8px 4px' },
          `第 ${p.pageIndex + 1}/${lastResult!.pages.length} 页 · 源区域 ${p.spec.width}×${p.spec.height}px`),
        h('div', { class: 'btn-row', style: 'padding:0 4px 10px' },
          button('下载此页 PNG', () => {
            c.toBlob((b) => {
              if (!b) return;
              const a = document.createElement('a');
              a.href = URL.createObjectURL(b);
              a.download = `transfer_p${p.pageIndex + 1}.png`;
              a.click();
              URL.revokeObjectURL(a.href);
            }, 'image/png');
          }),
        ),
      );
      wrap.style.width = `${Math.min(paper.w, 420)}px`;
      pagesHost.append(wrap);
    }
  }

  function exportFull(): void {
    if (!fullCanvas) return toast('请先生成转印稿');
    fullCanvas.toBlob((b) => {
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = 'transfer_full.png';
      a.click();
      URL.revokeObjectURL(a.href);
    }, 'image/png');
  }

  root.append(h('div', { class: 'grid-2' }, side, main));
  (root as unknown as { _cleanup?: () => void })._cleanup = () => worker.dispose();
}

import { useEffect, useRef, useState } from 'react';
import { useApp, useActiveClient } from '../data/store.tsx';
import { IconStencil, IconPrinter, IconDownload } from '../ui/Icons.tsx';
import { RangeField } from '../ui/NumberField.tsx';
import { deriveLimb } from '../core/anatomy.ts';
import { buildSurfaceMesh, defaultPatch } from '../core/mesh.ts';
import { develop, seamPairs } from '../core/flatten.ts';
import { PAPER_PRESETS, paginate, buildStencilSheet, layoutMarkers } from '../core/stencil.ts';
import { composeArtworkSvg } from '../core/svgArt.ts';
import type { FitPreview } from '../data/types.ts';
import { geometryClient } from '../workers/geometryClient.ts';
import type { FlattenMeshResult } from '../workers/protocol.ts';
import type { Development } from '../core/flatten.ts';
import type { SurfaceMesh } from '../core/mesh.ts';
import { PointLocator2D } from '../core/mesh.ts';

export function StencilPage() {
  const app = useApp();
  const client = useActiveClient();
  const fits = app.fits.filter((f) => !client || f.clientId === client.id);
  const [fitId, setFitId] = useState<string | null>(fits[0]?.id ?? null);
  const fit = fits.find((f) => f.id === fitId) ?? fits[0] ?? null;

  useEffect(() => {
    if (!fits.find((f) => f.id === fitId)) setFitId(fits[0]?.id ?? null);
  }, [fits, fitId]);

  if (!fit) {
    return (
      <div className="page">
        <div className="page-head">
          <div className="page-title">转印稿</div>
        </div>
        <div className="empty">
          <IconStencil size={30} />
          <div>请先在「贴合预览」创建方案</div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">转印稿</div>
          <div className="page-desc">展开成平面、标定位点、按打印机分页</div>
        </div>
        <div className="spacer" />
        <select className="select" style={{ width: 220 }} value={fitId ?? ''} onChange={(e) => setFitId(e.target.value)}>
          {fits.map((f) => {
            const art = app.artworks.find((a) => a.id === f.artworkId);
            return (
              <option key={f.id} value={f.id}>
                {art?.name ?? '贴合方案'}
              </option>
            );
          })}
        </select>
      </div>
      <StencilWorkspace key={fit.id} fit={fit} />
    </div>
  );
}

function StencilWorkspace({ fit }: { fit: FitPreview }) {
  const app = useApp();
  const body = app.bodies.find((b) => b.id === fit.bodyModelId) ?? app.bodies[0];
  const art = app.artworks.find((a) => a.id === fit.artworkId) ?? app.artworks[0];
  const [paperIdx, setPaperIdx] = useState(0);
  const [scale, setScale] = useState(1);
  const [overlap, setOverlap] = useState(10);
  const [showSeam, setShowSeam] = useState(true);
  const svgRef = useRef<HTMLDivElement>(null);

  const params = body?.params;

  // 展开计算放进 Web Worker（不阻塞 UI）；失败时回退主线程
  const [development, setDevelopment] = useState<Development | null>(null);
  const [usingWorker, setUsingWorker] = useState(false);

  useEffect(() => {
    if (!params) return;
    let cancelled = false;
    const def = defaultPatch(params.kind, fit.placement.uSpanDeg, fit.placement.vFrom, fit.placement.vTo);
    const opts = { iterations: fit.placement.conformal ? 6 : 0 };
    (async () => {
      let dev: Development | null = null;
      try {
        const client = geometryClient();
        const res = await client.flatten(params, def, opts, 2000);
        if (!cancelled) {
          setUsingWorker(client.usesWorker);
          dev = reconstructDevelopment(res);
        }
      } catch (e) {
        console.warn('Worker 展开失败，回退主线程', e);
        const d = deriveLimb(params);
        const mesh = buildSurfaceMesh(d, def);
        dev = develop(mesh, opts);
        if (!cancelled) setUsingWorker(false);
      }
      if (!cancelled) {
        setDevelopment(dev);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params, fit.placement.uSpanDeg, fit.placement.vFrom, fit.placement.vTo, fit.placement.conformal]);

  if (!art) {
    return <div className="empty">缺少人体模型或图稿</div>;
  }
  if (!development) {
    return (
      <div className="empty">
        <div className="spin" />
        <div>正在{usingWorker ? ' Worker ' : ''}展开曲面…</div>
      </div>
    );
  }
  const W = development.stats.widthMm;
  const H = development.stats.heightMm;

  const paper = PAPER_PRESETS[paperIdx];
  const markers = layoutMarkers(W * scale, H * scale, Math.max(1, Math.ceil((W * scale) / (paper.widthMm - paper.marginMm * 2 - overlap))), Math.max(1, Math.ceil((H * scale) / (paper.heightMm - paper.marginMm * 2 - overlap))));
  const pag = paginate({ widthMm: W, heightMm: H, paper, overlapMm: overlap, scale, markers });

  const artSvg = composeArtworkSvg(art, { showShade: true });
  // 将图稿嵌入到展开图坐标：图稿按其宽高放置在展开图中央区域
  const artInner = artSvg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  const artW = Math.min(art.widthMm, W);
  const artH = Math.min(art.heightMm, H);
  const artX = (W - artW) / 2;
  const artY = (H - artH) / 2;

  // 展开图 SVG（毫米单位），叠加：补片轮廓（由顶点生成）、图稿、接缝、定位点、分页线
  const seam = seamPairs(development);
  const outlinePts = buildOutline(development, art ? 1 : 1);

  const sheetSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}mm" height="${H}mm">
    <rect x="0" y="0" width="${W}" height="${H}" fill="#f4eee6" stroke="#b9ad9e" stroke-width="0.5"/>
    <polygon points="${outlinePts.left}" fill="none" stroke="#c9a24b" stroke-width="0.4" stroke-dasharray="2 2"/>
    <polygon points="${outlinePts.right}" fill="none" stroke="#c9a24b" stroke-width="0.4" stroke-dasharray="2 2"/>
    <g transform="translate(${artX} ${artY}) scale(${artW / art.widthMm})">${artInner}</g>
    ${showSeam && seam.length ? seam.map((s) => `<line x1="${s.left[0]}" y1="${s.left[1]}" x2="${s.right[0]}" y2="${s.right[1]}" stroke="#c25a4a" stroke-width="0.3" stroke-dasharray="1 1.5"/>`).join('') : ''}
    ${markers.map((m) => `<g><line x1="${m.x - 4}" y1="${m.y}" x2="${m.x + 4}" y2="${m.y}" stroke="#8a5f33" stroke-width="0.5"/><line x1="${m.x}" y1="${m.y - 4}" x2="${m.x}" y2="${m.y + 4}" stroke="#8a5f33" stroke-width="0.5"/><text x="${m.x + 2.5}" y="${m.y - 2}" font-size="3" fill="#8a5f33">${m.label}</text></g>`).join('')}
    ${pag.pages.map((p) => `<rect x="${p.crop.x}" y="${p.crop.y}" width="${p.crop.w}" height="${p.crop.h}" fill="none" stroke="#5a7a9a" stroke-width="0.3"/>`).join('')}
  </svg>`;

  const saveSheet = async () => {
    const { sheet } = buildStencilSheet(fit.id, fit.clientId, { widthMm: W, heightMm: H, paper, overlapMm: overlap, scale, markers: [] });
    await app.saveStencil(sheet);
    alert(`已保存转印稿：${sheet.pages.length} 页`);
  };

  const print = () => {
    // 用一个新窗口按页渲染并打印
    const win = window.open('', '_blank');
    if (!win) return;
    const pageHtml = pag.pages
      .map((p, i) => {
        return `<div class="page" style="width:${paper.widthMm}mm;height:${paper.heightMm}mm;">
          <svg viewBox="${p.crop.x} ${p.crop.y} ${p.crop.w} ${p.crop.h}" width="${p.crop.w}mm" height="${p.crop.h}mm" style="position:absolute;left:${p.offset.x}mm;top:${p.offset.y}mm;">
            ${sheetSvg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}
          </svg>
          <div style="position:absolute;left:${p.offset.x}mm;bottom:4mm;font:8px sans-serif;color:#666;">第 ${i + 1} / ${pag.pages.length} 页 · ${paper.name} · 1:${scale}</div>
        </div>`;
      })
      .join('');
    win.document.write(`<html><head><title>转印稿</title><style>
      @page { size: ${paper.widthMm}mm ${paper.heightMm}mm; margin: 0; }
      body { margin: 0; }
      .page { position: relative; page-break-after: always; overflow: hidden; }
      @media print { .page { break-after: page; } }
    </style></head><body>${pageHtml}</body></html>`);
    win.document.close();
    setTimeout(() => win.print(), 400);
  };

  const downloadSvg = () => {
    const blob = new Blob([sheetSvg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stencil-${art.name}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="page-body" style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 20, height: 'calc(100vh - 66px)' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        <div className="row gap8">
          <span className="chip accent">展开图 · {W.toFixed(1)} × {H.toFixed(1)} mm</span>
          <span className="chip">分页 {pag.rows}×{pag.cols} = {pag.pages.length} 页</span>
          <span className="chip">1:{scale} 比例</span>
          <div className="spacer" />
          <button className="btn sm" onClick={downloadSvg}>
            <IconDownload size={13} /> 下载 SVG
          </button>
        </div>
        <div className="stencil-stage">
          <div ref={svgRef} className="stencil-sheet" style={{ aspectRatio: `${W} / ${H}` }} dangerouslySetInnerHTML={{ __html: sheetSvg }} />
        </div>
      </div>

      <div className="inspector">
        <div className="panel-head" style={{ borderTop: 0 }}>分页与打印</div>
        <div className="inspector-body">
          <div className="field">
            <label>纸张</label>
            <select className="select" value={paperIdx} onChange={(e) => setPaperIdx(parseInt(e.target.value))}>
              {PAPER_PRESETS.map((p, i) => (
                <option key={p.name} value={i}>
                  {p.name} · {p.widthMm}×{p.heightMm}mm
                </option>
              ))}
            </select>
          </div>
          <RangeField label="打印比例" value={scale} min={0.5} max={1.6} step={0.05} unit="×" onChange={setScale} />
          <RangeField label="页面重叠" value={overlap} min={0} max={30} unit=" mm" onChange={setOverlap} />
          <label className="row gap8 tiny dim" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={showSeam} onChange={(e) => setShowSeam(e.target.checked)} />
            显示接缝对齐线
          </label>

          <div className="readout" style={{ marginTop: 10 }}>
            <div>
              <span className="dim">可打印区</span>
              <span className="mono">
                {pag.printable.w.toFixed(0)}×{pag.printable.h.toFixed(0)} mm
              </span>
            </div>
            <div>
              <span className="dim">页数</span>
              <span className="mono">{pag.pages.length}</span>
            </div>
            <div>
              <span className="dim">定位点</span>
              <span className="mono">{markers.length}</span>
            </div>
          </div>

          <div className="section-title">操作</div>
          <button className="btn" style={{ width: '100%' }} onClick={print}>
            <IconPrinter size={14} /> 打印 / 另存 PDF
          </button>
          <button className="btn" style={{ width: '100%', marginTop: 8 }} onClick={saveSheet}>
            <IconStencil size={14} /> 保存转印稿到档案
          </button>

          <div className="section-title">说明</div>
          <div className="tiny faint" style={{ lineHeight: 1.7 }}>
            展开图按皮肤表面 1:1 生成。分页时相邻页有 {overlap}mm 重叠，打印后按编号（R行C列）拼接，用十字定位点对齐。
            接缝对齐线（红色虚线）标示环向闭合缝位置。
          </div>
        </div>
      </div>
    </div>
  );
}

/** 展开图轮廓：取补片左右边界上的点（按行），形成两条边 */
function buildOutline(dev: ReturnType<typeof develop>, _unused: number): { left: string; right: string } {
  const { mesh, xy } = dev;
  const nu = mesh.nu;
  const nv = mesh.nv;
  const left: string[] = [];
  const right: string[] = [];
  for (let j = 0; j < nv; j++) {
    const a = j * nu;
    const b = j * nu + nu - 1;
    left.push(`${xy[a * 2].toFixed(1)},${xy[a * 2 + 1].toFixed(1)}`);
    right.push(`${xy[b * 2].toFixed(1)},${xy[b * 2 + 1].toFixed(1)}`);
  }
  // 首行连接左右，形成闭合轮廓
  const poly = [...left, ...right.reverse()];
  return { left: poly.join(' '), right: poly.join(' ') };
}


/** 用 Worker 返回的扁平数据重建 Development（仅供轮廓/接缝/定位使用） */
function reconstructDevelopment(res: FlattenMeshResult): Development {
  const mesh: SurfaceMesh = {
    def: { u0: 0, u1: 1, v0: 0, v1: 1, nu: res.nu, nv: res.nv },
    nu: res.nu,
    nv: res.nv,
    pos: res.pos as unknown as Float64Array,
    par: res.par as unknown as Float64Array,
    nrm: res.nrm as unknown as Float64Array,
    tri: res.tri,
    vertexCount: res.nu * res.nv,
    triCount: res.tri.length / 3,
    avgRowLength: 0,
    totalMeridian: 0,
  };
  const xy = res.xy as unknown as Float64Array;
  const locator = new PointLocator2D(xy, res.tri, res.tri.length / 3);
  return {
    mesh,
    xy,
    locator,
    stats: res.stats,
    wraps: res.wraps,
    wrapLength: res.wrapLength,
  } as Development;
}

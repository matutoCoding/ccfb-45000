import { store } from '../state/store';
import { h, clear, button, toast } from './dom';
import { db, uid } from '../db/database';
import { artworkThumb, fileToBitmap, bitmapToPng, rasterizeSvg } from './imageUtils';
import type { Artwork, ArtworkLayer } from '../types';

export function renderArtwork(root: HTMLElement): void {
  const s = store.snapshot;
  clear(root);

  const importPng = h('input', { type: 'file', accept: 'image/png,image/jpeg', style: 'margin-bottom:10px' }) as HTMLInputElement;
  const importSvg = h('input', { type: 'file', accept: '.svg,image/svg+xml' }) as HTMLInputElement;
  const nameInput = h('input', { placeholder: '图稿名称（可留空自动命名）' }) as HTMLInputElement;

  const grid = h('div', { class: 'art-grid' });

  async function drawCards(): Promise<void> {
    clear(grid);
    const arts = store.snapshot.artworks;
    if (arts.length === 0) {
      grid.append(h('div', { class: 'empty', style: 'grid-column:1/-1' }, '暂无图稿，点击上方按钮导入或生成'));
      return;
    }
    for (const art of arts) {
      const thumb = h('img', { class: 'thumb' }) as HTMLImageElement;
      thumb.src = await artworkThumb(art);
      const card = h('div', { class: 'art-card' },
        thumb,
        h('div', { class: 'name' }, art.name),
        h('div', { class: 'meta', style: 'font-size:12px;margin-bottom:6px' }, `${art.width}×${art.height}px · ${art.layers.length} 层`),
        h('div', {}, ...art.layers.map((l) =>
          h('span', { class: 'layer-pill' }, `${l.name}·${kindLabel(l.kind)}${l.visible ? '' : '（隐）'}`))),
        h('div', { class: 'btn-row', style: 'margin-top:10px' },
          button('编辑图层', () => openLayerEditor(art, drawCards)),
          button('删除', async () => {
            if (confirm(`删除图稿「${art.name}」？`)) {
              await store.deleteArtwork(art.id);
              drawCards();
            }
          }, 'danger'),
        ),
      );
      grid.append(card);
    }
  }
  drawCards();

  root.append(
    h('div', { class: 'card' },
      h('h3', {}, '导入图稿'),
      h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:14px' },
        h('label', { class: 'field' }, h('span', {}, 'PNG / JPG（自动建图层）'), importPng),
        h('label', { class: 'field' }, h('span', {}, 'SVG 矢量稿（栅格化后入图层）'), importSvg),
      ),
      nameInput,
      h('div', { class: 'btn-row', style: 'margin-top:10px' },
        button('导入位图', async () => {
          const f = importPng.files?.[0];
          if (!f) return toast('请选择 PNG/JPG 文件');
          const { bitmap, width, height } = await fileToBitmap(f);
          const blob = await bitmapToPng(bitmap);
          const id = uid('art');
          const layerId = uid('lay');
          const imageKey = `img:${id}:${layerId}`;
          await db.saveBlob(imageKey, blob);
          const art: Artwork = {
            id,
            name: nameInput.value.trim() || f.name.replace(/\.[^.]+$/, ''),
            width,
            height,
            layers: [{ id: layerId, name: '导入图层', kind: 'line', visible: true, opacity: 1, width, height, imageKey }],
            createdAt: Date.now(),
          };
          bitmap.close();
          await store.addArtwork(art);
          toast('图稿已导入');
          drawCards();
        }, 'primary'),
        button('导入 SVG', async () => {
          const f = importSvg.files?.[0];
          if (!f) return toast('请选择 SVG 文件');
          const svgText = await f.text();
          const width = 1024;
          const height = Math.round(width * 0.7);
          const bitmap = await rasterizeSvg(svgText, width, height);
          const blob = await bitmapToPng(bitmap);
          const id = uid('art');
          const layerId = uid('lay');
          const imageKey = `img:${id}:${layerId}`;
          await db.saveBlob(imageKey, blob);
          const art: Artwork = {
            id,
            name: nameInput.value.trim() || f.name.replace(/\.[^.]+$/, ''),
            width,
            height,
            layers: [{ id: layerId, name: 'SVG 线稿', kind: 'line', visible: true, opacity: 1, width, height, imageKey, svg: svgText }],
            createdAt: Date.now(),
          };
          bitmap.close();
          await store.addArtwork(art);
          toast('SVG 已栅格化导入');
          drawCards();
        }),
      ),
    ),
    h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', {}, `图稿库（${s.artworks.length}）`), grid),
  );
}

function kindLabel(k: ArtworkLayer['kind']): string {
  return k === 'line' ? '线稿' : k === 'shading' ? '阴影' : '色彩';
}

/** 图层编辑弹层：显隐、透明度、改类型、拆出新的阴影层 */
function openLayerEditor(art: Artwork, onClose: () => void): void {
  const mask = h('div', {
    style: 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:50;display:flex;align-items:center;justify-content:center',
    onclick: (e: Event) => {
      if (e.target === mask) mask.remove();
    },
  });
  const panel = h('div', { class: 'card', style: 'width:min(720px,92vw);max-height:88vh;overflow:auto' });
  mask.append(panel);
  document.body.append(mask);

  async function draw(): Promise<void> {
    clear(panel);
    const fresh = (await db.listArtworks()).find((a) => a.id === art.id) ?? art;
    panel.append(
      h('h3', {}, `图层编辑 · ${fresh.name}`),
      ...fresh.layers.map((layer) => {
        const img = h('img', { style: 'max-width:120px;max-height:120px;background:#f3ede6;border-radius:6px' }) as HTMLImageElement;
        if (layer.imageKey) db.getBlob(layer.imageKey).then((b) => b && (img.src = URL.createObjectURL(b)));
        const kindSel = h('select', {},
          ...(['line', 'shading', 'color'] as const).map((k) =>
            h('option', { value: k, ...(k === layer.kind ? { selected: true } : {}) }, kindLabel(k))),
        ) as HTMLSelectElement;
        const opInput = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(layer.opacity) }) as HTMLInputElement;
        return h('div', { class: 'card', style: 'background:var(--panel-2);margin-bottom:10px' },
          h('div', { style: 'display:flex;gap:14px;flex-wrap:wrap' },
            img,
            h('div', { style: 'flex:1;min-width:240px' },
              h('div', { style: 'font-weight:600;margin-bottom:8px' }, layer.name),
              h('label', { class: 'field' }, h('span', {}, '图层类型'), kindSel),
              h('label', { class: 'field' }, h('span', {}, `透明度 ${Math.round(layer.opacity * 100)}%`), opInput),
              h('div', { class: 'btn-row' },
                button(layer.visible ? '隐藏图层' : '显示图层', async () => {
                  const next = fresh.layers.map((l) => (l.id === layer.id ? { ...l, visible: !l.visible } : l));
                  await db.saveArtwork({ ...fresh, layers: next });
                  draw();
                }),
                button('保存修改', async () => {
                  const next = fresh.layers.map((l) =>
                    l.id === layer.id ? { ...l, kind: kindSel.value as ArtworkLayer['kind'], opacity: Number(opInput.value) } : l,
                  );
                  await db.saveArtwork({ ...fresh, layers: next });
                  toast('图层已更新');
                  draw();
                }, 'primary'),
                fresh.layers.length > 1
                  ? button('删除此层', async () => {
                      await db.saveArtwork({ ...fresh, layers: fresh.layers.filter((l) => l.id !== layer.id) });
                      draw();
                    }, 'danger')
                  : null,
              ),
            ),
          ),
        );
      }),
      h('h4', {}, '图层操作'),
      h('div', { class: 'btn-row' },
        button('从线稿生成阴影层（暗色提取）', async () => {
          await deriveShadingLayer(fresh);
          toast('已生成阴影层，与线稿分离');
          draw();
        }),
        button('关闭', () => {
          mask.remove();
          onClose();
        }),
      ),
    );
  }
  draw();
}

/** 取线稿暗部并降不透明度，生成独立阴影层（线稿/阴影分离） */
async function deriveShadingLayer(art: Artwork): Promise<void> {
  const src = art.layers.find((l) => l.kind === 'line' && l.imageKey);
  if (!src?.imageKey) throw new Error('没有可用的线稿层');
  const blob = await db.getBlob(src.imageKey);
  if (!blob) throw new Error('线稿位图缺失');
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = art.width;
  c.height = art.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
    const darkness = Math.max(0, 1 - lum / 255);
    // 阴影化：柔化暗部、整体降对比、染成冷灰
    d[i] = 40;
    d[i + 1] = 42;
    d[i + 2] = 48;
    d[i + 3] = Math.min(180, darkness * 255 * 0.7);
  }
  ctx.putImageData(img, 0, 0);
  bmp.close();
  const layerId = uid('lay');
  const imageKey = `img:${art.id}:${layerId}`;
  const outBlob = await new Promise<Blob>((resolve) => c.toBlob((b) => resolve(b!), 'image/png'));
  await db.saveBlob(imageKey, outBlob);
  const layer: ArtworkLayer = {
    id: layerId,
    name: '派生阴影',
    kind: 'shading',
    visible: true,
    opacity: 0.6,
    width: art.width,
    height: art.height,
    imageKey,
  };
  await db.saveArtwork({ ...art, layers: [...art.layers, layer] });
}

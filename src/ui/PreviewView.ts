import { store } from '../state/store';
import { h, clear, button, labeledSlider, toast } from './dom';
import { createLimbRenderer, type RendererHandles } from '../render/LimbRenderer';
import { buildLimbConfig, LimbSurface } from '../geometry/LimbSurface';
import { WorkerClient } from '../workers/workerClient';
import { buildAtlas } from './atlasService';
import { TAU, clamp } from '../geometry/mathUtils';
import type { InkStage, Placement, PoseParams } from '../types';

const STAGE_LABEL: Record<InkStage, string> = {
  fresh: '刚纹完（新鲜）',
  healed: '愈合后（4-6周）',
  aged5y: '五年后（晕色代谢）',
};

export function renderPreview(root: HTMLElement): void {
  const s = store.snapshot;
  clear(root);
  const model = store.currentModel();
  const client = store.currentClient();
  if (!model || !client) {
    root.append(h('div', { class: 'empty' }, '请先选择客户与模型'));
    return;
  }

  const surface = new LimbSurface(buildLimbConfig(s.currentLimb, model));
  const worker = new WorkerClient();
  const side = h('div', { class: 'grid-side' });
  const main = h('div', { class: 'grid-main' });
  const viewport = h('div', { class: 'viewport' });
  let handles: RendererHandles | null = null;

  // ---- 精度面板 ----
  const accuracyCard = h('div', { class: 'card' });
  async function runAccuracy(): Promise<void> {
    clear(accuracyCard);
    accuracyCard.append(h('h3', {}, '几何精度验证（Web Worker）'), h('div', { class: 'meta' }, '正在采样计算…'));
    try {
      const { report, edges } = await worker.runAccuracy(surface.config, client!.pose);
      const pass = report.maxErrorMm < 1;
      clear(accuracyCard);
      accuracyCard.append(
        h('h3', {}, '几何精度验证（Web Worker）'),
        h('div', { class: 'metric-row' },
          h('span', { class: 'k' }, '展开→回贴最大误差'),
          h('span', { class: `v badge ${pass ? 'ok' : 'err'}` }, `${report.maxErrorMm.toFixed(4)} mm ${pass ? '✓ <1mm' : '✗'}`)),
        h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '平均误差 / RMS'), h('span', { class: 'v' }, `${report.meanErrorMm.toFixed(4)} / ${report.rmsErrorMm.toFixed(4)} mm`)),
        h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '采样点数'), h('span', { class: 'v' }, String(report.samples))),
        h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '周向接缝最大间隙'), h('span', { class: 'v badge ok' }, `${edges.seamMaxMm.toExponential(1)} mm（同顶点拓扑，理论为 0）`)),
        h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '当前姿态周向边长变化'), h('span', { class: 'v' }, `最大 ${((edges.thetaDir.maxRatio - 1) * 100).toFixed(2)}%`)),
        h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '当前姿态轴向边长变化'), h('span', { class: 'v' }, `最大 ${((edges.sDir.maxRatio - 1) * 100).toFixed(2)}%`)),
        h('div', { class: 'meta', style: 'font-size:11px;margin-top:6px' },
          `最差采样点 s=${report.worstPoint.s.toFixed(1)}mm θ=${report.worstPoint.theta.toFixed(3)}rad · 计算耗时 ${report.durationMs.toFixed(0)}ms`),
      );
    } catch (err) {
      accuracyCard.append(h('div', { class: 'badge err' }, err instanceof Error ? err.message : String(err)));
    }
  }

  // ---- 姿态控制（拖动只更新顶点，松手才持久化+重算精度，避免整页重渲染） ----
  const isLeg = s.currentLimb === 'lowerLeg';
  const poseCard = h('div', { class: 'card' },
    h('h3', {}, '姿态与肌肉形态'),
    labeledSlider(isLeg ? '膝盖弯曲' : '肘部弯曲', (client.pose.elbowBend * 180) / Math.PI, 0, isLeg ? 120 : 140, 1, '°', (deg) => {
      const bend = (deg * Math.PI) / 180;
      const pose = {
        ...store.currentClient()!.pose,
        ...(isLeg ? { kneeBend: bend } : { elbowBend: bend }),
      };
      handles?.updatePose(pose);
    }),
    labeledSlider('握拳/肌肉绷紧', Math.round(client.pose.muscleFlex * 100), 0, 100, 1, '%', (pct) => {
      const pose = { ...store.currentClient()!.pose, muscleFlex: pct / 100 };
      handles?.updatePose(pose);
    }),
  );
  // 松手（change 事件）时静默持久化并重算精度（直接读滑块值重建姿态）
  const sliders = poseCard.querySelectorAll('input[type=range]');
  sliders.forEach((input) => {
    input.addEventListener('change', async () => {
      const bendDeg = Number((sliders[0] as HTMLInputElement).value);
      const flexPct = Number((sliders[1] as HTMLInputElement).value);
      const bend = (bendDeg * Math.PI) / 180;
      const base = store.currentClient()?.pose ?? client.pose;
      const pose: PoseParams = {
        ...base,
        ...(isLeg ? { kneeBend: bend } : { elbowBend: bend }),
        muscleFlex: flexPct / 100,
      };
      await store.persistPoseSilent(pose);
      runAccuracy();
    });
  });

  // ---- 墨水阶段（Worker 调色+高斯晕染后再上传纹理） ----
  const rawCanvas = document.createElement('canvas');
  let statusLine!: HTMLElement;
  const inkCard = h('div', { class: 'card' },
    h('h3', {}, '墨水在皮肤中的表现'),
    h('div', { class: 'seg' },
      ...(Object.keys(STAGE_LABEL) as InkStage[]).map((stage) =>
        h('button', {
          class: client.inkStage === stage ? 'active' : '',
          onclick: () => {
            store.setInkStage(stage).then(() => applyInk(stage));
          },
        }, STAGE_LABEL[stage])),
    ),
    h('p', { class: 'meta', style: 'font-size:12px;line-height:1.7;margin:10px 0 0' },
      '新鲜：浓黑+局部泛红；愈合：色素沉入真皮偏蓝黑；五年：巨噬细胞代谢导致变浅、青灰化并向外晕开（Worker 高斯晕染，晕色半径按毫米换算）。'),
  );
  const BLEED_MM = 2.0;
  async function applyInk(stage: InkStage): Promise<void> {
    if (!handles || rawCanvas.width === 0) return;
    const src = await createImageBitmap(rawCanvas);
    try {
      // pxPerMm 与图集构建保持一致（默认 2）
      const out = await worker.runInk({ type: 'ink', bitmap: src, stage, bleedMm: BLEED_MM, pxPerMm: 2 });
      const ctx = handles.atlasCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, handles.atlasCanvas.width, handles.atlasCanvas.height);
      ctx.drawImage(out, 0, 0, handles.atlasCanvas.width, handles.atlasCanvas.height);
      out.close();
      handles.atlas.needsUpdate = true;
      handles.setInkStage(stage);
    } catch (err) {
      statusLine.textContent = `墨水处理失败：${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // ---- 贴图放置面板 ----
  const placeCard = h('div', { class: 'card' });
  function drawPlaceCard(): void {
    const c = store.currentClient()!;
    clear(placeCard);
    placeCard.append(h('h3', {}, '图稿贴合放置'));
    if (c.placements.length === 0) {
      placeCard.append(h('div', { class: 'empty', style: 'padding:16px' }, '还没有放置图稿，在下方添加'));
    }
    for (const p of c.placements) {
      const art = store.snapshot.artworks.find((a) => a.id === p.artworkId);
      placeCard.append(
        h('div', { class: 'list-item' },
          h('div', {},
            h('div', { style: 'font-weight:600' }, art?.name ?? '（图稿已删除）'),
            h('div', { class: 'meta' }, `s:${p.s0.toFixed(0)}–${(p.s0 + p.sLength).toFixed(0)}mm · 跨度 ${(p.thetaSpan / (TAU / 360)).toFixed(0)}°${p.wrap ? ' · 整圈' : ''}`),
          ),
          button('移除', () => store.removePlacement(p.id).then(() => { drawPlaceCard(); rebuildAtlas(); }), 'danger'),
        ),
      );
    }
    placeCard.append(addPlacementForm(surface, async () => {
      drawPlaceCard();
      await rebuildAtlas();
    }));
  }

  side.append(placeCard, poseCard, inkCard, accuracyCard);

  // ---- 主视区状态条 ----
  statusLine = h('div', { class: 'meta', style: 'font-size:12px' }, '准备渲染…');
  const limbSeg = h('div', { class: 'seg' },
    ...(['arm', 'forearm', 'lowerLeg'] as const).map((k) =>
      h('button', {
        class: k === s.currentLimb ? 'active' : '',
        onclick: () => store.setLimb(k),
      }, k === 'arm' ? '整臂' : k === 'forearm' ? '前臂' : '小腿')),
  );
  main.append(
    h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap' },
      h('div', {},
        h('strong', {}, `${model.name} · ${isLeg ? '小腿' : '手臂'}`),
        h('span', { class: 'badge', style: 'margin-left:10px' }, `子午线 ${surface.meridianLength.toFixed(0)}mm · 最大周长 ${surface.maxPerimeter.toFixed(0)}mm`),
      ),
      h('div', { style: 'display:flex;gap:10px;align-items:center' },
        limbSeg,
        h('div', { class: 'btn-row' },
          button('重新验证精度', runAccuracy, 'primary'),
          button('重建贴图', () => rebuildAtlas()))),
    ),
    viewport,
    statusLine,
  );

  root.append(h('div', { class: 'grid-2' }, side, main));

  // ---- 初始化渲染 ----
  handles = createLimbRenderer(viewport, surface, client.pose);
  handles.setInkStage(client.inkStage);

  async function rebuildAtlas(): Promise<void> {
    const c = store.currentClient();
    if (!c || !handles) return;
    statusLine.textContent = 'Worker 正在进行曲率补偿变形…';
    try {
      const t0 = performance.now();
      const res = await buildAtlas(surface, handles.atlasCanvas, c, worker);
      // 保存未做墨水效果的底图，供切换墨水阶段时在 Worker 重新处理
      rawCanvas.width = handles.atlasCanvas.width;
      rawCanvas.height = handles.atlasCanvas.height;
      rawCanvas.getContext('2d')!.drawImage(handles.atlasCanvas, 0, 0);
      handles.atlas.needsUpdate = true;
      statusLine.textContent = `图集已重建：${res.warped} 张贴图完成曲率补偿（${(performance.now() - t0).toFixed(0)}ms）· UV 与顶点拓扑不变，弯曲不撕裂`;
      await applyInk(store.currentClient()?.inkStage ?? 'healed');
    } catch (err) {
      statusLine.textContent = `重建失败：${err instanceof Error ? err.message : String(err)}`;
    }
  }

  drawPlaceCard();
  rebuildAtlas();
  runAccuracy();

  (root as unknown as { _cleanup?: () => void })._cleanup = () => {
    worker.dispose();
    handles?.dispose();
  };
}

function addPlacementForm(surface: LimbSurface, onAdded: () => Promise<void> | void): HTMLElement {
  const arts = store.snapshot.artworks;
  if (arts.length === 0) return h('div', { class: 'meta' }, '请先到图稿页导入图稿');
  const artSel = h('select', {}, ...arts.map((a) => h('option', { value: a.id }, a.name))) as HTMLSelectElement;
  const wrapChk = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const s0Input = h('input', { type: 'number', value: '40', min: '0' }) as HTMLInputElement;
  const lenInput = h('input', { type: 'number', value: String(Math.round(surface.meridianLength * 0.35)), min: '20' }) as HTMLInputElement;
  const spanInput = h('input', { type: 'number', value: '180', min: '30', max: '360' }) as HTMLInputElement;
  const centerInput = h('input', { type: 'number', value: '0', min: '-180', max: '180' }) as HTMLInputElement;

  return h('div', { style: 'border-top:1px solid var(--line);margin-top:10px;padding-top:12px' },
    h('h4', {}, '添加贴合'),
    h('label', { class: 'field' }, h('span', {}, '选择图稿'), artSel),
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px' },
      h('label', { class: 'field' }, h('span', {}, '起点 s (mm)'), s0Input),
      h('label', { class: 'field' }, h('span', {}, '轴向长度 (mm)'), lenInput),
      h('label', { class: 'field' }, h('span', {}, '周向跨度 (°)'), spanInput),
      h('label', { class: 'field' }, h('span', {}, '周向中心 (°)'), centerInput),
    ),
    h('label', { style: 'display:flex;gap:8px;align-items:center;margin-bottom:10px;color:var(--muted);font-size:12px' },
      wrapChk, '整圈环绕（花臂，接缝自动羽化连接）'),
    button('放置并做曲率补偿', async () => {
      const s0 = clamp(Number(s0Input.value), 0, surface.meridianLength - 20);
      const sLength = Math.min(Number(lenInput.value), surface.meridianLength - s0);
      const thetaSpan = (Number(spanInput.value) * Math.PI) / 180;
      const thetaCenter = (Number(centerInput.value) * Math.PI) / 180;
      const artwork = arts.find((a) => a.id === artSel.value)!;
      const placement: Placement = {
        id: '',
        artworkId: artwork.id,
        s0,
        sLength,
        thetaCenter,
        thetaSpan: wrapChk.checked ? TAU : thetaSpan,
        wrap: wrapChk.checked,
        layerStates: artwork.layers.map((l) => ({ layerId: l.id, visible: l.visible, opacity: l.opacity })),
      };
      await store.addPlacement(placement);
      toast('已放置，Worker 开始补偿变形');
      onAdded();
    }, 'primary'),
  );
}

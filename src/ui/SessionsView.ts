import { store } from '../state/store';
import { h, clear, button, toast } from './dom';
import { TAU } from '../geometry/mathUtils';
import { buildLimbConfig, LimbSurface } from '../geometry/LimbSurface';
import type { BodyModelParams, LimbKind, TattooSession } from '../types';

const PALETTE = ['#d98a4b', '#6fbf8b', '#7aa7d9', '#c87ad0', '#d0c26a', '#d97070'];

/**
 * 工时估算模型（行业经验值，可按店内节奏调）：
 * 基础线稿速度 12 mm/min（按展开面积折算周长方向），
 * 阴影/色彩按覆盖面积 9 cm²/min，另加每次固定 30min（转印+休息）。
 */
const LINE_RATE_MM_PER_MIN = 12;
const SHADE_RATE_CM2_PER_MIN = 9;
const FIXED_MINUTES = 30;

export function estimateSessionMinutes(
  surface: LimbSurface,
  sRange: [number, number],
  thetaRange: [number, number],
  hasShading: boolean,
): number {
  const sLen = sRange[1] - sRange[0];
  const thetaSpan = thetaRange[1] - thetaRange[0];
  const r = surface.restRadius(surface.sToST((sRange[0] + sRange[1]) / 2));
  const arcWidth = r * thetaSpan;
  const areaCm2 = (sLen * arcWidth) / 100;
  // 线稿工时：周长展开长度 + 轴向主轮廓
  const lineMinutes = (arcWidth + sLen * 0.6) / LINE_RATE_MM_PER_MIN;
  const shadeMinutes = hasShading ? areaCm2 / SHADE_RATE_CM2_PER_MIN : 0;
  return Math.round(FIXED_MINUTES + lineMinutes + shadeMinutes);
}

export function renderSessions(root: HTMLElement): void {
  const s = store.snapshot;
  clear(root);
  const client = store.currentClient();
  const model = store.currentModel();
  if (!client || !model) {
    root.append(h('div', { class: 'empty' }, '请先选择客户与模型'));
    return;
  }
  const surface = new LimbSurface(buildLimbConfig(s.currentLimb, model));

  const hasShading = client.placements.some((p) => {
    const art = s.artworks.find((a) => a.id === p.artworkId);
    return art?.layers.some((l) => l.kind !== 'line' && l.visible);
  });

  const side = h('div', { class: 'grid-side' });
  const main = h('div', { class: 'grid-main' });

  // 自动拆分
  const partsInput = h('input', { type: 'number', value: '4', min: '2', max: '8' }) as HTMLInputElement;
  side.append(
    h('div', { class: 'card' },
      h('h3', {}, '按部位自动分次'),
      h('p', { class: 'meta', style: 'font-size:12px;line-height:1.7' },
        `当前肢体材质总长 ${surface.meridianLength.toFixed(0)}mm，最大周长 ${surface.maxPerimeter.toFixed(0)}mm。
        系统沿轴向等弧长拆分，每次覆盖一圈，工时按线稿 ${LINE_RATE_MM_PER_MIN}mm/min、阴影 ${SHADE_RATE_CM2_PER_MIN}cm²/min 加 ${FIXED_MINUTES}min 固定开销估算。`),
      h('label', { class: 'field' }, h('span', {}, '分次数量'), partsInput),
      h('div', { class: 'btn-row' },
        button('生成分次计划', async () => {
          const n = clampInt(Number(partsInput.value), 2, 8);
          const sessions: TattooSession[] = [];
          const segLen = surface.meridianLength / n;
          for (let i = 0; i < n; i++) {
            const sRange: [number, number] = [
              Math.round(i * segLen),
              Math.round((i + 1) * segLen),
            ];
            const minutes = estimateSessionMinutes(surface, sRange, [0, TAU], hasShading);
            sessions.push({
              id: `ses_${i}_${Math.round(sRange[0])}`,
              name: `${partName(s.currentLimb, i, n)}（第${i + 1}次）`,
              sRange,
              thetaRange: [0, TAU],
              estimatedMinutes: minutes,
              color: PALETTE[i % PALETTE.length],
              done: false,
            });
          }
          await store.setSessions(sessions);
          toast(`已生成 ${n} 次计划`);
          drawPlan();
        }, 'primary'),
        client.sessions.length > 0
          ? button('清空计划', async () => {
              await store.setSessions([]);
              drawPlan();
            }, 'danger')
          : null,
      ),
    ),
    h('div', { class: 'card', style: 'margin-top:14px' },
      h('h3', {}, '工时汇总'),
      summaryCard(surface, client.sessions),
    ),
  );

  const planCard = h('div', { class: 'card' });
  const mapCard = h('div', { class: 'card' });
  main.append(planCard, mapCard);

  function drawPlan(): void {
    const c = store.currentClient()!;
    clear(planCard);
    planCard.append(h('h3', {}, `分次计划（${c.sessions.length} 次）`));
    if (c.sessions.length === 0) {
      planCard.append(h('div', { class: 'empty' }, '尚未生成计划'));
    }
    c.sessions.forEach((ses, idx) => {
      const block = h('div', { class: `session-block ${ses.done ? 'done' : ''}` },
        h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap' },
          h('div', {},
            h('strong', { style: `color:${ses.color}` }, ses.name),
            h('div', { class: 'meta', style: 'margin-top:4px' },
              `s ${ses.sRange[0]}–${ses.sRange[1]}mm（长 ${ses.sRange[1] - ses.sRange[0]}mm）· 预估 ${ses.estimatedMinutes} 分钟 ≈ ${(ses.estimatedMinutes / 60).toFixed(1)} 小时`),
          ),
          h('div', { class: 'btn-row' },
            button(ses.done ? '标记未完成' : '标记完成', async () => {
              const next = c.sessions.map((x) => (x.id === ses.id ? { ...x, done: !x.done } : x));
              await store.setSessions(next);
              drawPlan();
            }),
            button('±15分钟', async () => {
              const next = c.sessions.map((x) => (x.id === ses.id ? { ...x, estimatedMinutes: Math.max(15, x.estimatedMinutes + 15) } : x));
              await store.setSessions(next);
              drawPlan();
            }),
            button('删除', async () => {
              await store.setSessions(c.sessions.filter((x) => x.id !== ses.id));
              drawPlan();
            }, 'danger'),
          ),
        ),
      );
      planCard.append(block);
      void idx;
    });
    drawMap();
  }

  /** 轴向示意图：每条色带代表一次 */
  function drawMap(): void {
    const c = store.currentClient()!;
    clear(mapCard);
    const W = 760;
    const H = 180;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#272320';
    ctx.fillRect(0, 0, W, H);
    const pad = 30;
    const total = surface.meridianLength;
    c.sessions.forEach((ses) => {
      const x0 = pad + (ses.sRange[0] / total) * (W - pad * 2);
      const x1 = pad + (ses.sRange[1] / total) * (W - pad * 2);
      ctx.fillStyle = ses.color + (ses.done ? '55' : 'cc');
      ctx.fillRect(x0, 40, x1 - x0 - 2, 70);
      ctx.fillStyle = '#ece4d8';
      ctx.font = '11px sans-serif';
      ctx.save();
      ctx.translate((x0 + x1) / 2, 130);
      ctx.rotate(-Math.PI / 9);
      ctx.fillText(`${ses.estimatedMinutes}min`, -20, 0);
      ctx.restore();
      // 刻度
      ctx.fillStyle = '#9a8f82';
      ctx.fillText(`${ses.sRange[0]}`, x0 - 8, 32);
    });
    ctx.fillStyle = '#9a8f82';
    ctx.font = '12px sans-serif';
    ctx.fillText(`0mm`, pad - 8, 32);
    ctx.fillText(`${total.toFixed(0)}mm`, W - pad - 30, 32);
    ctx.fillText('轴向弧长 s →', W / 2 - 40, H - 16);

    // 贴图覆盖对照
    const placementY = 150;
    ctx.fillStyle = '#6fbf8b88';
    for (const p of c.placements) {
      const x0 = pad + (p.s0 / total) * (W - pad * 2);
      const x1 = pad + ((p.s0 + p.sLength) / total) * (W - pad * 2);
      ctx.fillRect(x0, placementY, x1 - x0 - 2, 8);
    }
    mapCard.append(
      h('h3', {}, '分次排布图（色带=会话，绿条=图稿覆盖区）'),
      canvas,
    );
  }

  root.append(h('div', { class: 'grid-2' }, side, main));
  drawPlan();
}

function summaryCard(surface: LimbSurface, sessions: TattooSession[]): HTMLElement {
  const total = sessions.reduce((a, b) => a + b.estimatedMinutes, 0);
  const done = sessions.filter((s) => s.done).length;
  const area = (surface.meridianLength * surface.maxPerimeter) / 100;
  return h('div', {},
    h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '总会话数'), h('span', { class: 'v' }, `${sessions.length}（已完成 ${done}）`)),
    h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '总预估工时'), h('span', { class: 'v' }, `${total} 分钟 ≈ ${(total / 60).toFixed(1)} 小时`)),
    h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '展开总面积'), h('span', { class: 'v' }, `${area.toFixed(0)} cm²`)),
    h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '建议跨度'), h('span', { class: 'v' }, total > 0 ? `每次 ${(total / Math.max(1, sessions.length)).toFixed(0)} 分钟，间隔 2-3 周` : '—')),
  );
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.round(v) || lo));
}

function partName(kind: LimbKind, i: number, n: number): string {
  if (kind === 'lowerLeg') {
    const names = ['踝部', '小腿下段', '小腿中段', '腓肠肌', '小腿上段', '膝下'];
    return names[Math.min(i, names.length - 1)] ?? `段${i + 1}`;
  }
  const names = ['腕部', '前臂下段', '前臂上段', '肘部', '上臂下段', '上臂中段', '三角肌', '肩峰'];
  if (kind === 'forearm') return ['腕部', '前臂下段', '前臂中段', '前臂上段', '肘下'][Math.min(i, 4)] ?? `段${i + 1}`;
  return names[Math.round((i / Math.max(1, n - 1)) * (names.length - 1))];
}

export function modelSurface(model: BodyModelParams, kind: LimbKind): LimbSurface {
  return new LimbSurface(buildLimbConfig(kind, model));
}

import { store } from '../state/store';
import { h, clear, button, toast } from './dom';
import { db, uid } from '../db/database';
import type { ClientProfile } from '../types';

export function renderClients(root: HTMLElement): void {
  const s = store.snapshot;
  clear(root);
  if (s.models.length === 0) {
    root.append(
      h('div', { class: 'empty' }, '还没有数据。请先在顶部点击「生成演示数据」，或先到人体模型页创建模型。'),
    );
    return;
  }

  const side = h('div', { class: 'grid-side' });
  const main = h('div', { class: 'grid-main' });

  // 左：客户列表 + 新建
  const nameInput = h('input', { placeholder: '新客户姓名' }) as HTMLInputElement;
  const modelSelect = h(
    'select',
    {},
    ...s.models.map((m) => h('option', { value: m.id }, m.name)),
  ) as HTMLSelectElement;
  side.append(
    h('div', { class: 'card' },
      h('h3', {}, '客户档案'),
      h('label', { class: 'field' }, h('span', {}, '姓名'), nameInput),
      h('label', { class: 'field' }, h('span', {}, '基于人体模型'), modelSelect),
      button('＋ 新建客户', async () => {
        const name = nameInput.value.trim();
        if (!name) return toast('请输入姓名');
        await store.createClient(name, modelSelect.value);
        toast('客户已创建');
      }, 'primary'),
    ),
    h('div', { class: 'card', style: 'margin-top:14px' },
      h('h3', {}, `档案列表（${s.clients.length}）`),
      ...s.clients.map((c) =>
        h('div', {
          class: `list-item ${c.id === s.currentClientId ? 'selected' : ''}`,
          onclick: () => store.selectClient(c.id),
        },
          h('div', {},
            h('div', { style: 'font-weight:600' }, c.name),
            h('div', { class: 'meta' }, `${c.existingTattoos.length} 处旧纹身 · ${c.placements.length} 个贴图 · ${c.sessions.length} 次计划`),
          ),
          button('删除', async (e) => {
            e.stopPropagation();
            if (confirm(`删除客户「${c.name}」？`)) {
              await store.deleteClient(c.id);
              toast('已删除');
            }
          }, 'danger'),
        ),
      ),
    ),
  );

  // 右：详情
  const c = store.currentClient();
  if (!c) {
    main.append(h('div', { class: 'empty' }, '请选择或新建一个客户'));
  } else {
    main.append(renderDetail(c));
  }

  root.append(h('div', { class: 'grid-2' }, side, main));
}

function renderDetail(c: ClientProfile): HTMLElement {
  const phoneInput = h('input', { value: c.phone ?? '' }) as HTMLInputElement;
  const notesInput = h('textarea', { rows: '3' }, c.notes ?? '') as HTMLTextAreaElement;
  const modelName = store.snapshot.models.find((m) => m.id === c.bodyModelId)?.name ?? '—';

  const oldList = h('div', {});
  function drawOld(): void {
    clear(oldList);
    if (c.existingTattoos.length === 0) {
      oldList.append(h('div', { class: 'empty', style: 'padding:18px' }, '暂无旧纹身记录'));
      return;
    }
    for (const old of c.existingTattoos) {
      const img = h('img', { class: 'thumb', style: 'height:140px;width:auto;max-width:240px' }) as HTMLImageElement;
      if (old.imageKey) {
        db.getBlob(old.imageKey).then((b) => {
          if (b) img.src = URL.createObjectURL(b);
        });
      }
      const coverInput = h('textarea', { rows: '2' }, old.coverPlan ?? '') as HTMLTextAreaElement;
      oldList.append(
        h('div', { class: 'card', style: 'margin-bottom:10px' },
          h('div', { style: 'display:flex;gap:14px;flex-wrap:wrap' },
            img,
            h('div', { style: 'flex:1;min-width:220px' },
              h('div', { style: 'font-weight:600;margin-bottom:6px' }, old.description),
              h('div', { class: 'meta', style: 'margin-bottom:8px' },
                `位置 s:${old.sRange[0]}–${old.sRange[1]}mm · θ:${old.thetaRange[0].toFixed(2)}–${old.thetaRange[1].toFixed(2)}rad`),
              h('label', { class: 'field' }, h('span', {}, '遮盖方案'), coverInput),
              h('div', { class: 'btn-row' },
                button('保存遮盖方案', async () => {
                  const next = c.existingTattoos.map((t) => (t.id === old.id ? { ...t, coverPlan: coverInput.value } : t));
                  await store.updateClient({ existingTattoos: next });
                  toast('遮盖方案已保存');
                }),
                button('删除记录', async () => {
                  await store.updateClient({ existingTattoos: c.existingTattoos.filter((t) => t.id !== old.id) });
                  drawOld();
                }, 'danger'),
              ),
            ),
          ),
        ),
      );
    }
  }
  drawOld();

  const descInput = h('input', { placeholder: '例如：上臂外侧旧字母，发蓝晕色' }) as HTMLInputElement;
  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg' }) as HTMLInputElement;

  return h('div', { class: 'grid-main' },
    h('div', { class: 'card' },
      h('h3', {}, c.name),
      h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '关联模型'), h('span', { class: 'v' }, modelName)),
      h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '建档时间'), h('span', { class: 'v' }, new Date(c.createdAt).toLocaleString())),
      h('label', { class: 'field', style: 'margin-top:12px' }, h('span', {}, '联系电话'), phoneInput),
      h('label', { class: 'field' }, h('span', {}, '备注'), notesInput),
      h('div', { class: 'btn-row' },
        button('保存基本信息', async () => {
          await store.updateClient({ phone: phoneInput.value, notes: notesInput.value });
          toast('已保存');
        }, 'primary'),
      ),
    ),
    h('div', { class: 'card' },
      h('h3', {}, '旧纹身与遮盖规划'),
      oldList,
      h('h4', {}, '导入旧纹身照片'),
      descInput,
      h('label', { class: 'field', style: 'margin-top:8px' }, h('span', {}, '照片（可选，PNG/JPG）'), fileInput),
      button('添加旧纹身记录', async () => {
        if (!descInput.value.trim()) return toast('请填写旧纹身描述');
        let imageKey: string | undefined;
        const file = fileInput.files?.[0];
        if (file) {
          imageKey = `img:old:${uid('x')}`;
          await db.saveBlob(imageKey, file);
        }
        const surface = store.currentSurface();
        const sMax = surface ? surface.meridianLength * 0.5 : 150;
        await store.updateClient({
          existingTattoos: [
            ...c.existingTattoos,
            {
              id: uid('old'),
              description: descInput.value.trim(),
              imageKey,
              sRange: [sMax - 40, sMax + 40],
              thetaRange: [-0.7, 0.7],
            },
          ],
        });
        toast('旧纹身已记录，可在贴合预览页查看遮盖效果');
      }, 'primary'),
    ),
  );
}

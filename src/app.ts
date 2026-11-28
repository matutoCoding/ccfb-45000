import { store, type PageId } from './state/store';
import { h, clear, toast } from './ui/dom';
import { seedDemoData } from './data/seed';
import { renderClients } from './ui/ClientsView';
import { renderModel } from './ui/ModelView';
import { renderArtwork } from './ui/ArtworkView';
import { renderPreview } from './ui/PreviewView';
import { renderSessions } from './ui/SessionsView';
import { renderTransfer } from './ui/TransferView';

const TABS: { id: PageId; label: string }[] = [
  { id: 'clients', label: '客户' },
  { id: 'model', label: '人体模型' },
  { id: 'artwork', label: '图稿' },
  { id: 'preview', label: '贴合预览' },
  { id: 'sessions', label: '分次计划' },
  { id: 'transfer', label: '转印稿' },
];

export async function bootstrap(): Promise<void> {
  await store.loadAll();
  const app = document.getElementById('app')!;

  const nav = h('nav', { class: 'tabs' });
  const chip = h('div', { class: 'client-chip' });
  const viewRoot = h('div', { class: 'view' });

  function renderNav(): void {
    clear(nav);
    for (const t of TABS) {
      nav.append(
        h('button', {
          class: store.snapshot.page === t.id ? 'active' : '',
          onclick: () => store.goto(t.id),
        }, t.label),
      );
    }
  }

  function renderChip(): void {
    clear(chip);
    const s = store.snapshot;
    const select = h(
      'select',
      { onchange: (e: Event) => store.selectClient((e.target as HTMLSelectElement).value) },
      ...(s.clients.length === 0
        ? [h('option', { value: '' }, '无客户')]
        : s.clients.map((c) => h('option', { value: c.id, ...(c.id === s.currentClientId ? { selected: true } : {}) }, c.name))),
    );
    chip.append(h('span', {}, '当前客户：'), select);
  }

  function renderView(): void {
    // 清理上一个视图的 RAF / Worker
    const old = viewRoot as unknown as { _cleanup?: () => void };
    old._cleanup?.();
    clear(viewRoot);
    switch (store.snapshot.page) {
      case 'clients':
        renderClients(viewRoot);
        break;
      case 'model':
        renderModel(viewRoot);
        break;
      case 'artwork':
        renderArtwork(viewRoot);
        break;
      case 'preview':
        renderPreview(viewRoot);
        break;
      case 'sessions':
        renderSessions(viewRoot);
        break;
      case 'transfer':
        renderTransfer(viewRoot);
        break;
    }
  }

  app.append(
    h('header', { class: 'topbar' },
      h('div', { class: 'logo' }, '墨弧 TATTOO WRAP', h('small', {}, '曲面转印贴合预览系统')),
      nav,
      chip,
      h('button', {
        class: 'btn btn-primary',
        onclick: async () => {
          if (store.snapshot.clients.length > 0 && !confirm('已存在数据，重新生成演示数据会追加新档案。继续？')) return;
          await seedDemoData();
          await store.loadAll();
          toast('演示数据已生成：2 个模型、4 张图稿、2 位客户');
        },
      }, '生成演示数据'),
    ),
    h('main', {}, viewRoot),
  );

  store.subscribe(() => {
    renderNav();
    renderChip();
    renderView();
  });
  renderNav();
  renderChip();
  renderView();
}

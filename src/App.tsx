import type React from 'react';
import { AppProvider, useApp, useActiveClient } from './data/store.tsx';
import { ClientsPage } from './pages/ClientsPage.tsx';
import { BodyPage } from './pages/BodyPage.tsx';
import { ArtworkPage } from './pages/ArtworkPage.tsx';
import { FitPage } from './pages/FitPage.tsx';
import { PlanPage } from './pages/PlanPage.tsx';
import { StencilPage } from './pages/StencilPage.tsx';
import { IconUsers, IconBody, IconArt, IconFit, IconPlan, IconStencil } from './ui/Icons.tsx';
import { Avatar } from './ui/Avatar.tsx';
import type { PageId } from './data/store.tsx';

const NAV: Array<{ id: PageId; label: string; icon: (p: { size?: number; className?: string }) => React.ReactElement; hint: string }> = [
  { id: 'clients', label: '客户档案', icon: IconUsers, hint: '客户资料与历史' },
  { id: 'body', label: '人体模型', icon: IconBody, hint: '参数化体型 / 扫描导入' },
  { id: 'artwork', label: '图稿库', icon: IconArt, hint: '分层线稿与阴影' },
  { id: 'fit', label: '贴合预览', icon: IconFit, hint: '曲面变形与姿态' },
  { id: 'plan', label: '分次计划', icon: IconPlan, hint: '按部位拆分与时长' },
  { id: 'stencil', label: '转印稿', icon: IconStencil, hint: '展开分页与打印' },
];

function Shell() {
  const app = useApp();
  const client = useActiveClient();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">墨</div>
          <div>
            <div className="brand-name">墨准 InkFit</div>
            <div className="brand-sub">转印贴合工作室</div>
          </div>
        </div>

        <nav className="nav">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${app.page === item.id ? 'active' : ''}`}
                onClick={() => app.setPage(item.id)}
                title={item.hint}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          {client ? (
            <button className="client-pill" onClick={() => app.setPage('clients')}>
              <Avatar name={client.name} color={client.avatarColor} size={30} />
              <div className="client-pill-info">
                <div className="client-pill-name">{client.name}</div>
                <div className="client-pill-sub">当前客户</div>
              </div>
            </button>
          ) : (
            <div className="client-pill empty">未选择客户</div>
          )}
          <button className="btn ghost sm" style={{ width: '100%' }} onClick={() => app.exportData()}>
            导出全部数据
          </button>
        </div>
      </aside>

      <main className="main">
        {app.error && (
          <div className="global-error">
            <strong>存储不可用：</strong>
            {app.error}（部分功能可能无法保存）
          </div>
        )}
        {!app.ready ? (
          <div className="empty">
            <div className="spin" />
            <div>正在准备工作室…</div>
          </div>
        ) : (
          <>
            {app.page === 'clients' && <ClientsPage />}
            {app.page === 'body' && <BodyPage />}
            {app.page === 'artwork' && <ArtworkPage />}
            {app.page === 'fit' && <FitPage />}
            {app.page === 'plan' && <PlanPage />}
            {app.page === 'stencil' && <StencilPage />}
          </>
        )}
      </main>
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

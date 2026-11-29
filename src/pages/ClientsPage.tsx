import { useMemo, useState } from 'react';
import { useApp, useActiveClient } from '../data/store.tsx';
import { Avatar } from '../ui/Avatar.tsx';
import { IconPlus, IconTrash, IconUsers } from '../ui/Icons.tsx';
import { newId } from '../data/db.ts';
import { avatarColorFor } from '../data/seed.ts';
import type { ClientProfile } from '../data/types.ts';

const SKIN_TONES = [
  { id: 'fair', label: '浅', color: '#e8c9a8' },
  { id: 'medium', label: '中', color: '#c89874' },
  { id: 'olive', label: '橄榄', color: '#a97e55' },
  { id: 'tan', label: '小麦', color: '#8a5f3e' },
  { id: 'deep', label: '深', color: '#5c3b26' },
];

export function ClientsPage() {
  const app = useApp();
  const client = useActiveClient();
  const [editing, setEditing] = useState<ClientProfile | null>(null);

  const stats = useMemo(() => {
    const map = new Map<string, { bodies: number; artworks: number; fits: number; sessions: number }>();
    for (const c of app.clients) map.set(c.id, { bodies: 0, artworks: 0, fits: 0, sessions: 0 });
    for (const b of app.bodies) if (map.has(b.clientId)) map.get(b.clientId)!.bodies++;
    for (const a of app.artworks) if (map.has(a.clientId)) map.get(a.clientId)!.artworks++;
    for (const f of app.fits) if (map.has(f.clientId)) map.get(f.clientId)!.fits++;
    for (const s of app.sessions) if (map.has(s.clientId)) map.get(s.clientId)!.sessions++;
    return map;
  }, [app.clients, app.bodies, app.artworks, app.fits, app.sessions]);

  const startNew = () => {
    setEditing({
      id: newId('cli'),
      name: '',
      phone: '',
      note: '',
      allergies: '',
      skinTone: 'medium',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      avatarColor: '#8a5f33',
    });
  };

  const save = async () => {
    if (!editing) return;
    if (!editing.name.trim()) return;
    const c = { ...editing, avatarColor: editing.avatarColor || avatarColorFor(editing.name) };
    await app.saveClient(c);
    setEditing(null);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">客户档案</div>
          <div className="page-desc">客户资料、肤色提示、历史项目</div>
        </div>
        <div className="spacer" />
        <button className="btn primary" onClick={startNew}>
          <IconPlus size={15} /> 新建客户
        </button>
      </div>

      <div className="page-body split">
        <div className="panel" style={{ borderRadius: 0, borderLeft: 0, borderTop: 0, borderBottom: 0 }}>
          <div className="panel-head">
            <IconUsers size={15} /> 客户列表 · {app.clients.length}
          </div>
          <div className="panel-body panel-scroll" style={{ maxHeight: 'calc(100vh - 120px)' }}>
            <div className="list">
              {app.clients.map((c) => {
                const st = stats.get(c.id);
                return (
                  <button
                    key={c.id}
                    className={`list-item ${c.id === client?.id ? 'active' : ''}`}
                    onClick={() => app.setActiveClient(c.id)}
                  >
                    <Avatar name={c.name} color={c.avatarColor} size={34} />
                    <div className="list-item-main">
                      <div className="list-item-title">{c.name}</div>
                      <div className="list-item-sub">
                        {st ? `${st.bodies} 模型 · ${st.artworks} 图稿 · ${st.sessions} 次` : ''}
                      </div>
                    </div>
                  </button>
                );
              })}
              {app.clients.length === 0 && <div className="dim tiny" style={{ padding: 12 }}>还没有客户</div>}
            </div>
          </div>
        </div>

        <div style={{ overflow: 'auto', padding: 20 }}>
          {client && !editing && <ClientDetail client={client} onEdit={() => setEditing({ ...client })} />}
          {client && editing && (
            <ClientEditor
              draft={editing}
              onChange={setEditing}
              onSave={save}
              onCancel={() => setEditing(null)}
              onDelete={
                client && client.id === editing.id
                  ? async () => {
                      if (confirm(`删除客户「${editing.name}」及其全部数据？`)) {
                        await app.deleteClient(editing.id);
                        setEditing(null);
                      }
                    }
                  : undefined
              }
            />
          )}
          {!client && !editing && (
            <div className="empty">
              <IconUsers size={30} />
              <div>选择左侧客户，或新建一位</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ClientDetail({ client, onEdit }: { client: ClientProfile; onEdit: () => void }) {
  const app = useApp();
  const tone = SKIN_TONES.find((t) => t.id === client.skinTone) ?? SKIN_TONES[1];
  const bodies = app.bodies.filter((b) => b.clientId === client.id);
  const artworks = app.artworks.filter((a) => a.clientId === client.id);
  const fits = app.fits.filter((f) => f.clientId === client.id);

  return (
    <div style={{ maxWidth: 760 }}>
      <div className="row gap12" style={{ alignItems: 'flex-start' }}>
        <Avatar name={client.name} color={client.avatarColor} size={54} />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{client.name}</div>
          <div className="dim tiny" style={{ marginTop: 2 }}>
            建档 {new Date(client.createdAt).toLocaleDateString('zh-CN')}
          </div>
        </div>
        <button className="btn" onClick={onEdit}>
          编辑资料
        </button>
      </div>

      <div className="hr" />

      <div className="section-title">基本信息</div>
      <div className="detail-grid">
        <div>
          <div className="dim tiny">联系电话</div>
          <div className="mono">{client.phone || '—'}</div>
        </div>
        <div>
          <div className="dim tiny">肤色参考</div>
          <div className="row gap8">
            <span style={{ width: 14, height: 14, borderRadius: '50%', background: tone.color, display: 'inline-block' }} />
            {tone.label}
          </div>
        </div>
        <div>
          <div className="dim tiny">过敏 / 注意事项</div>
          <div style={{ color: client.allergies ? 'var(--warn)' : 'var(--fg-faint)' }}>{client.allergies || '无'}</div>
        </div>
      </div>

      <div className="section-title">备注</div>
      <div className="card" style={{ padding: 12, lineHeight: 1.7, color: 'var(--fg-dim)' }}>
        {client.note || '暂无备注'}
      </div>

      <div className="section-title">项目概览</div>
      <div className="row gap12" style={{ flexWrap: 'wrap' }}>
        <Stat label="人体模型" value={bodies.length} />
        <Stat label="图稿" value={artworks.length} />
        <Stat label="贴合方案" value={fits.length} />
        <Stat label="分次记录" value={app.sessions.filter((s) => s.clientId === client.id).length} />
      </div>

      {bodies.length > 0 && (
        <>
          <div className="section-title">人体模型</div>
          <div className="list">
            {bodies.map((b) => (
              <button key={b.id} className="list-item" onClick={() => app.setPage('body')}>
                <div className="list-item-main">
                  <div className="list-item-title">{b.name}</div>
                  <div className="list-item-sub">
                    {b.kind === 'arm' ? '手臂' : '小腿'} · {b.params.heightCm}cm · {b.params.weightKg}kg · 围 {b.params.limbCircCm}cm
                  </div>
                </div>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="card" style={{ padding: '12px 18px', minWidth: 96 }}>
      <div style={{ fontSize: 22, fontWeight: 600, color: 'var(--accent)' }} className="mono">
        {value}
      </div>
      <div className="dim tiny">{label}</div>
    </div>
  );
}

function ClientEditor({
  draft,
  onChange,
  onSave,
  onCancel,
  onDelete,
}: {
  draft: ClientProfile;
  onChange: (c: ClientProfile) => void;
  onSave: () => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const set = <K extends keyof ClientProfile>(k: K, v: ClientProfile[K]) => onChange({ ...draft, [k]: v });
  return (
    <div style={{ maxWidth: 560 }}>
      <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 16 }}>
        {draft.name ? '编辑客户' : '新建客户'}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="field">
          <label>姓名</label>
          <input className="input" value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="客户姓名" autoFocus />
        </div>
        <div className="field">
          <label>联系电话</label>
          <input className="input" value={draft.phone} onChange={(e) => set('phone', e.target.value)} placeholder="选填" />
        </div>
        <div className="field">
          <label>肤色参考（用于墨水显色预览）</label>
          <div className="row gap8">
            {SKIN_TONES.map((t) => (
              <button
                key={t.id}
                className={`btn sm ${draft.skinTone === t.id ? 'primary' : ''}`}
                onClick={() => set('skinTone', t.id)}
                style={{ gap: 6 }}
              >
                <span style={{ width: 12, height: 12, borderRadius: '50%', background: t.color, display: 'inline-block' }} />
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label>过敏 / 注意事项</label>
          <input className="input" value={draft.allergies} onChange={(e) => set('allergies', e.target.value)} placeholder="如：酒精过敏" />
        </div>
        <div className="field">
          <label>备注</label>
          <textarea className="textarea" value={draft.note} onChange={(e) => set('note', e.target.value)} placeholder="风格偏好、疼痛耐受、既往纹身…" />
        </div>
      </div>

      <div className="row gap8" style={{ marginTop: 20 }}>
        <button className="btn primary" onClick={onSave} disabled={!draft.name.trim()}>
          保存
        </button>
        <button className="btn" onClick={onCancel}>
          取消
        </button>
        <div className="spacer" />
        {onDelete && (
          <button className="btn danger" onClick={onDelete}>
            <IconTrash size={14} /> 删除
          </button>
        )}
      </div>
    </div>
  );
}

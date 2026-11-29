import { useEffect, useMemo, useState } from 'react';
import { useApp, useActiveClient } from '../data/store.tsx';
import { IconPlan, IconCheck, IconSpark } from '../ui/Icons.tsx';
import { RangeField } from '../ui/NumberField.tsx';
import { deriveLimb, limbArea } from '../core/anatomy.ts';
import { planSessions, COMPLEXITY_LABEL } from '../core/planning.ts';
import type { TattooSession } from '../data/types.ts';

export function PlanPage() {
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
          <div className="page-title">分次计划</div>
        </div>
        <div className="empty">
          <IconPlan size={30} />
          <div>请先在「贴合预览」创建方案</div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">分次计划</div>
          <div className="page-desc">按部位拆分花臂、估算每次时长</div>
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
      <PlanWorkspace key={fit.id} fitId={fit.id} clientId={fit.clientId} bodyParams={app.bodies.find((b) => b.id === fit.bodyModelId)?.params} />
    </div>
  );
}

function PlanWorkspace({
  fitId,
  clientId,
  bodyParams,
}: {
  fitId: string;
  clientId: string;
  bodyParams: ReturnType<typeof deriveLimb>['params'] | undefined;
}) {
  const app = useApp();
  const fit = app.fits.find((f) => f.id === fitId)!;
  const [complexity, setComplexity] = useState<'line' | 'medium' | 'heavy'>('medium');
  const [maxPerSession, setMaxPerSession] = useState(300);
  const [saved, setSaved] = useState(false);

  const params = bodyParams;
  const areaMm2 = useMemo(() => {
    if (!params) return 0;
    const d = deriveLimb(params);
    return limbArea(d, fit.placement.vFrom, fit.placement.vTo, 48, 48);
  }, [params, fit.placement.vFrom, fit.placement.vTo]);

  const plan = useMemo(() => {
    if (!params) return null;
    return planSessions(
      {
        uFromDeg: (-fit.placement.uSpanDeg) / 2,
        uToDeg: fit.placement.uSpanDeg / 2,
        vFrom: fit.placement.vFrom,
        vTo: fit.placement.vTo,
        areaMm2,
        complexity,
        maxPerSession,
      },
      fitId,
      clientId,
    );
  }, [params, fit, areaMm2, complexity, maxPerSession, fitId, clientId]);

  const [sessions, setSessions] = useState<TattooSession[]>([]);
  useEffect(() => {
    if (plan) setSessions(plan.sessions);
  }, [plan]);

  const save = async () => {
    await app.saveSessions(sessions);
    setSaved(true);
    setTimeout(() => setSaved(false), 1600);
  };

  const totalArea = areaMm2 / 100; // cm²

  return (
    <div className="page-body" style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 20 }}>
      <div className="card" style={{ padding: 16, alignSelf: 'start' }}>
        <div className="section-title" style={{ marginTop: 0 }}>补片面积</div>
        <div className="readout" style={{ marginBottom: 16 }}>
          <div>
            <span className="dim">表面面积</span>
            <span className="mono">{totalArea.toFixed(0)} cm²</span>
          </div>
          <div>
            <span className="dim">覆盖范围</span>
            <span className="mono">
              {fit.placement.uSpanDeg}° × {Math.round((fit.placement.vTo - fit.placement.vFrom) * 100)}%
            </span>
          </div>
        </div>

        <div className="section-title">复杂程度</div>
        <div className="row gap4" style={{ flexWrap: 'wrap', marginBottom: 14 }}>
          {(['line', 'medium', 'heavy'] as const).map((c) => (
            <button key={c} className={`btn sm ${complexity === c ? 'primary' : ''}`} onClick={() => setComplexity(c)}>
              {COMPLEXITY_LABEL[c]}
            </button>
          ))}
        </div>

        <RangeField
          label="单次上限"
          value={maxPerSession}
          min={90}
          max={420}
          step={15}
          unit=" 分钟"
          onChange={setMaxPerSession}
        />

        {plan && (
          <div className="readout" style={{ marginTop: 14 }}>
            <div>
              <span className="dim">总耗时</span>
              <span className="mono">
                {Math.floor(plan.totalMinutes / 60)}h {plan.totalMinutes % 60}m
              </span>
            </div>
            <div>
              <span className="dim">分几次</span>
              <span className="mono">{plan.sessions.length} 次</span>
            </div>
          </div>
        )}

        <button className="btn primary" style={{ width: '100%', marginTop: 16 }} onClick={save}>
          {saved ? (
            <>
              <IconCheck size={14} /> 已保存
            </>
          ) : (
            <>
              <IconSpark size={14} /> 保存计划
            </>
          )}
        </button>
      </div>

      <div>
        <div className="row gap8" style={{ marginBottom: 12 }}>
          <div className="page-desc">按从近端到远端顺序，每次时长控制在设置上限内。</div>
        </div>
        {sessions.map((s, i) => {
          const art = app.artworks.find((a) => a.id === fit.artworkId);
          return (
            <div key={s.id} className="session-card card">
              <div className="session-index">{i + 1}</div>
              <div className="session-main">
                <div className="session-title">
                  {s.title}
                  <span className="chip" style={{ marginLeft: 8 }}>
                    v {s.vFrom.toFixed(2)}–{s.vTo.toFixed(2)}
                  </span>
                </div>
                <div className="session-sub">
                  {art?.name} · 纵向 {Math.round(((s.vTo - s.vFrom) / Math.max(fit.placement.vTo - fit.placement.vFrom, 1e-6)) * 100)}% 段 · 约 {((s.vTo - s.vFrom) / Math.max(fit.placement.vTo - fit.placement.vFrom, 1e-6) * totalArea).toFixed(0)} cm²
                </div>
                <div className="session-note">{s.note}</div>
              </div>
              <div className="session-time">
                <div className="mono">{Math.floor(s.estimatedMinutes / 60)}h{s.estimatedMinutes % 60}m</div>
                <div className="tiny faint">预计</div>
              </div>
              <select
                className="select"
                style={{ width: 96 }}
                value={s.status}
                onChange={(e) => {
                  const next = sessions.map((x) => (x.id === s.id ? { ...x, status: e.target.value as TattooSession['status'] } : x));
                  setSessions(next);
                }}
              >
                <option value="planned">待做</option>
                <option value="in-progress">进行中</option>
                <option value="done">已完成</option>
              </select>
            </div>
          );
        })}
        {sessions.length === 0 && <div className="empty">面积过小或参数缺失</div>}
      </div>
    </div>
  );
}

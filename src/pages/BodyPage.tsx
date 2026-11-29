import { useEffect, useRef, useState } from 'react';
import { useApp, useActiveClient } from '../data/store.tsx';
import { LimbCanvas } from '../three/LimbCanvas.tsx';
import { RangeField } from '../ui/NumberField.tsx';
import { IconPlus, IconUpload, IconTrash, IconBody } from '../ui/Icons.tsx';
import { newId } from '../data/db.ts';
import type { BodyModel } from '../data/types.ts';
import type { BodyParams } from '../core/anatomy.ts';
import { ringCircumference, deriveLimb } from '../core/anatomy.ts';

const SKIN_TONE_COLOR: Record<string, string> = {
  fair: '#e6c3a2',
  medium: '#cf9f78',
  olive: '#b5895f',
  tan: '#94663f',
  deep: '#6b4a30',
};

export function BodyPage() {
  const app = useApp();
  const client = useActiveClient();
  const bodies = app.bodies.filter((b) => !client || b.clientId === client.id);
  const [activeId, setActiveId] = useState<string | null>(bodies[0]?.id ?? null);
  const active = bodies.find((b) => b.id === activeId) ?? bodies[0] ?? null;

  useEffect(() => {
    if (!bodies.find((b) => b.id === activeId)) setActiveId(bodies[0]?.id ?? null);
  }, [bodies, activeId]);

  const createBody = async (kind: 'arm' | 'leg') => {
    if (!client) return;
    const base: BodyParams =
      kind === 'arm'
        ? { kind: 'arm', heightCm: 175, weightKg: 72, limbCircCm: 32, muscle: 0.5, fat: 0.4 }
        : { kind: 'leg', heightCm: 175, weightKg: 72, limbCircCm: 54, muscle: 0.5, fat: 0.45 };
    const b: BodyModel = {
      id: newId('body'),
      clientId: client.id,
      name: kind === 'arm' ? '新手臂模型' : '新小腿模型',
      kind,
      params: base,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await app.saveBody(b);
    setActiveId(b.id);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">人体模型</div>
          <div className="page-desc">按身高体重与臂围调形，或导入扫描网格</div>
        </div>
        <div className="spacer" />
        <button className="btn" onClick={() => createBody('arm')} disabled={!client}>
          <IconPlus size={15} /> 手臂
        </button>
        <button className="btn" onClick={() => createBody('leg')} disabled={!client}>
          <IconPlus size={15} /> 小腿
        </button>
      </div>

      <div className="page-body split">
        <div className="panel" style={{ borderRadius: 0, borderLeft: 0, borderTop: 0, borderBottom: 0 }}>
          <div className="panel-head">模型列表 · {bodies.length}</div>
          <div className="panel-body panel-scroll" style={{ maxHeight: 'calc(100vh - 120px)' }}>
            <div className="list">
              {bodies.map((b) => (
                <button
                  key={b.id}
                  className={`list-item ${b.id === active?.id ? 'active' : ''}`}
                  onClick={() => setActiveId(b.id)}
                >
                  <div className="list-item-main">
                    <div className="list-item-title">{b.name}</div>
                    <div className="list-item-sub">
                      {b.kind === 'arm' ? '手臂' : '小腿'} · {b.params.heightCm}cm · 围 {b.params.limbCircCm}cm
                    </div>
                  </div>
                </button>
              ))}
              {bodies.length === 0 && <div className="dim tiny" style={{ padding: 12 }}>还没有模型</div>}
            </div>
          </div>
        </div>

        {active ? (
          <BodyEditor key={active.id} body={active} skinTone={client?.skinTone ?? 'medium'} />
        ) : (
          <div className="empty">
            <IconBody size={30} />
            <div>选择或新建一个人体模型</div>
          </div>
        )}
      </div>
    </div>
  );
}

function BodyEditor({ body, skinTone }: { body: BodyModel; skinTone: string }) {
  const app = useApp();
  const [params, setParams] = useState<BodyParams>({ ...body.params });
  const [scanName, setScanName] = useState(body.scan?.fileName ?? '');
  const [dirty, setDirty] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const setP = <K extends keyof BodyParams>(k: K, v: BodyParams[K]) => {
    setParams((p) => ({ ...p, [k]: v }));
    setDirty(true);
  };
  const onScan = async (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      app.saveBody({ ...body, scan: { fileName: file.name, dataUrl, kind: 'glb' }, params, updatedAt: Date.now() });
      setScanName(file.name);
    };
    reader.readAsDataURL(file);
  };
  const save = async () => {
    await app.saveBody({ ...body, params, updatedAt: Date.now() });
    setDirty(false);
  };

  // 由围度反推出的视觉参考
  const d = deriveLimb(params);
  const measured = ringCircumference(d, d.measureV, 360) / 10;
  const area = (Math.PI * (params.limbCircCm / (2 * Math.PI)) * 2 * d.length) / 100;

  const autoCircFromWeight = (w: number) => {
    // 体重影响默认围度（粗略经验）
    const base = params.kind === 'arm' ? 24 + (w - 50) * 0.32 : 46 + (w - 50) * 0.42;
    return Math.round(Math.max(params.kind === 'arm' ? 20 : 40, Math.min(params.kind === 'arm' ? 46 : 72, base)));
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 300px', height: '100%', overflow: 'hidden' }}>
      <div className="viewer-wrap">
        <LimbCanvas
          params={params}
          pose={{ elbowDeg: 0, fist: 0, flex: 0 }}
          uSpanDeg={340}
          vFrom={0.03}
          vTo={0.97}
          skin={{ skinTint: SKIN_TONE_COLOR[skinTone] ?? '#cf9f78' }}
          showMesh={true}
        />
        <div className="viewer-hint mono">拖拽旋转 · 滚轮缩放</div>
      </div>

      <div className="inspector">
        <div className="panel-head" style={{ borderTop: 0 }}>
          参数 · {params.kind === 'arm' ? '手臂' : '小腿'}
        </div>
        <div className="inspector-body">
          <div className="field">
            <label>名称</label>
            <input
              className="input"
              value={body.name}
              onChange={(e) => {
                app.saveBody({ ...body, name: e.target.value, params });
                setDirty(true);
              }}
            />
          </div>

          <div className="section-title">体型</div>
          <RangeField label="身高" value={params.heightCm} min={150} max={205} unit=" cm" onChange={(v) => setP('heightCm', v)} />
          <RangeField
            label="体重"
            value={params.weightKg}
            min={45}
            max={125}
            unit=" kg"
            onChange={(v) => setP('weightKg', v)}
          />
          <div className="row gap8">
            <button className="btn sm ghost" onClick={() => setP('limbCircCm', autoCircFromWeight(params.weightKg))}>
              依体重推定围度
            </button>
          </div>
          <RangeField
            label={params.kind === 'arm' ? '上臂围' : '大腿围'}
            value={params.limbCircCm}
            min={params.kind === 'arm' ? 20 : 40}
            max={params.kind === 'arm' ? 48 : 74}
            unit=" cm"
            onChange={(v) => setP('limbCircCm', v)}
          />

          <div className="section-title">软组织</div>
          <RangeField
            label="肌肉量"
            value={Math.round(params.muscle * 100)}
            min={0}
            max={100}
            unit="%"
            onChange={(v) => setP('muscle', v / 100)}
          />
          <RangeField
            label="脂肪厚度"
            value={Math.round(params.fat * 100)}
            min={0}
            max={100}
            unit="%"
            onChange={(v) => setP('fat', v / 100)}
          />

          <div className="section-title">估算</div>
          <div className="readout">
            <div>
              <span className="dim">实际围度</span>
              <span className="mono">{measured.toFixed(1)} cm</span>
            </div>
            <div>
              <span className="dim">肢体长度</span>
              <span className="mono">{(d.length / 10).toFixed(1)} cm</span>
            </div>
            <div>
              <span className="dim">侧面面积</span>
              <span className="mono">≈{area.toFixed(0)} cm²</span>
            </div>
          </div>

          <div className="section-title">扫描模型</div>
          <div className="field">
            <input
              ref={fileRef}
              type="file"
              accept=".glb,.gltf"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onScan(f);
              }}
            />
            <button className="btn" onClick={() => fileRef.current?.click()}>
              <IconUpload size={14} /> 导入 .glb 扫描
            </button>
            {scanName && <div className="tiny dim">已附加：{scanName}（作为参考存档）</div>}
            <div className="tiny faint">注：当前预览使用参数化贴合曲面，扫描网格作为客户档案保留。</div>
          </div>

          <div className="row gap8" style={{ marginTop: 16 }}>
            <button className="btn primary" onClick={save} disabled={!dirty}>
              保存模型
            </button>
            <button
              className="btn danger sm"
              onClick={async () => {
                if (confirm(`删除模型「${body.name}」？`)) await app.deleteBody(body.id);
              }}
            >
              <IconTrash size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

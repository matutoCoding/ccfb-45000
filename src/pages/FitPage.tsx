import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useActiveClient } from '../data/store.tsx';
import { LimbCanvas } from '../three/LimbCanvas.tsx';
import type { LimbViewer as LimbViewerClass } from '../three/LimbViewer.ts';
import { RangeField } from '../ui/NumberField.tsx';
import { IconSpark, IconRefresh, IconFit } from '../ui/Icons.tsx';
import { newId } from '../data/db.ts';
import type { FitPreview } from '../data/types.ts';
import { composeArtworkSvg, svgDataUrl } from '../core/svgArt.ts';
import { inkLook, inkStageLabel, INK_PRESETS, type InkState } from '../core/ink.ts';
import { renderInkTexture } from '../core/inkTexture.ts';
import { assessCoverUp } from '../core/coverup.ts';
import { deriveLimb } from '../core/anatomy.ts';
import { buildSurfaceMesh, defaultPatch } from '../core/mesh.ts';
import { develop, measureAccuracy } from '../core/flatten.ts';
import { deformSurfaceParam, stretchRange, POSES, type PoseState } from '../core/deform.ts';

const SKIN_TONE_COLOR: Record<string, string> = {
  fair: '#e6c3a2',
  medium: '#cf9f78',
  olive: '#b5895f',
  tan: '#94663f',
  deep: '#6b4a30',
};

export function FitPage() {
  const app = useApp();
  const client = useActiveClient();
  const fits = app.fits.filter((f) => !client || f.clientId === client.id);
  const [activeId, setActiveId] = useState<string | null>(fits[0]?.id ?? null);
  const fit = fits.find((f) => f.id === activeId) ?? fits[0] ?? null;

  useEffect(() => {
    if (!fits.find((f) => f.id === activeId)) setActiveId(fits[0]?.id ?? null);
  }, [fits, activeId]);

  const createFit = async () => {
    if (!client) return;
    const body = app.bodies.find((b) => b.clientId === client.id);
    const art = app.artworks.find((a) => a.clientId === client.id);
    if (!body || !art) {
      alert('请先准备一个人体模型和一张图稿');
      return;
    }
    const f: FitPreview = {
      id: newId('fit'),
      clientId: client.id,
      bodyModelId: body.id,
      artworkId: art.id,
      placement: {
        centerU: 0,
        centerV: 0.5,
        widthMm: art.widthMm,
        heightMm: art.heightMm,
        rotationDeg: 0,
        flipX: false,
        uSpanDeg: 300,
        vFrom: 0.04,
        vTo: 0.96,
        conformal: false,
      },
      pose: { elbowDeg: 0, fist: 0, flex: 0 },
      ink: { ageYears: 0.5, healed: true, spread: 0.2, saturation: 0.9 },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await app.saveFit(f);
    setActiveId(f.id);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">贴合预览</div>
          <div className="page-desc">图案贴到曲面、弯曲姿态与墨水老化</div>
        </div>
        <div className="spacer" />
        <select
          className="select"
          style={{ width: 200 }}
          value={activeId ?? ''}
          onChange={(e) => setActiveId(e.target.value || null)}
        >
          {fits.map((f) => {
            const art = app.artworks.find((a) => a.id === f.artworkId);
            return (
              <option key={f.id} value={f.id}>
                {art?.name ?? '贴合方案'} · {new Date(f.updatedAt).toLocaleDateString('zh-CN')}
              </option>
            );
          })}
        </select>
        <button className="btn primary" onClick={createFit} disabled={!client}>
          <IconSpark size={15} /> 新建贴合
        </button>
      </div>

      {fit ? (
        <FitWorkspace key={fit.id} fit={fit} skinTone={client?.skinTone ?? 'medium'} />
      ) : (
        <div className="empty">
          <IconFit size={30} />
          <div>还没有贴合方案，点右上角新建</div>
        </div>
      )}
    </div>
  );
}

type OverlayMode = 'art' | 'inkwash' | 'stretch' | 'cover';

function FitWorkspace({ fit, skinTone }: { fit: FitPreview; skinTone: string }) {
  const app = useApp();
  const body = app.bodies.find((b) => b.id === fit.bodyModelId) ?? app.bodies[0];
  const art = app.artworks.find((a) => a.id === fit.artworkId) ?? app.artworks[0];

  // 本地可编辑状态
  const [placement, setPlacement] = useState(fit.placement);
  const [pose, setPose] = useState<PoseState>(fit.pose);
  const [ink, setInk] = useState<InkState>({ ageYears: fit.ink.ageYears, density: 1, skinLightness: skinLightness(skinTone) });
  const [mode, setMode] = useState<OverlayMode>('art');
  const [showMesh, setShowMesh] = useState(true);
  const [accuracy, setAccuracy] = useState<null | ReturnType<typeof measureAccuracy>>(null);
  const [stretchInfo, setStretchInfo] = useState<null | ReturnType<typeof stretchRange>>(null);
  const viewerRef = useRef<LimbViewerClass | null>(null);
  const [recalcKey, setRecalcKey] = useState(0);
  // 遮盖模式
  const oldArtworks = app.artworks.filter((a) => a.clientId === fit.clientId);
  const [oldArtId, setOldArtId] = useState<string>(oldArtworks.find((a) => a.name.includes('旧纹'))?.id ?? oldArtworks[0]?.id ?? '');
  const [oldDarkness, setOldDarkness] = useState(0.75);
  const [oldColorful, setOldColorful] = useState(0.4);
  const [oldAge, setOldAge] = useState(4);
  const [oldW, setOldW] = useState(70);
  const [oldH, setOldH] = useState(70);

  const params = body?.params;
  const uSpan = placement.uSpanDeg;

  // 图稿尺寸同步到 placement（用户可单独调整实际贴图尺寸）
  useEffect(() => {
    if (art) {
      setPlacement((p) => (p.widthMm === art.widthMm && p.heightMm === art.heightMm ? p : { ...p, widthMm: art.widthMm, heightMm: art.heightMm }));
    }
  }, [art?.id]);

  // 原始图稿 dataURL
  const rawTexture = useMemo(() => {
    if (!art) return null;
    try {
      return svgDataUrl(composeArtworkSvg(art, { showShade: true }));
    } catch {
      return null;
    }
  }, [art]);

  // 墨水化纹理：随 ink 状态异步生成（晕开/去饱和/染色）
  const [overlayTexture, setOverlayTexture] = useState<string | null>(null);
  useEffect(() => {
    if (!rawTexture) {
      setOverlayTexture(null);
      return;
    }
    let cancelled = false;
    const look = inkLook({ ageYears: ink.ageYears, density: ink.density, skinLightness: ink.skinLightness });
    renderInkTexture({ src: rawTexture, width: 512, height: Math.round((512 * art.heightMm) / art.widthMm), look })
      .then((res) => {
        if (!cancelled) setOverlayTexture(res ? res.dataUrl : rawTexture);
      })
      .catch(() => {
        if (!cancelled) setOverlayTexture(rawTexture);
      });
    return () => {
      cancelled = true;
    };
  }, [rawTexture, ink.ageYears, ink.density, ink.skinLightness, art.widthMm, art.heightMm]);

  // 旧纹身图（遮盖用）dataURL
  const oldArt = oldArtworks.find((a) => a.id === oldArtId);
  const oldTexture = useMemo(() => {
    if (!oldArt) return null;
    try {
      return svgDataUrl(composeArtworkSvg(oldArt, { showShade: true }));
    } catch {
      return null;
    }
  }, [oldArt]);
  // 遮盖评估
  const coverAssessment = useMemo(
    () => assessCoverUp({ widthMm: oldW, heightMm: oldH, darkness: oldDarkness, colorfulness: oldColorful, ageYears: oldAge }),
    [oldW, oldH, oldDarkness, oldColorful, oldAge],
  );
  // 旧纹身矩形（同样毫米→参数域）
  const oldRect = useMemo(() => {
    if (!params) return null;
    const d = deriveLimb(params);
    const circ = Math.PI * (d.axR + d.azR) * 1.02;
    const uHalf = Math.PI * (oldW / Math.max(circ, 1));
    const vHalf = 0.5 * (oldH / Math.max(d.length, 1));
    return { u0: placement.centerU - uHalf, u1: placement.centerU + uHalf, v0: placement.centerV - vHalf, v1: placement.centerV + vHalf };
  }, [placement.centerU, placement.centerV, oldW, oldH, params]);

  // 图稿矩形 → 参数域矩形。
  // 映射依据：周长 C 对应 Δu=2π，故弧长 w 对应 Δu = 2π·w/C；
  // 纵向：肢体长度 L 对应 Δv=1，故高度 h 对应 Δv = h/L。
  // 这样贴上去的图案在皮肤上就是真实尺寸，不会被拉伸。
  const overlayRect = useMemo(() => {
    if (!params) return null;
    const d = deriveLimb(params);
    const circ = Math.PI * (d.axR + d.azR) * 1.02; // 椭圆周长（Ramanujan 一阶）
    const uHalf = Math.PI * (placement.widthMm / Math.max(circ, 1));
    const vHalf = 0.5 * (placement.heightMm / Math.max(d.length, 1));
    const cu = placement.centerU;
    const cv = placement.centerV;
    return {
      u0: cu - uHalf,
      u1: cu + uHalf,
      v0: Math.max(placement.vFrom, cv - vHalf),
      v1: Math.min(placement.vTo, cv + vHalf),
    };
  }, [placement, params]);

  // 计算"这个图稿贴在这段补片上"的精度与拉伸（几何）
  useEffect(() => {
    if (!params) return;
    const id = setTimeout(() => {
      const d = deriveLimb(params);
      const def = defaultPatch(params.kind, uSpan, placement.vFrom, placement.vTo);
      const mesh = buildSurfaceMesh(d, def);
      const dev = develop(mesh, { iterations: placement.conformal ? 6 : 0 });
      const acc = measureAccuracy(dev, d, 1500, 7);
      setAccuracy(acc);
      // 姿态拉伸
      const posed = deformSurfaceParam(d, pose, mesh.nu, mesh.nv, def.u0, def.u1, def.v0, def.v1);
      setStretchInfo(stretchRange(posed.stretch));
    }, 60);
    return () => clearTimeout(id);
  }, [params, uSpan, placement.vFrom, placement.vTo, placement.conformal, pose, recalcKey]);

  if (!body || !art || !params) {
    return <div className="empty">缺少人体模型或图稿</div>;
  }

  const save = async () => {
    await app.saveFit({ ...fit, placement, pose, ink: { ...fit.ink, ageYears: ink.ageYears }, updatedAt: Date.now() });
  };

  const skinTint = SKIN_TONE_COLOR[skinTone] ?? '#cf9f78';
  const look = inkLook(ink);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', height: 'calc(100vh - 66px)', overflow: 'hidden' }}>
      <div className="viewer-wrap">
        <LimbCanvas
          onReady={(v) => {
            viewerRef.current = v;
          }}
          params={params}
          pose={mode === 'stretch' ? { ...pose, flex: Math.max(pose.flex, 0.9) } : pose}
          uSpanDeg={uSpan}
          vFrom={placement.vFrom}
          vTo={placement.vTo}
          skin={{
            skinTint,
            ink,
            showWireframe: false,
          }}
          showMesh={showMesh}
          overlayTexture={mode === 'cover' ? oldTexture : mode === 'art' ? overlayTexture : null}
          overlayRect={mode === 'cover' ? oldRect : mode === 'art' ? overlayRect : null}
          overlayOpacity={mode === 'cover' ? 0.62 : undefined}
          overlayTint={mode === 'cover' ? '#7a6a78' : undefined}
        />
        <div className="viewer-overlay-top">
          <div className="seg">
            <button className={`seg-btn ${mode === 'art' ? 'on' : ''}`} onClick={() => setMode('art')}>
              图案
            </button>
            <button className={`seg-btn ${mode === 'inkwash' ? 'on' : ''}`} onClick={() => setMode('inkwash')}>
              墨水显色
            </button>
            <button className={`seg-btn ${mode === 'stretch' ? 'on' : ''}`} onClick={() => setMode('stretch')}>
              拉伸检查
            </button>
            <button className={`seg-btn ${mode === 'cover' ? 'on' : ''}`} onClick={() => setMode('cover')}>
              遮盖
            </button>
          </div>
          <label className="seg-check">
            <input type="checkbox" checked={showMesh} onChange={(e) => setShowMesh(e.target.checked)} /> 网格
          </label>
        </div>
        <div className="viewer-hint mono">
          {accuracy ? (
            <span>
              贴回偏差 max {accuracy.maxSurfaceDeviationMm.toFixed(2)}mm ·{' '}
              {accuracy.pass1mm ? <span style={{ color: 'var(--ok)' }}>✓ 满足 1mm</span> : <span style={{ color: 'var(--warn)' }}>⚠ 超差</span>}
            </span>
          ) : (
            '计算中…'
          )}
        </div>
      </div>

      <div className="inspector">
        <div className="panel-head" style={{ borderTop: 0 }}>
          贴合设置
          <div className="spacer" />
          <button className="btn sm" onClick={() => setRecalcKey((k) => k + 1)} title="重新计算">
            <IconRefresh size={13} />
          </button>
        </div>
        <div className="inspector-body">
          {mode === 'cover' && (
            <div className="cover-panel">
              <div className="section-title" style={{ marginTop: 0 }}>旧纹身</div>
              <div className="field">
                <label>选择旧纹身素材</label>
                <select className="select" value={oldArtId} onChange={(e) => setOldArtId(e.target.value)}>
                  {oldArtworks.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
              <div className="row gap8">
                <div className="field" style={{ flex: 1 }}>
                  <label>宽 mm</label>
                  <input className="input mono" type="number" value={oldW} onChange={(e) => setOldW(Math.max(10, +e.target.value || 10))} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>高 mm</label>
                  <input className="input mono" type="number" value={oldH} onChange={(e) => setOldH(Math.max(10, +e.target.value || 10))} />
                </div>
              </div>
              <RangeField label="深浅" value={Math.round(oldDarkness * 100)} min={0} max={100} unit="%" onChange={(v) => setOldDarkness(v / 100)} />
              <RangeField label="彩色度" value={Math.round(oldColorful * 100)} min={0} max={100} unit="%" onChange={(v) => setOldColorful(v / 100)} />
              <RangeField label="年限" value={oldAge} min={0} max={20} unit=" 年" onChange={setOldAge} />

              <div className="section-title">评估</div>
              <div className={'cover-strategy risk-' + (coverAssessment.risk === '高' ? 'high' : coverAssessment.risk === '中' ? 'mid' : 'low')}>
                <div className="cover-strategy-label">{coverAssessment.label}</div>
                <div className="tiny">风险：{coverAssessment.risk} · 覆盖倍数 ≥ {coverAssessment.coverRatio.toFixed(2)}×</div>
              </div>
              <div className="readout">
                <div><span className="dim">建议最小尺寸</span><span className="mono">{coverAssessment.recommended.widthMm}×{coverAssessment.recommended.heightMm} mm</span></div>
                <div><span className="dim">新图墨量</span><span className="mono">{Math.round(coverAssessment.inkDensity * 100)}%</span></div>
                <div><span className="dim">配色倾向</span>
                  <span className="row gap4">{coverAssessment.palette.map((c) => <span key={c} style={{ width: 12, height: 12, background: c, borderRadius: 3, display: 'inline-block' }} />)}</span>
                </div>
              </div>
              <ul className="cover-notes">
                {coverAssessment.notes.map((n) => <li key={n}>{n}</li>)}
              </ul>
              <div className="hr" />
            </div>
          )}
          <div className="row gap8">
            <div className="field" style={{ flex: 1 }}>
              <label>图稿</label>
              <select
                className="select"
                value={art.id}
                onChange={(e) => app.saveFit({ ...fit, artworkId: e.target.value, placement, pose })}
              >
                {app.artworks.filter((a) => a.clientId === fit.clientId).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="section-title">位置</div>
          <RangeField
            label="横向（u）"
            value={Math.round((placement.centerU * 180) / Math.PI)}
            min={-90}
            max={90}
            unit="°"
            onChange={(v) => setPlacement({ ...placement, centerU: (v * Math.PI) / 180 })}
          />
          <RangeField
            label="纵向（v）"
            value={Math.round(placement.centerV * 100)}
            min={10}
            max={90}
            unit="%"
            onChange={(v) => setPlacement({ ...placement, centerV: v / 100 })}
          />
          <RangeField
            label="补片包覆"
            value={placement.uSpanDeg}
            min={120}
            max={360}
            unit="°"
            onChange={(v) => setPlacement({ ...placement, uSpanDeg: v })}
          />
          <RangeField
            label="上端"
            value={Math.round(placement.vFrom * 100)}
            min={0}
            max={50}
            unit="%"
            onChange={(v) => setPlacement({ ...placement, vFrom: Math.min(v / 100, placement.vTo - 0.1) })}
          />
          <RangeField
            label="下端"
            value={Math.round(placement.vTo * 100)}
            min={50}
            max={100}
            unit="%"
            onChange={(v) => setPlacement({ ...placement, vTo: Math.max(v / 100, placement.vFrom + 0.1) })}
          />

          <div className="section-title">姿态</div>
          <RangeField
            label="肘弯曲"
            value={pose.elbowDeg}
            min={0}
            max={120}
            unit="°"
            onChange={(v) => setPose({ ...pose, elbowDeg: v })}
          />
          <RangeField label="握拳" value={Math.round(pose.fist * 100)} min={0} max={100} unit="%" onChange={(v) => setPose({ ...pose, fist: v / 100 })} />
          <RangeField label="发力" value={Math.round(pose.flex * 100)} min={0} max={100} unit="%" onChange={(v) => setPose({ ...pose, flex: v / 100 })} />
          <div className="row gap4" style={{ flexWrap: 'wrap' }}>
            {Object.entries(POSES).map(([k, p]) => (
              <button key={k} className="btn sm" onClick={() => setPose(p)}>
                {k === 'rest' ? '自然' : k === 'bend30' ? '30°' : k === 'bend60' ? '60°' : k === 'bend90' ? '90°' : '握拳'}
              </button>
            ))}
          </div>

          <div className="section-title">墨水</div>
          <RangeField
            label="时间"
            value={ink.ageYears}
            min={0}
            max={12}
            step={0.05}
            unit=" 年"
            format={(v) => (v < 1 ? `${Math.round(v * 12)}月` : v.toFixed(1))}
            onChange={(v) => setInk({ ...ink, ageYears: v })}
          />
          <div className="row gap4" style={{ flexWrap: 'wrap' }}>
            {INK_PRESETS.map((p) => (
              <button key={p.id} className={`btn sm ${Math.abs(ink.ageYears - p.age) < 0.05 ? 'primary' : ''}`} onClick={() => setInk({ ...ink, ageYears: p.age })}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="ink-swatch-row">
            <div className="ink-swatch" style={{ background: look.color }} />
            <div>
              <div style={{ fontSize: 13 }}>{inkStageLabel(ink.ageYears)}</div>
              <div className="tiny dim">
                弥漫 {look.spreadMm.toFixed(2)}mm · 饱和 {Math.round(look.saturation * 100)}%
              </div>
            </div>
          </div>

          <div className="section-title">质量</div>
          <div className="readout">
            <div>
              <span className="dim">贴回偏差</span>
              <span className="mono">{accuracy ? `${accuracy.maxSurfaceDeviationMm.toFixed(3)} mm` : '…'}</span>
            </div>
            <div>
              <span className="dim">往返误差</span>
              <span className="mono">{accuracy ? `${accuracy.maxRoundTripMm.toFixed(3)} mm` : '…'}</span>
            </div>
            <div>
              <span className="dim">姿态拉伸</span>
              <span className="mono">
                {stretchInfo ? `${stretchInfo.min.toFixed(2)}–${stretchInfo.max.toFixed(2)}×` : '…'}
              </span>
            </div>
            <div>
              <span className="dim">1mm 指标</span>
              <span className="mono">{accuracy ? (accuracy.pass1mm ? '通过' : '未通过') : '…'}</span>
            </div>
          </div>

          <label className="row gap8 tiny" style={{ cursor: 'pointer', marginTop: 4 }}>
            <input
              type="checkbox"
              checked={placement.conformal}
              onChange={(e) => setPlacement({ ...placement, conformal: e.target.checked })}
            />
            保形优化（图案不易拉歪，但尺寸会略变）
          </label>

          <button className="btn primary" style={{ marginTop: 12 }} onClick={save}>
            保存贴合方案
          </button>
        </div>
      </div>
    </div>
  );
}

function skinLightness(tone: string): number {
  return { fair: 0.85, medium: 0.6, olive: 0.45, tan: 0.32, deep: 0.2 }[tone] ?? 0.6;
}

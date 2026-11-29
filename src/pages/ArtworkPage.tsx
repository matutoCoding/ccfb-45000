import { useMemo, useRef, useState } from 'react';
import { useApp, useActiveClient } from '../data/store.tsx';
import { IconPlus, IconUpload, IconTrash, IconLayers, IconEye } from '../ui/Icons.tsx';
import { newId } from '../data/db.ts';
import type { Artwork, ArtworkLayer } from '../data/types.ts';
import { composeArtworkSvg, svgDataUrl, generateArtwork, toArtwork } from '../core/svgArt.ts';

export function ArtworkPage() {
  const app = useApp();
  const client = useActiveClient();
  const artworks = app.artworks.filter((a) => !client || a.clientId === client.id);
  const [activeId, setActiveId] = useState<string | null>(artworks[0]?.id ?? null);
  const [draft, setDraft] = useState<Artwork | null>(null);
  const active = draft ?? artworks.find((a) => a.id === activeId) ?? artworks[0] ?? null;

  const select = (id: string) => {
    setActiveId(id);
    setDraft(null);
  };

  const addDemo = async (key: string, name: string, w: number, h: number) => {
    if (!client) return;
    const seed = generateArtwork(key, name, w, h, Math.floor(Math.random() * 9999));
    const art = toArtwork(seed, client.id, newId('art'));
    art.thumbnail = svgDataUrl(composeArtworkSvg(art));
    await app.saveArtwork(art);
    setActiveId(art.id);
    setDraft(null);
  };

  const addBlank = async () => {
    if (!client) return;
    const art: Artwork = {
      id: newId('art'),
      clientId: client.id,
      name: '新图稿',
      widthMm: 160,
      heightMm: 320,
      layers: [
        { id: `${newId('l')}`, name: '线稿', kind: 'line', visible: true, svg: '', widthMm: 160, heightMm: 320, color: '#1a1420', opacity: 1, offsetX: 0, offsetY: 0 },
        { id: `${newId('l')}`, name: '阴影', kind: 'shade', visible: true, svg: '', widthMm: 160, heightMm: 320, color: '#2a2030', opacity: 0.55, offsetX: 0, offsetY: 0 },
      ],
      thumbnail: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await app.saveArtwork(art);
    setActiveId(art.id);
    setDraft(art);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">图稿库</div>
          <div className="page-desc">分层线稿与阴影，支持 SVG / PNG</div>
        </div>
        <div className="spacer" />
        <button className="btn" onClick={addBlank} disabled={!client}>
          <IconPlus size={15} /> 空白
        </button>
        <button className="btn" onClick={() => addDemo('mandala', '曼陀罗', 150, 320)} disabled={!client}>
          + 曼陀罗
        </button>
        <button className="btn" onClick={() => addDemo('wave', '海浪樱花', 130, 300)} disabled={!client}>
          + 海浪
        </button>
        <button className="btn" onClick={() => addDemo('oldtiger', '旧纹身素材', 90, 90)} disabled={!client}>
          + 旧纹
        </button>
      </div>

      <div className="page-body split">
        <div className="panel" style={{ borderRadius: 0, borderLeft: 0, borderTop: 0, borderBottom: 0 }}>
          <div className="panel-head">图稿 · {artworks.length}</div>
          <div className="panel-body panel-scroll" style={{ maxHeight: 'calc(100vh - 120px)' }}>
            <div className="art-grid">
              {artworks.map((a) => (
                <button key={a.id} className={`art-card ${a.id === active?.id ? 'active' : ''}`} onClick={() => select(a.id)}>
                  <div className="art-thumb">
                    {a.thumbnail ? <img src={a.thumbnail} alt={a.name} /> : <div className="art-thumb-empty">无预览</div>}
                  </div>
                  <div className="art-card-title">{a.name}</div>
                  <div className="art-card-sub">
                    {a.widthMm}×{a.heightMm}mm · {a.layers.length} 层
                  </div>
                </button>
              ))}
              {artworks.length === 0 && <div className="dim tiny" style={{ padding: 12 }}>还没有图稿</div>}
            </div>
          </div>
        </div>

        {active ? (
          <ArtworkEditor
            key={active.id}
            artwork={active}
            onChange={(a) => {
              setDraft(a);
              app.saveArtwork(a);
            }}
            onDelete={async () => {
              if (confirm(`删除图稿「${active.name}」？`)) {
                await app.deleteArtwork(active.id);
                setActiveId(null);
                setDraft(null);
              }
            }}
          />
        ) : (
          <div className="empty">
            <IconLayers size={30} />
            <div>选择图稿，或从右上角新建</div>
          </div>
        )}
      </div>
    </div>
  );
}

function ArtworkEditor({ artwork, onChange, onDelete }: { artwork: Artwork; onChange: (a: Artwork) => void; onDelete: () => void }) {
  const [showShade, setShowShade] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);

  const setLayer = (id: string, patch: Partial<ArtworkLayer>) => {
    const layers = artwork.layers.map((l) => (l.id === id ? { ...l, ...patch } : l));
    onChange({ ...artwork, layers, updatedAt: Date.now() });
  };

  const svg = useMemo(() => composeArtworkSvg(artwork, { showShade }), [artwork, showShade]);
  const dataUrl = useMemo(() => svgDataUrl(svg), [svg]);

  const onImport = (file: File) => {
    const isSvg = file.name.toLowerCase().endsWith('.svg');
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result);
      if (isSvg) {
        // 提取 <svg> 的内部内容，塞进线稿层
        const m = text.match(/<svg[^>]*>([\s\S]*)<\/svg>/i);
        const inner = m ? m[1] : '';
        const lineLayer = artwork.layers.find((l) => l.kind === 'line');
        if (lineLayer) setLayer(lineLayer.id, { svg: inner });
      } else {
        // PNG：作为背景图嵌入线稿层（用 <image>）
        const w = artwork.widthMm;
        const h = artwork.heightMm;
        const lineLayer = artwork.layers.find((l) => l.kind === 'line');
        if (lineLayer) setLayer(lineLayer.id, { svg: `<image href="${text}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" />` });
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 300px', height: '100%', overflow: 'hidden' }}>
      <div className="art-stage">
        <div className="art-preview" style={{ aspectRatio: `${artwork.widthMm} / ${artwork.heightMm}` }}>
          <img src={dataUrl} alt={artwork.name} />
          <div className="art-ruler-x mono">{artwork.widthMm} mm</div>
          <div className="art-ruler-y mono">{artwork.heightMm} mm</div>
        </div>
      </div>

      <div className="inspector">
        <div className="panel-head" style={{ borderTop: 0 }}>图稿属性</div>
        <div className="inspector-body">
          <div className="field">
            <label>名称</label>
            <input className="input" value={artwork.name} onChange={(e) => onChange({ ...artwork, name: e.target.value })} />
          </div>
          <div className="row gap8">
            <div className="field" style={{ flex: 1 }}>
              <label>宽 (mm)</label>
              <input
                className="input mono"
                type="number"
                value={artwork.widthMm}
                onChange={(e) => onChange({ ...artwork, widthMm: Math.max(10, parseFloat(e.target.value) || 10) })}
              />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label>高 (mm)</label>
              <input
                className="input mono"
                type="number"
                value={artwork.heightMm}
                onChange={(e) => onChange({ ...artwork, heightMm: Math.max(10, parseFloat(e.target.value) || 10) })}
              />
            </div>
          </div>

          <div className="section-title">分层</div>
          {artwork.layers.map((l) => (
            <div key={l.id} className="layer-row">
              <button className="layer-eye" onClick={() => setLayer(l.id, { visible: !l.visible })} title="显隐">
                <IconEye size={15} />
                <span className={`layer-vis ${l.visible ? 'on' : ''}`} />
              </button>
              <div className="layer-main">
                <div className="layer-name">
                  {l.name} <span className="chip tiny">{l.kind === 'line' ? '线稿' : '阴影'}</span>
                </div>
                <input
                  className="range"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={l.opacity}
                  onChange={(e) => setLayer(l.id, { opacity: parseFloat(e.target.value) })}
                />
              </div>
              <input type="color" className="color-dot" value={toHex(l.color)} onChange={(e) => setLayer(l.id, { color: e.target.value })} />
            </div>
          ))}
          <label className="row gap8 tiny dim" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={showShade} onChange={(e) => setShowShade(e.target.checked)} />
            预览时显示阴影层
          </label>

          <div className="section-title">导入</div>
          <input
            ref={fileRef}
            type="file"
            accept=".svg,.png"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImport(f);
            }}
          />
          <button className="btn" onClick={() => fileRef.current?.click()}>
            <IconUpload size={14} /> 导入 SVG / PNG 到线稿层
          </button>
          <div className="tiny faint">
            PNG 会作为位图嵌入；SVG 会提取矢量内容进线稿层（可继续分层）。
          </div>

          <div className="row gap8" style={{ marginTop: 12 }}>
            <button className="btn danger sm" onClick={onDelete}>
              <IconTrash size={13} /> 删除图稿
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function toHex(c: string): string {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  // rgb(...) → hex
  const m = c.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (m) {
    const h = (n: number) => n.toString(16).padStart(2, '0');
    return `#${h(+m[1])}${h(+m[2])}${h(+m[3])}`;
  }
  return '#1a1420';
}

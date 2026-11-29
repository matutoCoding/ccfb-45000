export function Avatar({ name, color, size = 36 }: { name: string; color: string; size?: number }) {
  const ch = name.trim().slice(-2) || '?';
  return (
    <div
      className="avatar"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(140deg, ${color}, ${shade(color, -18)})`,
        fontSize: size * 0.36,
      }}
    >
      {ch}
    </div>
  );
}

function shade(hex: string, amt: number): string {
  const n = hex.replace('#', '');
  const r = Math.max(0, Math.min(255, parseInt(n.slice(0, 2), 16) + amt));
  const g = Math.max(0, Math.min(255, parseInt(n.slice(2, 4), 16) + amt));
  const b = Math.max(0, Math.min(255, parseInt(n.slice(4, 6), 16) + amt));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

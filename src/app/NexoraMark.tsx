/**
 * Marca da NEXORA (SVG inline) — mesma identidade do ícone do app.
 * Sem dependência externa; escala em qualquer tamanho.
 */
export function NexoraMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      role="img"
      aria-label="NEXORA"
      style={{ display: "block" }}
    >
      <defs>
        <radialGradient id="nm-orb" cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#C4B5FD" />
          <stop offset="0.45" stopColor="#8B5CF6" />
          <stop offset="1" stopColor="#3B82F6" />
        </radialGradient>
        <linearGradient id="nm-ring" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#3B82F6" />
          <stop offset="0.5" stopColor="#A78BFA" />
          <stop offset="1" stopColor="#3B82F6" />
        </linearGradient>
      </defs>
      <g transform="rotate(-22 512 512)">
        <ellipse cx="512" cy="512" rx="330" ry="120" fill="none" stroke="url(#nm-ring)" strokeWidth="42" opacity="0.9" />
      </g>
      <circle cx="512" cy="512" r="200" fill="url(#nm-orb)" />
      <circle cx="450" cy="440" r="46" fill="#FFFFFF" opacity="0.35" />
      <g transform="rotate(-22 512 512)">
        <circle cx="842" cy="512" r="30" fill="#C4B5FD" />
      </g>
    </svg>
  );
}

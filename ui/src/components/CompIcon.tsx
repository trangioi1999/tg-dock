// Deploy component icons: the small set a component can pick, drawn in its colour.

import type { JSX } from "preact";

export const COMP_PATHS: Record<string, JSX.Element> = {
  card: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M3 10h18" />
    </>
  ),
  shield: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
  database: (
    <>
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </>
  ),
  cloud: <path d="M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.4 1.4A3.8 3.8 0 0 1 17.5 18z" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>
  ),
  lock: (
    <>
      <rect x="4" y="10" width="16" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
  box: (
    <>
      <path d="M21 8l-9-5-9 5v8l9 5 9-5z" />
      <path d="M3 8l9 5 9-5M12 13v8" />
    </>
  ),
};

/** A deploy component's icon on its tinted square, as on the Deploy screen. */
export function CompIcon({ icon, color, size = 20 }: { icon?: string | null; color?: string | null; size?: number }) {
  const c = color || "#1f6bff";
  return (
    <span class="ci" style={{ background: `color-mix(in srgb, ${c} 14%, transparent)` }}>
      {icon === "bolt" ? (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={c} aria-hidden="true">
          <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
        </svg>
      ) : (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={c} stroke-width="2" aria-hidden="true">
          {COMP_PATHS[icon ?? "box"] ?? COMP_PATHS.box}
        </svg>
      )}
    </span>
  );
}

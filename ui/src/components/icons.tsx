// Small inline stroke icons (no icon font to load, works under the strict CSP).

import type { JSX } from "preact";

const PATHS = {
  box: (
    <>
      <path d="M2.5 5L8 2.5 13.5 5v6L8 13.5 2.5 11z" />
      <path d="M2.5 5L8 7.5 13.5 5M8 7.5v6" />
    </>
  ),
  card: (
    <>
      <rect x="2" y="3.5" width="12" height="9" rx="1.5" />
      <path d="M2 6.5h12M4.5 10h2" />
    </>
  ),
  cloud: <path d="M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.6.8 2.6 2.6 0 0 1-.3 5.2z" />,
  server: (
    <>
      <rect x="2.5" y="2.5" width="11" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="11" height="4.5" rx="1" />
      <path d="M5 4.75h.01M5 11.25h.01" />
    </>
  ),
  database: (
    <>
      <ellipse cx="8" cy="3.8" rx="5" ry="1.8" />
      <path d="M3 3.8v8.4c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V3.8M3 8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8" />
    </>
  ),
  shield: (
    <>
      <path d="M8 1.8l5 2v4c0 3-2.2 5.2-5 6.4-2.8-1.2-5-3.4-5-6.4v-4z" />
      <path d="M5.8 8l1.6 1.6 2.9-3" />
    </>
  ),
  bolt: <path d="M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z" />,
  globe: (
    <>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M2.2 8h11.6M8 2.2c1.6 1.7 2.4 3.6 2.4 5.8S9.6 12.1 8 13.8C6.4 12.1 5.6 10.2 5.6 8S6.4 3.9 8 2.2z" />
    </>
  ),
  rocket: (
    <>
      <path d="M8 1.5c2.4 1.4 3.4 3.9 3.3 6.6L9.8 10H6.2L4.7 8.1C4.6 5.4 5.6 2.9 8 1.5z" />
      <circle cx="8" cy="5.8" r="1.2" />
      <path d="M6.2 10l-1.7 2.6M9.8 10l1.7 2.6M8 11.2v3" />
    </>
  ),
  refresh: (
    <>
      <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
      <path d="M13.5 2.5v3h-3" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5l3 3" />
    </>
  ),
  external: (
    <>
      <path d="M9 2.5h4.5V7" />
      <path d="M13.5 2.5L7.5 8.5" />
      <path d="M12 9.5V13a.5.5 0 0 1-.5.5h-8A.5.5 0 0 1 3 13V5a.5.5 0 0 1 .5-.5H7" />
    </>
  ),
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1" />
      <path d="M10.5 5.5V3a.5.5 0 0 0-.5-.5H3a.5.5 0 0 0-.5.5v7a.5.5 0 0 0 .5.5h2.5" />
    </>
  ),
  play: <path d="M5 3.5v9l7-4.5z" />,
  merge: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="9.5" r="1.5" />
      <path d="M4.5 5v6M4.5 5c0 3 2.8 4.5 5.5 4.5" />
    </>
  ),
  check: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M5.5 8.2l1.8 1.8 3.2-3.5" />
    </>
  ),
  cross: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M6 6l4 4M10 6l-4 4" />
    </>
  ),
  running: (
    <>
      <circle cx="8" cy="8" r="6" stroke-dasharray="3 2.2" />
      <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
    </>
  ),
  clock: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 5v3.2l2 1.3" />
    </>
  ),
  slash: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M3.8 12.2l8.4-8.4" />
    </>
  ),
  circle: <circle cx="8" cy="8" r="6" />,
  dashed: <circle cx="8" cy="8" r="6" stroke-dasharray="3 2.2" />,
  warning: (
    <>
      <path d="M8 2l6.5 11.5h-13z" />
      <path d="M8 6.5v3M8 11.5v.1" />
    </>
  ),
  home: (
    <>
      <path d="M2.5 7L8 2.5 13.5 7v6.5h-11z" />
      <path d="M6.5 13.5v-4h3v4" />
    </>
  ),
  inbox: (
    <>
      <path d="M2 9l2-5.5h8L14 9v3.5H2z" />
      <path d="M2 9h3.5l1 1.5h3l1-1.5H14" />
    </>
  ),
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  chevronDown: <path d="M4 6l4 4 4-4" />,
  chevronRight: <path d="M6 4l4 4-4 4" />,
  arrowRight: <path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5" />,
  calendar: (
    <>
      <rect x="2.5" y="3.5" width="11" height="10" rx="1" />
      <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" />
    </>
  ),
  sparkle: (
    <>
      <path d="M8 1.5l1.6 3.4 3.4 1.6-3.4 1.6L8 11.5 6.4 8.1 3 6.5l3.4-1.6z" />
      <path d="M12.5 11l.7 1.5 1.3.6-1.3.6-.7 1.3-.6-1.3-1.4-.6 1.4-.6z" />
    </>
  ),
  tag: (
    <>
      <path d="M2.5 8.5v-6h6l5 5-6 6z" />
      <circle cx="5.5" cy="5.5" r="1" />
    </>
  ),
  arrowUp2: <path d="M4 8.5l4-4 4 4M4 12.5l4-4 4 4" />,
  arrowUp: <path d="M4 10l4-4 4 4" />,
  equal: <path d="M4 6.5h8M4 9.5h8" />,
  arrowDown: <path d="M4 6l4 4 4-4" />,
  arrowDown2: <path d="M4 3.5l4 4 4-4M4 7.5l4 4 4-4" />,
  list: <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1" />,
  tree: <path d="M3 2.5v9.5h4M3 7h4M9 4.5h4.5M9 7h4.5M9 12h4.5" />,
  chart: <path d="M2.5 13.5h11M4.5 11V8M7.5 11V4.5M10.5 11V6.5M13 11V9" />,
  bot: (
    <>
      <rect x="2.5" y="5" width="11" height="8" rx="2" />
      <path d="M8 2.5V5M5.5 9h.1M10.5 9h.1M6 11.2h4" />
    </>
  ),
  gear: (
    <>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.8v1.7M8 12.5v1.7M14.2 8h-1.7M3.5 8H1.8M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2M12.4 12.4l-1.2-1.2M4.8 4.8L3.6 3.6" />
    </>
  ),
  branch: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="4.5" r="1.5" />
      <path d="M4.5 5v6M11.5 6c0 3-7 2.5-7 5" />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.5v1.5M8 13v1.5M14.5 8H13M3 8H1.5M12.6 3.4l-1 1M4.4 11.6l-1 1M12.6 12.6l-1-1M4.4 4.4l-1-1" />
    </>
  ),
  moon: <path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z" />,
  folder: <path d="M2 4.5v8h12v-6.5H7.5L6 4.5z" />,
  key: (
    <>
      <circle cx="5" cy="11" r="2.5" />
      <path d="M6.8 9.2L13 3M10.5 5.5l1.5 1.5M12 4l1.5 1.5" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  trash: <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" />,
  link: (
    <>
      <path d="M6.5 9.5l3-3" />
      <path d="M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8" />
    </>
  ),
  user: (
    <>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3 13.5c.6-2.5 2.6-3.8 5-3.8s4.4 1.3 5 3.8" />
    </>
  ),
  ide: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M5 7l1.5 1.5L5 10M8 10h3" />
    </>
  ),
  stop: <rect x="4" y="4" width="8" height="8" rx="1" />,
  filter: <path d="M2.5 3.5h11l-4.2 5v4l-2.6 1v-5z" />,
  lock: (
    <>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  jira: <path d="M8 1.8L14.2 8 8 14.2 1.8 8z M8 5.2L10.8 8 8 10.8 5.2 8z" fill="currentColor" stroke="none" fill-rule="evenodd" />,
  gitlab: <path d="M8 14.2L2 9.6l1.6-6.8 1.9 4.6h5l1.9-4.6L14 9.6z" fill="currentColor" stroke="none" />,
} satisfies Record<string, JSX.Element>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, class: className }: { name: IconName; size?: number; class?: string }) {
  return (
    <svg
      class={`icon ${className ?? ""}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

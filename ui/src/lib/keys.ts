// Shortcut labels: "⌘K" on macOS, "Ctrl K" on Windows / Linux.

export function isMacPlatform(platform: string): boolean {
  return /Mac|iPhone|iPad/i.test(platform);
}

const IS_MAC = typeof navigator !== "undefined" && isMacPlatform(navigator.platform || navigator.userAgent || "");

export function shortcut(key: string, mac: boolean = IS_MAC): string {
  return mac ? `⌘${key}` : `Ctrl ${key}`;
}

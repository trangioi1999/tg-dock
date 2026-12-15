// Avatars come at full size (GitLab keeps the uploaded picture, often 800 px or more). A browser
// decodes an image at its own size whatever size it is drawn at, so 50 such pictures hold
// 100+ MB. Ask the server for a small one instead.

/** GitLab's resize widths (`ALLOWED_AVATAR_WIDTHS`); others return the original. */
const GITLAB_WIDTHS = [16, 20, 23, 24, 26, 32, 36, 38, 40, 48, 60, 64, 90, 96, 120, 160];

/** `url` resized for drawing at `px` CSS pixels (2x for high-DPI screens). Unknown hosts as is. */
export function avatarSrc(url: string, px: number): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const want = Math.ceil(px * 2);
  if (/(^|\.)gravatar\.com$/.test(u.hostname)) u.searchParams.set("s", String(want));
  else if (u.hostname === "avatars.githubusercontent.com") u.searchParams.set("s", String(want));
  else if (/\/uploads\/-\/system\/(user|group|project)\/avatar\//.test(u.pathname)) u.searchParams.set("width", String(GITLAB_WIDTHS.find((w) => w >= want) ?? 160));
  else return url;
  return u.toString();
}

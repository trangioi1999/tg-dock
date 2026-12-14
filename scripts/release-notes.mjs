#!/usr/bin/env node
// Print the CHANGELOG.md section of one version: the release notes on GitHub and in the update
// banner of the app (latest.json carries them).
//
//   node scripts/release-notes.mjs 1.3.0     the section under "## 1.3.0" (or "## v1.3.0", "## [1.3.0]")
//   node scripts/release-notes.mjs v1.3.0    the same; fails when the section is missing or empty

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function notesFor(changelog, version) {
  const v = version.replace(/^v/, "");
  const lines = changelog.split(/\r?\n/);
  const heading = (line) => /^##\s/.test(line);
  const isVersion = (line) => {
    const title = line.replace(/^##\s+/, "").trim();
    // "1.3.0", "v1.3.0", "[1.3.0]", "1.3.0 - 2026-12-20", "1.3.0 (14/12/2026)"
    const first = title.split(/[\s(]/)[0].replace(/^\[|\]$/g, "").replace(/^v/, "");
    return first === v;
  };
  const start = lines.findIndex((l) => heading(l) && isVersion(l));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && heading(l));
  const body = lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
  return body || null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const version = process.argv[2];
  if (!version) {
    console.error("Usage: node scripts/release-notes.mjs <x.y.z|vx.y.z>");
    process.exit(2);
  }
  const notes = notesFor(readFileSync(join(root, "CHANGELOG.md"), "utf8"), version);
  if (!notes) {
    console.error(`CHANGELOG.md has no notes under "## ${version.replace(/^v/, "")}". Write what changed there before tagging.`);
    process.exit(1);
  }
  console.log(notes);
}

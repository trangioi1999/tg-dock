#!/usr/bin/env node
// Keep the app version identical in every file that carries it.
//
//   node scripts/set-version.mjs 0.2.0      set the version everywhere
//   node scripts/set-version.mjs --check    fail if the files disagree
//   node scripts/set-version.mjs --check v0.2.0   …or disagree with this tag

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

const cargoVersion = /(\[workspace\.package\][^[]*?\nversion\s*=\s*")([^"]+)(")/;

const files = [
  {
    path: "Cargo.toml",
    read: (text) => text.match(cargoVersion)?.[2],
    write: (text, v) => text.replace(cargoVersion, `$1${v}$3`),
  },
  ...["src-tauri/tauri.conf.json", "ui/package.json", "package.json"].map((path) => ({
    path,
    read: (text) => JSON.parse(text).version,
    write: (text, v) => text.replace(/("version"\s*:\s*")[^"]+(")/, `$1${v}$2`),
  })),
];

function versions() {
  return files.map((f) => ({ path: f.path, version: f.read(readFileSync(join(root, f.path), "utf8")) }));
}

const [arg, tag] = process.argv.slice(2);

if (arg === "--check") {
  const found = versions();
  const expected = tag ? tag.replace(/^v/, "") : found[0].version;
  const wrong = found.filter((f) => f.version !== expected);
  for (const f of found) console.log(`${f.version === expected ? "ok " : "BAD"} ${f.path}: ${f.version}`);
  if (wrong.length) {
    console.error(`Version must be ${expected} everywhere${tag ? ` (tag ${tag})` : ""}. Run: node scripts/set-version.mjs ${expected}`);
    process.exit(1);
  }
} else if (arg && SEMVER.test(arg)) {
  for (const f of files) {
    const p = join(root, f.path);
    const text = readFileSync(p, "utf8");
    const next = f.write(text, arg);
    if (f.read(next) !== arg) throw new Error(`Could not set the version in ${f.path}`);
    writeFileSync(p, next);
    console.log(`${f.path}: ${arg}`);
  }
  console.log("Then run `cargo check` (updates Cargo.lock) and `npm install --prefix ui` (updates its lock file),");
  console.log(`and write the "## ${arg}" section of CHANGELOG.md: it becomes the release notes and the app's "What's new".`);
} else {
  console.error("Usage: node scripts/set-version.mjs <x.y.z> | --check [vX.Y.Z]");
  process.exit(2);
}

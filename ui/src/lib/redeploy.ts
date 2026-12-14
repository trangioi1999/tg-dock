// "Redeploy an older tag": which tag each environment runs, and how branches and environments
// are shown.

import type { DeployStage } from "../bindings/DeployStage";
import type { EnvDeploy } from "../bindings/EnvDeploy";
import type { VersionTag } from "../bindings/VersionTag";

/** "deploy-dev" → "dev", "deploy_uat" → "uat", "deploy:prod" → "prod", "dev-deploy" → "dev". */
export function envName(job: string): string {
  const parts = job
    .toLowerCase()
    .split(/[-_:\s/]+/)
    .filter((p) => p && p !== "deploy" && p !== "to");
  return parts.length ? parts.join("-") : job;
}

export type BranchTone = "violet" | "green" | "orange" | "red" | "blue";

/** One color per kind of branch, so "from develop" and "from master" read apart at a glance. */
export function branchTone(branch: string): BranchTone {
  const b = branch.toLowerCase();
  if (b === "develop" || b === "dev" || b === "development") return "violet";
  if (b === "master" || b === "main" || b === "production" || b === "prod") return "green";
  if (b.startsWith("release") || b === "uat" || b === "staging") return "orange";
  if (b.startsWith("hotfix") || b.startsWith("fix/")) return "red";
  return "blue";
}

/** An environment of the component: a deploy job and what it last deployed. */
export interface EnvSlot {
  job: string;
  env: string;
  live?: EnvDeploy;
}

const looksLikeDeploy = (name: string) => /deploy|release|rollout/i.test(name);

/**
 * The environments, in pipeline order: the jobs after the first (build) stage that deploy, from
 * the latest pipeline; deploy jobs seen only in older pipelines come after. Without a pipeline,
 * every deploy job GitLab reported.
 */
export function envSlots(envs: EnvDeploy[], stages?: DeployStage[] | null): EnvSlot[] {
  const later = (stages ?? []).slice(1).flatMap((s) => s.jobs.map((j) => ({ job: j.name, stage: s.name })));
  const deploying = later.filter((j) => looksLikeDeploy(j.job) || looksLikeDeploy(j.stage));
  const names = (deploying.length ? deploying : later).map((j) => j.job);
  for (const e of envs) if (!names.includes(e.job) && (looksLikeDeploy(e.job) || looksLikeDeploy(e.stage))) names.push(e.job);
  return names.map((job) => ({ job, env: envName(job), live: envs.find((e) => e.job === job) }));
}

/** The environments a tag runs on now. */
export function liveEnvs(slots: EnvSlot[], tag: string): EnvSlot[] {
  return slots.filter((s) => s.live?.tag === tag);
}

/** The environments a tag is being deployed to now. */
export function deployingEnvs(slots: EnvSlot[], tag: string): EnvSlot[] {
  return slots.filter((s) => s.live?.deploying === tag);
}

/**
 * Deploying `to` where `from` runs: "same", "newer" (an upgrade) or "older" (a rollback). `tags` is
 * newest first, as the dialog lists them; undefined when either is not in the list.
 */
export function direction(tags: VersionTag[], from: string | undefined, to: string): "same" | "newer" | "older" | undefined {
  if (!from) return undefined;
  if (from === to) return "same";
  const a = tags.findIndex((t) => t.tag === from);
  const b = tags.findIndex((t) => t.tag === to);
  if (a < 0 || b < 0) return undefined;
  return b < a ? "newer" : "older";
}

/** "host-v1.0.23" → "v1.0.23": the tag without the component name, for tight spots. */
export function shortTag(tag: string, prefix: string): string {
  return prefix && tag.startsWith(prefix) ? `v${tag.slice(prefix.length).replace(/^v/, "")}` : tag;
}

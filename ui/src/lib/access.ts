// Which screens and board sources show, by what is set up (a Jira or GitLab URL plus its token).
// With both, or with nothing set up yet, everything shows: the "not set up" states lead the way.

import type { SourceId } from "../bindings/SourceId";
import type { Screen } from "../store";

export type Setup = { jira: boolean; gitlab: boolean };
type Tool = keyof Setup;

const SCREEN_TOOL: Partial<Record<Screen, Tool>> = {
  tasks: "jira",
  sprint: "jira",
  releases: "jira",
  mr: "gitlab",
  deploy: "gitlab",
  crs: "gitlab",
  review: "gitlab",
};

const SOURCE_TOOL: Record<SourceId, Tool> = {
  jira: "jira",
  sprint: "jira",
  gitlab: "gitlab",
  mr: "gitlab",
  linearb: "gitlab",
  deploy: "gitlab",
  cr: "gitlab",
};

function allows(tool: Tool | undefined, setup: Setup): boolean {
  if (!tool || (!setup.jira && !setup.gitlab)) return true;
  return setup[tool];
}

export function screenAllowed(screen: Screen, setup: Setup): boolean {
  return allows(SCREEN_TOOL[screen], setup);
}

export function sourceAllowed(source: SourceId, setup: Setup): boolean {
  return allows(SOURCE_TOOL[source], setup);
}

/** The one tool set up, when only one is; `null` with both or none. */
export function only(setup: Setup): Tool | null {
  return setup.jira === setup.gitlab ? null : setup.jira ? "jira" : "gitlab";
}

/** The bell and its list: every item there (MRs, deploys, LinearB, agent runs) comes from GitLab work. */
export function notificationsShown(setup: Setup): boolean {
  return only(setup) !== "jira";
}

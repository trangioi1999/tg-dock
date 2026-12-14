// Which screens and board sources show, by what is set up (a Jira URL plus its token, and the chosen
// git host, GitLab or GitHub, plus its token).
// A screen shows only once its tool is set up: Tasks, Sprint and Releases need Jira; Merge/Pull
// requests need a git host; Deploy, CRs and LinearB review still need GitLab.
// Board sources follow the same rule, except that with nothing set up yet every source shows:
// their "not set up" states lead the way on Home.

import type { SourceId } from "../bindings/SourceId";
import type { Screen } from "../store";

export type Setup = { jira: boolean; gitlab: boolean; github: boolean };
/** `git` is whichever git host is chosen and set up. */
type Tool = "jira" | "gitlab" | "git";

const SCREEN_TOOL: Partial<Record<Screen, Tool>> = {
  tasks: "jira",
  sprint: "jira",
  releases: "jira",
  mr: "git",
  deploy: "gitlab",
  crs: "gitlab",
  review: "gitlab",
};

const SOURCE_TOOL: Record<SourceId, Tool> = {
  jira: "jira",
  sprint: "jira",
  gitlab: "gitlab",
  mr: "git",
  linearb: "gitlab",
  deploy: "gitlab",
  cr: "gitlab",
};

function has(tool: Tool, setup: Setup): boolean {
  return tool === "git" ? setup.gitlab || setup.github : setup[tool];
}

function nothing(setup: Setup): boolean {
  return !setup.jira && !setup.gitlab && !setup.github;
}

export function screenAllowed(screen: Screen, setup: Setup): boolean {
  const tool = SCREEN_TOOL[screen];
  return !tool || has(tool, setup);
}

export function sourceAllowed(source: SourceId, setup: Setup): boolean {
  return nothing(setup) || has(SOURCE_TOOL[source], setup);
}

/** The one kind of tool set up, when only one is: Jira, or a git host. `null` with both or none. */
export function only(setup: Setup): "jira" | "git" | null {
  const git = has("git", setup);
  return setup.jira === git ? null : setup.jira ? "jira" : "git";
}

/** The bell and its list: every item there (MRs, deploys, LinearB, agent runs) comes from git work. */
export function notificationsShown(setup: Setup): boolean {
  return only(setup) !== "jira";
}

/** What the merge request screen is called on the chosen host. */
export function mrLabel(gitHost: string | undefined): string {
  return gitHost === "github" ? "Pull requests" : "Merge requests";
}

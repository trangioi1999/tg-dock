// Pipeline wording shared by the Deploy tab and tests.

import type { DeployStage } from "../bindings/DeployStage";

/** What a tag pipeline is waiting for, in one line: the first stage that is not done. */
export function pipelineSummary(stages: DeployStage[]): string {
  const stage = stages.find((st) => st.status !== "success" && st.status !== "skipped");
  if (!stage) return "All stages done";
  switch (stage.status) {
    case "running":
      return `Running ${stage.name}`;
    case "manual":
      return `Waiting to run ${stage.name}`;
    case "failed":
      return `${stage.name} failed`;
    case "canceled":
      return `${stage.name} cancelled`;
    case "pending":
      return `Waiting for ${stage.name}`;
    default:
      return `${stage.name}: unknown status`;
  }
}

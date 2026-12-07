// Pipeline wording shared by the Deploy tab and tests.

import type { DeployStage } from "../bindings/DeployStage";

/** What a tag pipeline is waiting for, in one line: the first stage that is not done. */
export function pipelineSummary(stages: DeployStage[]): string {
  const stage = stages.find((st) => st.status !== "success" && st.status !== "skipped");
  if (!stage) return "Đã chạy xong tất cả stage";
  switch (stage.status) {
    case "running":
      return `Đang chạy ${stage.name}`;
    case "manual":
      return `Chờ bấm chạy ${stage.name}`;
    case "failed":
      return `${stage.name} thất bại`;
    case "canceled":
      return `${stage.name} đã hủy`;
    case "pending":
      return `Chờ ${stage.name}`;
    default:
      return `${stage.name}: không rõ trạng thái`;
  }
}

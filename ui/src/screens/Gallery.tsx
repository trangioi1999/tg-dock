// `?gallery`: every shared component in one page, for visual checks in light and dark.

import { useState } from "preact/hooks";
import { DiffView } from "../components/DiffView";
import { Markdown } from "../components/Markdown";
import { Avatar, EmptyBox, ErrorBox, PipelineBadge, SetupBox, Skeleton, StatusBadge } from "../components/common";
import { Dialog, Header, Segmented, SyncPill, Tabs } from "../components/layout";
import { Icon } from "../components/icons";

const DIFF = `diff --git a/src/refund/partial.ts b/src/refund/partial.ts
--- a/src/refund/partial.ts
+++ b/src/refund/partial.ts
@@ -40,6 +40,9 @@ export function partialRefund(order: Order, amount: number) {
   const refunded = sumRefunds(order);
-  const tmp = order.total - refunded;
+  if (amount <= 0) throw new RefundError("amount must be positive");
+  const remaining = order.total - refunded;
+  if (amount > remaining) throw new RefundError("amount exceeds remaining");
   return gateway.refund(order.id, amount);
 }
`;

export function Gallery() {
  const [tab, setTab] = useState<"a" | "b" | "c">("a");
  const [view, setView] = useState<"tree" | "list">("tree");
  const [dialog, setDialog] = useState(false);
  return (
    <div class="main" style={{ overflow: "auto" }}>
      <Header
        title="Thành phần"
        subtitle="Sprint 42 · còn 4 ngày làm việc · 12 task giao cho bạn"
        right={<SyncPill sources={["jira"]} onRefresh={() => {}} />}
        tabs={<Tabs label="Mẫu" value={tab} onChange={setTab} tabs={[{ id: "a", label: "Task của tôi", count: 12 }, { id: "b", label: "Đến hạn", count: 3, tone: "warn" }, { id: "c", label: "Cả sprint", count: 34 }]} />}
        tabsRight={<Segmented label="Hiển thị" value={view} onChange={setView} options={[{ id: "tree", label: "Cây", icon: "tree" }, { id: "list", label: "Danh sách", icon: "list" }]} />}
      />
      <div class="pane-pad stack-16" style={{ maxWidth: "980px" }}>
        <div class="row wrap">
          <button class="btn">Nút chính</button>
          <button class="btn secondary">Nút phụ</button>
          <button class="link-btn">Nút chữ</button>
          <button class="btn danger">Thao tác ghi nguy hiểm</button>
          <button class="btn purple">Xem & AI sửa</button>
          <button class="btn secondary" onClick={() => setDialog(true)}>
            Mở hộp thoại
          </button>
        </div>
        <div class="row wrap">
          <span class="pill mono">PAY-415</span>
          <span class="pill err">Quá hạn 2 ngày</span>
          <span class="pill warn">Hạn hôm nay</span>
          <StatusBadge status="In Progress" category="inprogress" />
          <span class="pill ok">Đã vào develop</span>
          <span class="pill purple">LinearB · 3</span>
          <span class="level level-epic">EPIC</span>
          <span class="level level-story">US</span>
          <PipelineBadge pipeline={{ status: "success", rawStatus: "success" }} />
          <PipelineBadge pipeline={{ status: "failed", rawStatus: "failed" }} />
          <PipelineBadge pipeline={{ status: "running", rawStatus: "running" }} />
          <PipelineBadge pipeline={{ status: "manual", rawStatus: "manual" }} />
          <PipelineBadge />
          <Avatar name="Quang Huy" />
          <Icon name="rocket" />
          <Icon name="bot" />
          <Icon name="merge" />
        </div>
        <div class="stat-grid">
          <div class="card stat">
            <div class="stat-label">Đã log / ước tính</div>
            <div class="stat-value">6h / 8h</div>
            <div class="bar" style={{ marginTop: "10px" }}>
              <span style={{ width: "75%" }} />
            </div>
          </div>
          <div class="card stat">
            <div class="stat-label">FTE hôm nay</div>
            <div class="stat-value ok-fg">Đạt</div>
          </div>
        </div>
        <div class="card">
          <Skeleton rows={2} label="Đang tải" />
        </div>
        <SetupBox title="GitLab chưa được cấu hình" missing={[{ id: "gitlab.token", label: "GitLab token", action: "setGitLabToken" }]} />
        <ErrorBox error={{ kind: "auth", message: "GitLab từ chối token (401). Token sai hoặc đã hết hạn." }} onRetry={() => {}} tokenTab="gitlab" />
        <div class="card">
          <EmptyBox title="Không có MR nào cần bạn review." />
        </div>
        <div class="card card-pad">
          <Markdown text={"**Possible bug:** `amount` can be negative.\n\n- one\n- two\n\n```suggestion\nconst remaining = total - refunded;\n```"} />
        </div>
        <DiffView diff={DIFF} titleId="g-diff" title="Thay đổi" />
      </div>
      {dialog && (
        <Dialog
          title="Approve !482?"
          onClose={() => setDialog(false)}
          footer={
            <>
              <button class="btn secondary" onClick={() => setDialog(false)}>
                Hủy
              </button>
              <button class="btn">Approve</button>
            </>
          }
        >
          <div class="field">
            <label for="c">Kèm comment (không bắt buộc)</label>
            <textarea id="c" class="input" />
          </div>
        </Dialog>
      )}
    </div>
  );
}

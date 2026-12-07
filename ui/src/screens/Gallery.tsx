// `?gallery`: the shared components on one page, for visual checks in light and dark (`&theme=dark`).

import { useState } from "preact/hooks";
import { Markdown } from "../components/Markdown";
import { Avatar, EmptyBox, ErrorBox, PipelineBadge, SetupBox, Skeleton, StatusBadge } from "../components/common";
import { Dialog, Page, Segmented, Tabs } from "../components/layout";
import { Icon } from "../components/icons";
import { Glyph, Sprite } from "../components/sprite";

export function Gallery() {
  const [tab, setTab] = useState<"a" | "b" | "c">("a");
  const [view, setView] = useState<"tree" | "list">("tree");
  const [dialog, setDialog] = useState(false);
  return (
    <div class="window">
      <Sprite />
      <section class="main">
        <Page title="Components" sub="Sprint 42 · 4 working days left · 12 tasks assigned to you" right={<button class="btn ghost sm">Refresh</button>}>
          <div class="row" style={{ gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
            <Tabs label="Sample" value={tab} onChange={setTab} tabs={[{ id: "a", label: "My tasks", count: 12 }, { id: "b", label: "Due", count: 3 }, { id: "c", label: "Whole sprint", count: 34 }]} />
            <Segmented label="View" value={view} onChange={setView} options={[{ id: "tree", label: "Tree" }, { id: "list", label: "List" }]} />
          </div>

          <div class="card">
            <div class="card-h">
              <h2>Buttons</h2>
            </div>
            <div class="row" style={{ gap: "8px", flexWrap: "wrap", padding: "12px 16px" }}>
              <button class="btn">Primary</button>
              <button class="btn ghost">Ghost</button>
              <button class="btn sm">Small</button>
              <button class="btn ghost sm">Small ghost</button>
              <button class="btn green">Approve</button>
              <button class="btn violet">Ask agent</button>
              <button class="btn danger">Destructive write</button>
              <button class="link-btn">Text button</button>
              <button class="btn ghost" onClick={() => setDialog(true)}>
                Open dialog
              </button>
            </div>
          </div>

          <div class="card">
            <div class="card-h">
              <h2>Badges & icons</h2>
            </div>
            <div class="row" style={{ gap: "8px", flexWrap: "wrap", alignItems: "center", padding: "12px 16px" }}>
              <span class="pill grey">PAY-415</span>
              <span class="pill red">2 days overdue</span>
              <span class="pill amber">Due today</span>
              <span class="pill green">Merged to develop</span>
              <span class="pill blue">In review</span>
              <span class="pill violet">LinearB · 3</span>
              <StatusBadge status="In Progress" category="inprogress" />
              <PipelineBadge pipeline={{ status: "success", rawStatus: "success" }} />
              <PipelineBadge pipeline={{ status: "failed", rawStatus: "failed" }} />
              <PipelineBadge pipeline={{ status: "running", rawStatus: "running" }} />
              <PipelineBadge pipeline={{ status: "manual", rawStatus: "manual" }} />
              <PipelineBadge />
              <Avatar name="Quang Huy" />
              <Icon name="rocket" />
              <Icon name="bot" />
              <Icon name="merge" />
              <Glyph name="jira" />
              <Glyph name="lab" />
              <Glyph name="branch" />
            </div>
          </div>

          <div class="card">
            <Skeleton rows={2} label="Loading" />
          </div>
          <SetupBox title="GitLab is not set up" missing={[{ id: "gitlab.token", label: "GitLab token", action: "setGitLabToken" }]} />
          <ErrorBox error={{ kind: "auth", message: "GitLab rejected the token (401). It is wrong or has expired." }} onRetry={() => {}} tokenTab="gitlab" />
          <div class="card">
            <EmptyBox title="No merge requests are waiting for your review." />
          </div>
          <div class="card" style={{ padding: "16px" }}>
            <Markdown text={"**Possible bug:** `amount` can be negative.\n\n- one\n- two\n\n```suggestion\nconst remaining = total - refunded;\n```"} />
          </div>
        </Page>
      </section>
      {dialog && (
        <Dialog
          title="Approve !482?"
          onClose={() => setDialog(false)}
          footer={
            <>
              <button class="btn ghost" onClick={() => setDialog(false)}>
                Cancel
              </button>
              <button class="btn">Approve</button>
            </>
          }
        >
          <div class="field">
            <label for="c">Comment (optional)</label>
            <textarea id="c" class="input" />
          </div>
        </Dialog>
      )}
    </div>
  );
}

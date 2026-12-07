// "Deploy": every component's latest tag, the tag a branch would get next, and the tag pipeline's
// stages. Pick components (one by one, a group, a saved set) and create their tags in one go;
// run the next manual job or retry a failed one. Every write is planned from GitLab first.

import { useEffect, useMemo, useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { BatchTagPlan } from "../bindings/BatchTagPlan";
import type { Bump } from "../bindings/Bump";
import type { DeployComponent } from "../bindings/DeployComponent";
import type { DeployData } from "../bindings/DeployData";
import type { DeployStage } from "../bindings/DeployStage";
import type { TagResult } from "../bindings/TagResult";
import type { TagWatch } from "../bindings/TagWatch";
import { EmptyBox, SourceView, copyText, goSettings, useFocusRequest, usePersistentState } from "../components/common";
import { Icon, type IconName } from "../components/icons";
import { Dialog, Header, Segmented, SyncPill } from "../components/layout";
import { on } from "../events";
import {
  actionLabel,
  aheadOf,
  applyFilter,
  canTag,
  filterCounts,
  groupsOf,
  keepSelectable,
  nextAction,
  nextTag,
  pipelineLine,
  quickPicks,
  type DeployFilter,
} from "../lib/deploy";
import { board, refresh, settings, toast } from "../store";

const ICONS: IconName[] = ["box", "card", "cloud", "server", "database", "shield", "bolt", "globe", "lock"];
const STAGE_ICON: Record<string, IconName> = { success: "check", failed: "cross", running: "running", pending: "clock", manual: "play", canceled: "slash", skipped: "slash" };

function reload() {
  refresh(["deploy"]).catch((e) => toast(asUiError(e).message, "error"));
}

export function Deploy() {
  const b = board.value;
  const data = b?.deploy.data ?? undefined;
  const branches = settings.value?.config.deploy.branches ?? ["develop"];
  const [branch, setBranch] = usePersistentState("deploy.branch", branches[0] ?? "develop");
  const from = branches.includes(branch) ? branch : (branches[0] ?? "develop");
  const list = data?.components ?? [];
  const ahead = list.filter((c) => canTag(c, from)).length;
  const subtitle = data
    ? `${list.length} thành phần · ${groupsOf(list).length} nhóm · ${ahead} có commit mới trên ${from}`
    : "Tạo tag deploy và theo dõi pipeline của tag";
  const current = list.filter((c) => c.latestTag).map((c) => c.latestTag!);

  return (
    <>
      <Header
        title="Deploy"
        subtitle={subtitle}
        right={
          <div class="row">
            <button class="btn secondary" disabled={!current.length} onClick={() => copyText(current.join("\n"))}>
              <Icon name="copy" size={14} /> Copy tag hiện tại
            </button>
            <SyncPill sources={["deploy"]} onRefresh={reload} />
          </div>
        }
      />
      <div class="content">
        <SourceView state={b?.deploy} title="thành phần deploy" tokenTab="gitlab" onRetry={reload}>
          {(d: DeployData) =>
            d.components.length === 0 ? (
              <EmptyBox icon="rocket" title="Chưa có thành phần deploy nào.">
                <button class="btn secondary" onClick={() => goSettings("deploy")}>
                  Thêm trong Cài đặt
                </button>
              </EmptyBox>
            ) : (
              <DeployBody list={d.components} branches={branches} branch={from} onBranch={setBranch} />
            )
          }
        </SourceView>
      </div>
    </>
  );
}

function DeployBody({ list, branches, branch, onBranch }: { list: DeployComponent[]; branches: string[]; branch: string; onBranch: (b: string) => void }) {
  const presets = settings.value?.config.deploy.presets ?? [];
  const [bump, setBump] = usePersistentState<Bump>("deploy.bump", "patch");
  const [filter, setFilter] = usePersistentState<DeployFilter>("deploy.filter", "all");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = usePersistentState<string[]>("deploy.selected", []);
  const [collapsed, setCollapsed] = usePersistentState<Record<string, boolean>>("deploy.collapsed", {});
  const [focus, setFocus] = useState<string | null>(null);
  const [batch, setBatch] = useState<{ planId: string; plan: BatchTagPlan } | null>(null);
  const [results, setResults] = useState<TagResult[] | null>(null);
  const [savePreset, setSavePreset] = useState(false);
  const [busy, setBusy] = useState(false);
  const watches = useWatches();

  useFocusRequest("deploy", (name) => {
    setQuery("");
    setFilter("all");
    setFocus(name);
    setTimeout(() => document.getElementById(`dep-${name}`)?.scrollIntoView({ block: "center" }), 50);
  });

  const selected = useMemo(() => keepSelectable(list, picked, branch), [list, picked, branch]);
  const counts = filterCounts(list, selected, branch);
  const shown = applyFilter(list, filter, selected, branch, query);
  const groups = groupsOf(shown);
  const picks = quickPicks(list, presets, branch);
  const toggle = (names: string[], on: boolean) => setPicked(on ? [...new Set([...selected, ...names])] : selected.filter((n) => !names.includes(n)));
  const taggableShown = shown.filter((c) => canTag(c, branch)).map((c) => c.name);
  const allOn = taggableShown.length > 0 && taggableShown.every((n) => selected.includes(n));
  const newTags = selected.map((n) => nextTag(list.find((c) => c.name === n)!, bump));

  const create = async () => {
    setBusy(true);
    try {
      if (selected.length === 1) {
        const { planId } = await api.deployPlanTag(selected[0], branch, bump);
        const result = await api.deployCreateTag(planId);
        if (result) {
          setResults([result]);
          if (result.ok) setPicked([]);
        }
      } else {
        setBatch(await api.deployPlanBatch(selected, branch, bump));
      }
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const runBatch = async () => {
    if (!batch) return;
    setBusy(true);
    try {
      const out = await api.deployCreateBatch(batch.planId);
      setBatch(null);
      setResults(out);
      setPicked(selected.filter((n) => !out.some((r) => r.ok && r.component === n)));
    } catch (e) {
      toast(asUiError(e).message, "error");
      setBatch(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="page stack-16 deploy-page">
      <section class="card deploy-tools" aria-label="Lọc và chọn">
        <div class="row wrap">
          <div class="search-box deploy-search">
            <Icon name="search" size={14} class="muted" />
            <input class="bare" type="search" placeholder="Tìm thành phần hoặc repo…" aria-label="Tìm thành phần" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
          </div>
          <div class="row filter-pills" role="radiogroup" aria-label="Lọc">
            {(
              [
                ["all", "Tất cả"],
                ["ahead", "Có commit mới"],
                ["selected", "Đang chọn"],
                ["failed", "Pipeline lỗi"],
              ] as [DeployFilter, string][]
            ).map(([id, label]) => (
              <button key={id} role="radio" aria-checked={filter === id} class={`fpill ${filter === id ? "on" : ""}`} onClick={() => setFilter(id)}>
                {label} <span class={`fpill-n ${id === "failed" && counts.failed ? "error-fg" : ""}`}>{counts[id]}</span>
              </button>
            ))}
          </div>
          <span class="grow" />
          <span class="small muted">Từ nhánh</span>
          <Segmented<string> label="Từ nhánh" value={branch} onChange={onBranch} options={branches.map((b) => ({ id: b, label: b }))} />
          <span class="small muted">Tăng</span>
          <Segmented<Bump>
            label="Tăng phiên bản"
            value={bump}
            onChange={setBump}
            options={[
              { id: "patch", label: "patch" },
              { id: "minor", label: "minor" },
              { id: "major", label: "major" },
            ]}
          />
        </div>
        <div class="row wrap">
          <span class="small muted">Chọn nhanh</span>
          {picks.map((p) => (
            <button key={p.id} class="chip toggle" title={p.names.join(", ")} onClick={() => setPicked(p.names)}>
              {p.label} · {p.names.length}
            </button>
          ))}
          <button class="chip add" disabled={!selected.length} onClick={() => setSavePreset(true)}>
            + Lưu lựa chọn thành bộ
          </button>
          <span class="grow" />
          <span class="small muted row">
            <Icon name="circle" size={12} /> Tag mới = tag lớn nhất + 1 · chỉ chọn được thành phần có commit mới
          </span>
        </div>
      </section>

      <section class="card deploy-table" aria-label="Thành phần deploy">
        <div class="dt-row dt-head small muted">
          <span>
            <input type="checkbox" aria-label="Chọn tất cả" checked={allOn} disabled={!taggableShown.length} onChange={() => toggle(taggableShown, !allOn)} />
          </span>
          <span>Thành phần</span>
          <span>Tag hiện tại → tag mới</span>
          <span>Commit mới</span>
          <span>Pipeline của tag hiện tại</span>
        </div>
        {shown.length === 0 && <EmptyBox icon="search" title="Không có thành phần nào khớp bộ lọc." />}
        {groups.map((g) => {
          const names = g.items.filter((c) => canTag(c, branch)).map((c) => c.name);
          const on = names.length > 0 && names.every((n) => selected.includes(n));
          const chosen = g.items.filter((c) => selected.includes(c.name)).length;
          const open = !collapsed[g.id];
          return (
            <div key={g.id} role="group" aria-label={g.label}>
              <div class="dt-row dt-group">
                <span>
                  <input type="checkbox" aria-label={`Chọn nhóm ${g.label}`} checked={on} disabled={!names.length} onChange={() => toggle(names, !on)} />
                </span>
                <button class="link-plain row dt-group-title" aria-expanded={open} onClick={() => setCollapsed({ ...collapsed, [g.id]: open })}>
                  <Icon name={open ? "chevronDown" : "chevronRight"} size={13} class="muted" />
                  <strong>{g.label}</strong>
                  <span class="mono small muted">{g.id}</span>
                  <span class="small muted">
                    · {g.items.length} thành phần · {names.length} có commit mới{chosen ? ` · đã chọn ${chosen}` : ""}
                  </span>
                </button>
              </div>
              {open &&
                g.items.map((c) => (
                  <ComponentRow
                    key={c.name}
                    c={c}
                    branch={branch}
                    bump={bump}
                    selected={selected.includes(c.name)}
                    focused={focus === c.name}
                    watch={watches[c.name]}
                    onToggle={() => toggle([c.name], !selected.includes(c.name))}
                  />
                ))}
            </div>
          );
        })}
      </section>

      {selected.length > 0 && (
        <div class="card deploy-bar" role="region" aria-label="Thao tác với lựa chọn">
          <div class="grow min0 stack-8">
            <div>
              <strong>Đã chọn {selected.length} thành phần</strong>{" "}
              <span class="small muted">
                từ {branch} · tăng {bump}
              </span>
            </div>
            <div class="row wrap">
              {newTags.map((t) => (
                <span key={t} class="tag-chip new">
                  {t}
                </span>
              ))}
            </div>
          </div>
          <button class="btn ghost" onClick={() => setPicked([])}>
            Bỏ chọn
          </button>
          <button class="btn secondary" onClick={() => copyText(newTags.join("\n"))}>
            <Icon name="copy" size={14} /> Copy {selected.length} tag
          </button>
          <button class="btn" disabled={busy} onClick={create}>
            {busy ? "Đang kiểm tra…" : `Tạo ${selected.length} tag…`}
          </button>
        </div>
      )}

      {batch && <BatchDialog batch={batch} busy={busy} onClose={() => setBatch(null)} onConfirm={runBatch} />}
      {results && <ResultsDialog results={results} watches={watches} onClose={() => setResults(null)} />}
      {savePreset && <SavePresetDialog names={selected} onClose={() => setSavePreset(false)} />}
    </div>
  );
}

/** Latest pipeline report per component for tags created in this session. */
function useWatches(): Record<string, TagWatch> {
  const [watches, setWatches] = useState<Record<string, TagWatch>>({});
  useEffect(() => {
    let off: (() => void) | undefined;
    on("deploy://watch", (w) => {
      setWatches((prev) => ({ ...prev, [w.component]: w }));
      if (w.done && w.pipeline?.status === "failed") toast(`Pipeline của ${w.tag} lỗi`, "error");
      else if (w.done && w.pipeline?.status === "success") toast(`Pipeline của ${w.tag} đã chạy xong`, "ok");
      else if (w.timedOut) toast(`Sau 15 phút pipeline của ${w.tag} vẫn chưa xong`, "info");
    }).then((u) => (off = u));
    return () => off?.();
  }, []);
  return watches;
}

function CompIcon({ c }: { c: DeployComponent }) {
  const name = (ICONS as string[]).includes(c.icon) ? (c.icon as IconName) : "box";
  return (
    <span class="comp-icon" style={{ color: c.color, background: `color-mix(in srgb, ${c.color} 12%, transparent)` }} aria-hidden="true">
      <Icon name={name} size={16} />
    </span>
  );
}

function TagChip({ tag, kind }: { tag: string; kind?: "new" }) {
  return (
    <span class={`tag-chip ${kind ?? ""}`}>
      {tag}
      <button class="tag-copy" aria-label={`Copy ${tag}`} title="Copy" onClick={() => copyText(tag)}>
        <Icon name="copy" size={11} />
      </button>
    </span>
  );
}

function StageChips({ stages }: { stages: DeployStage[] }) {
  return (
    <span class="row wrap stage-chips">
      {stages.map((s) => (
        <span key={s.name} class={`stage-chip s-${s.status}`} title={`${s.name}: ${s.status}`}>
          <Icon name={STAGE_ICON[s.status] ?? "dashed"} size={11} class={s.status === "running" ? "spin" : ""} />
          {s.name}
        </span>
      ))}
    </span>
  );
}

function ComponentRow(props: { c: DeployComponent; branch: string; bump: Bump; selected: boolean; focused: boolean; watch?: TagWatch; onToggle: () => void }) {
  const { c, branch, watch } = props;
  const taggable = canTag(c, branch);
  const n = aheadOf(c, branch);
  const head = c.branches.find((b) => b.name === branch);
  const action = nextAction(c.stages);
  const [running, setRunning] = useState(false);

  const run = async () => {
    if (!action) return;
    setRunning(true);
    try {
      const { planId } = await api.deployPlanJob(c.name, action.job.id, action.job.action!);
      if (await api.deployRunJob(planId)) toast(`Đã ${actionLabel(action).toLowerCase()} cho ${c.name}`, "ok");
    } catch (e) {
      toast(asUiError(e).message, "error");
      reload();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div id={`dep-${c.name}`} class={`dt-row dt-item ${props.selected ? "on" : ""} ${props.focused ? "focused" : ""}`}>
      <span>
        <input
          type="checkbox"
          aria-label={`Chọn ${c.name}`}
          checked={props.selected}
          disabled={!taggable}
          title={taggable ? undefined : "Không có commit mới trên nhánh này"}
          onChange={props.onToggle}
        />
      </span>
      <span class="row min0">
        <CompIcon c={c} />
        <span class="min0">
          <div class="strong">{c.name}</div>
          <div class="mono small muted ellipsis" title={c.project}>
            {c.project}
          </div>
        </span>
      </span>
      <span class="row wrap min0">
        {c.latestTag ? <TagChip tag={c.latestTag} /> : <span class="small muted">chưa có tag</span>}
        {taggable ? (
          <>
            <Icon name="arrowRight" size={14} class="muted" />
            <TagChip tag={nextTag(c, props.bump)} kind="new" />
          </>
        ) : (
          <span class="small muted">không có gì để tag</span>
        )}
      </span>
      <span class="min0">
        {c.error ? (
          <span class="small error-fg">{c.error.message}</span>
        ) : n ? (
          <div class="strong">+{n >= 100 ? "99+" : n} commit</div>
        ) : (
          <div class="small muted">{head?.missing ? `không có nhánh ${branch}` : "không có commit mới"}</div>
        )}
        {head?.shortSha && (
          <div class="mono small muted ellipsis" title={head.title}>
            {branch} @ {head.shortSha}
          </div>
        )}
      </span>
      <span class="row min0 dt-pipe">
        <span class="grow min0 stack-4">
          {watch ? (
            <span class="small">
              <span class="tag-chip new">{watch.tag}</span> {watch.pipeline ? `pipeline ${watch.pipeline.rawStatus}` : "đang chờ pipeline…"}
              {watch.timedOut ? " · quá 15 phút" : ""}
            </span>
          ) : null}
          {c.stages?.length ? <StageChips stages={c.stages} /> : null}
          <span class="small muted">{pipelineLine(c)}</span>
        </span>
        {action && (
          <button class={`btn small ${action.job.action === "retry" ? "danger" : ""}`} disabled={running} onClick={run}>
            {actionLabel(action)}
          </button>
        )}
      </span>
    </div>
  );
}

function BatchDialog({ batch, busy, onClose, onConfirm }: { batch: { plan: BatchTagPlan }; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const { plan } = batch;
  return (
    <Dialog
      wide
      title={`Tạo ${plan.items.length} tag từ ${plan.branch}`}
      onClose={onClose}
      footer={
        <>
          <span class="small muted grow">Kế hoạch có hiệu lực 5 phút. Trước mỗi tag, tg-dock kiểm tra lại GitLab.</span>
          <button class="btn ghost" onClick={onClose}>
            Hủy
          </button>
          <button class="btn" disabled={busy || plan.items.length === 0} onClick={onConfirm}>
            {busy ? "Đang tạo…" : `Tạo ${plan.items.length} tag`}
          </button>
        </>
      }
    >
      <table class="table plan-table">
        <thead>
          <tr>
            <th>Thành phần</th>
            <th>Tag</th>
            <th>Commit</th>
          </tr>
        </thead>
        <tbody>
          {plan.items.map((i) => (
            <tr key={i.component}>
              <td class="strong">{i.component}</td>
              <td class="mono small">
                <span class="muted">{i.previousTag ?? "—"}</span> → <span class="accent-fg">{i.tagName}</span>
              </td>
              <td class="small">
                <span class="mono muted">{i.shortSha}</span> {i.commitTitle}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {plan.skipped.length > 0 && (
        <div class="stack-8 skipped">
          <p class="small strong">Bỏ qua {plan.skipped.length} thành phần</p>
          {plan.skipped.map((s) => (
            <p key={s.component} class="small muted">
              <strong>{s.component}</strong>: {s.reason}
            </p>
          ))}
        </div>
      )}
    </Dialog>
  );
}

function ResultsDialog({ results, watches, onClose }: { results: TagResult[]; watches: Record<string, TagWatch>; onClose: () => void }) {
  const ok = results.filter((r) => r.ok).length;
  return (
    <Dialog
      title={ok === results.length ? `Đã tạo ${ok} tag` : `Đã tạo ${ok} / ${results.length} tag`}
      onClose={onClose}
      footer={
        <button class="btn" onClick={onClose}>
          Đóng
        </button>
      }
    >
      <ul class="plain stack-8">
        {results.map((r) => {
          const w = watches[r.component];
          return (
            <li key={r.component} class="row result-row">
              <Icon name={r.ok ? "check" : "cross"} size={14} class={r.ok ? "ok-fg" : "error-fg"} />
              <span class="strong">{r.component}</span>
              <span class="mono small">{r.tagName}</span>
              <span class="grow small muted">
                {r.ok ? (w?.pipeline ? `pipeline ${w.pipeline.rawStatus}` : "đang chờ pipeline…") : <span class="error-fg">{r.error?.message}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      <p class="small muted">tg-dock theo dõi pipeline của tag mới mỗi 20 giây trong 15 phút và báo khi lỗi.</p>
    </Dialog>
  );
}

function SavePresetDialog({ names, onClose }: { names: string[]; onClose: () => void }) {
  const presets = settings.value?.config.deploy.presets ?? [];
  const [name, setName] = useState("");
  const clash = presets.some((p) => p.name === name.trim());
  const save = async () => {
    const next = [...presets.filter((p) => p.name !== name.trim()), { name: name.trim(), components: names }];
    const r = await api.deployPresetsSave(next);
    if (r.errors.length) toast(r.errors[0], "error");
    else {
      toast(`Đã lưu bộ "${name.trim()}"`, "ok");
      if (settings.value) settings.value = { ...settings.value, config: { ...settings.value.config, deploy: { ...settings.value.config.deploy, presets: next } } };
      onClose();
    }
  };
  return (
    <Dialog
      title="Lưu lựa chọn thành bộ"
      onClose={onClose}
      footer={
        <>
          <button class="btn ghost" onClick={onClose}>
            Hủy
          </button>
          <button class="btn" disabled={!name.trim()} onClick={save}>
            {clash ? "Ghi đè" : "Lưu"}
          </button>
        </>
      }
    >
      <div class="stack-8">
        <input class="input" placeholder="Tên bộ, ví dụ: Thanh toán" aria-label="Tên bộ" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        <p class="small muted">{names.join(", ")}</p>
        {clash && <p class="small warn-fg">Đã có bộ tên này; lưu sẽ ghi đè.</p>}
      </div>
    </Dialog>
  );
}

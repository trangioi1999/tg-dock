// The sprint burndown card on Home: what is left of the active sprint at the end of each work
// day, against the ideal straight line. Hovering a day shows what was done and added that day.

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { SprintReport } from "../bindings/SprintReport";
import { burndown, hasEstimates, hasPoints, ticks, type BurnPoint, type BurnUnit } from "../lib/burndown";
import { formatHours } from "../lib/format";
import { navigate } from "../store";
import { usePersistentState } from "./common";
import { Segmented } from "./layout";
import { Glyph } from "./sprite";

const H = 216;
const PAD = { l: 34, r: 20, t: 14, b: 28 };

type Who = "all" | "mine";

function useWidth<T extends HTMLElement>(): [preact.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function BurndownCard({ report, loading }: { report?: SprintReport; loading: boolean }) {
  const [who, setWho] = usePersistentState<Who>("home.burn.who", "all");
  const [unit, setUnit] = usePersistentState<BurnUnit>("home.burn.unit", "points");
  const canHours = !!report && hasEstimates(report.burndown);
  const canPoints = !!report && hasPoints(report);
  const units = [
    { id: "issues" as BurnUnit, label: "Issues" },
    ...(canPoints ? [{ id: "points" as BurnUnit, label: "Points" }] : []),
    ...(canHours ? [{ id: "hours" as BurnUnit, label: "Hours" }] : []),
  ];
  const u: BurnUnit = units.some((x) => x.id === unit) ? unit : "issues";

  const head = (
    <div class="card-h">
      <Glyph name="chart" size={20} />
      <h2>Sprint burndown</h2>
      {report && (
        <span class="time burn-sub">
          {report.sprint.name} · ends {report.sprint.endDate.slice(8, 10)}/{report.sprint.endDate.slice(5, 7)}
        </span>
      )}
      <span class="burn-ctl">
        {report && report.burndown.length > 0 && (
          <>
            <Segmented label="Whose issues" value={who} onChange={setWho} options={[{ id: "all", label: "Team" }, { id: "mine", label: "Mine" }]} />
            {units.length > 1 && <Segmented label="Unit" value={u} onChange={setUnit} options={units} />}
          </>
        )}
        <button class="more" onClick={() => navigate("sprint")}>
          Sprint
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </span>
    </div>
  );

  if (!report)
    return (
      <div class="card enter burn">
        {head}
        {loading ? <div class="skel burn-skel" /> : <p class="muted burn-empty">No active sprint on the board. The burndown shows here once a sprint starts.</p>}
      </div>
    );
  if (!report.burndown.length)
    return (
      <div class="card enter burn">
        {head}
        <p class="muted burn-empty">No issues in {report.sprint.name} yet.</p>
      </div>
    );

  const b = burndown(report, { mine: who === "mine", unit: u });
  const fmt = (n: number) => (u === "hours" ? formatHours(n) : String(n));
  const noun = u === "hours" ? "" : u === "points" ? " points" : b.scope === 1 ? " issue" : " issues";
  const behind = b.gap > (u === "issues" ? 0.25 : 0.5);
  const added = b.scope > b.start ? ` · ${fmt(round1(b.scope - b.start))} added` : "";
  const addedIssues = report.burndown.filter((i) => (who === "all" || i.mine) && i.addedOn && i.addedOn > report.sprint.startDate).length;
  const doneIssues = report.burndown.filter((i) => (who === "all" || i.mine) && i.doneOn).length;
  const pct = b.burned && b.burned.total ? Math.round((b.burned.done / b.burned.total) * 100) : 0;

  return (
    <div class="card enter burn">
      {head}
      <div class="burn-body">
        {b.issues ? (
          <Chart
            points={b.points}
            fmt={fmt}
            note={u !== "issues" && b.estimated < b.issues ? `${b.issues - b.estimated} of ${b.issues} issues have no ${u === "points" ? "points" : "estimate"} (count as 0)` : undefined}
          />
        ) : <p class="muted burn-empty">None of the sprint's issues are assigned to you.</p>}
        <div class="burn-side">
          {b.burned && (
            <div title={`${report.pointsField}: done ÷ all issues in the sprint`}>
              <strong>
                {b.burned.done}
                <small> / {b.burned.total}</small>
              </strong>
              <small>points burned · {pct}%</small>
              <span class="meter">
                <i style={{ width: `${pct}%` }} />
              </span>
            </div>
          )}
          {b.burned && u === "points" ? (
            <div>
              <strong>
                {doneIssues}
                <small> / {b.issues}</small>
              </strong>
              <small>issues done{addedIssues ? ` · ${addedIssues} added` : ""}</small>
            </div>
          ) : (
            <div>
              <strong>
                {fmt(b.remaining)}
                <small> / {fmt(b.scope)}</small>
              </strong>
              <small>
                left{noun}
                {added}
              </small>
            </div>
          )}
          {!b.burned && (
            <div>
              <strong>{fmt(b.done)}</strong>
              <small>done</small>
            </div>
          )}
          <div>
            <span class={`pill ${behind ? "amber" : "green"}`}>{behind ? `${fmt(b.gap)} behind` : b.gap < 0 ? `${fmt(-b.gap)} ahead` : "On track"}</span>
            <small>vs the ideal line</small>
          </div>
          <div>
            <strong>{b.workDaysLeft}</strong>
            <small>work {b.workDaysLeft === 1 ? "day" : "days"} left</small>
          </div>
        </div>
      </div>

    </div>
  );
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function Chart({ points, fmt, note }: { points: BurnPoint[]; fmt: (n: number) => string; note?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...points.map((p) => Math.max(p.ideal, p.remaining ?? 0)));
  const tk = ticks(max);
  const top = tk[tk.length - 1];
  const w = Math.max(width, 200);
  const iw = w - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (points.length > 1 ? (i / (points.length - 1)) * iw : iw / 2);
  const y = (v: number) => PAD.t + ih - (v / top) * ih;
  const done = points.map((p, i) => ({ p, i })).filter((d) => d.p.remaining !== null);
  const line = done.map(({ p, i }, k) => `${k ? "L" : "M"}${x(i)},${y(p.remaining!)}`).join("");
  const area = done.length ? `${line}L${x(done[done.length - 1].i)},${y(0)}L${x(0)},${y(0)}Z` : "";
  const ideal = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.ideal)}`).join("");
  const today = points.findIndex((p) => p.isToday);
  const lastDone = done.length ? done[done.length - 1].i : 0;
  // Day labels: today, the last day and the start always; the rest only where they don't collide.
  const shown = new Set<number>();
  for (const i of [today, points.length - 1, 0, ...points.map((_, k) => k)]) {
    if (i < 0 || shown.has(i)) continue;
    if ([...shown].every((j) => Math.abs(x(i) - x(j)) >= 42)) shown.add(i);
  }

  useEffect(() => setHover(null), [points.length]);

  const onMove = (e: PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left - PAD.l) / iw) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  const hp = hover !== null ? points[hover] : null;
  // Keep the tooltip off the line: above the hovered point when it sits low, below it otherwise.
  const anchorY = hp ? y(hp.remaining ?? hp.ideal) : 0;
  const tipAbove = anchorY > PAD.t + ih * 0.45;

  return (
    <div class="burn-chart" ref={ref}>
      <div class="burn-legend">
        <span>
          <i class="lk act" /> Remaining
        </span>
        <span>
          <i class="lk ideal" /> Ideal
        </span>
        {note && <span class="note">{note}</span>}
      </div>
      {width > 0 && (
        <svg
          width={w}
          height={H}
          role="img"
          aria-label={`Burndown: ${fmt(done.length ? done[done.length - 1].p.remaining! : 0)} left, ideal ${fmt(points[lastDone].ideal)}`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {tk.map((t) => (
            <g key={t}>
              <line class="grid" x1={PAD.l} x2={w - PAD.r} y1={y(t)} y2={y(t)} />
              <text class="ax" x={PAD.l - 8} y={y(t) + 4} text-anchor="end">
                {t}
              </text>
            </g>
          ))}
          {today > 0 && <rect class="future" x={x(today)} y={PAD.t} width={Math.max(0, w - PAD.r - x(today))} height={ih} />}
          <path class="ideal" d={ideal} />
          {area && <path class="area" d={area} />}
          {line && <path class="act" d={line} />}
          {today > 0 && (
            <g>
              <line class="today" x1={x(today)} x2={x(today)} y1={PAD.t - 4} y2={PAD.t + ih} />
            </g>
          )}
          {hover !== null && <line class="cross" x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} />}
          {done.map(({ p, i }) => (
            <circle key={p.date + i} class={`dot ${i === today ? "now" : ""} ${hover === i ? "hov" : ""}`} cx={x(i)} cy={y(p.remaining!)} r={i === today || hover === i ? 5 : 4} />
          ))}
          {points.map((p, i) =>
            shown.has(i) ? (
              <text key={p.date + i} class={`ax x ${i === today ? "on" : ""}`} x={x(i)} y={H - 8} text-anchor={i === 0 ? "start" : "middle"}>
                {i === 0 ? "Start" : i === today ? "Today" : p.label.slice(4)}
              </text>
            ) : null,
          )}
        </svg>
      )}
      {hp && hover !== null && (
        <div
          class={`burn-tip ${x(hover) > w * 0.6 ? "left" : ""} ${tipAbove ? "above" : ""}`}
          style={{ left: `${x(hover)}px`, top: `${(tipAbove ? anchorY - 10 : anchorY + 10) + 22}px` }}
        >
          <b>{hover === 0 ? "Sprint start" : hp.label}</b>
          <span>
            <i class="lk act" /> Remaining <em>{hp.remaining === null ? "—" : fmt(hp.remaining)}</em>
          </span>
          <span>
            <i class="lk ideal" /> Ideal <em>{fmt(hp.ideal)}</em>
          </span>
          {hp.done.length > 0 && <Keys label="Done" list={hp.done} />}
          {hp.added.length > 0 && <Keys label="Added" list={hp.added} />}
        </div>
      )}
    </div>
  );
}

function Keys({ label, list }: { label: string; list: BurnPoint["done"] }) {
  return (
    <span class="keys">
      {label}{" "}
      {list.slice(0, 4).map((i) => (
        <code key={i.key}>{i.key}</code>
      ))}
      {list.length > 4 && <small>+{list.length - 4}</small>}
    </span>
  );
}

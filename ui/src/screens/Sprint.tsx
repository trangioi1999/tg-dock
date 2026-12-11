// Sprint: FTE and the hours I logged per day of the active sprint, with each day's tasks and why
// they count (or not) toward FTE.

import { asUiError } from "../api";
import type { SprintDay } from "../bindings/SprintDay";
import type { SprintReport } from "../bindings/SprintReport";
import { EmptyBox, SourceView, goSettings, openExternal, usePersistentState } from "../components/common";
import { Page } from "../components/layout";
import { formatFte, formatHours, formatNumber, shortDate, weekdayShort } from "../lib/format";
import { LOW_FTE, barTone, countedOf, dayNumber, defaultDay, lowestFteDay, tableDays, taskReason, workDays } from "../lib/sprint";
import { only } from "../lib/access";
import { board, refresh, setup, toast } from "../store";

const fteText = formatFte;
const dayLabel = (d: SprintDay) => `${weekdayShort(d.weekday)} ${shortDate(d.date)}`;
const lowColor = (d: SprintDay) => (d.fte !== null && d.fte < LOW_FTE && !d.isToday ? "#c27803" : undefined);

function reload() {
  refresh(["sprint"]).catch((e) => toast(asUiError(e).message, "error"));
}

export function Sprint() {
  const b = board.value;
  const report = b?.sprint.data ?? undefined;
  const t = report?.totals;
  const n = report ? dayNumber(report) : 0;
  const sub = report
    ? `${shortDate(report.sprint.startDate)} – ${shortDate(report.sprint.endDate)} · day ${n} of ${t!.totalWorkDays}${report.sprint.goal ? ` · Goal: ${report.sprint.goal}` : ""}`
    : only(setup.value) === "jira"
      ? "Your logged hours in the running sprint"
      : "Your FTE and logged hours in the running sprint";
  return (
    <Page
      title={report?.sprint.name ?? "Sprint"}
      sub={sub}
      right={
        report && (
          <div style={{ width: "260px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px", color: "var(--muted)" }}>
              <span>Sprint progress</span>
              <span>{t!.remainingWorkDays} days left</span>
            </div>
            <div class="meter" role="meter" aria-label="Sprint progress" aria-valuemin={0} aria-valuemax={t!.totalWorkDays} aria-valuenow={n}>
              <i style={{ width: `${t!.totalWorkDays ? (n / t!.totalWorkDays) * 100 : 0}%` }} />
            </div>
          </div>
        )
      }
    >
      <SourceView state={b?.sprint} title="sprint data" tokenTab="jira" onRetry={reload}>
        {(data: SprintReport | null) =>
          data ? (
            <SprintBody report={data} />
          ) : (
            <div class="card">
              <EmptyBox title="This board has no running sprint">
                <button class="btn ghost sm" onClick={() => goSettings("sprint")}>
                  Change the board in Settings
                </button>
              </EmptyBox>
            </div>
          )
        }
      </SourceView>
    </Page>
  );
}

function SprintBody({ report }: { report: SprintReport }) {
  const { totals, hoursPerDay } = report;
  const [picked, setPicked] = usePersistentState<string | null>(`sprint.${report.sprint.id}.day`, null);
  const selected = report.days.find((d) => d.date === picked) ?? report.days.find((d) => d.date === defaultDay(report));
  const today = report.days.find((d) => d.isToday && d.isWorkDay);
  const low = lowestFteDay(report);
  const expected = totals.expectedHoursToDate + (today ? hoursPerDay : 0);
  const missing = Math.max(0, expected - totals.loggedHours);
  const days = workDays(report);
  const max = Math.max(hoursPerDay * 1.25, ...days.map((d) => d.hours));
  const cols = { gridTemplateColumns: `repeat(${Math.max(days.length, 1)}, minmax(0, 1fr))` };
  // FTE needs GitLab pushes: with Jira only (BA/BU) the screen is about hours.
  const fte = only(setup.value) !== "jira";

  return (
    <>
      {fte && !report.fteAvailable && (
        <div class="state-box" role="note" style={{ marginBottom: "16px", flexDirection: "row", alignItems: "center", background: "var(--amber-soft)" }}>
          <span style={{ flex: 1 }}>{report.fteNote ?? "FTE needs your GitLab pushes, which are missing."}</span>
          <button class="btn ghost sm" onClick={() => goSettings("gitlab")}>
            Open settings
          </button>
        </div>
      )}
      {!fte && (
        <div class="tiles four enter" style={{ marginTop: 0 }}>
          <div class="tile">
            <span>Hours logged</span>
            <strong>
              {formatHours(totals.loggedHours)} <small style={{ fontSize: "14px" }}>/ {formatHours(expected)}</small>
            </strong>
            <small>{missing > 0 ? `${formatHours(missing)} short of the ${formatHours(hoursPerDay)}/day standard` : `On the ${formatHours(hoursPerDay)}/day standard`}</small>
          </div>
          <div class="tile">
            <span>Logged today</span>
            <strong>
              {formatHours(totals.todayHours)} <small style={{ fontSize: "14px" }}>/ {formatHours(hoursPerDay)}</small>
            </strong>
            <small>{today ? `${today.tasks.length} ${today.tasks.length === 1 ? "task" : "tasks"}` : "Not a working day"}</small>
          </div>
          <div class="tile">
            <span>Working days left</span>
            <strong>{totals.remainingWorkDays}</strong>
            <small>of {totals.totalWorkDays} in this sprint</small>
          </div>
          <div class="tile">
            <span>Short days</span>
            <strong style={{ color: totals.shortDays ? "#c27803" : undefined }}>{totals.shortDays}</strong>
            <small>{totals.shortDays ? `${formatHours(totals.shortHours)} below the standard` : "Every past day is full"}</small>
          </div>
        </div>
      )}
      {fte && (
        <div class="tiles four enter" style={{ marginTop: 0 }}>
          <div class="tile" title={report.fteFormula}>
            <span>Sprint FTE (to yesterday)</span>
            <strong>{fteText(totals.fteToDate)}</strong>
            <small>{totals.pastWorkDays}-day average</small>
          </div>
          <div class="tile">
            <span>FTE today (so far)</span>
            <strong>{fteText(totals.fteToday)}</strong>
            <small>{today ? `${countedOf(today)} of ${today.tasks.length} tasks met` : "Not a working day"}</small>
          </div>
          <div class="tile">
            <span>Hours logged</span>
            <strong>
              {formatHours(totals.loggedHours)} <small style={{ fontSize: "14px" }}>/ {formatHours(expected)}</small>
            </strong>
            <small>{missing > 0 ? `${formatHours(missing)} short of the ${formatHours(hoursPerDay)}/day standard` : `On the ${formatHours(hoursPerDay)}/day standard`}</small>
          </div>
          <div class="tile">
            <span>Lowest FTE day</span>
            <strong style={{ color: low && low.fte !== null && low.fte < LOW_FTE ? "#c27803" : undefined }}>{low ? fteText(low.fte) : "—"}</strong>
            <small>{low ? `${dayLabel(low)} · ${low.tasks.length - countedOf(low)} ${low.tasks.length - countedOf(low) === 1 ? "task" : "tasks"} not met` : "No past days yet"}</small>
          </div>
        </div>
      )}

      <div class="card enter">
        <div class="card-h">
          <h2>Hours logged per day</h2>
          <div class="legend" style={{ marginLeft: "16px" }}>
            <span>
              <i style={{ background: "var(--blue)" }} />
              full day
            </span>
            {fte && (
              <span>
                <i style={{ background: "#dc6803" }} />
                FTE below {formatNumber(LOW_FTE)}
              </span>
            )}
            <span>
              <i style={{ background: "#84adff" }} />
              today
            </span>
          </div>
          <span class="time" style={{ marginLeft: "auto" }}>
            Click a bar to see that day
          </span>
        </div>
        <div class="chart" role="group" aria-label="Hours logged per day" style={cols}>
          <span class="line" style={{ bottom: `calc(${hoursPerDay / max} * 216px)` }} aria-hidden="true" />
          {days.map((d) => {
            const tone = barTone(d);
            return (
              <button
                key={d.date}
                class={`col-bar ${selected?.date === d.date ? "sel" : ""}`}
                style={{ border: 0, background: selected?.date === d.date ? undefined : "transparent", font: "inherit" }}
                aria-pressed={selected?.date === d.date}
                aria-label={`${dayLabel(d)}: ${d.isFuture ? "not yet" : `${formatHours(d.hours)}${fte ? `, FTE ${fteText(d.fte)}` : ""}`}`}
                disabled={d.isFuture}
                onClick={() => setPicked(d.date)}
              >
                {!d.isFuture && <b>{formatHours(d.hours)}</b>}
                <i class={tone === "ok" ? "" : tone} style={{ height: d.isFuture ? "12px" : `${Math.max(2, (d.hours / max) * 100)}%` }} />
              </button>
            );
          })}
        </div>
        <div class="xlab" style={cols}>
          {days.map((d) => (
            <span key={d.date}>
              {dayLabel(d)}
              {fte && !d.isFuture && <b style={{ color: lowColor(d) }}>{fteText(d.fte)}</b>}
            </span>
          ))}
        </div>
      </div>

      <div class="grid-mid" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gridTemplateRows: "auto" }}>
        <div class="card enter" style={{ gridColumn: "auto", gridRow: "auto" }}>
          <div class="card-h">
            <h2>By day</h2>
          </div>
          <table class="t">
            <thead>
              <tr>
                <th>Day</th>
                <th class="r">Logged</th>
                <th class="r">Tasks logged</th>
                {fte && <th class="r">Met</th>}
                {fte && <th class="r">FTE</th>}
              </tr>
            </thead>
            <tbody>
              {tableDays(report).map((d) => (
                <tr key={d.date} style={{ cursor: "pointer", background: selected?.date === d.date ? "var(--blue-soft)" : undefined }} onClick={() => setPicked(d.date)}>
                  <td>
                    {dayLabel(d)}
                    {d.isToday && <span class="pill blue" style={{ height: "20px", marginLeft: "6px" }}>so far</span>}
                    {!d.isWorkDay && <span class="pill grey" style={{ height: "20px", marginLeft: "6px" }}>day off</span>}
                  </td>
                  <td class="r">{formatHours(d.hours)}</td>
                  <td class="r">{d.tasks.length}</td>
                  {fte && <td class="r">{countedOf(d)}</td>}
                  {fte && (
                    <td class="r">
                      <b style={{ color: lowColor(d) }}>{fteText(d.fte)}</b>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {selected && <DayDetail day={selected} report={report} fte={fte} />}
      </div>
    </>
  );
}

function DayDetail({ day, report, fte }: { day: SprintDay; report: SprintReport; fte: boolean }) {
  const counted = countedOf(day);
  return (
    <div class="card enter" style={{ gridColumn: "auto", gridRow: "auto" }}>
      <div class="card-h">
        <h2>
          {dayLabel(day)}
          {fte ? ` · FTE ${fteText(day.fte)}` : ` · ${formatHours(day.hours)}`}
          {day.isToday ? " (so far)" : ""}
        </h2>
        <span class="time" style={{ marginLeft: "auto" }}>
          {fte ? `${counted} of ${day.tasks.length} tasks met` : `${day.tasks.length} ${day.tasks.length === 1 ? "task" : "tasks"}`}
        </span>
      </div>
      {day.tasks.length === 0 ? (
        <p class="muted">No hours logged this day{fte && report.fteAvailable && day.isWorkDay ? ", so FTE is 0" : ""}</p>
      ) : (
        day.tasks.map((t) => (
          <button
            key={t.issueKey}
            class="reason"
            style={{ background: !fte ? "var(--blue-soft)" : t.counted ? "var(--green-soft)" : "var(--amber-soft)", border: 0, width: "100%", textAlign: "left", font: "inherit", color: "inherit", cursor: "pointer" }}
            title={`Open ${t.issueKey} in Jira`}
            onClick={() => openExternal(t.url)}
          >
            {!fte ? null : t.counted ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#12b76a" stroke-width="2.4" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#c27803" stroke-width="2.2" aria-hidden="true">
                <path d="M12 8v5M12 17h.01M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
              </svg>
            )}
            <div>
              <b>
                <span class="code" style={{ color: "inherit" }}>
                  {t.issueKey}
                </span>{" "}
                {t.issueTitle} · {formatHours(t.hours)}
              </b>
              {fte && (
                <>
                  <br />
                  <small style={{ color: t.counted ? "#05603a" : "#93370d" }}>{taskReason(t)}</small>
                </>
              )}
            </div>
          </button>
        ))
      )}
    </div>
  );
}

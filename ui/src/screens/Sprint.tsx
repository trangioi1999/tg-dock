// "Sprint": FTE and the hours I logged per day of the active sprint, with each day's tasks and why
// they count (or not) toward FTE.

import { asUiError } from "../api";
import type { SprintDay } from "../bindings/SprintDay";
import type { SprintReport } from "../bindings/SprintReport";
import { EmptyBox, IconButton, SourceView, goSettings, openExternal, usePersistentState } from "../components/common";
import { Icon } from "../components/icons";
import { Header, SyncPill } from "../components/layout";
import { formatFte, formatHours, formatNumber, shortDate, weekdayShort } from "../lib/format";
import { LOW_FTE, barTone, countedOf, dayNumber, defaultDay, lowestFteDay, tableDays, taskReason, workDays } from "../lib/sprint";
import { board, refresh, toast } from "../store";

const fteText = formatFte;
const dayLabel = (d: SprintDay) => `${weekdayShort(d.weekday)} ${shortDate(d.date)}`;

function reload() {
  refresh(["sprint"]).catch((e) => toast(asUiError(e).message, "error"));
}

export function Sprint() {
  const b = board.value;
  const report = b?.sprint.data ?? undefined;
  const subtitle = report
    ? `${shortDate(report.sprint.startDate)} – ${shortDate(report.sprint.endDate)} · ngày ${dayNumber(report)} / ${report.totals.totalWorkDays} · board ${report.sprint.boardId}`
    : "FTE và giờ log của bạn trong sprint đang chạy";
  return (
    <>
      <Header title={report?.sprint.name ?? "Sprint"} subtitle={subtitle} right={<SyncPill sources={["sprint"]} onRefresh={reload} />} />
      <div class="content">
        <SourceView state={b?.sprint} title="dữ liệu sprint" tokenTab="jira" onRetry={reload}>
          {(data: SprintReport | null) =>
            data ? (
              <SprintBody report={data} />
            ) : (
              <EmptyBox title="Board này hiện không có sprint nào đang chạy.">
                <button class="btn secondary" onClick={() => goSettings("sprint")}>
                  Đổi board trong Cài đặt
                </button>
              </EmptyBox>
            )
          }
        </SourceView>
      </div>
    </>
  );
}

function SprintBody({ report }: { report: SprintReport }) {
  const { totals, hoursPerDay } = report;
  const [picked, setPicked] = usePersistentState<string | null>(`sprint.${report.sprint.id}.day`, null);
  const selected = report.days.find((d) => d.date === picked) ?? report.days.find((d) => d.date === defaultDay(report));
  const n = dayNumber(report);
  const today = report.days.find((d) => d.isToday && d.isWorkDay);
  const low = lowestFteDay(report);
  const expected = totals.expectedHoursToDate + (today ? hoursPerDay : 0);
  const missing = Math.max(0, expected - totals.loggedHours);

  return (
    <div class="page stack-16">
      <div class="stack-8">
        <div class="row small">
          <span class="grow">
            Ngày làm việc thứ {n} / {totals.totalWorkDays}
          </span>
          <span class="muted">còn {totals.remainingWorkDays} ngày làm việc</span>
        </div>
        <div class="bar thick" role="meter" aria-label="Tiến độ sprint" aria-valuemin={0} aria-valuemax={totals.totalWorkDays} aria-valuenow={n}>
          <span style={{ width: `${totals.totalWorkDays ? (n / totals.totalWorkDays) * 100 : 0}%` }} />
        </div>
        {report.sprint.goal && <p class="small muted">Mục tiêu: {report.sprint.goal}</p>}
      </div>

      {!report.fteAvailable && (
        <div class="banner" role="note">
          <Icon name="warning" size={15} class="warn-fg" />
          <span class="grow">{report.fteNote ?? "Chưa tính được FTE vì thiếu dữ liệu push GitLab."}</span>
          <button class="btn secondary small" onClick={() => goSettings("gitlab")}>
            Mở Cài đặt
          </button>
        </div>
      )}

      <div class="stat-grid four">
        <Stat label="FTE sprint (tới hôm qua)" value={fteText(totals.fteToDate)} sub={`trung bình ${totals.pastWorkDays} ngày`} />
        <Stat label="FTE hôm nay (tạm tính)" value={fteText(totals.fteToday)} sub={today ? `${countedOf(today)} / ${today.tasks.length} task đạt` : "Hôm nay không phải ngày làm việc"} />
        <Stat
          label="Giờ đã log"
          value={
            <>
              {formatHours(totals.loggedHours)} <span class="stat-of">/ {formatHours(expected)}</span>
            </>
          }
          sub={missing > 0 ? `thiếu ${formatHours(missing)} so với chuẩn ${formatHours(hoursPerDay)}/ngày` : `đủ chuẩn ${formatHours(hoursPerDay)}/ngày`}
        />
        <Stat
          label="Ngày FTE thấp nhất"
          value={low ? fteText(low.fte) : "—"}
          tone={low && low.fte !== null && low.fte < LOW_FTE ? "warn" : undefined}
          sub={low ? `${dayLabel(low)} · ${low.tasks.length - countedOf(low)} task chưa đạt` : "Chưa có ngày nào qua"}
        />
      </div>

      <section class="card card-pad stack-12" aria-labelledby="chart-h">
        <div class="row wrap">
          <h3 id="chart-h" class="card-title">
            Giờ log theo ngày
          </h3>
          <span class="legend small">
            <span class="sw ok" /> đủ / gần đủ
            <span class="sw low" /> FTE dưới {formatNumber(LOW_FTE)}
            <span class="sw today" /> hôm nay
            <span class="sw-line" /> {formatHours(hoursPerDay)} chuẩn
          </span>
          <span class="grow" />
          <span class="small muted">Bấm một cột để xem chi tiết ngày</span>
        </div>
        <HoursChart report={report} selected={selected?.date} onSelect={setPicked} />
      </section>

      <div class="sprint-cols">
        <section class="card card-pad" aria-labelledby="days-h">
          <h3 id="days-h" class="card-title">
            Theo ngày
          </h3>
          <table class="table">
            <thead>
              <tr>
                <th>Ngày</th>
                <th class="right">Giờ log</th>
                <th class="right">Task có log</th>
                <th class="right">Đạt</th>
                <th class="right">FTE</th>
              </tr>
            </thead>
            <tbody>
              {tableDays(report).map((d) => (
                <tr key={d.date} class={selected?.date === d.date ? "on" : ""} onClick={() => setPicked(d.date)}>
                  <td>
                    <button class="link-plain" aria-pressed={selected?.date === d.date} onClick={() => setPicked(d.date)}>
                      {dayLabel(d)}
                    </button>
                    {d.isToday && <span class="pill accent tiny-pill">tạm tính</span>}
                    {!d.isWorkDay && <span class="pill tiny-pill">ngày nghỉ</span>}
                  </td>
                  <td class="right">{formatHours(d.hours)}</td>
                  <td class="right">{d.tasks.length}</td>
                  <td class="right">{countedOf(d)}</td>
                  <td class={`right strong ${d.fte !== null && d.fte < LOW_FTE && !d.isToday ? "warn-fg" : ""}`}>{fteText(d.fte)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        {selected && <DayDetail day={selected} report={report} />}
      </div>
    </div>
  );
}

function Stat(props: { label: string; value: preact.ComponentChildren; sub: string; tone?: "warn" }) {
  return (
    <div class="card stat">
      <div class="stat-label">{props.label}</div>
      <div class={`stat-value big ${props.tone === "warn" ? "warn-fg" : ""}`}>{props.value}</div>
      <div class="small muted">{props.sub}</div>
    </div>
  );
}

function HoursChart({ report, selected, onSelect }: { report: SprintReport; selected?: string; onSelect: (date: string) => void }) {
  const days = workDays(report);
  const height = 220;
  const max = Math.max(report.hoursPerDay * 1.4, ...days.map((d) => d.hours));
  const y = (v: number) => Math.round((Math.min(v, max) / max) * height);
  return (
    <div class="chart" role="group" aria-label="Giờ log theo ngày">
      <div class="chart-plot" style={{ height: `${height}px` }}>
        <div class="chart-target" style={{ bottom: `${y(report.hoursPerDay)}px` }} aria-hidden="true" />
        {days.map((d) => {
          const tone = barTone(d);
          const h = d.isFuture ? 0 : y(d.hours);
          const on = selected === d.date;
          return (
            <button
              key={d.date}
              class={`chart-col ${on ? "on" : ""}`}
              aria-pressed={on}
              aria-label={`${dayLabel(d)}: ${d.isFuture ? "chưa tới" : `${formatHours(d.hours)}, FTE ${fteText(d.fte)}`}`}
              onClick={() => onSelect(d.date)}
              disabled={d.isFuture}
            >
              {!d.isFuture && d.hours > 0 && (
                <span class="chart-cap" style={{ bottom: `${h + 6}px` }}>
                  {formatHours(d.hours)}
                </span>
              )}
              <span class={`chart-bar ${tone}`} style={{ height: `${d.isFuture ? 3 : Math.max(h, 3)}px` }} />
            </button>
          );
        })}
      </div>
      <div class="chart-x">
        {days.map((d) => (
          <div key={d.date} class={`chart-xl ${selected === d.date ? "on" : ""}`}>
            <div class={selected === d.date ? "strong" : "muted"}>{dayLabel(d)}</div>
            <div class={`strong ${d.fte !== null && d.fte < LOW_FTE && !d.isToday ? "warn-fg" : ""}`}>{d.isFuture ? <span class="muted">·</span> : fteText(d.fte)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function DayDetail({ day, report }: { day: SprintDay; report: SprintReport }) {
  const counted = countedOf(day);
  return (
    <section class="card card-pad stack-12" aria-labelledby="day-h">
      <div class="row">
        <h3 id="day-h" class="card-title grow">
          {dayLabel(day)} · FTE {fteText(day.fte)}
          {day.isToday ? " (tạm tính)" : ""}
        </h3>
        <span class="small muted">
          {counted} / {day.tasks.length} task đạt
        </span>
      </div>
      {day.tasks.length === 0 ? (
        <p class="muted small">Không log giờ ngày này{report.fteAvailable && day.isWorkDay ? " → FTE = 0" : ""}.</p>
      ) : (
        day.tasks.map((t) => (
          <div key={t.issueKey} class={`reason ${t.counted ? "ok" : "warn"}`}>
            <Icon name={t.counted ? "check" : "warning"} size={16} class={t.counted ? "ok-fg" : "warn-fg"} />
            <div class="grow min0">
              <div>
                <strong class="mono">{t.issueKey}</strong> {t.issueTitle} · {formatHours(t.hours)}
              </div>
              <div class="small">{taskReason(t)}</div>
            </div>
            <IconButton icon="external" label={`Mở ${t.issueKey} trên Jira`} onClick={() => openExternal(t.url)} />
          </div>
        ))
      )}
      <p class="small muted">{report.fteFormula}</p>
    </section>
  );
}

// Deploy components made from local repos: one row per project with a name and a tag prefix read
// from the project's tags on GitLab. Used by the setup guide and Settings → Deploy.

import { useEffect, useMemo, useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { DeployComponentConfig } from "../bindings/DeployComponentConfig";
import type { TagGuess } from "../bindings/TagGuess";
import { componentRows, defaultComponentPicks, rowKey, type RepoComponentRow } from "../lib/setup";

/** "Select all · Clear · 3 of 40 selected", and a filter once the list is long. */
export function PickTools(props: { total: number; picked: number; onAll: () => void; onNone: () => void; filter?: string; onFilter?: (v: string) => void; children?: preact.ComponentChildren }) {
  return (
    <div class="pick-tools">
      <button class="link-btn accent" disabled={props.total === 0 || props.picked === props.total} onClick={props.onAll}>
        Select all
      </button>
      <button class="link-btn" disabled={props.picked === 0} onClick={props.onNone}>
        Clear
      </button>
      <span class="time">
        {props.picked} of {props.total} selected
      </span>
      <span class="grow" />
      {props.children}
      {props.onFilter && props.total > 8 && (
        <input class="input sm" aria-label="Filter" placeholder="Filter…" value={props.filter ?? ""} onInput={(e) => props.onFilter!(e.currentTarget.value)} />
      )}
    </div>
  );
}

export interface RepoComponentsState {
  rows: RepoComponentRow[];
  /** Row keys (project and prefix). */
  picked: Set<string>;
  setPicked: (s: Set<string>) => void;
  edit: (key: string, patch: Partial<DeployComponentConfig>) => void;
  loading: boolean;
  error: string | null;
  detect: () => void;
  /** Picked new components, with the user's edits. */
  chosen: DeployComponentConfig[];
  /** Row keys whose name, or project and prefix, clash with another component; saving is blocked while there are any. */
  clashes: Set<string>;
}

/** Rows for `projects`; tags are read from GitLab when `canDetect` (a token is set). */
export function useRepoComponents(projects: string[], existing: DeployComponentConfig[], canDetect: boolean): RepoComponentsState {
  const [guesses, setGuesses] = useState<TagGuess[] | null>(null);
  const [loading, setLoading] = useState(canDetect && projects.length > 0);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, Partial<DeployComponentConfig>>>({});
  // null: the user has not changed the ticks, so they follow the tags.
  const [userPicks, setUserPicks] = useState<Set<string> | null>(null);
  const key = projects.join("\n");

  const detect = async () => {
    if (!projects.length) return;
    setLoading(true);
    setError(null);
    try {
      setGuesses(await api.deployDetectPrefixes(projects));
    } catch (e) {
      setError(asUiError(e).message);
      setGuesses(null);
    }
    setLoading(false);
  };
  useEffect(() => {
    setUserPicks(null);
    if (canDetect) void detect();
  }, [key, canDetect]);

  const base = useMemo(() => componentRows(projects, existing, guesses), [key, existing, guesses]);
  const rows = base.map((r) => (r.existing ? r : { ...r, component: { ...r.component, ...edits[r.key] } }));
  const defaults = guesses ? defaultComponentPicks(base) : loading ? new Set<string>() : new Set(base.filter((r) => !r.existing).map((r) => r.key));
  const picked = userPicks ?? defaults;

  const chosenRows = rows.filter((r) => !r.existing && picked.has(r.key)).map((r) => ({ key: r.key, c: { ...r.component, name: r.component.name.trim(), tagPrefix: r.component.tagPrefix.trim() } }));
  const chosen = chosenRows.map((r) => r.c);
  const names = [...existing.map((c) => c.name), ...chosen.map((c) => c.name)];
  // One repo can hold several components, but not two with the same tag prefix: they would read and create the same tags.
  const tagKeys = [...existing.map((c) => rowKey(c.project, c.tagPrefix)), ...chosen.map((c) => rowKey(c.project, c.tagPrefix))];
  const clashes = new Set(
    chosenRows
      .filter(({ c }) => !c.name || names.indexOf(c.name) !== names.lastIndexOf(c.name) || tagKeys.indexOf(rowKey(c.project, c.tagPrefix)) !== tagKeys.lastIndexOf(rowKey(c.project, c.tagPrefix)))
      .map((r) => r.key),
  );

  return {
    rows,
    picked,
    setPicked: setUserPicks,
    edit: (key, patch) => setEdits({ ...edits, [key]: { ...edits[key], ...patch } }),
    loading,
    error,
    detect: () => void detect(),
    chosen,
    clashes,
  };
}

export function RepoComponentTable({ s }: { s: RepoComponentsState }) {
  const [filter, setFilter] = useState("");
  const addable = s.rows.filter((r) => !r.existing);
  const shown = s.rows.filter((r) => `${r.component.project} ${r.component.name} ${r.component.tagPrefix}`.toLowerCase().includes(filter.toLowerCase()));
  const toggle = (key: string, on: boolean) => {
    const n = new Set(s.picked);
    on ? n.add(key) : n.delete(key);
    s.setPicked(n);
  };
  return (
    <div class="rc">
      <PickTools
        total={addable.length}
        picked={s.picked.size}
        onAll={() => s.setPicked(new Set(addable.map((r) => r.key)))}
        onNone={() => s.setPicked(new Set())}
        filter={filter}
        onFilter={setFilter}
      >
        <button class="btn ghost sm" disabled={s.loading} onClick={s.detect}>
          {s.loading ? "Reading tags…" : "Read tags again"}
        </button>
      </PickTools>
      {s.error && <p style={{ color: "#b42318", margin: 0, fontSize: "13px" }}>Couldn't read tags: {s.error}. Prefixes below are guesses from the project names.</p>}
      <div class="rc-scroll">
        <table class="t batch-t">
          <colgroup>
            <col style={{ width: "36px" }} />
            <col style={{ width: "44%" }} />
            <col style={{ width: "24%" }} />
            <col style={{ width: "26%" }} />
          </colgroup>
          <thead>
            <tr>
              <th />
              <th>GitLab project</th>
              <th>Name</th>
              <th>Tag prefix</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ key, component: c, guess, found, existing }) => {
              const clash = s.clashes.has(key);
              const label = c.tagPrefix ? `${c.name} (${c.tagPrefix})` : c.project;
              return (
                <tr key={key} class={existing ? "taken" : undefined}>
                  <td>
                    <input type="checkbox" aria-label={`Add ${label}`} disabled={existing} checked={existing || s.picked.has(key)} onChange={(e) => toggle(key, e.currentTarget.checked)} />
                  </td>
                  <td>
                    <span class="code">{c.project}</span>
                    <small class="rc-note">
                      {existing
                        ? found
                          ? `Already a component · latest ${found.latest}`
                          : "Already a component"
                        : guess?.error
                          ? guess.error
                          : found
                            ? `Latest ${found.latest}${found.count > 1 ? ` · ${found.count} tags` : ""}`
                            : guess
                              ? "No version tags yet"
                              : s.loading
                                ? "Reading tags…"
                                : ""}
                    </small>
                  </td>
                  <td>
                    <input
                      class="input"
                      aria-label={`Name for ${label}`}
                      disabled={existing}
                      value={c.name}
                      style={clash ? { borderColor: "var(--red)" } : undefined}
                      title={clash ? "Name or tag prefix already used" : undefined}
                      onInput={(e) => s.edit(key, { name: e.currentTarget.value })}
                    />
                  </td>
                  <td>
                    <input
                      class="input"
                      aria-label={`Tag prefix for ${label}`}
                      disabled={existing}
                      placeholder="none: 1.2.3"
                      style={{ fontFamily: "var(--mono)", fontSize: "13px", ...(clash ? { borderColor: "var(--red)" } : {}) }}
                      value={c.tagPrefix}
                      onInput={(e) => s.edit(key, { tagPrefix: e.currentTarget.value.trim() })}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {s.clashes.size > 0 && <p style={{ color: "#b42318", margin: 0, fontSize: "13px" }}>Rows marked in red have an empty or used name, or a tag prefix another component of that repo already has.</p>}
      <small class="time" style={{ whiteSpace: "normal" }}>
        A repo whose tags use several prefixes (host-v1.2.0, editor-v0.5.3…) gives one row per prefix, each its own component. Leave the prefix empty when tags are just numbers, like 1.4.0.
      </small>
    </div>
  );
}

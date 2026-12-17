"use client";

import { useState } from "react";
import {
  COLUMNS,
  DEFAULT_SORT,
  EMPTY_FILTERS,
  NO_PACKAGE,
  activeFilterCount,
  nextSort,
  packageOptions,
  viewPeople,
  type PeopleFilters,
  type PersonRow,
  type SortKey,
  type SortState,
} from "@/lib/people-table";

/**
 * PEOPLE table (block 979,231, pac's ask): newest purchase first by default,
 * every header sorts (click again to flip), a filter for every column, all
 * on the client. The rules live in src/lib/people-table.ts (tested); this
 * file only draws them. Styles are kit.css `kitx-people-*` classes.
 *
 * The member filter is the page's own search box (kept where it was), so
 * it arrives as a prop; Clear filters empties it too.
 */
export default function PeopleTable<T extends PersonRow>({
  people,
  member,
  onMemberChange,
  openRow,
  onRowClick,
}: {
  people: T[];
  member: string;
  onMemberChange: (q: string) => void;
  openRow: string | null;
  onRowClick: (p: T) => void;
}) {
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [rest, setRest] = useState<Omit<PeopleFilters, "member">>(EMPTY_FILTERS);
  // wide screens start with the filters showing; a phone starts folded.
  // The table only mounts after the client fetch, so window is always there.
  const [open, setOpen] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches);

  const filters: PeopleFilters = { ...rest, member };
  const shown = viewPeople(people, filters, sort);
  const pkgs = packageOptions(people);
  const on = activeFilterCount(filters);
  const set = <K extends keyof PeopleFilters>(k: K, v: PeopleFilters[K]) => setRest((r) => ({ ...r, [k]: v }));
  const clear = () => {
    setRest(EMPTY_FILTERS);
    onMemberChange("");
  };

  const ariaSort = (key: SortKey) =>
    sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none";
  const arrow = (key: SortKey) =>
    sort.key === key ? (sort.dir === "asc" ? "kitx-people-arrow kitx-people-arrow-asc" : "kitx-people-arrow kitx-people-arrow-desc") : "kitx-people-arrow kitx-people-arrow-off";

  return (
    <>
      <details className="kitx-people-filters" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
        <summary className="kitx-people-summary">
          Filters{on > 0 ? ` · ${on} on` : ""}
        </summary>
        <div className="kitx-people-grid">
          <label className="kitx-people-f">
            <span>door</span>
            <select value={rest.door} onChange={(e) => set("door", e.target.value as PeopleFilters["door"])} className="console-field kitx-people-field">
              <option value="all">all doors</option>
              <option value="email">email</option>
              <option value="key">key</option>
            </select>
          </label>
          <label className="kitx-people-f">
            <span>packages held</span>
            <select value={rest.pkg} onChange={(e) => set("pkg", e.target.value)} className="console-field kitx-people-field">
              <option value="">any</option>
              <option value={NO_PACKAGE}>none</option>
              {pkgs.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
          <div className="kitx-people-f">
            <span id="people-f-sessions">sessions</span>
            <div className="kitx-people-pair">
              <select aria-labelledby="people-f-sessions" value={rest.sessions} onChange={(e) => set("sessions", e.target.value as PeopleFilters["sessions"])} className="console-field kitx-people-field">
                <option value="any">any</option>
                <option value="has">has some</option>
                <option value="none">none</option>
              </select>
              <input type="number" min={0} inputMode="numeric" aria-label="at least this many sessions" placeholder="at least…"
                value={rest.sessionsMin} onChange={(e) => set("sessionsMin", e.target.value)} className="console-field kitx-people-field kitx-people-num" />
            </div>
          </div>
          <div className="kitx-people-f kitx-people-wide">
            <span id="people-f-purchase">last purchase</span>
            <div className="kitx-people-pair">
              <select aria-labelledby="people-f-purchase" value={rest.purchase} onChange={(e) => set("purchase", e.target.value as PeopleFilters["purchase"])} className="console-field kitx-people-field">
                <option value="any">any time</option>
                <option value="never">never bought</option>
              </select>
              <input type="date" aria-label="last purchase from" value={rest.from} disabled={rest.purchase === "never"}
                onChange={(e) => set("from", e.target.value)} className="console-field kitx-people-field" />
              <span className="kitx-people-to">to</span>
              <input type="date" aria-label="last purchase to" value={rest.to} disabled={rest.purchase === "never"}
                onChange={(e) => set("to", e.target.value)} className="console-field kitx-people-field" />
            </div>
          </div>
          <label className="kitx-people-f">
            <span>last sign-in</span>
            <select disabled className="console-field kitx-people-field" aria-describedby="people-f-nodata">
              <option>no data yet</option>
            </select>
          </label>
          <label className="kitx-people-f">
            <span>class progress</span>
            <select disabled className="console-field kitx-people-field" aria-describedby="people-f-nodata">
              <option>no data yet</option>
            </select>
          </label>
          <p id="people-f-nodata" className="kit-note kitx-people-wide">
            Last sign-in and class progress are not tracked yet, so there is nothing to filter on.
            The member filter is the search box above.
          </p>
        </div>
      </details>

      <div className="kitx-people-count" aria-live="polite">
        <span>
          {shown.length} of {people.length} shown
        </span>
        {on > 0 && (
          <button type="button" onClick={clear} className="kit-btn kit-btn-second kit-btn-sm">
            Clear filters
          </button>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] kitx-people-table">
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c.key} aria-sort={ariaSort(c.key)} scope="col">
                  <button type="button" onClick={() => setSort(nextSort(sort, c.key))}
                    className={sort.key === c.key ? "kitx-people-sort kitx-people-sort-on" : "kitx-people-sort"}
                    title={`sort by ${c.label}`}>
                    {c.label}
                    <span aria-hidden="true" className={arrow(c.key)} />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={`${p.member}-${p.kind}`} onClick={() => onRowClick(p)}
                className={openRow === p.member ? "kitx-people-row kitx-people-row-open" : "kitx-people-row"}>
                <td className="kitx-people-name">{p.member}</td>
                <td>{p.kind}</td>
                <td>{p.packages.length ? p.packages.join(", ") : "none"}</td>
                <td>{p.sessions || "none"}</td>
                <td>{p.lastOrderMs ? new Date(p.lastOrderMs).toLocaleDateString() : "none"}</td>
                <td className="kitx-people-quiet">none</td>
                <td className="kitx-people-quiet">none</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={7} className="kitx-people-quiet kitx-people-empty">
                  Nobody matches these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

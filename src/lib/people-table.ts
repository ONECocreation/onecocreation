/**
 * The People room's table logic (block 979,231, pac's ask): sort by any
 * column, filter by every column, all on the client. Pure functions only,
 * so the rules are tested without a browser (tests/people-table.test.ts).
 *
 * Default view: newest LAST PURCHASE first, people with no purchase last.
 * A missing value (no purchase, no sign-in, no class progress) always sorts
 * to the bottom, whichever way the arrow points, so flipping the arrow
 * shows the oldest buyers first, not a wall of "none".
 */

export interface PersonRow {
  member: string;
  kind: "email" | "key";
  packages: string[];
  sessions: number;
  lastOrderMs: number | null;
  /** not tracked yet (no sign-in rail): always null today */
  lastSignInMs?: number | null;
  /** not tracked yet (class rooms not built): always null today */
  classProgress?: number | null;
}

export type SortKey =
  | "member"
  | "door"
  | "packages"
  | "sessions"
  | "lastPurchase"
  | "lastSignIn"
  | "classProgress";

export type SortDir = "asc" | "desc";

export interface SortState {
  key: SortKey;
  dir: SortDir;
}

export const DEFAULT_SORT: SortState = { key: "lastPurchase", dir: "desc" };

export const COLUMNS: { key: SortKey; label: string; firstDir: SortDir }[] = [
  { key: "member", label: "member", firstDir: "asc" },
  { key: "door", label: "door", firstDir: "asc" },
  { key: "packages", label: "packages held", firstDir: "desc" },
  { key: "sessions", label: "sessions", firstDir: "desc" },
  { key: "lastPurchase", label: "last purchase", firstDir: "desc" },
  { key: "lastSignIn", label: "last sign-in", firstDir: "desc" },
  { key: "classProgress", label: "class progress", firstDir: "desc" },
];

/** Click a header: the same column flips; a new column starts at its natural
 *  first direction (names A to Z, numbers and dates biggest/newest first). */
export function nextSort(current: SortState, key: SortKey): SortState {
  if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  const col = COLUMNS.find((c) => c.key === key);
  return { key, dir: col?.firstDir ?? "asc" };
}

type Val = string | number | null;

function valueOf(p: PersonRow, key: SortKey): Val {
  switch (key) {
    case "member":
      return p.member.toLowerCase();
    case "door":
      return p.kind;
    case "packages":
      return p.packages.length;
    case "sessions":
      return p.sessions;
    case "lastPurchase":
      return p.lastOrderMs ?? null;
    case "lastSignIn":
      return p.lastSignInMs ?? null;
    case "classProgress":
      return p.classProgress ?? null;
  }
}

function cmp(a: Val, b: Val): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/** A new sorted array (the input is never touched). Ties fall back to the
 *  member name A to Z, so the order never shuffles between renders. */
export function sortPeople<T extends PersonRow>(rows: readonly T[], sort: SortState): T[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((x, y) => {
    const a = valueOf(x, sort.key);
    const b = valueOf(y, sort.key);
    if (a === null && b !== null) return 1;
    if (b === null && a !== null) return -1;
    if (a !== null && b !== null) {
      let c = cmp(a, b);
      // same number of packages: break the tie on the names themselves
      if (c === 0 && sort.key === "packages") c = cmp(x.packages.join(", ").toLowerCase(), y.packages.join(", ").toLowerCase());
      if (c !== 0) return c * sign;
    }
    const byName = x.member.toLowerCase().localeCompare(y.member.toLowerCase());
    return byName !== 0 ? byName : x.kind.localeCompare(y.kind);
  });
}

/* ── filters ─────────────────────────────────────────────────────── */

export const NO_PACKAGE = "__none__";

export interface PeopleFilters {
  /** member contains (case-insensitive); the page's search box */
  member: string;
  door: "all" | "email" | "key";
  /** "" = any; NO_PACKAGE = holds none; otherwise a package title */
  pkg: string;
  sessions: "any" | "has" | "none";
  /** "" = no minimum; otherwise at least this many sessions */
  sessionsMin: string;
  purchase: "any" | "never";
  /** YYYY-MM-DD, local day, inclusive */
  from: string;
  to: string;
}

export const EMPTY_FILTERS: PeopleFilters = {
  member: "",
  door: "all",
  pkg: "",
  sessions: "any",
  sessionsMin: "",
  purchase: "any",
  from: "",
  to: "",
};

/** "2026-12-07" → that local day's first (or last) millisecond; bad input → null */
export function dayBound(ymd: string, end: boolean): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const d = end
    ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999)
    : new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function minSessions(raw: string): number | null {
  if (raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Every filter must hold (AND). An empty filter lets everyone through. */
export function matchesFilters(p: PersonRow, f: PeopleFilters): boolean {
  const q = f.member.trim().toLowerCase();
  if (q && !p.member.toLowerCase().includes(q)) return false;

  if (f.door !== "all" && p.kind !== f.door) return false;

  if (f.pkg === NO_PACKAGE) {
    if (p.packages.length > 0) return false;
  } else if (f.pkg && !p.packages.includes(f.pkg)) return false;

  if (f.sessions === "has" && p.sessions <= 0) return false;
  if (f.sessions === "none" && p.sessions > 0) return false;
  const min = minSessions(f.sessionsMin);
  if (min !== null && p.sessions < min) return false;

  if (f.purchase === "never") {
    if (p.lastOrderMs) return false;
  } else {
    const from = dayBound(f.from, false);
    const to = dayBound(f.to, true);
    if (from !== null || to !== null) {
      if (!p.lastOrderMs) return false;
      if (from !== null && p.lastOrderMs < from) return false;
      if (to !== null && p.lastOrderMs > to) return false;
    }
  }
  return true;
}

export function filterPeople<T extends PersonRow>(rows: readonly T[], f: PeopleFilters): T[] {
  return rows.filter((p) => matchesFilters(p, f));
}

/** How many filters are switched on (the member search box counts as one). */
export function activeFilterCount(f: PeopleFilters): number {
  let n = 0;
  if (f.member.trim()) n += 1;
  if (f.door !== "all") n += 1;
  if (f.pkg) n += 1;
  if (f.sessions !== "any") n += 1;
  if (minSessions(f.sessionsMin) !== null) n += 1;
  if (f.purchase === "never") n += 1;
  else if (dayBound(f.from, false) !== null || dayBound(f.to, true) !== null) n += 1;
  return n;
}

/** The package titles present in the list, A to Z, for the packages select. */
export function packageOptions(rows: readonly PersonRow[]): string[] {
  const all = new Set<string>();
  for (const p of rows) for (const t of p.packages) all.add(t);
  return [...all].sort((a, b) => a.localeCompare(b));
}

/** Filter, then sort: what the table shows. */
export function viewPeople<T extends PersonRow>(rows: readonly T[], f: PeopleFilters, sort: SortState): T[] {
  return sortPeople(filterPeople(rows, f), sort);
}

import { describe, it, expect } from "vitest";
import {
  COLUMNS,
  DEFAULT_SORT,
  EMPTY_FILTERS,
  NO_PACKAGE,
  activeFilterCount,
  dayBound,
  filterPeople,
  nextSort,
  packageOptions,
  sortPeople,
  viewPeople,
  type PeopleFilters,
  type PersonRow,
  type SortKey,
} from "@/lib/people-table";

/* block 979,231: the People room sorts and filters on the client. Fake people only. */

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

const PEOPLE: PersonRow[] = [
  { member: "cy.moon@example.com", kind: "email", packages: [], sessions: 0, lastOrderMs: null },
  { member: "ana.rivers@example.com", kind: "email", packages: ["Evening Star"], sessions: 2, lastOrderMs: at(2026, 11, 2) },
  { member: "starseed@nostr", kind: "key", packages: ["Observer", "Evening Star"], sessions: 0, lastOrderMs: at(2026, 12, 5) },
  { member: "Bo.Lark@example.com", kind: "email", packages: ["Observer"], sessions: 5, lastOrderMs: at(2026, 12, 1) },
  { member: "dina.fern@example.com", kind: "email", packages: [], sessions: 1, lastOrderMs: at(2026, 10, 20) },
  { member: "eli@nostr", kind: "key", packages: [], sessions: 0, lastOrderMs: null },
];

const names = (rows: PersonRow[]) => rows.map((p) => p.member);
const f = (over: Partial<PeopleFilters>): PeopleFilters => ({ ...EMPTY_FILTERS, ...over });

describe("sort", () => {
  it("defaults to last purchase, newest first, never-bought last", () => {
    expect(DEFAULT_SORT).toEqual({ key: "lastPurchase", dir: "desc" });
    expect(names(sortPeople(PEOPLE, DEFAULT_SORT))).toEqual([
      "starseed@nostr",
      "Bo.Lark@example.com",
      "ana.rivers@example.com",
      "dina.fern@example.com",
      "cy.moon@example.com",
      "eli@nostr",
    ]);
  });

  it("oldest purchase first when flipped, and never-bought still last", () => {
    expect(names(sortPeople(PEOPLE, { key: "lastPurchase", dir: "asc" }))).toEqual([
      "dina.fern@example.com",
      "ana.rivers@example.com",
      "Bo.Lark@example.com",
      "starseed@nostr",
      "cy.moon@example.com",
      "eli@nostr",
    ]);
  });

  it("member sorts A to Z ignoring capitals, and back", () => {
    const asc = names(sortPeople(PEOPLE, { key: "member", dir: "asc" }));
    expect(asc).toEqual([
      "ana.rivers@example.com",
      "Bo.Lark@example.com",
      "cy.moon@example.com",
      "dina.fern@example.com",
      "eli@nostr",
      "starseed@nostr",
    ]);
    expect(names(sortPeople(PEOPLE, { key: "member", dir: "desc" }))).toEqual([...asc].reverse());
  });

  it("door groups email then key, names A to Z inside each", () => {
    expect(sortPeople(PEOPLE, { key: "door", dir: "asc" }).map((p) => p.kind)).toEqual(["email", "email", "email", "email", "key", "key"]);
    expect(names(sortPeople(PEOPLE, { key: "door", dir: "desc" })).slice(0, 2)).toEqual(["eli@nostr", "starseed@nostr"]);
  });

  it("packages sort by how many, ties by the names", () => {
    expect(names(sortPeople(PEOPLE, { key: "packages", dir: "desc" })).slice(0, 3)).toEqual([
      "starseed@nostr",
      "Bo.Lark@example.com", // "Observer" after "Evening Star", desc
      "ana.rivers@example.com",
    ]);
  });

  it("sessions sort by number", () => {
    expect(sortPeople(PEOPLE, { key: "sessions", dir: "desc" }).map((p) => p.sessions)).toEqual([5, 2, 1, 0, 0, 0]);
    expect(sortPeople(PEOPLE, { key: "sessions", dir: "asc" }).map((p) => p.sessions)).toEqual([0, 0, 0, 1, 2, 5]);
  });

  it.each(["lastSignIn", "classProgress"] as SortKey[])("%s has no data today: sorts without error, all equal, names A to Z", (key) => {
    for (const dir of ["asc", "desc"] as const) {
      expect(names(sortPeople(PEOPLE, { key, dir }))).toEqual(names(sortPeople(PEOPLE, { key: "member", dir: "asc" })));
    }
  });

  it("never touches the input array", () => {
    const copy = [...PEOPLE];
    sortPeople(PEOPLE, { key: "member", dir: "asc" });
    expect(PEOPLE).toEqual(copy);
  });

  it("header clicks: same column flips, a new column starts at its natural direction", () => {
    expect(nextSort(DEFAULT_SORT, "lastPurchase")).toEqual({ key: "lastPurchase", dir: "asc" });
    expect(nextSort({ key: "lastPurchase", dir: "asc" }, "lastPurchase")).toEqual({ key: "lastPurchase", dir: "desc" });
    expect(nextSort(DEFAULT_SORT, "member")).toEqual({ key: "member", dir: "asc" });
    expect(nextSort(DEFAULT_SORT, "sessions")).toEqual({ key: "sessions", dir: "desc" });
    expect(COLUMNS.map((c) => c.label)).toEqual(["member", "door", "packages held", "sessions", "last purchase", "last sign-in", "class progress"]);
  });
});

describe("filters", () => {
  it("no filter shows everyone", () => {
    expect(filterPeople(PEOPLE, EMPTY_FILTERS)).toHaveLength(PEOPLE.length);
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
  });

  it("member: contains, any capitals, spaces trimmed", () => {
    expect(names(filterPeople(PEOPLE, f({ member: "  LARK " })))).toEqual(["Bo.Lark@example.com"]);
    expect(names(filterPeople(PEOPLE, f({ member: "nostr" })))).toEqual(["starseed@nostr", "eli@nostr"]);
  });

  it("door: email, key, all", () => {
    expect(filterPeople(PEOPLE, f({ door: "key" })).every((p) => p.kind === "key")).toBe(true);
    expect(filterPeople(PEOPLE, f({ door: "email" }))).toHaveLength(4);
    expect(filterPeople(PEOPLE, f({ door: "all" }))).toHaveLength(6);
  });

  it("packages: one package, or none", () => {
    expect(names(filterPeople(PEOPLE, f({ pkg: "Observer" })))).toEqual(["starseed@nostr", "Bo.Lark@example.com"]);
    expect(names(filterPeople(PEOPLE, f({ pkg: NO_PACKAGE })))).toEqual(["cy.moon@example.com", "dina.fern@example.com", "eli@nostr"]);
    expect(packageOptions(PEOPLE)).toEqual(["Evening Star", "Observer"]);
  });

  it("sessions: has, none, at least N", () => {
    expect(filterPeople(PEOPLE, f({ sessions: "has" })).map((p) => p.sessions)).toEqual([2, 5, 1]);
    expect(filterPeople(PEOPLE, f({ sessions: "none" }))).toHaveLength(3);
    expect(names(filterPeople(PEOPLE, f({ sessionsMin: "2" })))).toEqual(["ana.rivers@example.com", "Bo.Lark@example.com"]);
    expect(filterPeople(PEOPLE, f({ sessionsMin: "abc" }))).toHaveLength(6); // not a number: ignored
  });

  it("last purchase: from/to are whole local days, inclusive", () => {
    expect(names(filterPeople(PEOPLE, f({ from: "2026-12-01" })))).toEqual(["starseed@nostr", "Bo.Lark@example.com"]);
    expect(names(filterPeople(PEOPLE, f({ to: "2026-11-02" })))).toEqual(["ana.rivers@example.com", "dina.fern@example.com"]);
    expect(names(filterPeople(PEOPLE, f({ from: "2026-11-01", to: "2026-12-01" })))).toEqual(["ana.rivers@example.com", "Bo.Lark@example.com"]);
    const span = dayBound("2026-12-01", true)! - dayBound("2026-12-01", false)!;
    expect(span).toBeGreaterThan(22 * 3600000);
    expect(span).toBeLessThan(26 * 3600000);
    expect(dayBound("not a date", false)).toBeNull();
  });

  it("last purchase: never shows only people with no purchase", () => {
    expect(names(filterPeople(PEOPLE, f({ purchase: "never" })))).toEqual(["cy.moon@example.com", "eli@nostr"]);
    expect(names(filterPeople(PEOPLE, f({ purchase: "never", from: "2026-01-01" })))).toEqual(["cy.moon@example.com", "eli@nostr"]);
  });

  it("filters combine (AND) and count themselves", () => {
    const both = f({ door: "email", sessions: "has", from: "2026-11-01" });
    expect(names(filterPeople(PEOPLE, both))).toEqual(["ana.rivers@example.com", "Bo.Lark@example.com"]);
    expect(activeFilterCount(both)).toBe(3);
    expect(activeFilterCount(f({ member: "a", pkg: NO_PACKAGE, sessionsMin: "1", purchase: "never" }))).toBe(4);
  });

  it("view = filter then sort", () => {
    expect(names(viewPeople(PEOPLE, f({ door: "email" }), DEFAULT_SORT))).toEqual([
      "Bo.Lark@example.com",
      "ana.rivers@example.com",
      "dina.fern@example.com",
      "cy.moon@example.com",
    ]);
  });
});

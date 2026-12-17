import { describe, it, expect } from "vitest";
import { promises as fs } from "fs";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReadingHeroCountdown, {
  type ReadingHeroCountdownProps,
} from "@/components/ReadingHeroCountdown";
import type { ReadingSchedule } from "@/lib/reading-schedule";

/**
 * TASK-391 (block 968,088) — the Saturday reading page. `/reading` itself
 * is an async server component reading `headers()` (the same "pins, model
 * not render" house idiom `tests/site-knows-who-is-signed-in.test.ts`
 * names explicitly: "an async server component never renders in the node
 * env") — the FOUR honest states this brief's Tests section asks for live
 * in `ReadingHeroCountdown`, a plain client component with no `headers()`
 * dependency, so THAT is what's actually rendered here, across every
 * state; the page's own wiring (session read, door derivation, CTA label,
 * the no-literal law) is pinned at the source.
 *
 * Fixtures reuse tests/reading-schedule.test.ts's own measured instants
 * (BASE/STARTS/ENDS, and the two DST fixtures) rather than re-deriving new
 * UTC numbers by hand.
 */

const read = (rel: string) => fs.readFile(path.join(process.cwd(), rel), "utf8");

const PAGE_PATH = "src/app/reading/page.tsx";
const ISLAND_PATH = "src/components/ReadingHeroCountdown.tsx";

const BASE: ReadingSchedule = { on: true, weekday: 3, time: "13:11", tz: "America/Denver", durationMin: 60 };
const STARTS = Date.parse("2026-09-23T19:11:00.000Z"); // Wednesday 1:11 PM Mountain Time — tests/reading-schedule.test.ts
const ENDS = Date.parse("2026-09-23T20:11:00.000Z");
const ONE_DAY_MS = 24 * 3600_000;

function props(overrides: Partial<ReadingHeroCountdownProps>): ReadingHeroCountdownProps {
  return { schedule: BASE, next: { startsAtMs: STARTS, endsAtMs: ENDS }, asOfMs: STARTS, variant: "hero", ...overrides };
}

function render(p: ReadingHeroCountdownProps): string {
  return renderToStaticMarkup(createElement(ReadingHeroCountdown, p));
}

describe("ReadingHeroCountdown — hero variant, one fixture per honest state", () => {
  it("off: 'Stay tuned, with love.' and nothing else — no button, no link, no stale date", () => {
    const html = render(props({ schedule: { ...BASE, on: false }, next: null, variant: "hero" }));
    expect(html).toContain("Stay tuned, with love.");
    expect(html).not.toContain("live online");
    expect(html).not.toContain("Starting soon.");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<button");
  });

  it("window: 'Starting soon.' alone (decision B) — no date line, no countdown", () => {
    const html = render(props({ asOfMs: STARTS + 30 * 60_000, variant: "hero" }));
    expect(html).toContain("Starting soon.");
    expect(html).not.toContain("live online");
    expect(html).not.toContain("Stay tuned");
    expect(html).not.toContain("Starts in");
  });

  it("upcoming: the computed date line — weekday, clock, the REAL zone abbreviation, 'live online'", () => {
    const html = render(props({ asOfMs: STARTS - 3 * ONE_DAY_MS, variant: "hero" }));
    expect(html).toContain("Wednesday");
    expect(html).toContain("1:11");
    expect(html).toContain("Mountain Time"); // computed, not the mock's illustrative generic "MT"
    expect(html).toContain("live online");
    expect(html).not.toContain("Starting soon.");
  });

  it("soon: the SAME date line as upcoming — decision B ties 'Starting soon' to window alone, never soon", () => {
    const html = render(props({ asOfMs: STARTS - 3600_000, variant: "hero" }));
    expect(html).toContain("Wednesday");
    expect(html).toContain("Mountain Time");
    expect(html).toContain("live online");
    expect(html).not.toContain("Starting soon.");
  });

  it("a Sunday schedule prints Sunday, never Wednesday — the weekday is derived, not hardcoded either way", () => {
    const schedule: ReadingSchedule = { ...BASE, weekday: 0 };
    const starts = Date.parse("2026-09-27T19:11:00.000Z"); // the following Sunday, same wall time/zone
    const html = render(props({ schedule, next: { startsAtMs: starts, endsAtMs: starts + 3600_000 }, asOfMs: starts - 3 * ONE_DAY_MS, variant: "hero" }));
    expect(html).toContain("Sunday");
    expect(html).not.toContain("Wednesday");
  });
});

describe("ReadingHeroCountdown — card variant, the 'Next reading.' body", () => {
  it("off: 'Stay tuned, with love.' alone — no 'Next reading.', no countdown", () => {
    const html = render(props({ schedule: { ...BASE, on: false }, next: null, variant: "card" }));
    expect(html).toContain("Stay tuned, with love.");
    expect(html).not.toContain("Next reading.");
    expect(html).not.toContain("Love:");
  });

  it("window: 'Starting soon.' alone", () => {
    const html = render(props({ asOfMs: STARTS + 30 * 60_000, variant: "card" }));
    expect(html).toContain("Starting soon.");
    expect(html).not.toContain("Next reading.");
  });

  it("upcoming: 'Next reading.' + the day + Love's time — the visitor's own time is ABSENT from the first paint (DETERMINISTIC HYDRATION), no countdown", () => {
    const html = render(props({ asOfMs: STARTS - 3 * ONE_DAY_MS, variant: "card" }));
    expect(html).toContain("Next reading.");
    expect(html).toContain("Wednesday, September 23");
    expect(html).toContain("Love: 1:11");
    expect(html).toContain("Mountain Time");
    expect(html).not.toContain("Your time");
    expect(html).not.toContain("Starts in");
  });

  it("soon: the same lines, PLUS the countdown's own initial rendered value — the target is present", () => {
    const html = render(props({ asOfMs: STARTS - 3600_000, variant: "card" }));
    expect(html).toContain("Next reading.");
    expect(html).toContain("Starts in");
    expect(html).toMatch(/Starts in[\s\S]{0,80}\d{1,4}:\d{2}(:\d{2})?/);
  });

  it("never a door or link of its own — the card's body is words and the countdown only, the page owns every CTA", () => {
    for (const p of [
      props({ schedule: { ...BASE, on: false }, next: null, variant: "card" }),
      props({ asOfMs: STARTS + 30 * 60_000, variant: "card" }),
      props({ asOfMs: STARTS - 3 * ONE_DAY_MS, variant: "card" }),
      props({ asOfMs: STARTS - 3600_000, variant: "card" }),
    ]) {
      const html = render(p);
      expect(html).not.toContain("<a ");
      expect(html).not.toContain("<button");
    }
  });
});

describe("ReadingHeroCountdown — the exact state boundaries (mirrors reading-notice.test.ts's own pins)", () => {
  it("24h before start (inclusive): soon — the card's countdown is present", () => {
    const html = render(props({ asOfMs: STARTS - ONE_DAY_MS, variant: "card" }));
    expect(html).toContain("Starts in");
  });

  it("one beat past 24h before start: upcoming — no countdown yet", () => {
    const html = render(props({ asOfMs: STARTS - ONE_DAY_MS - 1, variant: "card" }));
    expect(html).toContain("Next reading.");
    expect(html).not.toContain("Starts in");
  });

  it("the exact start instant: window, never soon — 'Starting soon.'", () => {
    const html = render(props({ asOfMs: STARTS, variant: "hero" }));
    expect(html).toContain("Starting soon.");
  });
});

describe("ReadingHeroCountdown — DST, the zone abbreviation is computed, never a fixed offset", () => {
  it("the spring gap (2026-03-08, Denver springs forward at 2am): the resolved instant reads Mountain Time, still pre-transition (measured in tests/reading-schedule.test.ts)", () => {
    const schedule: ReadingSchedule = { on: true, weekday: 0, time: "02:30", tz: "America/Denver", durationMin: 60 };
    const starts = Date.parse("2026-03-08T08:30:00.000Z");
    const html = render({ schedule, next: { startsAtMs: starts, endsAtMs: starts + 3600_000 }, asOfMs: starts - 3 * ONE_DAY_MS, variant: "hero" });
    expect(html).toContain("Sunday");
    expect(html).toContain("Mountain Time");
  });

  it("the autumn fold (2026-11-01, Denver falls back at 2am): the resolved (first) occurrence reads Mountain Time, the still-daylight instant (measured in tests/reading-schedule.test.ts)", () => {
    const schedule: ReadingSchedule = { on: true, weekday: 0, time: "01:30", tz: "America/Denver", durationMin: 60 };
    const starts = Date.parse("2026-11-01T07:30:00.000Z");
    const html = render({ schedule, next: { startsAtMs: starts, endsAtMs: starts + 3600_000 }, asOfMs: starts - 3 * ONE_DAY_MS, variant: "hero" });
    expect(html).toContain("Sunday");
    expect(html).toContain("Mountain Time");
  });
});

describe("the page itself — source pins (async server component, headers()-dependent; the house's own 'pins, model not render' idiom)", () => {
  it("reads the session the same way every public page with a signed-in variant does (member-auth over the raw cookie header, never cookies())", async () => {
    const src = await read(PAGE_PATH);
    expect(src).toContain('from "@/lib/member-auth"');
    expect(src).toContain("sessionsFromCookieHeader(");
    expect(src).toContain('(await headers()).get("cookie")');
    expect(src).not.toContain("import { cookies }");
  });

  it("is dynamic, not cached — force-dynamic, the rooms/[slug]/page.tsx precedent", async () => {
    const src = await read(PAGE_PATH);
    expect(src).toContain('export const dynamic = "force-dynamic"');
  });

  it("the schedule comes from getSiteConfig()'s own reading field, falling back to DEFAULT_READING_SCHEDULE — never a page-local default", async () => {
    const src = await read(PAGE_PATH);
    expect(src).toContain("await getSiteConfig()");
    expect(src).toContain("config.reading ?? DEFAULT_READING_SCHEDULE");
  });

  it("Stage 1 is phase-only SSR: the page mounts ReadingStageDeck (TASK-473) with the phase from getStage1State() — never a room path, never a client-only door", async () => {
    const src = await read(PAGE_PATH);
    expect(src).toContain('from "@/components/reading/ReadingStageDeck"');
    expect(src).toContain("const stage1State = await getStage1State();");
    expect(src).toContain("const stage1Phase = stage1State.phase;");
    expect(src).not.toContain("readingDoorHref");
    expect(src).not.toMatch(/href="\/rooms\//);
    expect(src).not.toContain("Enter the reading room");
    expect(src).not.toContain("Sign in to join");
  });

  it("the countdown rides INSIDE ReadingStage as server-composed nodes (K122 item 6a — the stage2Details idiom, the island owns the phase), and the page derives the FOLLOWING reading for the ended words (K122 item 7) — TASK-473: composed into the stage1 prop object ReadingStageDeck reads", async () => {
    const src = await read(PAGE_PATH);
    /* TASK-499 honest update: the nodes are now switch-selected
       (`countdown: housewarmingOn ? (`), so the bare `countdown: (`
       literal no longer exists; the conditional opener pins the same
       fact (a server-composed node, not a prop the island builds). */
    expect(src).toContain("countdown: housewarmingOn ? (");
    expect(src).toContain("countdownWhen: housewarmingOn ? (");
    expect(src).toContain("nextReading(schedule, next.endsAtMs)");
    expect(src).toContain("following,");
  });

  it("S8 (TASK-471, block 968,624): the hero countdown targets the Housewarming (HOUSEWARMING_TIME), never the raw schedule/next the Reading's own row (ReadingDayBody.tsx) and the ended words still use — TASK-499: while the switch is ON; off, both nodes ride the plain schedule/next", async () => {
    const src = await read(PAGE_PATH);
    expect(src).toContain('import { HOUSEWARMING_TIME, ENCORE_TIME, QA_TIME, sameDayAt, clockWords } from "@/lib/reading-day"');
    // ON branch: both countdown nodes read the housewarming-derived pair,
    // not the raw schedule/next
    expect(src).toContain("schedule={{ ...schedule, time: HOUSEWARMING_TIME }}");
    expect(src).toContain("next={housewarmingNext}");
    // housewarmingNext is derived with nextReading against the SAME override
    // shape, reusing the one pure walk — never a second date-math impl;
    // TASK-499: built only while the switch is on
    expect(src).toContain('nextReading({ ...schedule, time: HOUSEWARMING_TIME }, asOfMs)');
    expect(src).toContain("schedule.on && housewarmingOn ?");
    // OFF branch: both nodes take the plain schedule/next — the countdown
    // counts to the reading itself (the hero countdown never reads a
    // stale target in either state)
    expect(src).toContain("schedule={schedule}");
    expect(src).toContain("next={next}");
    // ReadingStage itself, and the ended-card's own "following" derivation,
    // still ride the real, unmodified schedule/next (Row 2's own time,
    // ReadingDayBody.tsx, is untouched by this — a different file, this
    // lane's own OWNS) — TASK-473: shorthand object properties now, not
    // bare JSX attributes
    expect(src).toContain("next,");
    expect(src).toContain("following,");
  });

  it("TASK-468 (block 968,561): the sign-up/sign-in box — ReadingSignInBox mounted exactly once, ReadingSignUp retired from this page — the letters, never a second door", async () => {
    const src = await read(PAGE_PATH);
    expect(src).toContain('from "@/components/rooms/ReadingSignInBox"');
    expect(src.match(/<ReadingSignInBox/g)?.length).toBe(1);
    expect(src).not.toContain("ReadingSignUp");
    expect(src).not.toMatch(/href="\/news"/);
  });

  it("K122 item 13 — the sign-up/sign-in box mounts in EVERY schedule state: never gated on schedule.on && next (TASK-468 carries the law forward, ungated by construction — no next/schedule prop at all), and the kicker falls back to 'Readings with Love · free'", async () => {
    const src = await read(PAGE_PATH);
    expect(src).not.toContain("schedule.on && next");
    expect(src).not.toMatch(/\{\s*next\s*&&[\s\S]{0,60}<ReadingSignInBox/);
    expect(src).toContain("Readings with Love · free");
  });

  it("no payment logic on this page; the ONE tier read (TASK-466, block 968,561) reuses stage2-access's own composition for the Playground lock, never a re-implementation or a literal tier", async () => {
    const src = await read(PAGE_PATH);
    expect(src).not.toMatch(/\bpayment\b/i);
    // the sanctioned derivation only — the exact functions
    // /api/stage2/route.ts's GET calls, and the one place the floor is
    // written (STAGE2_MIN_TIER) — never a page-local gate
    expect(src).toContain("tierForSubject(");
    expect(src).toContain("tierSatisfies(");
    expect(src).toContain("STAGE2_MIN_TIER");
    // the floor name comes from stage2-access.ts (TASK-465 pins that this
    // page never reads TIERS itself)
    expect(src).toContain("STAGE2_FLOOR_NAME");
    // never a literal tier letter as a comparison target or a hand-typed gate
    expect(src).not.toMatch(/tierSatisfies\([^)]*["'][ABC]["']/);
    expect(src).not.toMatch(/tier\s*===?\s*["'][ABC]["']/);
  });

  it("Love's video/graphic slots are honest absences — no <video>, no invented asset path, no placeholder box", async () => {
    const src = await read(PAGE_PATH);
    expect(src).not.toContain("<video");
    expect(src).not.toMatch(/public\/reading|\/reading\/(video|photo|graphic)/);
  });

  it("mounts the real SiteFooter, once — never a page-local footer", async () => {
    const src = await read(PAGE_PATH);
    expect(src).toContain('from "@/components/SiteFooter"');
    expect(src).toContain("<SiteFooter />");
    expect(src.match(/<SiteFooter/g)?.length).toBe(1);
  });

  it("the theme contract: house/kit classes and the seven RULED kitx- classes only, no inline style anywhere", async () => {
    const src = await read(PAGE_PATH);
    expect(src).not.toMatch(/style=\{\{/);
    for (const cls of ["kitx-balanced", "kitx-flow", "kitx-host", "kitx-section"]) {
      expect(src).toContain(cls);
    }
  });

  it("fix round (block 968,624): the default selection reads the REAL Q&A door (src/lib/qa-door.ts), never a hardcoded closed — the same phase/publishedAtMs shape stage1/stage2 already read, fails closed on a throw", async () => {
    const src = await read(PAGE_PATH);
    expect(src).toContain('import { getQaState, IDLE as QA_IDLE } from "@/lib/qa-door"');
    expect(src).toContain("await getQaState()");
    expect(src).toContain('open: qaState.phase === "published"');
    expect(src).toContain("openedAtMs: qaState.publishedAtMs");
    // fails CLOSED on a throw — never lets a broken vault read as open
    const qaBlock = src.slice(src.indexOf("let qaState = QA_IDLE;"), src.indexOf("const doors: PartDoorInfo[]"));
    expect(qaBlock).toContain("try {");
    expect(qaBlock).toContain("qaState = await getQaState();");
    expect(qaBlock).toContain("} catch {");
    expect(qaBlock).toContain("qaState = QA_IDLE;");
    // never the old hardcoded literal
    expect(src).not.toContain("open: false, openedAtMs: null }");
  });

  it("TASK-481 (block 968,624+): Part 1's own open truth is the Housewarming's own door now (src/lib/housewarming-door.ts) — never Stage 1's phase, the same fail-closed shape qaState keeps", async () => {
    const src = await read(PAGE_PATH);
    expect(src).toContain('import { getHousewarmingState, IDLE as HOUSEWARMING_IDLE } from "@/lib/housewarming-door"');
    expect(src).toContain("await getHousewarmingState()");
    expect(src).toContain('open: housewarmingState.phase === "published"');
    expect(src).toContain("openedAtMs: housewarmingState.publishedAtMs");
    // fails CLOSED on a throw — never lets a broken vault read as open
    const hwBlock = src.slice(src.indexOf("let housewarmingState = HOUSEWARMING_IDLE;"), src.indexOf("const doors: PartDoorInfo[]"));
    expect(hwBlock).toContain("try {");
    expect(hwBlock).toContain("housewarmingState = await getHousewarmingState();");
    expect(hwBlock).toContain("} catch {");
    expect(hwBlock).toContain("housewarmingState = HOUSEWARMING_IDLE;");
    // Part 2 (the Reading) keeps reading Stage 1's own phase, unchanged
    expect(src).toContain('{ part: 2, title: "The Reading", startsAtMs: next.startsAtMs, open: stage1Phase === "published", openedAtMs: stage1State.publishedAtMs }');
    // never the old sharing (Part 1 reusing stage1Phase/stage1State)
    expect(src).not.toContain('{ part: 1, title: "The Housewarming", startsAtMs: housewarmingStartsAtMs, open: stage1Phase === "published", openedAtMs: stage1State.publishedAtMs }');
    // ReadingStageDeck gets the new part1 prop, fed the same jitsiDomain/whenWords shape Part 3/4 already use
    expect(src).toContain("part1={{");
    expect(src).toContain("whenWords: housewarmingStartsAtMs !== null ? clockWords(housewarmingStartsAtMs, schedule.tz) : null,");
  });
});

describe("no literal weekday name and no \"1:11\" — the page AND its one helper island (the schedule computes it, never the source)", () => {
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  for (const file of [PAGE_PATH, ISLAND_PATH]) {
    it(`${file} carries no hard-coded weekday name, no "1:11", and never the mock's literal "Every week"`, async () => {
      const src = await read(file);
      for (const day of WEEKDAYS) {
        expect(src).not.toMatch(new RegExp(`["'\`]${day}\\b`));
      }
      expect(src).not.toContain("1:11");
      expect(src).not.toContain("Every week");
    });
  }
});

describe("the design-drift theme contract — kit.css carries exactly the RULED kitx- rules", () => {
  it("every kitx- class the page/island use is defined in kit.css, and no unruled kitx- class exists", async () => {
    const css = await read("src/app/kit.css");
    const defined = [...css.matchAll(/\.kitx-([a-z]+)/g)].map((m) => m[0]);
    const unique = [...new Set(defined)].sort();
    /* TASK-532 (block 969,334, the Admiral's round-2 NOD): the ruled
       replays look adds kitx-player, kitx-thumbs(-mini), kitx-thumb(-pic/
       -play/-title) and kitx-stage-play to kit.css - the NOD's own words:
       "the kitx- classes listed there go into kit.css, tokens only". The
       [a-z]+ capture reads -mini/-pic/-play/-title as their stems.
       TASK-543 (the Admiral: "the /replay viewer ... bigger") adds two more
       stems: kitx-theater (the section + its -card) and kitx-wide (the
       1600px wrap breakout) - kit.css, tokens only.
       T-604 (letters 553a) adds six more stems for the letter page: kitx-block,
       kitx-chip, kitx-frame, kitx-ground, kitx-letter (with its -head/-foot/
       -text/-cards variants) and kitx-pane - kit.css, tokens only.
       T-603 (K182, the Desk's A on card 971566) adds two more stems for the
       Q&A questions: kitx-form (the -col form column) and kitx-qa (the
       -rows/-answered/-panel/-quote/-count/-show/-toggle/-actions/-stage
       rules) - kit.css, tokens only.
       Block 979,231 (pac: sort and filter the People room) adds one stem,
       kitx-people (the /a/people table, its filters and sort arrows) -
       kit.css, tokens only.
       Love's marks (block 979,231; T-640 R1, ruled C at desk card 972830)
       add one stem: kitx-day (the -stack end cell of the reading day's Q&A
       row, Join/Unlock over Submit Q&A) - kit.css, layout only.
       The class archive (pac, 2026-12-08) adds three stems: kitx-class
       (the room's Coming up / Past classes / class page rules), kitx-classes
       (the room section) and kitx-desk (Love's Classes & replays card in
       /a/studio) - kit.css, tokens only.
       Love's letter tools (2026-12-10) add two stems: kitx-insert (the
       Insert picture / link / button panel and its bar) and kitx-chipcard
       (a picture or pink button shown as itself in the letter editor) -
       kit.css, tokens only. */
    expect(unique).toEqual(
      [
        ".kitx-actions",
        ".kitx-balanced",
        ".kitx-block",
        ".kitx-chip",
        ".kitx-chipcard",
        ".kitx-class",
        ".kitx-classes",
        ".kitx-day",
        ".kitx-desk",
        ".kitx-even",
        ".kitx-flow",
        ".kitx-form",
        ".kitx-frame",
        ".kitx-ground",
        ".kitx-group",
        ".kitx-host",
        ".kitx-insert",
        ".kitx-letter",
        ".kitx-mark",
        ".kitx-pane",
        ".kitx-people",
        ".kitx-photo",
        ".kitx-player",
        ".kitx-qa",
        ".kitx-row",
        ".kitx-theater",
        ".kitx-section",
        ".kitx-stage",
        ".kitx-thumb",
        ".kitx-thumbs",
        ".kitx-wide",
      ].sort(),
    );
  });
});

describe("the nav catalog — /reading is catalogued and known, ungated (decision D)", () => {
  it("PAGE_CATALOG carries /reading with no feature gate", async () => {
    const { PAGE_CATALOG } = await import("@/components/NavMenu");
    const entry = PAGE_CATALOG.find((p) => p.href === "/reading");
    expect(entry).toBeTruthy();
    expect(entry?.feature).toBeUndefined();
  });

  it("KNOWN_NAV_HREFS carries /reading — a saved nav row pointing at it survives sanitize", async () => {
    const { KNOWN_NAV_HREFS } = await import("@/lib/site-config");
    expect(KNOWN_NAV_HREFS).toContain("/reading");
  });

  it("catalog/allow-list consistency (replaces the dropped same-commit pin): every PAGE_CATALOG href is a member of KNOWN_NAV_HREFS — the two lists never drift apart", async () => {
    const { PAGE_CATALOG } = await import("@/components/NavMenu");
    const { KNOWN_NAV_HREFS } = await import("@/lib/site-config");
    for (const p of PAGE_CATALOG) {
      expect(KNOWN_NAV_HREFS).toContain(p.href);
    }
  });
});

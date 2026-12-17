import { caseFlag } from "./nav-case.ts";
import { promises as fs, readFileSync } from "fs";
import { ROOMS } from "./matrix-rooms.ts";
import { roomPath } from "./reading-room.ts";
import path from "path";
import { put, get } from "@vercel/blob";
import { TENANT } from "./tenant.ts";
import { SPACE_NAME, domainForSpace } from "./identity-config.ts";
import { YOUTUBE_ID_RE } from "./youtube-id.ts";
import type { AboutVideo } from "./about-content.ts";
import { validateReadingSchedule, type ReadingSchedule } from "./reading-schedule.ts";
import { validateReadingDatedEvents, type ReadingDatedEvent } from "./reading-schedule.ts";
import { isOpenNavHref } from "./nav-edit.ts";

/**
 * THE SWITCHES (TASK-129, cut 0018.06.16 a₿) — one site-config doc so Love
 * can run the streamlined site while the full one is being finished: every
 * unfinished feature hides behind a switch, and every payment rail flips on
 * or off from /a/site instead of a redeploy. Dual-driver exactly like
 * nodeconfig.ts: KV first when KV_REST_API_* is present (key tenant-
 * namespaced via tenant.ts, same bare Upstash-REST helper as brand-palette),
 * prod Vercel Blob `config/site.json` behind blobStoreEnabled()'s VERCEL
 * guard, and the zero-infrastructure dev file `data/site-config.json` last.
 *
 * A rail is LIVE only when its switch is ON **and** its env is configured —
 * the switch can hide a configured rail, never conjure an unconfigured one.
 * Unknown keys in a stored doc are sanitized out on read, so an old or
 * hand-edited file can never grow a door the house didn't build.
 *
 * Server-only. Public API: getSiteConfig() / saveSiteConfig(patch).
 * siteSwitchesSync() exists for payments.ts's liveAdapter, whose signature
 * the square-payments harness pins synchronous; see its note below.
 */

/**
 * THE NAV (TASK-137, cut 0018.06.17 a₿) — Love's own menu, no AI required.
 * `nav` is absent by default: absent means "build the menu from the
 * switches" (buildMenu's own default in NavMenu.tsx). Only once Love saves
 * an edited nav from the console does this field appear, and even then
 * sanitize() will hand back `undefined` rather than an empty/garbage doc —
 * a broken nav file can never blank the menu, it just falls back to the
 * switch-driven default. hrefs are checked against KNOWN_NAV_HREFS below
 * (the site's real routes) so a hand-edited doc can't point the menu
 * somewhere the house didn't build; the feature-gating itself (a page whose
 * switch is OFF never renders publicly even if nav lists it) lives in
 * NavMenu.tsx's buildMenu, which is the one place that already knows both
 * the switches and the catalog.
 */
export interface NavChild {
  id: string;
  label: string;
  href: string;
  /** true: the label shows exactly as typed; false: menu capitals; absent:
      the brand-spelling rule (src/lib/nav-case.ts) */
  keepCase?: boolean;
}
export interface NavItem {
  id: string;
  label: string;
  /** true: the label shows exactly as typed; false: menu capitals; absent:
      the brand-spelling rule (src/lib/nav-case.ts) */
  keepCase?: boolean;
  /** headers may omit href (pure grouping) or carry one (click-through) */
  href?: string;
  /** one level only — the editor never nests a child under a child */
  children?: NavChild[];
}
export interface NavConfig {
  items: NavItem[];
}

/**
 * THE ABOUT PLAYLIST (TASK-161, cut 0018.06.17 a₿ · block 966,080) — the
 * four videos on /about were hard-coded in about-content.ts (ABOUT_VIDEOS);
 * adding one meant a deploy. Now Love pastes YouTube links herself from the
 * "Videos on About" card on /a/site. `about` is absent by default: absent
 * means the seed list stands (the hand-built page reads
 * `config.about?.videos ?? ABOUT_VIDEOS`). A saved list — even an EMPTY
 * one — wins, and the page says its honest "No videos here yet" line
 * instead of pretending (derive-or-dash): unlike the nav, an empty
 * playlist is a legitimate state with an honest render, so sanitize keeps
 * it rather than handing back `undefined`.
 *
 * TASK-239 (0018.06.23 a₿ · block 966,895) — `featured` rides the same doc:
 * the one video that plays, muted, at the very top of /about (Love's Sep 8
 * ask). Absent = no top video at all — there is no seed fallback the way
 * `videos` has ABOUT_VIDEOS, so an absent/cleared `featured` renders
 * nothing (derive-or-dash, no placeholder box).
 */
export interface AboutConfig {
  videos: AboutVideo[];
  featured?: AboutVideo;
}

export interface SiteConfig {
  features: {
    community: boolean;
    classes: boolean;
    store: boolean;
    sessions: boolean;
    cuts: boolean;
    jars: boolean;
    news: boolean;
    /** TASK-187 (0018.06.18 a₿ · block 966,104): one switch for the whole
        Memberships surface — "I didn't see a way to turn on and off the
        memberships" (the Admiral). Default ON (memberships are Love's own
        offer, the streamlined site's centerpiece); OFF gates /memberships
        and /packages/* to the shared NotOpenYet panel, hides the header's
        Memberships door, the Store header's Memberships button, and the
        home hero's Packages doors. A single package's own on/off stays what
        it already is — that item's status in /a/store (Items); this switch
        is the whole surface, not any one package. */
    memberships: boolean;
    /** TASK-393 (block 968,132+ a₿): §8.7 — "hide large sums of money for
        now" (Love). Gates the "Large Sums of Money" affirmation off the
        home shelf (sections.tsx) and the packages add-ons strip
        (tiers-content.ts's consumer) until flipped true. Default OFF; both
        entries stay in their data/seed spots so ON brings them back in one
        line — no delete, no re-type. */
    largeSums: boolean;
    /** TASK-518 (block 969,339 · K131): the purchase letter to Love —
        one short letter to love@ (offerNotifyTo()) the moment any order
        settles: who bought, what, which tier or pass, the amount, a
        write-back door. Default ON (the Admiral asked for the letters to
        flow; bools() backfills absent keys from these defaults, so every
        stored doc is ON with zero migration); set from /a/site. OFF = no
        letter, ever — the order, the entitlements, the receipt, and
        every other letter are untouched. */
    purchaseLoveNotify: boolean;
    /** T-541a (block 969,6xx): real monthly memberships through the Square
        Subscriptions API. Default OFF; OFF = the member subscription routes
        answer 404 and the webhook ignores subscription events. */
    subscriptions: boolean;
  };
  payments: { btcpay: boolean; square: boolean; stripe: boolean };
  meeting: {
    /** static = "Zoom / any link" */
    rail: "jitsi" | "vdo" | "static";
    jitsiDomain: string;
    allowStaticLinks: boolean;
    /** TASK-137: VDO.Ninja room prefix — guests get ?room=<prefix>-<booking> */
    vdoRoomPrefix: string;
    /** TASK-243: the VDO rail's own host — a bare host, no scheme, no path
        (sanitised like jitsiDomain, but a scheme/path is refused outright,
        not stripped). Every studio/session link on the vdo rail opens HERE,
        not on the public vdo.ninja — Love's own fork at vdo.onecocreation.com
        by default; the field exists so the next artist's clone can point at
        their own studio too. */
    vdoHost: string;
    /** TASK-137: the standing meeting link for the static rail (Zoom, Webex,
        anything) — entered here by the operator, never in code */
    staticUrl: string;
  };
  /** TASK-137: the menu Love can shape. Absent = switch-driven default. */
  nav?: NavConfig;
  /** TASK-161: the About playlist Love pastes. Absent = the seed stands. */
  about?: AboutConfig;
  /** TASK-496 (block 969,088+): the Replays list - every recorded reading,
      pasted link by link on /a/site/replays, played on /replays. Shares
      AboutVideo's exact shape (the TASK-161 one-type rule) so the two
      lists can never drift. Unlike `about` there is NO seed: absent and a
      saved EMPTY list both mean the page's designed empty state. */
  replays?: AboutVideo[];
  /** TASK-381: the weekly reading's day/time/zone/length, set from
      /a/site/reading. Absent (never saved, or a malformed stored doc) =
      no default lives HERE — every reader applies reading-schedule.ts's
      own DEFAULT_READING_SCHEDULE (Wednesdays 1:11 PM Mountain, on) at
      read time instead. A validly-saved schedule with `on: false` is NOT
      collapsed to absent — "nothing published" is a real saved state,
      distinct from "never set," same as `about`'s empty-list-survives
      rule; only a genuinely malformed doc falls back (sanitizeReading
      below). */
  reading?: ReadingSchedule;
  /** TASK-499 (block 969,306+): the Housewarming-this-week switch, set
      from /a/site/reading. ABSENT MEANS ON — zero migration, every
      stored doc in production is already valid, and a never-touched
      switch is exactly today's behavior. Only an explicit saved `false`
      hides Part 1 (the Housewarming) on /reading and points the top
      countdown at the reading's own time; a malformed stored value
      drops back to absent (sanitizeHousewarming below), which reads ON
      — a broken doc must never hide a part that exists. */
  housewarming?: boolean;
  /** TASK-614: the Book Talk (Part 3) switch, set from /a/site/reading,
      the exact TASK-499 shape: ABSENT MEANS ON, only an explicit saved
      `false` hides Part 3 on /reading and the member calendar; a
      malformed stored value drops to absent (sanitizeSwitch), reading ON. */
  bookTalk?: boolean;
  /** TASK-614: the Q&A with Love (Part 4) switch, same rule as bookTalk. */
  qa?: boolean;
  /** TASK-616 (K176, Love's mail #86): the one-off dated events of the
      "Coming up" card on /reading, edited from /a/site/reading. Absent =
      none published; a saved EMPTY list is a real saved state
      (sanitizeReadingEvents keeps it); a malformed doc drops to absent.
      The weekly `reading` rule is untouched - this list rides beside it. */
  readingEvents?: ReadingDatedEvent[];
  /** T-638 (block 972,735): the replays catch-up letter's kill switch, set
      from /a/site/reading. ABSENT MEANS ON: the letter goes to the whole
      list on its own the day a replay is added (his A, block 972,725).
      Only an explicit saved `false` turns the automatic send off, and the
      tick then falls back to making a draft for Love. A malformed stored
      value drops to absent (sanitizeSwitch) and reads ON. */
  replaysAutoSend?: boolean;
  /** TASK-387 (block 968,088+): the per-room chat switch, set from
      /a/site/chat — Love's own studio ask, "hide the chat fully for some
      of the rooms. even during some sessions turn it on and off." Keyed
      by room SLUG (the same `id.slice(1, id.indexOf(":"))` derivation
      rooms/[slug]/page.tsx and matrix/rooms/route.ts already use).
      Absent slug (or an absent `rooms` map entirely) means chat ON
      (Named decision D) — today's behavior is the default; the operator
      card starts every room ON until Love hides one. UNLIKE nav/about/
      reading's whole-object replace, a save carries only the CHANGED
      slug(s) — saveSiteConfig below merges per-slug, so a stale operator
      tab can never clobber a room it never touched. The saved default IS
      the live session toggle (Named decision A, "name the poll; no new
      poll") — the room page's own 20s /api/live poll re-reads this same
      map (ClassroomView.tsx). */
  rooms?: Record<string, RoomChatConfig>;
}

/** TASK-387 / Heart Field phase 1: the per-room switches live in
    site-config-rooms.ts (client-safe — ClassroomView reads them too). */
export { memberShareDefault, memberShareFor, type RoomChatConfig } from "./site-config-rooms.ts";
import type { RoomChatConfig } from "./site-config-rooms.ts";

export type SiteConfigPatch = {
  features?: Partial<SiteConfig["features"]>;
  payments?: Partial<SiteConfig["payments"]>;
  meeting?: Partial<SiteConfig["meeting"]>;
  /** whole-document replace when present (a partial nav patch makes no
      sense — the editor always saves its full row set) */
  nav?: NavConfig;
  /** same whole-list replace as nav — the card always saves its full set */
  about?: AboutConfig;
  /** TASK-496: whole-list replace, same rule as about - the Replays card
      always saves its full set; omitted leaves her saved list untouched */
  replays?: AboutVideo[];
  /** whole-object replace when present, same shape as nav/about — the
      reading card always saves its complete schedule, never one field */
  reading?: ReadingSchedule;
  /** TASK-499: a bare boolean — the switch card always saves the whole
      value; omitted leaves her saved flip (or the absent-means-ON
      default) untouched */
  housewarming?: boolean;
  /** TASK-614: bare booleans like housewarming; omitted leaves the saved flip alone */
  bookTalk?: boolean;
  qa?: boolean;
  /** T-638: bare boolean like qa; omitted leaves the saved flip alone */
  replaysAutoSend?: boolean;
  /** TASK-616: whole-list replace, same rule as replays - the desk card
      always saves its full set; omitted leaves her saved list untouched */
  readingEvents?: ReadingDatedEvent[];
  /** TASK-387: PARTIAL keyed map, unlike reading/about/nav's whole-object
      rule above — a save carries only the changed slug(s)
      (`{ rooms: { "<slug>": { chat } } }`), and saveSiteConfig merges
      each named slug into the stored map, leaving every OTHER slug
      untouched. */
  rooms?: Record<string, RoomChatConfig>;
};

/** The site's real routes a nav item may point to (TASK-137) — kept in sync
    by hand with PAGE_CATALOG in NavMenu.tsx, which carries the plain names
    and feature-gating; this list is only the storage-layer allow-list so a
    hand-edited doc can never grow a door (or an external link) the house
    didn't build. */
export const KNOWN_NAV_HREFS: readonly string[] = [
  "/about", "/memberships", "/packages", "/store", "/store/meditations",
  "/store/memberships", "/book", "/services",
  "/classes", "/news", "/letters", "/meditation", "/support", "/contact", "/me", "/reading",
  /* TASK-496: the Replays page - a saved menu row pointing here must
     survive sanitize (the row also rides buildDefaultMenu's code-side
     Community subs, NavMenu.tsx). */
  "/replays",
  /* TASK-210 (0018.06.23 a₿): every room's Stage, DERIVED from the rooms
     registry — the nav's Heart Field row leads to the Commons now, and a
     saved menu row pointing at a room must survive sanitize (Love's call
     item 19 wants a reading-room door under Community next). A room that
     leaves the registry leaves this list with it: derive-or-dash. */
  ...ROOMS.map((r) => roomPath(r.id)),
];

/** Love's streamlined site (the Admiral, 0018.06.16 a₿): only the jars and
    the news stay up; bitcoin + card rails live, stripe still dark; meetings
    on the house jitsi, no "any link" door (Love has no Zoom). */
export function defaultSiteConfig(): SiteConfig {
  return {
    features: {
      community: false,
      classes: false,
      store: false,
      sessions: false,
      cuts: false,
      jars: true,
      news: true,
      memberships: true,
      largeSums: false,
      purchaseLoveNotify: true,
      subscriptions: false,
    },
    payments: { btcpay: true, square: true, stripe: false },
    meeting: {
      rail: "jitsi",
      jitsiDomain: `meet.${domainForSpace(SPACE_NAME)}`,
      allowStaticLinks: false,
      vdoRoomPrefix: SPACE_NAME,
      // TASK-243: this artist clone's own studio (ONECocreation/studio,
      // live at vdo.onecocreation.com) — same derivation as jitsiDomain
      // above, one word further, never the public vdo.ninja.
      vdoHost: `vdo.${domainForSpace(SPACE_NAME)}`,
      staticUrl: "",
    },
  };
}

const RAILS = ["jitsi", "vdo", "static"] as const;

/** TASK-243: a bare host only — no scheme, no path, no query, no
    whitespace. Unlike jitsiDomain (which only trims), a value that LOOKS
    like a scheme or a path is refused outright — falls back to the
    derived default — rather than silently mangled into a host that might
    not be what the operator meant. */
function sanitizeVdoHost(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const v = raw.trim();
  if (!v || /[:/\s?#]/.test(v)) return fallback;
  return v.slice(0, 100);
}

/** Stored doc → honest config: defaults underneath, known keys only, wrong
    types ignored. An unknown key simply never survives the read. */
function sanitize(raw: unknown): SiteConfig {
  const d = defaultSiteConfig();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const bools = <G extends Record<string, boolean>>(src: unknown, def: G): G => {
    const out = { ...def };
    if (src && typeof src === "object") {
      for (const k of Object.keys(def) as (keyof G)[]) {
        const v = (src as Record<string, unknown>)[k as string];
        if (typeof v === "boolean") out[k] = v as G[keyof G];
      }
    }
    return out;
  };
  const m = (o.meeting ?? {}) as Record<string, unknown>;
  const rail = (RAILS as readonly string[]).includes(m.rail as string)
    ? (m.rail as SiteConfig["meeting"]["rail"])
    : d.meeting.rail;
  return {
    features: bools(o.features, d.features),
    payments: bools(o.payments, d.payments),
    meeting: {
      rail,
      jitsiDomain:
        typeof m.jitsiDomain === "string" && m.jitsiDomain.trim()
          ? m.jitsiDomain.trim()
          : d.meeting.jitsiDomain,
      // the static rail IMPLIES the "any link" door is allowed — choosing it
      // in /a/site is the operator's own consent, no separate toggle needed
      allowStaticLinks:
        rail === "static"
          ? true
          : typeof m.allowStaticLinks === "boolean"
            ? m.allowStaticLinks
            : d.meeting.allowStaticLinks,
      vdoRoomPrefix:
        typeof m.vdoRoomPrefix === "string" && m.vdoRoomPrefix.trim()
          ? m.vdoRoomPrefix.trim().slice(0, 40)
          : d.meeting.vdoRoomPrefix,
      vdoHost: sanitizeVdoHost(m.vdoHost, d.meeting.vdoHost),
      staticUrl: typeof m.staticUrl === "string" ? m.staticUrl.trim().slice(0, 300) : d.meeting.staticUrl,
    },
    nav: sanitizeNav(o.nav),
    about: sanitizeAbout(o.about),
    replays: sanitizeReplays(o.replays),
    reading: sanitizeReading(o.reading),
    housewarming: sanitizeHousewarming(o.housewarming),
    bookTalk: sanitizeHousewarming(o.bookTalk),
    qa: sanitizeHousewarming(o.qa),
    readingEvents: sanitizeReadingEvents(o.readingEvents),
    replaysAutoSend: sanitizeHousewarming(o.replaysAutoSend),
    rooms: sanitizeRooms(o.rooms),
  };
}

/** The stored reading doc → a validated ReadingSchedule, or `undefined`
    when `reading` was never saved OR the stored value is malformed — same
    absent-means-undefined shape as sanitizeAbout (a missing/garbage doc
    falls back; every READER then applies reading-schedule.ts's own
    DEFAULT_READING_SCHEDULE). Reuses validateReadingSchedule itself rather
    than re-deriving the same checks — one definition of "valid," shared by
    this read-side backstop and the route's write-side refusal below. */
function sanitizeReading(raw: unknown): ReadingSchedule | undefined {
  const checked = validateReadingSchedule(raw);
  return checked.ok ? checked.value : undefined;
}

/** TASK-499: the stored housewarming switch → a real boolean, or
    `undefined` for anything else — absent and malformed BOTH read ON at
    every consumer (`config.housewarming !== false`), so a hand-edited or
    garbage doc can never silently hide Part 1. The read-side backstop;
    the route's write-side refusal lives in housewarmingPatchError
    (api/admin/site/route.ts). */
function sanitizeHousewarming(raw: unknown): boolean | undefined {
  return typeof raw === "boolean" ? raw : undefined;
}

/** TASK-616: the stored dated-events list → known-good rows, or
    `undefined` when `readingEvents` was never saved or is malformed - the
    sanitizeReplays rule exactly: a saved EMPTY list survives (the desk's
    "no one-off dates" is a real saved state), only a missing/malformed
    doc falls back to absent. The read-side backstop; the route's
    write-side refusal lives in readingEventsPatchError below. */
function sanitizeReadingEvents(raw: unknown): ReadingDatedEvent[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const checked = validateReadingDatedEvents(raw);
  return checked.ok ? checked.value : undefined;
}

/** TASK-616 - route-side patch validation for the dated-events list, the
    exact replaysPatchError shape: the /api/admin/site PUT refuses a
    malformed `readingEvents` patch IN WORDS instead of silently dropping
    rows on the sanitize round-trip. Returns the refusal reason, or null
    when the patch is clean. */
export function readingEventsPatchError(raw: unknown): string | null {
  const checked = validateReadingDatedEvents(raw);
  return checked.ok ? null : checked.reason;
}

/** One playlist entry → known-good, or dropped: the id must be the 11-char
    YouTube id (never a fabricated one), the title real words, the ratio one
    of the two the page can embed. */
function sanitizeAboutVideo(raw: unknown): AboutVideo | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !YOUTUBE_ID_RE.test(o.id)) return null;
  if (typeof o.title !== "string" || !o.title.trim()) return null;
  const ratio = o.ratio === "9/16" ? "9/16" : o.ratio === "16/9" ? "16/9" : null;
  if (!ratio) return null;
  return { id: o.id, title: o.title.trim().slice(0, 120), ratio };
}

/** The whole about doc → known-good rows, or `undefined` when `about` was
    never saved. An EMPTY list survives on purpose (the page's honest
    "No videos here yet" line — see the AboutConfig note above); only a
    missing/malformed doc falls back to the seed. */
function sanitizeAbout(raw: unknown): AboutConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.videos)) return undefined;
  const videos = o.videos
    .map(sanitizeAboutVideo)
    .filter((v): v is AboutVideo => v !== null)
    .slice(0, 24);
  // TASK-239: a malformed featured entry is dropped silently here (this is
  // the hand-edited-doc backstop, same as videos above) — the PUT route's
  // aboutPatchError below is what refuses a bad save IN WORDS. `null` and
  // `undefined` both mean "no featured video" (the Clear button sends the
  // key omitted; a hand-edited doc might write it explicitly as null).
  const featured =
    o.featured !== undefined && o.featured !== null ? (sanitizeAboutVideo(o.featured) ?? undefined) : undefined;
  return { videos, featured };
}

/** TASK-496: the replays list → known-good rows (the SAME per-row drop
    rule sanitizeAbout uses - sanitizeAboutVideo is the shared row check,
    reused, never forked), or `undefined` when `replays` was never saved.
    An EMPTY list survives on purpose, same as about's - but here there is
    no seed behind it: absent and empty BOTH render /replays' designed
    empty state (derive-or-dash, never an invented video). */
function sanitizeReplays(raw: unknown): AboutVideo[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .map(sanitizeAboutVideo)
    .filter((v): v is AboutVideo => v !== null)
    .slice(0, 24);
}

/** Route-side patch validation (TASK-161) — the /api/admin/site PUT refuses
    a malformed `about` patch IN WORDS instead of silently dropping rows on
    the sanitize round-trip: a typo'd id or ratio is Love's to fix, not ours
    to swallow. Returns the refusal reason, or null when the patch is
    clean. sanitize() above stays the backstop for hand-edited docs. */
export function aboutPatchError(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return "about must be an object with a videos list";
  const videos = (raw as Record<string, unknown>).videos;
  if (!Array.isArray(videos)) return "about.videos must be a list";
  for (const [i, v] of videos.entries()) {
    if (!v || typeof v !== "object") return `video ${i + 1} isn't an object`;
    const o = v as Record<string, unknown>;
    if (typeof o.id !== "string" || !YOUTUBE_ID_RE.test(o.id))
      return `video ${i + 1}: the id must be the 11-character YouTube id`;
    if (typeof o.title !== "string" || !o.title.trim())
      return `video ${i + 1}: a title is required`;
    if (o.ratio !== "16/9" && o.ratio !== "9/16")
      return `video ${i + 1}: the shape must be landscape (16/9) or portrait (9/16)`;
  }
  // TASK-239: the "Top of About" video rides the same doc, refused the same
  // way — but it's optional (an omitted key, or an explicit null, both mean
  // "no featured video", cleared).
  if ((raw as Record<string, unknown>).featured !== undefined && (raw as Record<string, unknown>).featured !== null) {
    const f = (raw as Record<string, unknown>).featured;
    if (!f || typeof f !== "object") return "the featured video isn't an object";
    const fo = f as Record<string, unknown>;
    if (typeof fo.id !== "string" || !YOUTUBE_ID_RE.test(fo.id))
      return "the featured video: the id must be the 11-character YouTube id";
    if (typeof fo.title !== "string" || !fo.title.trim())
      return "the featured video: a title is required";
    if (fo.ratio !== "16/9" && fo.ratio !== "9/16")
      return "the featured video: the shape must be landscape (16/9) or portrait (9/16)";
  }
  return null;
}

/** TASK-496 - route-side patch validation for the replays list, the exact
    aboutPatchError shape: the /api/admin/site PUT refuses a malformed
    `replays` patch IN WORDS instead of silently dropping rows on the
    sanitize round-trip. An empty list is clean (the empty state is a real
    saved state). Returns the refusal reason, or null when the patch is
    clean. sanitizeReplays above stays the backstop for hand-edited docs. */
export function replaysPatchError(raw: unknown): string | null {
  if (!Array.isArray(raw)) return "replays must be a list";
  for (const [i, v] of raw.entries()) {
    if (!v || typeof v !== "object") return `replay ${i + 1} isn't an object`;
    const o = v as Record<string, unknown>;
    if (typeof o.id !== "string" || !YOUTUBE_ID_RE.test(o.id))
      return `replay ${i + 1}: the id must be the 11-character YouTube id`;
    if (typeof o.title !== "string" || !o.title.trim())
      return `replay ${i + 1}: a title is required`;
    if (o.ratio !== "16/9" && o.ratio !== "9/16")
      return `replay ${i + 1}: the shape must be landscape (16/9) or portrait (9/16)`;
  }
  return null;
}

/** TASK-387: the known room slugs — the SAME derivation
    `rooms/[slug]/page.tsx`'s `bySlug`, `matrix/rooms/route.ts` and four
    other call sites already use (grepped this session); no shared helper
    exists to import, and adding one is a seam beyond this lane. */
const ROOM_SLUGS: readonly string[] = ROOMS.map((r) => r.id.slice(1, r.id.indexOf(":")));

/** TASK-387: the stored rooms map -> known-good entries only, the SAME
    per-row-drop rule sanitizeAbout uses above: an unknown slug or a
    malformed `chat` value is dropped silently on read (the
    hand-edited-doc backstop; roomsPatchError below is what refuses a bad
    SAVE in words). `undefined` when nothing survives -- a hand-edited
    doc can never fabricate a door (Ground). */
function sanitizeRooms(raw: unknown): Record<string, RoomChatConfig> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, RoomChatConfig> = {};
  for (const [slug, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!ROOM_SLUGS.includes(slug)) continue;
    if (!v || typeof v !== "object") continue;
    const chat = (v as Record<string, unknown>).chat;
    const memberShare = (v as Record<string, unknown>).memberShare;
    const entry: RoomChatConfig = {};
    if (chat === "on" || chat === "hidden") entry.chat = chat;
    if (memberShare === "on" || memberShare === "off") entry.memberShare = memberShare;
    if (entry.chat === undefined && entry.memberShare === undefined) continue;
    out[slug] = entry;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Route-side patch validation (TASK-387) -- the /api/admin/site PUT
    refuses a malformed `rooms` patch IN WORDS instead of silently
    dropping rows on the sanitize round-trip, `aboutPatchError`'s shape
    exactly: a bad slug or a bad `chat` value refuses the WHOLE patch,
    named -- nothing is quietly excluded from an otherwise-saved patch
    (review fold). An empty patch (`{}`) passes -- a save that touches no
    room is honest, not an error. Returns the refusal reason, or null
    when the patch is clean. sanitizeRooms above stays the backstop for
    hand-edited docs. */
export function roomsPatchError(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return "rooms must be an object keyed by room slug";
  }
  for (const [slug, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!ROOM_SLUGS.includes(slug)) return `unknown room "${slug}"`;
    if (!v || typeof v !== "object") return `room "${slug}": the entry must be an object`;
    const o = v as Record<string, unknown>;
    /* Heart Field phase 1: an entry carries `chat`, `memberShare`, or both;
       each one present must be a known word, and at least one must ride. */
    if (!("chat" in o) && !("memberShare" in o)) return `room "${slug}": chat must be "on" or "hidden"`;
    if ("chat" in o && o.chat !== "on" && o.chat !== "hidden") return `room "${slug}": chat must be "on" or "hidden"`;
    if ("memberShare" in o && o.memberShare !== "on" && o.memberShare !== "off")
      return `room "${slug}": memberShare must be "on" or "off"`;
  }
  return null;
}

/** Heart Field phase 1: the per-slug, per-field rooms merge. */
export function mergeRooms(
  current: Record<string, RoomChatConfig> | undefined,
  patch: Record<string, RoomChatConfig>,
): Record<string, RoomChatConfig> {
  const out: Record<string, RoomChatConfig> = { ...current };
  for (const [slug, v] of Object.entries(patch)) out[slug] = { ...out[slug], ...v };
  return out;
}

/** One child row: a leaf that must point at a real, known route — an
    unknown href (hand-edited doc, or a route this house never built) is
    simply dropped, never fabricated into a dead link. */
function navHrefOk(h: string): boolean {
  return KNOWN_NAV_HREFS.includes(h) || isOpenNavHref(h);
}

function sanitizeNavChild(raw: unknown): NavChild | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const href = typeof o.href === "string" ? o.href : "";
  if (!navHrefOk(href)) return null;
  const label = typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, 60) : href;
  const id = typeof o.id === "string" && o.id.trim() ? o.id.trim().slice(0, 300) : href;
  return { id, label, href, ...caseFlag(o) };
}

/** One top-level row: a leaf (href) or a header (children), one level of
    nesting only. A row that ends up with neither a valid href nor any
    surviving children is a dead header and is dropped.

    TASK-176 (0018.06.18 a₿) READ-MIGRATION: a saved nav that still points
    the STORE header's Meditations child at /meditation (the gift page — the
    seeded default before this lane) is rewritten on read to
    /store/meditations, the shelf the button was always meant to open. The
    migration keys on the header's own href ("/store") — the Community
    header's "Free meditation" child keeps /meditation, because there it IS
    the gift. Labels and ids are Love's and ride along untouched. */
function sanitizeNavItem(raw: unknown): NavItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const childrenRaw = Array.isArray(o.children) ? o.children : [];
  const children = childrenRaw
    .map(sanitizeNavChild)
    .filter((c): c is NavChild => c !== null)
    .slice(0, 12);
  const hrefRaw = typeof o.href === "string" ? o.href : undefined;
  const href = hrefRaw && navHrefOk(hrefRaw) ? hrefRaw : undefined;
  // T-620 mockup: a tab may be a heading only (children: [] and a name), kept
  // while Love fills it; buildMenu hides it until it holds a page.
  const headingOnly = !href && children.length === 0 && Array.isArray(o.children) &&
    typeof o.label === "string" && o.label.trim().length > 0;
  if (!href && children.length === 0 && !headingOnly) return null;
  const migrated = href === "/store"
    ? children.map((c) => (c.href === "/meditation" ? { ...c, href: "/store/meditations" } : c))
    : children;
  const fallbackLabel = href ?? children[0]?.label ?? "Untitled";
  const label = typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, 60) : fallbackLabel;
  const fallbackId = href ?? `header-${children[0]?.id ?? "x"}`;
  const id = typeof o.id === "string" && o.id.trim() ? o.id.trim().slice(0, 60) : fallbackId;
  return { id, label, ...caseFlag(o), ...(href ? { href } : {}), ...(migrated.length ? { children: migrated } : headingOnly ? { children: [] } : {}) };
}

/** The whole nav doc → known-good rows, or `undefined` when there's nothing
    left standing — an empty or garbage doc can never blank the menu, it
    just falls back to the switch-driven default (buildMenu's own job). */
function sanitizeNav(raw: unknown): NavConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const itemsRaw = Array.isArray(o.items) ? o.items : [];
  const items = itemsRaw
    .map(sanitizeNavItem)
    .filter((i): i is NavItem => i !== null)
    .slice(0, 20);
  if (items.length === 0) return undefined;
  return { items };
}

/* ── the three drivers ─────────────────────────────────────────────────── */

const KV_KEY = `site:config:${TENANT}`;
const BLOB_PATH = "config/site.json";
const filePath = () => path.join(process.cwd(), "data", "site-config.json");

/* registry.ts's blobStoreEnabled(), inlined byte-for-byte — payments.ts
   imports THIS module and scripts/square-payments.test.mjs loads payments.ts
   through Node's own ESM resolver, where registry.ts's extensionless
   "./identity-config" import doesn't resolve (the calendar-view harness
   registers a resolver hook; the square one doesn't, and the harnesses are
   gates this lane doesn't own). Same env contract: Blob only on Vercel or
   under REGISTRY_DRIVER=blob. */
function blobStoreEnabled(): boolean {
  return (
    !!process.env.BLOB_READ_WRITE_TOKEN &&
    (process.env.VERCEL === "1" || process.env.REGISTRY_DRIVER === "blob")
  );
}

function kvEnv(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function kv(cmd: unknown[]): Promise<unknown> {
  const rest = kvEnv();
  if (!rest) return null;
  const res = await fetch(rest.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${rest.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`site-config: KV ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

async function readStored(): Promise<unknown> {
  if (kvEnv()) {
    try {
      const raw = (await kv(["GET", KV_KEY])) as string | null;
      return raw ? JSON.parse(raw) : null;
    } catch {
      /* fall through to the next driver */
    }
  }
  if (blobStoreEnabled()) {
    try {
      const res = await get(BLOB_PATH, { access: "public" });
      if (res && res.statusCode === 200) return JSON.parse(await new Response(res.stream).text());
    } catch {
      /* unconfigured */
    }
    return null;
  }
  try {
    return JSON.parse(await fs.readFile(filePath(), "utf8"));
  } catch {
    return null;
  }
}

async function writeStored(config: SiteConfig): Promise<void> {
  const body = JSON.stringify(config, null, 2);
  if (kvEnv()) {
    await kv(["SET", KV_KEY, body]);
    return;
  }
  if (blobStoreEnabled()) {
    await put(BLOB_PATH, body, {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
    });
    return;
  }
  const p = filePath();
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, body, "utf8");
}

/* ── the cache + the sync bridge ───────────────────────────────────────── */

let cache: SiteConfig | null = null;

/**
 * The switches, synchronously — the ONLY consumer is payments.ts's
 * liveAdapter, whose sync signature scripts/square-payments.test.mjs pins.
 * Under the fs driver (dev) every call re-reads the file, so a flipped
 * switch is honored the very next render no matter which module graph asks
 * (dev runs route handlers and page renders in separate graphs — a warm
 * cache in one never lies to the other). Under KV/blob a synchronous read
 * is impossible: saveSiteConfig()/getSiteConfig() warm the cache, and a
 * cold instance serves the DEFAULTS until its first real read — the honest
 * edge, documented, never a guessed-ON presented as truth.
 */
export function siteSwitchesSync(): SiteConfig {
  if (!kvEnv() && !blobStoreEnabled()) {
    try {
      cache = sanitize(JSON.parse(readFileSync(filePath(), "utf8")));
      return cache;
    } catch {
      /* no dev file yet — defaults */
    }
    return defaultSiteConfig();
  }
  return cache ?? defaultSiteConfig();
}

/** The live switches: stored doc sanitized over Love's defaults. */
export async function getSiteConfig(): Promise<SiteConfig> {
  const config = sanitize(await readStored());
  cache = config;
  return config;
}

/** Merge a patch (per group), sanitize, persist, warm. Returns the doc as
    it now stands — the /a/site room repaints straight from this. */
export async function saveSiteConfig(patch: SiteConfigPatch): Promise<SiteConfig> {
  const current = await getSiteConfig();
  const next = sanitize({
    features: { ...current.features, ...(patch.features ?? {}) },
    payments: { ...current.payments, ...(patch.payments ?? {}) },
    meeting: { ...current.meeting, ...(patch.meeting ?? {}) },
    // nav is a whole row-set, never merged field-by-field: the editor always
    // saves its complete list, and omitting `nav` from the patch (every
    // OTHER save on this route — features, payments, meeting) must leave
    // Love's saved menu untouched rather than wiping it.
    nav: patch.nav !== undefined ? patch.nav : current.nav,
    // TASK-161: same whole-list rule for the About playlist — omitted leaves
    // her saved list (or the absent-means-seed default) untouched.
    about: patch.about !== undefined ? patch.about : current.about,
    // TASK-496: same whole-list rule for the replays list - omitted leaves
    // her saved list untouched; a saved empty list is a real saved state.
    replays: patch.replays !== undefined ? patch.replays : current.replays,
    // TASK-381: same whole-object rule for the reading schedule — omitted
    // leaves her saved schedule (or the absent-means-reader-default) alone;
    // missing this line (or the sanitize() wiring above) would silently
    // erase a saved reading time on the next unrelated save.
    reading: patch.reading !== undefined ? patch.reading : current.reading,
    // TASK-499: same rule for the housewarming switch — omitted leaves
    // her saved flip (or the absent-means-ON default) alone, so no
    // unrelated save can erase it.
    housewarming: patch.housewarming !== undefined ? patch.housewarming : current.housewarming,
    // TASK-614: same rule for the Book Talk and Q&A switches
    bookTalk: patch.bookTalk !== undefined ? patch.bookTalk : current.bookTalk,
    qa: patch.qa !== undefined ? patch.qa : current.qa,
    // TASK-616: same whole-list rule - omitted leaves her saved list untouched;
    // a saved empty list is a real saved state.
    readingEvents: patch.readingEvents !== undefined ? patch.readingEvents : current.readingEvents,
    replaysAutoSend: patch.replaysAutoSend !== undefined ? patch.replaysAutoSend : current.replaysAutoSend,
    // TASK-387: PER-SLUG merge, unlike every field above -- a rooms patch
    // never replaces the whole map. Every slug named in the patch
    // replaces that slug's own entry; every other stored slug rides
    // through untouched (the merge site the review fold names).
    // Heart Field phase 1: and PER-FIELD within a slug, so flipping one
    // room's memberShare never drops that room's saved chat switch.
    rooms: patch.rooms !== undefined ? mergeRooms(current.rooms, patch.rooms) : current.rooms,
  });
  await writeStored(next);
  cache = next;
  return next;
}

import type { Tier } from "./entitlement";
import { parseYoutubeInput } from "./youtube-id";
import { roomGate, type RoomGate } from "./room-access";

/**
 * THE CLASS ARCHIVE, the pure half (pac, 2026-12-08: "every class has its
 * own page that becomes its archive"; ~/dev/briefings/oc-rooms-rulings-
 * 2026-12-08.md, Archive). One CLASS record per class held in a room: when
 * it is, what it is, and (afterwards) the replay video, the files and the
 * links. The class page /rooms/<slug>/classes/<id> is the record, drawn.
 *
 * PURE and CLIENT-IMPORTABLE (the matrix-rooms.ts / room-access.ts rule):
 * the admin card parses a pasted link with the SAME function the server
 * saves with, so the preview Love sees is exactly what is stored. Storage
 * lives in class-archive.ts (server only).
 */

/* ── the record ──────────────────────────────────────────────────────── */

/** The replay. `youtube`: an unlisted (or public) YouTube video, stored as
 *  the bare 11-char id and played from the privacy-enhanced
 *  youtube-nocookie host. `file`: a plain https video file (the future
 *  self-hosted recordings, pac's question 6: "open to playing from our own
 *  site") played in a plain <video>.
 *
 *  Round 3 (the recordings hook, lane oc-jibri-record's store): a `file`
 *  with `recording` is one of the site's own finished recordings
 *  (`YYYY/<name>.mp4` from recordings.ts). Its `url` is STORED EMPTY: the
 *  signed playback link expires, so the server signs a fresh one each time
 *  the class is drawn (class-archive.ts forView) and never writes it back. */
export type ClassVideo =
  | { kind: "youtube"; id: string }
  | { kind: "file"; url: string; recording?: string };

/** A site recording's file name, the shape recordings.ts's recordingPath()
 *  accepts (`2026/<name>.mp4`), or null. Copied, not imported: recordings.ts
 *  is server-only (node:crypto) and this file is client-importable. */
export function siteRecordingFile(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const f = raw.trim().replace(/^\/+/, "");
  return /^\d{4}\/[A-Za-z0-9._-]+\.mp4$/.test(f) && !f.includes("..") ? f : null;
}

/** A finished site recording, as the class desk lists it. */
export interface SiteRecordingChoice {
  file: string;
  recordedAt: string;
  duration: number | null;
  /** block 980,0xx: Love went live from this class's page while it ran */
  classId?: string;
}

/** The desk's recording picker: the room's recordings with the ones made
 *  DURING this class (30 min before it starts to 3 h after it ends) first,
 *  each group newest first.
 *  Block 980,0xx: a recording TIED to this class (Love went live from the
 *  class's own page, recordings.ts classForRecording) leads above all, and
 *  counts as during whatever the clock says (a class held a day late). */
export function recordingsForClass<R extends SiteRecordingChoice>(
  list: R[],
  cls: { id?: string; startsAtMs: number; durationMin: number } | null,
): (R & { during: boolean; tied: boolean })[] {
  const at = (r: R) => Date.parse(r.recordedAt) || 0;
  const tied = (r: R) => !!cls?.id && r.classId === cls.id;
  const during = (r: R) =>
    tied(r) || (!!cls && at(r) >= cls.startsAtMs - 30 * 60_000 && at(r) <= cls.startsAtMs + (cls.durationMin + 180) * 60_000);
  return list
    .map((r) => ({ ...r, during: during(r), tied: tied(r) }))
    .sort((a, b) => Number(b.tied) - Number(a.tied) || Number(b.during) - Number(a.during) || at(b) - at(a));
}

/** One row of the desk's Recordings shelf (block 980,3xx, Love: "there
 *  should be 2 recordings there, how can I view them?"): every finished
 *  recording in the room, newest first, each with
 *   - `onClass`: the class whose page plays it now (members can see it), and
 *   - `fromClass`: the class Love went live from when it was made.
 *  A recording on no class is watchable by Love alone, from the shelf. */
export interface ShelfRecording extends SiteRecordingChoice {
  onClass: { id: string; title: string } | null;
  fromClass: { id: string; title: string } | null;
}

export function recordingShelf(
  list: SiteRecordingChoice[],
  classes: { id: string; title: string; video?: ClassVideo }[],
): ShelfRecording[] {
  const at = (r: SiteRecordingChoice) => Date.parse(r.recordedAt) || 0;
  const pick = (c: { id: string; title: string } | undefined) => (c ? { id: c.id, title: c.title } : null);
  return [...list]
    .sort((a, b) => at(b) - at(a))
    .map((r) => ({
      ...r,
      onClass: pick(classes.find((c) => c.video?.kind === "file" && c.video.recording === r.file)),
      fromClass: pick(r.classId ? classes.find((c) => c.id === r.classId) : undefined),
    }));
}

/** What one shelf row says (block 980,451, pac's mark on the first shelf: "not
 *  a fan of the watch and put on opening the heart buttons are on the next
 *  line"). The class name rode inside a chip AND inside the button, so any
 *  class with a real name pushed the buttons under the date, and a long one
 *  ran off a phone. A class name can be any length, so now it only ever sits
 *  on a line of its own, which wraps. The chip is the state in fixed words
 *  and the action's words are fixed, so the two buttons are always the same
 *  size. `actionHint` names the class for the button's hover words. */
export interface ShelfRowWords {
  state: "on" | "off";
  chip: string;
  classLine: string | null;
  action: "open" | "put" | "new";
  actionWords: string;
  actionHint: string;
}

export function shelfRowWords(r: Pick<ShelfRecording, "onClass" | "fromClass">): ShelfRowWords {
  if (r.onClass) {
    return { state: "on", chip: "on a class", classLine: `Plays on ${r.onClass.title}`, action: "open", actionWords: "Open class", actionHint: `Open ${r.onClass.title}` };
  }
  if (r.fromClass) {
    return { state: "off", chip: "not on a class yet", classLine: `Recorded from ${r.fromClass.title}`, action: "put", actionWords: "Put on its class", actionHint: `Put on ${r.fromClass.title}` };
  }
  return { state: "off", chip: "not on a class yet", classLine: null, action: "new", actionWords: "New class for it", actionHint: "Start a new class with this recording" };
}

/** What a file is, for the little icon beside it (🎵 📄 🎥 📎). */
export type AttachmentFileKind = "audio" | "video" | "pdf" | "file";

export type ClassAttachment =
  | { id: string; kind: "file"; name: string; url: string; fileKind: AttachmentFileKind }
  | { id: string; kind: "link"; name: string; url: string };

/** The replay letter's own bookkeeping (never automatic: Love presses it). */
export interface ClassLetterState {
  /** the composed letter in the Letters room (Love's to edit there) */
  key: string;
  /** a test copy went out (the send button waits for this) */
  testedAtMs?: number;
  testedTo?: string;
  /** the letter was queued to the members; once only */
  sentAtMs?: number;
  sentCount?: number;
}

export interface ClassRecord {
  /** url-safe, unique inside its room: "2026-12-10-heart-opening" */
  id: string;
  roomSlug: string;
  title: string;
  /** a line or two, shown before and after */
  description: string;
  /** optional series name: classes sharing one group together */
  series?: string;
  /** the start, as an instant */
  startsAtMs: number;
  /** Love's own zone the time was typed in (the server's first paint) */
  tz: string;
  /** how long it runs; "after" begins when it ends */
  durationMin: number;
  video?: ClassVideo;
  attachments: ClassAttachment[];
  /** Love's notes after the class */
  notes?: string;
  letter?: ClassLetterState;
  createdAtMs: number;
  updatedAtMs: number;
}

export const DEFAULT_CLASS_TZ = "America/Denver";
export const DEFAULT_CLASS_DURATION_MIN = 60;
export const MAX_ATTACHMENTS = 24;

/* ── the replay link ─────────────────────────────────────────────────── */

/** The one place the replay embed is spelled: youtube-nocookie (the
 *  privacy-enhanced host), no autoplay on a class page (the member presses
 *  play), playsinline for phones, rel=0. */
export function classEmbedUrl(id: string): string {
  return `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0`;
}

/** YouTube's own public poster frame for a video id. */
export function classPosterUrl(id: string): string {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

const VIDEO_FILE_RE = /\.(mp4|m4v|webm|mov|m3u8)$/i;
/** Our own upload shelf in dev (public/classroom-uploads) */
const LOCAL_UPLOAD_RE = /^\/classroom-uploads\/[A-Za-z0-9._-]+$/;

export type VideoParse = { ok: true; video: ClassVideo } | { ok: false; reason: string };

/**
 * Whatever Love pastes → the stored replay, or words saying why not.
 *  - any YouTube shape youtube-id.ts accepts (watch, youtu.be, embed, live,
 *    shorts, the bare id; unlisted links look exactly the same) → youtube;
 *  - an https link to a video FILE (.mp4 .m4v .webm .mov .m3u8, or a
 *    Vercel Blob upload) → file;
 *  - everything else is refused (a playlist, a channel, http://, a page).
 */
export function normaliseClassVideo(raw: string): VideoParse {
  const s = (raw ?? "").trim();
  if (!s) return { ok: false, reason: "Paste the replay link first." };
  const yt = parseYoutubeInput(s);
  if (yt) return { ok: true, video: { kind: "youtube", id: yt.id } };
  if (LOCAL_UPLOAD_RE.test(s) && VIDEO_FILE_RE.test(s)) return { ok: true, video: { kind: "file", url: s } };
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return { ok: false, reason: "That isn't a link. Paste the YouTube link (unlisted is fine) or a video file link." };
  }
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.)/, "");
  if (host === "youtube.com" || host === "youtu.be") {
    return { ok: false, reason: "That YouTube link isn't one video. Open the video itself and copy its Share link." };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "A video file link must start with https://" };
  if (url.username || url.password) return { ok: false, reason: "That link carries a password; paste a plain one." };
  const blob = host.endsWith(".public.blob.vercel-storage.com");
  if (!VIDEO_FILE_RE.test(url.pathname) && !blob) {
    return { ok: false, reason: "That link isn't a video file (.mp4, .webm, .mov, .m3u8) or a YouTube video." };
  }
  url.hash = "";
  return { ok: true, video: { kind: "file", url: url.toString() } };
}

/** The picture for a class: the video's own poster, else null (the
 *  caller shows Love's cover). */
export function classThumb(c: Pick<ClassRecord, "video">): string | null {
  return c.video?.kind === "youtube" ? classPosterUrl(c.video.id) : null;
}

/* ── links and files ─────────────────────────────────────────────────── */

/** A plain link Love adds: https only (or a page on this site). */
export function normaliseLink(raw: string): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  if (/^\/(?!\/)[^\s]*$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** A file's kind from its name (the upload keeps the name). */
export function fileKindFor(name: string, mime = ""): AttachmentFileKind {
  const n = name.toLowerCase();
  if (mime.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|aac|flac)$/.test(n)) return "audio";
  if (mime.startsWith("video/") || /\.(mp4|m4v|webm|mov)$/.test(n)) return "video";
  if (mime === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  return "file";
}

/** An uploaded file's url: our upload shelf only (a blob upload or the dev
 *  folder), never an arbitrary host smuggled in as a "file". */
export function isShelfFileUrl(url: string): boolean {
  if (LOCAL_UPLOAD_RE.test(url)) return true;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.toLowerCase().endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
}

const ICON: Record<"video" | "pdf" | "audio" | "link" | "file", string> = {
  video: "🎥",
  pdf: "📄",
  audio: "🎵",
  link: "🔗",
  file: "📎",
};

/** The little material icons beside a class in the list: 🎥 when there is
 *  a replay (or a video file), then 📄 🎵 🔗 📎 for what is attached, each
 *  once, always in that order. */
export function materialIcons(c: Pick<ClassRecord, "video" | "attachments">): { icon: string; label: string }[] {
  const has = new Set<keyof typeof ICON>();
  if (c.video) has.add("video");
  for (const a of c.attachments ?? []) {
    if (a.kind === "link") has.add("link");
    else has.add(a.fileKind === "video" ? "video" : a.fileKind);
  }
  const WORD: Record<keyof typeof ICON, string> = {
    video: "replay video",
    pdf: "PDF",
    audio: "audio",
    link: "link",
    file: "file",
  };
  return (["video", "pdf", "audio", "link", "file"] as const).filter((k) => has.has(k)).map((k) => ({ icon: ICON[k], label: WORD[k] }));
}

export function attachmentIcon(a: ClassAttachment): string {
  return a.kind === "link" ? ICON.link : ICON[a.fileKind];
}

/* ── time ────────────────────────────────────────────────────────────── */

export type ClassPhase = "before" | "after";

/** Before = it has not ended yet; after = it ended (or a replay is already
 *  up, which can only mean it happened). */
export function classPhase(c: Pick<ClassRecord, "startsAtMs" | "durationMin" | "video">, nowMs: number): ClassPhase {
  if (c.video) return "after";
  return nowMs >= c.startsAtMs + Math.max(0, c.durationMin) * 60_000 ? "after" : "before";
}

/** Has the class's start time passed? (the replay letter's own gate) */
export function classHasStarted(c: Pick<ClassRecord, "startsAtMs">, nowMs: number): boolean {
  return nowMs >= c.startsAtMs;
}

function slugWords(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
}

export const CLASS_ID_RE = /^\d{4}-\d{2}-\d{2}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

/** "2026-12-10" + "Heart Opening" → "2026-12-10-heart-opening", with -2,
 *  -3 … when the room already has it. */
export function classIdFor(dateYmd: string, title: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const words = slugWords(title);
  const base = words ? `${dateYmd}-${words}` : dateYmd;
  if (!used.has(base)) return base;
  for (let n = 2; n < 1000; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
  return `${base}-${Date.now()}`;
}

/* ── the room's "Past classes" ───────────────────────────────────────── */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function ymOf(ms: number, tz: string): { y: number; m: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "numeric" }).formatToParts(new Date(ms));
  const at: Record<string, string> = {};
  for (const p of parts) at[p.type] = p.value;
  return { y: Number(at.year), m: Number(at.month) };
}

export interface SeriesGroup<C> {
  /** null = classes outside any series */
  series: string | null;
  classes: C[];
}

export interface MonthGroup<C> {
  /** "2026-12" */
  key: string;
  /** "December 2026" */
  label: string;
  /** series groups first (A to Z), then the loose classes; newest first inside */
  groups: SeriesGroup<C>[];
  count: number;
}

/**
 * Past classes → month fold-outs, newest month first; inside a month,
 * classes sharing a series sit together under its name. Months are read in
 * `tz` (Love's zone), so the fold a class sits in never moves with the
 * reader.
 */
export function groupClassesByMonth<C extends Pick<ClassRecord, "startsAtMs" | "series">>(classes: C[], tz: string): MonthGroup<C>[] {
  const sorted = [...classes].sort((a, b) => b.startsAtMs - a.startsAtMs);
  const months = new Map<string, C[]>();
  for (const c of sorted) {
    const { y, m } = ymOf(c.startsAtMs, tz);
    const key = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
    const list = months.get(key) ?? [];
    list.push(c);
    months.set(key, list);
  }
  return [...months.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, list]) => {
      const [y, m] = key.split("-").map(Number);
      const bySeries = new Map<string, C[]>();
      const loose: C[] = [];
      for (const c of list) {
        const s = c.series?.trim();
        if (s) bySeries.set(s, [...(bySeries.get(s) ?? []), c]);
        else loose.push(c);
      }
      const groups: SeriesGroup<C>[] = [...bySeries.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([series, cs]) => ({ series, classes: cs }));
      if (loose.length) groups.push({ series: null, classes: loose });
      return { key, label: `${MONTHS[m - 1]} ${y}`, groups, count: list.length };
    });
}

/* ── Love's month calendar (round 2, pac's marks, 2026-12-08) ─────────── */

/** "2026-12-07": the calendar day `ms` falls on in `tz`. */
export function ymdIn(ms: number, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
  const at: Record<string, string> = {};
  for (const p of parts) at[p.type] = p.value;
  return `${at.year}-${at.month}-${at.day}`;
}

/** The month `ms` falls in, read in `tz` (Love's zone for her calendar). */
export function monthIn(ms: number, tz: string): { y: number; m: number } {
  return ymOf(ms, tz);
}

/** One month back or forward; m is 1..12. */
export function stepMonth(at: { y: number; m: number }, dir: number): { y: number; m: number } {
  const i = at.y * 12 + (at.m - 1) + dir;
  return { y: Math.floor(i / 12), m: (i % 12) + 1 };
}

export function monthLabel(at: { y: number; m: number }): string {
  return `${MONTHS[at.m - 1]} ${at.y}`;
}

export interface CalendarDay {
  /** "2026-12-07" */
  ymd: string;
  /** day of the month, 1..31 */
  day: number;
  /** false for the leading/trailing days of the next/previous month */
  inMonth: boolean;
}

/**
 * Whole weeks covering month `m` of year `y`, Monday first (the admin
 * calendar's own week, AdminWeekGrid's month view): 35 or 42 days, the
 * spill-over days flagged `inMonth: false`. Pure date arithmetic, no zone.
 */
export function classMonthGrid(y: number, m: number): CalendarDay[] {
  const first = Date.UTC(y, m - 1, 1);
  const lead = (new Date(first).getUTCDay() + 6) % 7; // Monday = 0
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const total = Math.ceil((lead + daysIn) / 7) * 7;
  const out: CalendarDay[] = [];
  for (let i = 0; i < total; i++) {
    const d = new Date(first + (i - lead) * 86_400_000);
    const ymd = `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    out.push({ ymd, day: d.getUTCDate(), inMonth: d.getUTCMonth() === m - 1 });
  }
  return out;
}

/** Classes keyed by the day they sit on in their own zone, soonest first
 *  inside a day. */
export function classesByDay<C extends Pick<ClassRecord, "startsAtMs" | "tz">>(classes: C[]): Map<string, C[]> {
  const out = new Map<string, C[]>();
  for (const c of [...classes].sort((a, b) => a.startsAtMs - b.startsAtMs)) {
    const k = ymdIn(c.startsAtMs, c.tz);
    out.set(k, [...(out.get(k) ?? []), c]);
  }
  return out;
}

/** The room page's split: the newest past class (the big player), the
 *  past months, and the next few coming up (soonest first). */
export function splitRoomClasses<C extends Pick<ClassRecord, "startsAtMs" | "durationMin" | "video" | "series">>(
  classes: C[],
  nowMs: number,
  opts: { comingUp?: number } = {},
): { newest: C | null; past: C[]; comingUp: C[] } {
  const past = classes.filter((c) => classPhase(c, nowMs) === "after").sort((a, b) => b.startsAtMs - a.startsAtMs);
  const comingUp = classes
    .filter((c) => classPhase(c, nowMs) === "before")
    .sort((a, b) => a.startsAtMs - b.startsAtMs)
    .slice(0, opts.comingUp ?? 3);
  /* the big player shows the newest past class that HAS a replay; with no
     replay anywhere, the newest past class still leads (its page holds the
     files) */
  const newest = past.find((c) => c.video) ?? past[0] ?? null;
  return { newest, past, comingUp };
}

/* ── who may see a class: the room's own door ────────────────────────── */

/** The cascade (pac's answer 9): Evening Star (C) sees every room, Observer
 *  (B) sees B + A + the Heart Field, Weekly Intuitive (A) sees A + the
 *  Heart Field, a free member sees the Heart Field only. One door for the
 *  class, its room and its room's chat: roomGate. Fail closed: an unknown
 *  tier string is no tier. */
export function classGate(roomMinTier: Tier | "all", visitor: { signedIn: boolean; tier: Tier | string | null }): RoomGate {
  const tier = visitor.tier === "A" || visitor.tier === "B" || visitor.tier === "C" ? visitor.tier : null;
  return roomGate(roomMinTier, { signedIn: visitor.signedIn, tier });
}

/* ── the "Missed it? Watch the replay" letter ────────────────────────── */

const RANK: Record<Tier, number> = { A: 1, B: 2, C: 3 };

/** Which paid letter groups (lib/paid-letters.ts ids) a room's replay letter
 *  goes to: that room's tier group and every tier above it. The Heart Field
 *  (minTier "all") is not a paid group: it goes to the whole letters list
 *  (`list: true`), because every address on the list can open the Heart
 *  Field with a sign-in code. */
export function replayLetterGroups(roomMinTier: Tier | "all"): { list: boolean; paidGroups: `paid:${Tier}`[] } {
  if (roomMinTier === "all") return { list: true, paidGroups: [] };
  return {
    list: false,
    paidGroups: (Object.keys(RANK) as Tier[]).filter((t) => RANK[t] >= RANK[roomMinTier]).map((t) => `paid:${t}` as const),
  };
}

/** The recipients, from what the paid groups / list hold. Lowercase,
 *  deduped, sorted (a member is in one tier group only, but a hand-made
 *  record could repeat; never mail anyone twice). */
export function replayLetterRecipients(
  roomMinTier: Tier | "all",
  sources: { list: string[]; paid: Record<string, string[]> },
): string[] {
  const g = replayLetterGroups(roomMinTier);
  const all = g.list ? sources.list : g.paidGroups.flatMap((id) => sources.paid[id] ?? []);
  return [...new Set(all.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))].sort();
}

/** Plain text that cannot break a letter directive line. */
function plainLine(s: string): string {
  return String(s ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\|/g, " ")
    .replace(/^!+/, "")
    .replace(/\*+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

/** "Thursday, December 10" in Love's zone, for the letter. */
export function letterDateWords(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(new Date(ms));
}

/**
 * THE DRAFT WORDS (marked Love's to edit: they land in the Letters room as
 * a composed letter and the send reads HER saved version). Subject
 * "Missed it? Watch the replay: <title>". Short body, one pink button
 * (`!pill:`, the cta paint #213 made pink) to the class page, Love's own
 * sign-off from the letters she already sends.
 */
export function replayLetterWords(input: {
  title: string;
  roomTitle: string;
  roomSlug: string;
  classId: string;
  startsAtMs: number;
  tz: string;
  description?: string;
  heroUrl?: string;
  signOff: string;
}): { subject: string; body: string } {
  const title = plainLine(input.title) || "this week's class";
  const room = plainLine(input.roomTitle);
  const when = letterDateWords(input.startsAtMs, input.tz);
  const desc = plainLine(input.description ?? "");
  const lines = [
    input.heroUrl ? `!hero: ${input.heroUrl}` : null,
    "Hello, beautiful soul!",
    `Missed **${title}** on ${when}? The replay is waiting for you in ${room}, with everything we shared.`,
    desc || null,
    `!pill: Watch the replay | /rooms/${input.roomSlug}/classes/${input.classId}`,
    "All it takes to watch is your email and a six-digit code.",
    input.signOff,
  ].filter((l): l is string => !!l);
  return { subject: `Missed it? Watch the replay: ${title}`, body: lines.join("\n\n") };
}

/** The letter key for a class (one letter per class). */
export function replayLetterKey(roomSlug: string, classId: string): string {
  return `replay-${roomSlug}-${classId}`.slice(0, 64).replace(/-+$/g, "");
}

/* ── input checking (the admin save) ─────────────────────────────────── */

export interface ClassInput {
  id?: string;
  title?: unknown;
  description?: unknown;
  series?: unknown;
  date?: unknown; // "YYYY-MM-DD" in tz
  time?: unknown; // "HH:MM" in tz
  tz?: unknown;
  durationMin?: unknown;
  video?: unknown; // the pasted link, "" = none
  recording?: unknown; // a site recording's file (round 3), "" = none
  notes?: unknown;
  attachments?: unknown;
}

const YMD = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export type CheckedClass =
  | {
      ok: true;
      value: {
        title: string;
        description: string;
        series?: string;
        date: string;
        time: string;
        tz: string;
        durationMin: number;
        video?: ClassVideo;
        notes?: string;
        attachments: ClassAttachment[];
      };
    }
  | { ok: false; reason: string };

function text(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max) : "";
}

/** Everything a save carries, checked. `isTz` is handed in (the server's
 *  Intl check) so this stays pure. */
export function checkClassInput(input: ClassInput, isTz: (tz: string) => boolean): CheckedClass {
  const title = text(input.title, 120);
  if (!title) return { ok: false, reason: "Give the class a title." };
  const date = text(input.date, 10);
  if (!YMD.test(date)) return { ok: false, reason: "Pick the day." };
  const time = text(input.time, 5);
  if (!HHMM.test(time)) return { ok: false, reason: "Pick the time." };
  const tz = text(input.tz, 64) || DEFAULT_CLASS_TZ;
  if (!isTz(tz)) return { ok: false, reason: "That time zone isn't one I know." };
  const dur = Number(input.durationMin ?? DEFAULT_CLASS_DURATION_MIN);
  const durationMin = Number.isFinite(dur) ? Math.min(720, Math.max(5, Math.round(dur))) : DEFAULT_CLASS_DURATION_MIN;
  let video: ClassVideo | undefined;
  const rawVideo = text(input.video, 600);
  if (rawVideo) {
    const v = normaliseClassVideo(rawVideo);
    if (!v.ok) return { ok: false, reason: v.reason };
    video = v.video;
  }
  const rawRecording = text(input.recording, 200);
  if (rawRecording) {
    if (video) return { ok: false, reason: "Pick one replay: the pasted link or the site recording." };
    const file = siteRecordingFile(rawRecording);
    if (!file) return { ok: false, reason: "That site recording isn't one I know. Pick it again from the list." };
    video = { kind: "file", url: "", recording: file };
  }
  const attachments: ClassAttachment[] = [];
  const list = Array.isArray(input.attachments) ? input.attachments : [];
  if (list.length > MAX_ATTACHMENTS) return { ok: false, reason: `Up to ${MAX_ATTACHMENTS} files and links per class.` };
  for (const raw of list) {
    const a = raw as Record<string, unknown>;
    const id = text(a?.id, 40) || `a${attachments.length + 1}`;
    const name = text(a?.name, 120);
    if (a?.kind === "link") {
      const url = normaliseLink(text(a.url, 600));
      if (!url) return { ok: false, reason: `"${name || "That link"}" needs an https:// link.` };
      attachments.push({ id, kind: "link", name: name || url, url });
    } else if (a?.kind === "file") {
      const url = text(a.url, 600);
      if (!isShelfFileUrl(url)) return { ok: false, reason: `"${name || "That file"}" isn't on the upload shelf. Upload it here.` };
      const fk = a.fileKind;
      const fileKind: AttachmentFileKind =
        fk === "audio" || fk === "video" || fk === "pdf" || fk === "file" ? fk : fileKindFor(name || url);
      attachments.push({ id, kind: "file", name: name || "file", url, fileKind });
    } else {
      return { ok: false, reason: "An attachment is a file or a link." };
    }
  }
  const series = text(input.series, 80) || undefined;
  const notes = text(input.notes, 4000) || undefined;
  return {
    ok: true,
    value: { title, description: text(input.description, 600), series, date, time, tz, durationMin, video, notes, attachments },
  };
}

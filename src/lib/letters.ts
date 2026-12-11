import { brandShell, pill, richBodyBreak, richShell, type LetterSection } from "./mail";
import { parsePictureDirective } from "./letter-model";
import { siteBase } from "./subscribers";
import { isDrafted } from "./letters-drafts";
/**
 * LETTER TEMPLATES (Letters room, wireframe v2): editable copies of the
 * news-side letters live in the vault; the senders read the override first
 * and fall back to the built-in words. Transactional letters (sign-in code,
 * booking confirmation) stay code-built for now — their variables are
 * load-bearing.
 */
/** Who a letter shows itself to on the SITE (Admiral, 0018.05.15):
 *  public = the open news feed (/news + the guest recent-feed);
 *  members = only readers who actually received it (their /letters). */
export type LetterAudience = "public" | "members";

export interface LetterOverride {
  subject: string;
  /** plain paragraphs — blank line = paragraph break; rendered into the
   *  brand shell (bold/bullets arrive with the rich editor pass) */
  body: string;
  audience?: LetterAudience;
}

export const EDITABLE_LETTERS = [
  "lead-magnet",
  "welcome-day-two",
  "welcome",
  "news-sample",
  "offer-love-notify",
  "pwyc-accept",
  "pwyc-decline",
  "order-receipt",
  "read-with-love",
  "purchase-love-notify",
  "join-reminder",
  "join-start",
] as const;
/** The SEEDED set — six until TASK-156 (0018.06.17 a₿) added `welcome` (the
 *  FIRST-sign-in letter Love edits in /a/letters), eight once TASK-173 added
 *  `order-receipt`, nine since TASK-493 (0018.06.30) added `read-with-love`
 *  (the Read with Love seat letter), ten since TASK-518 (0018.06.30) added
 *  `purchase-love-notify` (the letter to Love when any order settles),
 *  twelve since TASK-519 (0018.06.30) added `join-reminder` and
 *  `join-start` (the join letters every seat holder gets before a live
 *  session and when it starts); Love's own composed
 *  letters still never touch this constant — they live in the vault registry
 *  below, and every reader that wants "all letters" goes through
 *  listLetterKeys(), never this constant alone. */
export type LetterKey = (typeof EDITABLE_LETTERS)[number];

/** TASK-131 (0018.06.16 a₿): a letter Love composes in the Letters room.
 *  `audience` at creation is "public" (the open /news shelf) or "list"
 *  (the mailing list — stored as the house's existing "members" vocabulary,
 *  so audienceOf and every reader keep one meaning). */
export interface ComposedLetterMeta {
  key: string;
  title: string;
  createdAtMs: number;
  /** T-552: a letter born in the room stays Drafted until Love presses
   *  Publish. Optional on purpose: a legacy letter has no flag and is never a draft. */
  draft?: boolean;
  /** T-552: last time Love saved the words (set by the room's save) */
  updatedAtMs?: number;
  /** T-552: when Love looked a letter over and published it (a reading
   *  draft the helper wrote leaves Drafted once this is set) */
  reviewedAtMs?: number;
}

export const DEFAULT_AUDIENCE: Record<LetterKey, LetterAudience> = {
  "lead-magnet": "members",
  "welcome-day-two": "members",
  // the first-sign-in welcome is one soul's mail — never the open feed
  welcome: "members",
  "news-sample": "public",
  // the offer letters are one-soul mail — never the open feed
  "offer-love-notify": "members",
  "pwyc-accept": "members",
  "pwyc-decline": "members",
  // the receipt is one soul's mail — never the open feed
  "order-receipt": "members",
  // the Read with Love seat letter is one soul's mail — never the open feed
  "read-with-love": "members",
  // the purchase letter is one soul's mail TO Love — never the open feed
  "purchase-love-notify": "members",
  // the join letters are one soul's mail — never the open feed
  "join-reminder": "members",
  "join-start": "members",
};

export function audienceOf(k: string, override: LetterOverride | null): LetterAudience {
  return override?.audience ?? DEFAULT_AUDIENCE[k as LetterKey] ?? "members";
}

export type LetterGateVerdict = "render" | "not-found";

/** TASK-494 + TASK-535 — who may read a letter on the SITE, the ONE truth
 *  table the /letters/[key] page and its metadata both wire (never
 *  re-derived per-caller). "members" means a signed-in member: ANY valid
 *  session, tier or none (there is no free tier; a free email member holds
 *  a session and no tier, and the Admiral ruled they read their letters),
 *  or the operator (her "preview on the site" doors stay open). A signed-out
 *  visitor is gated to a plain 404, never a sign-in teaser (a teaser would
 *  confirm the letter exists). "public" renders for everyone, signed out
 *  included — the /news shelf keeps working. */
export function letterAudienceGate(input: {
  audience: LetterAudience;
  signedIn: boolean;
  operator: boolean;
}): LetterGateVerdict {
  if (input.audience === "public") return "render";
  if (input.operator) return "render";
  return input.signedIn ? "render" : "not-found";
}

/** Built-in words for letters with no override yet — the news sample keeps
 *  the Admiral's test blocking visible so Love can SEE the layout. Directive
 *  lines shape the rich shell:
 *    !hero: /images/…            — the big picture up top
 *    !section: Title | /img | /link | blurb    — one feature card
 *    !cta: Label | /link         — the big button at the end
 *    !pill: Label | /link        - a button inline, exactly where the line sits
 *    !img: /url | alt | /link    - a picture in the words, the column's width
 *    !banner: /url | alt | /link - a picture edge to edge, between sections
 *  Plain paragraphs flow as the greeting/body. */
export const LETTER_DEFAULTS: Partial<Record<LetterKey, LetterOverride>> = {
  "lead-magnet": {
    subject: "Your free meditation: Unzip Into the New You",
    body: `Welcome, beautiful soul.

Here is your free guided meditation, with love:

!cta: Download: Unzip Into the New You | /meditation/download
[Listen in your browser](/audio/unzip-into-the-new-you.mp3)

Save it, return to it, share the stillness. A weekly note of inspiration will find you here from now on.

With love,
One Cocreation`,
  },
  /* TASK-172 (0018.06.18 a₿): Love's own words, drawn from her About page
   * (about-content.ts — "welcome home", "you are the bridge, where heaven
   * and earth meet", "breathe with us"). The placeholder line and the two
   * filler items the Admiral saw at the bottom of the real send (the
   * "little map of the field" hardcoded in lead-magnet.ts — never actually
   * this default, a seam fixed alongside) are both gone: day two stays "just
   * a hello" and carries ONE next step, nothing more. */
  "welcome-day-two": {
    subject: "Welcome to the field, a note from One Cocreation",
    body: `Beautiful soul — welcome, truly.

Yesterday you received your meditation; today is just a hello. This field is a gathering of people saying YES to themselves, and you belong here — you are the bridge, where heaven and earth meet.

When you're ready, the memberships open the weekly rhythm; the free meditation is yours to keep either way.

!cta: Step into the field | /memberships

With love,
Love · ONE Cocreation`,
  },
  /* TASK-156 (0018.06.17 a₿) seeded this key; TASK-172 (0018.06.18 a₿)
   * replaces the placeholder with Love's own words (about-content.ts). ONE
   * next step (!cta → the Commons) and at most one !section card (the free
   * meditation) — nothing else rides the bottom of this letter. */
  welcome: {
    subject: "Welcome home",
    body: `Welcome home, beautiful soul.

You are the bridge, where heaven and earth meet — and you have found your way in.

Your free meditation, "Unzip Into the New You", is on its way to your inbox, and the reading room comes alive the moment I am live.

Breathe with us.

!section: Your free meditation | | /meditation | "Unzip Into the New You" is already on its way — return to it any time you need to come home to yourself.

!cta: Step into the Commons | /classes

With love,
Love · ONE Cocreation`,
  },
  "news-sample": {
    subject: "Greetings and Cheers from One Cocreation",
    body: `!hero: /images/heaven-earth.webp

Greetings and Cheers!

Thank you for saying "YES" to this invitation of Cocreation. IAM thrilled to have you on this journey with us. It is more important then ever to all come together. ONE heart ONE Voice ONE Breath. We ARE more Connected then Separate. Deep within the voice of the heart it is said to hear THE CALL.

You have Answered this Call! Congratulations! We Are the Bridges of the New Way. We are the builders and creators of the path that leads us into unification, a oneness with all. We construct by our thoughts, emotions and actions. Here you will remember to get familiar with and use the tools you have most likely already been given.

IAM here for you to remember the greatness that you ARE and have ALWAYS Been.

!section: Your free meditation | https://raw.githubusercontent.com/ONECocreation/onecocreation-assets/main/originals/popup-free-guide/unzip-9141826.png | /meditation | A free guided meditation, plus a weekly note of inspiration, with love.
!section: Membership | /images/lions-gate.webp | /memberships | Three ways into the field. Each includes everything before it. Your tier gently becomes your key.
!section: Read with Love | /images/reading-book.webp | /reading | Join me weekly for a live book reading in my own room.

!cta: Open the News page | /news`,
  },
  /* THE OFFER LETTERS (Love's ask, 0018.05.23): the {{slots}} are the
   * machine-built parts — who / the offered lines / the one-tap doors / the
   * refund link. Love moves them around in her own words; a slot she leaves
   * out is appended at the end so nothing load-bearing can be edited away. */
  "offer-love-notify": {
    subject: "💛 An offer on the doorstep",
    body: `Beautiful — someone gave what they could.

{{who}}

{{lines}}

Two doors, one tap each — the desk does the rest and the kind letter goes out on its own:

{{doors}}

These doors stay open seven days; after that (or any time), the offers desk on /a holds the same two buttons.`,
  },
  "pwyc-accept": {
    subject: "Your offer, received with love",
    body: `Your offer was received with love 💛

{{lines}}

It's a yes — everything stands exactly as if you'd paid the listed price. The Gifts of Gratitude jar carries the difference; that is what it's for. When you can, pay it forward.

With love,
One Cocreation`,
  },
  "pwyc-decline": {
    subject: "Your offer, and your sats coming back",
    body: `Thank you for your offer 🕊️

{{lines}}

This time it can't be carried — with love, your sats are coming back.

{{refund}}

With love,
One Cocreation`,
  },
  /* TASK-173 (0018.06.17 a₿): the RECEIPT — sent once when a store order
   * settles, from src/lib/order-receipt.ts. The {{slots}} are machine-built
   * and load-bearing: {{lines}} = what was bought (titles + the amount as
   * paid), {{door}} = the signed download link for a digital item. A slot
   * Love edits out is appended at the end so the door can never be lost. */
  "order-receipt": {
    subject: "Your order, received with love",
    body: `Thank you, beautiful soul — your order is settled and held with love.

{{lines}}

{{door}}

This page is yours to keep — come back whenever you like, the door stays open.

With love,
One Cocreation`,
  },
  /* TASK-493 (0018.06.30): the Read with Love seat letter joins the letters
   * system — sent the moment someone joins through the Read with Love door
   * (sendReadWithLoveLetter, lead-magnet.ts). Today's words verbatim; the
   * rail-dependent room fragment (the pill and its words, built from the
   * meeting config) rides the {{room}} slot under the offer-letters
   * doctrine: a slot Love leaves out is appended at send time so the door
   * to the room can never be edited away. */
  "read-with-love": {
    subject: "Read with Love: your seat",
    body: `Welcome, beautiful soul — your seat is saved.

Read with Love is a weekly live book reading: we gather, I read aloud, and the field listens together. Bring the book if you have it; bring yourself either way.

{{room}}

With love,
One Cocreation`,
  },
  /* TASK-518 (0018.06.30, K131): the purchase letter TO LOVE — sent once
   * the moment any order settles, from src/lib/purchase-love-notify.ts
   * (direct sendMail, the receipt's shape, never the queue). The {{slots}}
   * are machine-built and load-bearing: {{who}} = the buyer (email as
   * given, the name when the record carries one), {{lines}} = what was
   * bought (gift lines name their recipient), {{tier}} = the membership
   * or pass and until when, {{amount}} = the charged snapshot verbatim
   * (the code line when a discount applied), {{writeback}} = the mailto
   * door to the buyer. A slot Love edits out is appended at the end so
   * no fact can be lost. Plain words per the house copy law (the sibling
   * offer letter's heart emoji is Love's own mark to add in the room). */
  "purchase-love-notify": {
    subject: "A purchase just settled",
    body: `Beautiful, someone just bought from the store.

{{who}}

{{lines}}

{{tier}}

{{amount}}

{{writeback}}

The full record lives on the orders desk in /a. Card details never travel; the payment page keeps those.`,
  },
  /* TASK-519 (0018.06.30, K131): THE JOIN LETTERS — one letter before
   * every live session and a short one when it starts, sent from
   * src/lib/join-letters.ts to every seat holder (the reading list, the
   * settle-tagged seat buyers, and each confirmed booking's own guest).
   * The {{slots}} are machine-built and load-bearing, computed per soul
   * per occurrence: {{session}} = which session (the reading, or the
   * booking's own title), {{when}} = the start time in the reader's own
   * zone when known, Love's zone named in words otherwise, {{link}} =
   * the ONE door (the /reading page for the reading, the booking's own
   * meeting link for a booked session). A slot Love edits out is
   * appended at the end so no door and no time can ever be lost. The
   * three plain lines at the foot are the call's own ruling (Shawnah's
   * join): they stay verbatim, and no words here or in the rows ever
   * promise a minute. Plain words per the house copy law: no em dash,
   * no arrow, no emoji. */
  "join-reminder": {
    subject: "Your session is coming: the link and the time",
    body: `Beautiful soul, a gentle note before we gather.

{{session}}

{{when}}

{{link}}

Open it on a computer or the phone.
Press Allow for the camera and the microphone.
If it says no, refresh once.

With love,
One Cocreation`,
  },
  "join-start": {
    subject: "The room is open: come on in",
    body: `Beautiful soul, the room is open.

{{session}}

{{when}}

{{link}}

Open it on a computer or the phone.
Press Allow for the camera and the microphone.
If it says no, refresh once.

With love,
One Cocreation`,
  },
};

function restEnv(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function kv(cmd: unknown[]): Promise<unknown> {
  const rest = restEnv();
  if (!rest) return null;
  const res = await fetch(rest.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${rest.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`letters: KV ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

const key = (k: string) => `letters:tpl:${k}`;

export async function getLetterOverride(k: string): Promise<LetterOverride | null> {
  try {
    const raw = (await kv(["GET", key(k)])) as string | null;
    return raw ? (JSON.parse(raw) as LetterOverride) : null;
  } catch {
    return null;
  }
}

export async function saveLetterOverride(k: string, v: LetterOverride | null): Promise<void> {
  if (v === null) await kv(["DEL", key(k)]);
  else await kv(["SET", key(k), JSON.stringify(v)]);
}

/* ── TASK-482: the two automatic-send slots ────────────────────────────────
 * `reading-letters.ts` sends two automated letters (the sign-up
 * confirmation, the 2 a.m. day-of letter), each with a HARDCODED default
 * composed-letter key (T-482's own hotfix). A slot here, when set, moves
 * that automatic send onto a DIFFERENT letter instead — a slot may hold
 * ONLY a composed letter, never a seeded one (review BLOCKER, block
 * 968,624+: order-receipt, pwyc-accept, pwyc-decline, offer-love-notify
 * and welcome all carry {{placeholders}} that would go out raw to every
 * soul; `isComposedLetterKey` below is the gate both the admin route's
 * PUT and `reading-letters.ts`'s own resolution enforce).
 *
 * Storage: ONE KV key PER SLOT (`letters:auto:<slot>`) — never a single
 * whole-doc blob (the review's SHOULD-FIX: a whole-doc read-modify-write
 * let a write to one slot silently erase a concurrent write to the
 * other; the OLD whole-doc key, plain `letters:auto`, was never live in
 * production, so this is a straight replacement — no migration needed).
 * Three raw states per slot: ABSENT (the hardcoded default applies), the
 * literal `AUTO_SLOT_BUILTIN` (Love's letters explicitly OFF, the
 * built-in words send, never the default either), or a composed
 * letter's key. `reading-letters.ts`'s `effectiveAutoSlot()` is the ONE
 * place both the send path and the admin route's GET resolve that triad
 * — never re-derived twice. */

export const AUTO_SLOTS = ["reading-confirm", "reading-dayof"] as const;
export type LetterAutoSlot = (typeof AUTO_SLOTS)[number];
export type LetterAutoSlots = Partial<Record<LetterAutoSlot, string>>;

/** Love's letters are explicitly OFF for a slot carrying this value — the
 *  built-in words send, and (unlike an absent slot) never the hardcoded
 *  default either. A LEADING UNDERSCORE, deliberately: `SLUG_RE` below
 *  (`^[a-z0-9]...`) can never produce or accept a key starting with one,
 *  so no composed letter's slug can ever collide with this sentinel
 *  (re-review, block 968,624+ — the first draft used the plain word
 *  "builtin", and `slugify("BuiltIn")` gives exactly "builtin": a letter
 *  actually titled that would have silently traded places with the
 *  sentinel). The PUT below still checks for this explicitly too —
 *  belt and suspenders, never trusting the slug shape alone. */
export const AUTO_SLOT_BUILTIN = "__builtin" as const;

const autoSlotKey = (slot: LetterAutoSlot) => `letters:auto:${slot}`;

/** One slot's raw value — a composed letter's key, the literal
 *  `AUTO_SLOT_BUILTIN`, or `null` (absent: the hardcoded default
 *  applies). Fails closed to `null` on a KV error; each slot's own key
 *  is read independently, so one slot's outage never blanks the other's
 *  real value. */
export async function getAutoSlotLetter(slot: LetterAutoSlot): Promise<string | null> {
  try {
    return ((await kv(["GET", autoSlotKey(slot)])) as string | null) ?? null;
  } catch {
    return null;
  }
}

/** Write ONE slot's raw value directly — a composed letter's key, the
 *  literal `AUTO_SLOT_BUILTIN`, or `null` (clears it back to absent — the
 *  hardcoded default applies again). Touches only THIS slot's own KV
 *  key: a concurrent write to the OTHER slot can never lose this one
 *  (the review's SHOULD-FIX). */
export async function setAutoSlotRaw(slot: LetterAutoSlot, value: string | null): Promise<void> {
  if (value === null) await kv(["DEL", autoSlotKey(slot)]);
  else await kv(["SET", autoSlotKey(slot), value]);
}

/** Composed letters only — the sole set a slot may ever hold (review
 *  BLOCKER: a seeded letter's `{{placeholders}}` would go out raw). */
export async function isComposedLetterKey(k: string): Promise<boolean> {
  return (await composedLetterKeys()).includes(k);
}

/* ── TASK-131: letters Love composes herself ───────────────────────────────
 * The registry is a JSON list of keys (creation order) at letters:composed;
 * each letter's words ride the SAME override vault as the seeded nine
 * (letters:tpl:<key>), its meta (title, birthday) beside it. */

const COMPOSED = "letters:composed";
const metaKey = (k: string) => `letters:meta:${k}`;

export async function composedLetterKeys(): Promise<string[]> {
  try {
    const raw = (await kv(["GET", COMPOSED])) as string | null;
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export async function getLetterMeta(k: string): Promise<ComposedLetterMeta | null> {
  try {
    const raw = (await kv(["GET", metaKey(k)])) as string | null;
    return raw ? (JSON.parse(raw) as ComposedLetterMeta) : null;
  } catch {
    return null;
  }
}

/** T-552: stamp a composed letter's meta when Love saves it. `publish` is
 *  the Publish press: it clears the draft flag and records the review time.
 *  Seeded letters have no meta and are skipped. Never touches the words or
 *  any mail path. */
export async function touchLetterMeta(k: string, opts: { publish?: boolean } = {}): Promise<void> {
  const meta = await getLetterMeta(k);
  if (!meta) return;
  const now = Date.now();
  const next: ComposedLetterMeta = { ...meta, updatedAtMs: now };
  if (opts.publish) {
    next.draft = false;
    next.reviewedAtMs = now;
  }
  await kv(["SET", metaKey(k), JSON.stringify(next)]);
}

/* Love's "Delete draft" press: a DRAFT leaves the room and its key is
 * free again. Its words and meta are never erased: they move to one kept
 * record at letters:removed:<key> (a key used twice keeps a list), so a
 * press by mistake can be put back by hand. Published letters and seeded
 * ones are refused; the route also refuses a letter riding an automatic
 * send slot. */
const removedKey = (k: string) => `letters:removed:${k}`;

export interface RemovedLetter {
  key: string;
  removedAtMs: number;
  meta: ComposedLetterMeta | null;
  override: LetterOverride | null;
}

export async function removeDraftLetter(k: string): Promise<RemovedLetter> {
  const keys = await composedLetterKeys();
  if (!keys.includes(k)) throw new Error("only a letter you composed can be deleted");
  const meta = await getLetterMeta(k);
  if (!isDrafted(k, meta)) throw new Error("only a draft can be deleted; this letter is published");
  const entry: RemovedLetter = { key: k, removedAtMs: Date.now(), meta, override: await getLetterOverride(k) };
  let kept: RemovedLetter[] = [];
  try {
    const raw = (await kv(["GET", removedKey(k)])) as string | null;
    kept = raw ? (JSON.parse(raw) as RemovedLetter[]) : [];
  } catch {
    kept = [];
  }
  /* the kept copy is written FIRST: if a later write fails, the words are safe */
  await kv(["SET", removedKey(k), JSON.stringify([...kept, entry])]);
  await kv(["SET", COMPOSED, JSON.stringify(keys.filter((x) => x !== k))]);
  await kv(["DEL", metaKey(k)]);
  await saveLetterOverride(k, null);
  return entry;
}

/** Every letter key: the seeded nine first, then Love's own in creation order. */
export async function listLetterKeys(): Promise<string[]> {
  return [...EDITABLE_LETTERS, ...(await composedLetterKeys())];
}

export async function isLetterKey(k: string): Promise<boolean> {
  return (EDITABLE_LETTERS as readonly string[]).includes(k) || (await composedLetterKeys()).includes(k);
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

/** Create a NEW letter. Returns the key, or throws with an operator-readable
 *  reason. The letter is born with its title as subject and an empty body —
 *  the send route refuses to publish a bodyless letter. */
export async function createLetter(opts: {
  key?: string;
  title: string;
  audience: "public" | "list";
}): Promise<{ key: string }> {
  const title = opts.title.trim();
  if (!title) throw new Error("a letter needs a title");
  let k = (opts.key ?? slugify(title)).trim();
  if (!SLUG_RE.test(k)) throw new Error("the key must be a slug — lowercase letters, digits, dashes");
  /* T-552: no key given = the key is derived, so a taken one gets a numeric
   * suffix (-2, -3, ...) instead of an error. A key Love typed still refuses. */
  if (opts.key === undefined && (await isLetterKey(k))) {
    const base = k.slice(0, 60);
    for (let n = 2; n < 1000 && (await isLetterKey(k)); n++) k = `${base}-${n}`;
  }
  if (await isLetterKey(k)) throw new Error("a letter with that key already exists");
  const now = Date.now();
  const meta: ComposedLetterMeta = { key: k, title, createdAtMs: now, draft: true, updatedAtMs: now };
  await kv(["SET", metaKey(k), JSON.stringify(meta)]);
  await saveLetterOverride(k, {
    subject: title,
    body: "",
    audience: opts.audience === "public" ? "public" : "members",
  });
  const keys = await composedLetterKeys();
  await kv(["SET", COMPOSED, JSON.stringify([...keys, k])]);
  return { key: k };
}

/** What the open shelf shows: every letter (seeded or composed) whose
 *  audience is public, as { key, subject }. /news + the guest feed should
 *  read THIS — see SUMMARY.md (the seam sits outside this lane's OWNS). */
export async function listPublicLetters(): Promise<{ key: string; subject: string }[]> {
  const out: { key: string; subject: string }[] = [];
  for (const k of await listLetterKeys()) {
    const o = await getLetterOverride(k);
    if (audienceOf(k, o) !== "public") continue;
    const tpl = o ?? LETTER_DEFAULTS[k as LetterKey];
    if (tpl) out.push({ key: k, subject: tpl.subject });
  }
  return out;
}

/** letter-markdown → shell-ready html: escape first, then **bold**,
 *  *italic*, [text](url), ![alt](image-url), blank-line paragraphs.
 *  Emoji pass through untouched — type them right in. */
/* TASK-494 — the ONE escape for letter markup: &, <, > and `"` (a quote
 *  must never close the attribute a regex or the shell writes the value
 *  into; &quot; renders identically in browsers and mail clients). The
 *  same shape lead-magnet.ts / reading-letters.ts already keep. */
const escHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* TASK-494 — the directive URL policy: T-227's link rule at the directive
 *  parse boundary (T-491's security review named the gap). A !hero /
 *  !section / !cta URL admits a single-`/` site path or an explicit
 *  https:// URL ONLY; anything else (javascript:, http:, a bare word, a
 *  scheme-relative //host) fails and the WHOLE directive line falls
 *  through to the plain body as literal text — never an attribute. */
const admitsDirectiveUrl = (u: string) => u.startsWith("https://") || (u.startsWith("/") && !u.startsWith("//"));

/** T-638: the numbered replay list. Three cells per row (number, title, and
 *  a NEW cell that never wraps), so the NEW mark stays on the title's first
 *  line at 390 instead of dropping to a line of its own. Literal hex and
 *  inline style are the mail shell's idiom. Titles arrive already escaped. */
function itemsPanel(run: { title: string; isNew: boolean }[]): string {
  const cell = "padding:12px 0;color:#E9E2F2;font-size:15px;line-height:1.5;vertical-align:top;";
  const rows = run
    .map((r, i) => {
      const edge = i < run.length - 1 ? "border-bottom:1px solid #3d3747;" : "";
      const mark = r.isNew
        ? `<span style="display:inline-block;padding:2px 8px;border-radius:10px;background:#C56E8B;color:#2E0E1D;font-size:11px;font-weight:bold;letter-spacing:1px;white-space:nowrap;">NEW</span>`
        : "";
      return (
        `<tr><td style="padding:12px 10px 12px 14px;${edge}color:#E7B2C3;font-size:13px;font-weight:bold;width:24px;vertical-align:top;">${i + 1}</td>` +
        `<td style="${cell}${edge}">${r.title}</td>` +
        `<td style="${cell}${edge}padding-left:10px;padding-right:14px;width:1%;white-space:nowrap;text-align:right;">${mark}</td></tr>`
      );
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 1.6em;background:#221e2b;border-radius:10px;">${rows}</table>`;
}

/** The width of the words column in the rich shell (600 - 2 x 34 padding). */
const COLUMN_PX = 532;
/** The rich shell's full width. */
const SHELL_PX = 600;

/** Love's pictures (2026-12-10). Table-safe for every inbox: a real <img>
 *  with a width ATTRIBUTE (Outlook reads only that), width:100% and
 *  height:auto for phones, display:block (no gap under it), a bgcolor on
 *  the cell so a client that blocks pictures shows the letter's own panel,
 *  and alt words styled to read on it. Every value arrives escaped. */
function pictureBlock(p: { kind: "img" | "banner"; src: string; alt: string; link?: string }): string {
  const w = p.kind === "banner" ? SHELL_PX : COLUMN_PX;
  const radius = p.kind === "banner" ? "" : "border-radius:10px;";
  const img = `<img src="${p.src}" width="${w}" alt="${p.alt}" style="display:block;width:100%;max-width:${w}px;height:auto;border:0;outline:none;text-decoration:none;${radius}color:#E9E2F2;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.4;"/>`;
  const inner = p.link ? `<a href="${p.link}" target="_blank" style="text-decoration:none;">${img}</a>` : img;
  if (p.kind === "banner") {
    return richBodyBreak(`<tr><td bgcolor="#0e0c18" align="center" style="background:#0e0c18;padding:0;font-size:0;line-height:0;">${inner}</td></tr>`);
  }
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 1.15em;border-collapse:collapse;"><tr><td align="center" bgcolor="#2b2733" style="background:#2b2733;padding:0;">${inner}</td></tr></table>`;
}

/** The rich assembly: directives lift the letter into the news shell;
 *  a directive-free letter keeps riding the plain brand shell. */
export function letterHtml(body: string, opts?: { unsubscribeUrl?: string; webUrl?: string }): string {
  let heroUrl: string | undefined;
  const sections: LetterSection[] = [];
  let cta: { label: string; href: string; width?: number } | undefined;
  /* TASK-601 round 2 (the Admiral's B on the forge render): the POSITIONAL
     button. richShell carries ONE end-of-letter cta; a `!pill: Label | /link`
     line renders the same cta-variant pill inline, centered, exactly where
     the line sits in the body (the mechanism the T-603 mockup recommended).
     The line becomes a placeholder paragraph, swapped for the pill after
     bodyToHtml; the same T-494 escaping and directive-URL policy as !cta. */
  const pills: { label: string; href: string }[] = [];
  /* T-638: `!item: Title` / `!item: Title | NEW` lines. A run of consecutive
     item lines becomes ONE numbered list panel (the replays catch-up letter),
     placed where the first line of the run sits. */
  const itemRuns: { title: string; isNew: boolean }[][] = [];
  let inItemRun = false;
  /* Love's pictures (2026-12-10): `!img:` / `!banner:` lines, swapped in
     after bodyToHtml exactly like the pills. A banner needs the rich shell
     (it breaks the words cell), so any picture lifts the letter into it. */
  const pictures: { kind: "img" | "banner"; src: string; alt: string; link?: string }[] = [];
  const plain: string[] = [];

  for (const line of body.split("\n")) {
    const t = line.trim();
    const hero = /^!hero:\s*(\S+)/.exec(t);
    const sec = /^!section:\s*([^|]+)\|([^|]*)\|([^|]+)\|(.+)$/.exec(t);
    const c = /^!cta:\s*([^|]+)\|(.+)$/.exec(t);
    const p = /^!pill:\s*([^|]+)\|(.+)$/.exec(t);
    const it = /^!item:\s*(.+?)(?:\s*\|\s*NEW)?$/.exec(t);
    /* TASK-494: every directive value is escaped BEFORE it reaches
     * richShell (directives bypass bodyToHtml entirely), and every URL
     * field passes the policy first — a failed line ships as literal
     * text, the T-227 fallback shape. */
    if (it) {
      const entry = { title: escHtml(it[1].replace(/\|/g, " ").replace(/\s+/g, " ").trim()), isNew: /\|\s*NEW$/.test(t) };
      if (!inItemRun) {
        plain.push(`@@ITEMS${itemRuns.length}@@`);
        itemRuns.push([]);
        inItemRun = true;
      }
      itemRuns[itemRuns.length - 1].push(entry);
      continue;
    }
    inItemRun = false;
    const pic = parsePictureDirective(t);
    if (pic && pic.url && (pic.kind === "img" || pic.kind === "banner")) {
      const abs = (u: string) => (u.startsWith("/") ? `${siteBase()}${u}` : u);
      plain.push(`@@PIC${pictures.length}@@`);
      pictures.push({ kind: pic.kind, src: escHtml(abs(pic.url)), alt: escHtml(pic.alt ?? ""), link: pic.link ? escHtml(abs(pic.link)) : undefined });
      continue;
    }
    if (hero && admitsDirectiveUrl(hero[1])) heroUrl = escHtml(hero[1]);
    else if (sec && admitsDirectiveUrl(sec[3].trim()) && (!sec[2].trim() || admitsDirectiveUrl(sec[2].trim())))
      sections.push({
        title: escHtml(sec[1].trim()),
        image: sec[2].trim() ? escHtml(sec[2].trim()) : undefined,
        href: escHtml(sec[3].trim()),
        blurb: escHtml(sec[4].trim()),
      });
    else if (c && admitsDirectiveUrl(c[2].trim())) cta = { label: escHtml(c[1].trim()), href: escHtml(c[2].trim()) };
    else if (p && admitsDirectiveUrl(p[2].trim())) {
      plain.push(`@@PILL${pills.length}@@`);
      pills.push({ label: escHtml(p[1].trim()), href: escHtml(p[2].trim()) });
    } else plain.push(line);
  }

  let bodyHtml = bodyToHtml(plain.join("\n").trim());
  /* T-633 (his pin on the trial letter: "buttons should be same sizes and
     centered"). A <table> cannot sit inside a <p> (the parser closes the <p>
     and the pill falls LEFT), so each pill rides its own centred table row.
     ONE width for all: the widest label sets it, estimated at 12.5px per
     character (15px bold Arial caps + 2px letter-spacing) plus the 60px side
     padding, floored at 220px and capped at 520px; max-width:100% lets a
     phone shrink it. A fixed px width is the mail-client-safe way (tables and
     inline styles only, no flex). */
  const plainLen = (l: string) => l.replace(/&[#\w]+;/g, "x").length;
  const pillWidth = Math.min(520, Math.max(220, Math.ceil(Math.max(0, ...pills.map((x) => plainLen(x.label))) * 12.5) + 60));
  if (cta && pills.length) cta = { ...cta, width: Math.min(520, Math.max(pillWidth, Math.ceil(plainLen(cta.label) * 12.5) + 60)) };
  pills.forEach((pl, i) => {
    const block = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" align="center" style="width:100%;margin:0 0 1.15em;"><tr><td align="center" style="text-align:center;">${pill(pl.href, pl.label, "lg", "cta", pillWidth)}</td></tr></table>`;
    const wrapped = `<p style="margin:0 0 1.15em;line-height:1.75;">@@PILL${i}@@</p>`;
    /* the placeholder normally stands alone in its own paragraph; if a hand
       wrote it beside other text, close the paragraph around the block so a
       table is never inside a <p> */
    bodyHtml = bodyHtml.includes(wrapped)
      ? bodyHtml.replace(wrapped, block)
      : bodyHtml.replace(`@@PILL${i}@@`, `</p>${block}<p style="margin:0 0 1.15em;line-height:1.75;">`);
  });
  itemRuns.forEach((run, i) => {
    const wrapped = `<p style="margin:0 0 1.15em;line-height:1.75;">@@ITEMS${i}@@</p>`;
    const panel = itemsPanel(run);
    bodyHtml = bodyHtml.includes(wrapped) ? bodyHtml.replace(wrapped, panel) : bodyHtml.replace(`@@ITEMS${i}@@`, panel);
  });
  pictures.forEach((pic, i) => {
    const wrapped = `<p style="margin:0 0 1.15em;line-height:1.75;">@@PIC${i}@@</p>`;
    const block = pictureBlock(pic);
    bodyHtml = bodyHtml.includes(wrapped)
      ? bodyHtml.replace(wrapped, block)
      : bodyHtml.replace(new RegExp(`(?:<br/>)?@@PIC${i}@@(?:<br/>)?`), `</p>${block}<p style="margin:0 0 1.15em;line-height:1.75;">`);
  });
  // a picture written right under a line of words leaves an empty paragraph behind: drop it
  if (pictures.length) bodyHtml = bodyHtml.replace(/<p style="margin:0 0 1\.15em;line-height:1\.75;">\s*<\/p>/g, "");
  if (!heroUrl && sections.length === 0 && !cta && pictures.length === 0) {
    return brandShell(bodyHtml, opts);
  }
  return richShell({ heroUrl, bodyHtml, sections, cta, unsubscribeUrl: opts?.unsubscribeUrl, webUrl: opts?.webUrl });
}

/* TASK-214: the link rides the popup's rose now — T-121's pink pass repainted
 * the gold token family site-wide (gold-is-money law: decorative gold in the
 * letter mail follows the rose family, never money gold); #E7B2C3 is
 * --rose/--gold's night value, ~8-10:1 on both the letter mail's dark panel
 * and ground (measured, mail.ts). */
export function bodyToHtml(body: string): string {
  // a pasted Windows line ending (\r\n) would otherwise survive as a stray
  // \r inside a paragraph's <br/> line — normalize before anything else so
  // paste always keeps exactly the breaks it showed on screen
  const normalized = body.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  /* TASK-494: escHtml gains `"` -> `&quot;` — the URL regexes below admit
   * a quote into the attribute they write (`href="${href}"`,
   * `<img src="$2" ...>`), so the quote itself must never survive raw. */
  const esc = escHtml(normalized);
  const inline = esc
    .replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<img src="$2" alt="$1" style="max-width:100%;border-radius:12px"/>')
    /* TASK-227 — a link can also point at a site path: `[text](/rooms/x)`
     * (a single leading slash, no scheme) rides through siteBase() so it
     * survives the onecocreation.com DNS cutover with no edit (siteBase()
     * reads NEXT_PUBLIC_SITE_URL → VERCEL_PROJECT_PRODUCTION_URL →
     * localhost, per call — see mail.ts's abs()). `//host/x` (scheme-
     * relative, a phishing-style off-site jump) is deliberately EXCLUDED —
     * only exactly one leading slash counts as "the site". Anything else
     * (`javascript:`, `mailto:`, a bare word, `//`) fails the match and
     * ships as the original literal `[text](url)` text, same as today. */
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+|\/(?!\/)[^)\s]*)\)/g, (_m, label: string, url: string) => {
      const href = url.startsWith("http") ? url : `${siteBase()}${url}`;
      return `<a href="${href}" style="color:#E7B2C3">${label}</a>`;
    })
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\*([^*\n]+)\*/g, "<i>$1</i>");
  // inline margins ON the paragraph — site CSS resets and stricter mail
  // clients both eat default margins (the Admiral's no-spacing report)
  return inline
    .split(/\n\s*\n/)
    .filter((p) => p.trim().length > 0)
    .map((p) => `<p style="margin:0 0 1.15em;line-height:1.75;">${p.trim().replace(/\n/g, "<br/>")}</p>`)
    .join("\n");
}

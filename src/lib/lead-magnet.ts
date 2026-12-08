import { unsubscribeUrl, siteBase } from "@/lib/subscribers";
import { sendMail, brandShell } from "@/lib/mail";
import { enqueue } from "@/lib/mail-queue";
import { getLetterOverride, letterHtml, LETTER_DEFAULTS } from "@/lib/letters";
import { getSiteConfig } from "@/lib/site-config";
import { READING_PAGE_PATH, READING_ROOM_PATH } from "@/lib/reading-room";

/**
 * THE WELCOME LETTERS, one home (Love's walk found the gap, 0018.05.15):
 * the newsletter door sent the meditation but the JOIN door only added the
 * subscriber — a member who joined without touching the form never got her
 * gift. Both doors now pour from this jug.
 *
 * S2: the gold CTA pills below stay literal — decorative gold awaits the
 * taste-maker's ruling (gold law); their #fff ink has no token twin.
 */

/** "Unzip Into the New You" — the promise on every form, sent immediately. */
export async function sendLeadMagnetLetter(email: string): Promise<void> {
  const unsub = unsubscribeUrl(email);
  /* TASK-491: ONE RENDER. The Download button and the Listen line live in
     the body now (the default's !cta: pair, T-492's two public paths), so a
     saved override sends exactly as previewed — no pill appended after the
     render. */
  const tpl = (await getLetterOverride("lead-magnet")) ?? LETTER_DEFAULTS["lead-magnet"];
  await sendMail("news", {
    to: email,
    subject: tpl?.subject ?? "Your free meditation: Unzip Into the New You",
    html: tpl
      ? letterHtml(tpl.body, { unsubscribeUrl: unsub })
      : brandShell(
          `<p>Welcome, beautiful soul.</p>
           <p>Here is your free guided meditation, with love:</p>
           <p><a href="${siteBase()}/audio/unzip-into-the-new-you.mp3">Listen in your browser</a></p>
           <p>With love,<br/>One Cocreation</p>`,
          { unsubscribeUrl: unsub },
        ),
    unsubscribeUrl: unsub,
  });
}

/**
 * READ WITH LOVE (TASK-126, 0018.06.16 a₿; room line TASK-132, 0018.06.17
 * a₿) — the welcome letter for the second square's email door: the weekly
 * live book reading. The room link is built from the site's meeting config
 * (getSiteConfig().meeting, T-129): rail "jitsi" → the house domain with the
 * fixed public room name `read-with-love` (guests wait for Love — she is the
 * moderator, and the letter says so); rail "vdo" (TASK-250, 0018.06.23 a₿:
 * the studio rail) → the SITE'S OWN STAGE, the free reading room
 * (READING_ROOM_PATH through siteBase(), the T-227 letter-link rule — so
 * the link survives the DNS cutover), because on the studio rail the stage
 * is where Love's camera shows (T-245); a raw `?room=` studio link would
 * land readers in an empty VDO room nobody broadcasts to. No free room in
 * the registry → the honest "coming" line. Neither rail → the same. An
 * OPTIONAL override env
 * READ_WITH_LOVE_ROOM_URL (the TASK-126 env, renamed by TASK-132 — the old
 * name is recorded in .env.example) still wins when set — SERVER-SIDE ONLY
 * (this module never reaches a client bundle). Derive-or-dash: never a fake
 * or placeholder URL, and the value itself is never echoed anywhere but the
 * letter it's meant for. The room is Love's own — no third-party meeting
 * brand appears in this letter (the studio host's name never rides in it
 * either: the stage is the site's). The day-two welcome is skipped for
 * this source — it is about the meditation.
 *
 * TASK-493 (0018.06.30): the letter joins the letters system as the
 * seeded key `read-with-love` — Love's /a/letters override wins, the
 * LETTER_DEFAULTS entry (today's words verbatim) is the floor, and the
 * body renders through letterHtml like every other sender. The
 * rail-dependent room fragment is machine-built and load-bearing, so it
 * rides the {{room}} slot under the offer-letters doctrine
 * (pwyc-letters.ts's letterFor): swapped to a marker before render,
 * substituted into the rendered html after, appended at the end when
 * Love's words leave the slot out — the door to the room can never be
 * edited away.
 */
export async function sendReadWithLoveLetter(email: string): Promise<void> {
  const unsub = unsubscribeUrl(email);
  const override = process.env.READ_WITH_LOVE_ROOM_URL?.trim();
  const { meeting } = await getSiteConfig();
  /* a URL from env or the config doc is trusted as the operator's own, but
     it rides an href — escape the two characters that could break the
     attribute */
  const esc = (url: string) => url.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const onStage = !override && meeting.rail === "vdo" && READING_ROOM_PATH !== null;
  const roomUrl = override ?? `${siteBase()}${READING_PAGE_PATH}`;
  const pill = (href: string, words: string) =>
    `<p style="margin:22px 0;"><a href="${esc(href)}"
          style="background:#b4862b;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;">
          ${words}</a></p>`;
  const roomLine = roomUrl
    ? onStage
      ? `${pill(roomUrl, "Join the reading in the Playground")}
       <p>The reading plays in the site&apos;s own Playground — sign in with this
       same email when you arrive, settle in, and the Playground lights the moment
       I begin.</p>`
      : `${pill(roomUrl, "Join the reading in Love&apos;s room")}
       <p>The room is ours — when you arrive, settle in and wait for me:
       I&apos;ll join as the moderator and we&apos;ll begin together.</p>`
    : `<p>The room link is coming — I&apos;ll send it before the first reading.</p>`;
  const tpl = (await getLetterOverride("read-with-love")) ?? LETTER_DEFAULTS["read-with-love"];
  let body = tpl?.body ?? "";
  const marker = "\u0000room\u0000";
  if (body.includes("{{room}}")) body = body.split("{{room}}").join(marker);
  else body += `\n\n${marker}`; // a slot Love left out is appended, never lost
  let html = letterHtml(body, { unsubscribeUrl: unsub });
  // a slot standing alone became its own block (valid html); inline stays inline
  html = html.split(`<p style="margin:0 0 1.15em;line-height:1.75;">${marker}</p>`).join(roomLine);
  html = html.split(marker).join(roomLine);
  await sendMail("news", {
    to: email,
    subject: tpl?.subject ?? "Read with Love: your seat",
    html,
    unsubscribeUrl: unsub,
  });
}

/** TASK-156 (0018.06.17 a₿, Love's meeting: "if they login they get the
 *  newsletter, and a welcome, free meditation"): the FIRST-sign-in welcome
 *  letter — registry key `welcome` (letters.ts), queued for the next tick.
 *  TASK-172 (0018.06.18 a₿): the default is Love's own words now, carrying
 *  a !section/!cta pair — routed through letterHtml() (not bodyToHtml() +
 *  brandShell() directly) so those directive lines actually lift into the
 *  rich shell's card + button instead of showing as literal "!cta: …" text.
 *  Love's /a/letters override still wins, untouched. */
export async function enqueueWelcomeLetter(email: string): Promise<void> {
  const unsub = unsubscribeUrl(email);
  const tpl = (await getLetterOverride("welcome")) ?? LETTER_DEFAULTS.welcome;
  await enqueue([
    {
      to: email,
      subject: tpl?.subject ?? "Welcome home",
      html: tpl
        ? letterHtml(tpl.body, { unsubscribeUrl: unsub })
        : brandShell(
            `<p>Welcome, beautiful soul.</p>
             <p>You're in — truly. Your free meditation is on its way, and the
             reading room and the commons are open whenever you are.</p>
             <p>With love,<br/>One Cocreation</p>`,
            { unsubscribeUrl: unsub },
          ),
    },
  ]);
}

/** The day-two welcome — rides the drip queue: genuinely-new list joins
 *  (the subscribe route) and first sign-ins (the email verify route,
 *  TASK-156), never repeats.
 *  TASK-172 (0018.06.18 a₿): now falls back to LETTER_DEFAULTS["welcome-day-two"]
 *  exactly like enqueueWelcomeLetter does for `welcome` — before this it
 *  never read that default at all, and this hardcoded fallback's own "little
 *  map of the field" (four bullet items) carried the two filler items the
 *  Admiral saw at the bottom of the real send: "The store — meditations,
 *  affirmations and adornments" and "Community — the rooms where the field
 *  gathers between sessions", generic list padding never named by Love's
 *  words. Routed through letterHtml() for the same directive-rendering
 *  reason as `welcome`, above. */
export async function enqueueDayTwoWelcome(email: string): Promise<void> {
  const unsub = unsubscribeUrl(email);
  const tpl = (await getLetterOverride("welcome-day-two")) ?? LETTER_DEFAULTS["welcome-day-two"];
  await enqueue([
    {
      to: email,
      notBefore: Date.now() + 24 * 3600 * 1000,
      subject: tpl?.subject ?? "Welcome to the field, a note from One Cocreation",
      html: tpl
        ? letterHtml(tpl.body, { unsubscribeUrl: unsub })
        : brandShell(
            `<p>Welcome, beautiful soul — we're so glad you're here.</p>
         <p>Yesterday the meditation found you; today is just a hello.</p>
         <p style="margin:22px 0;"><a href="${siteBase()}/memberships"
            style="background:#b4862b;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;">
            Step into the field</a></p>
         <p>With love,<br/>One Cocreation</p>`,
            { unsubscribeUrl: unsub },
          ),
    },
  ]);
}

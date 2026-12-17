import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";

/**
 * Love's letters upgrade (her notes 2026-12-08, her answers 2026-12-10).
 *
 * Pinned here:
 *  A. the groups: "All members" = free sign-ins (the first-sign-in marker or
 *     a member door's source) + live pass / tier holders + paid monthly
 *     members, one per email, on the list only; "One-week pass holders" =
 *     live grants paid by a taster (entitlementDays) order, gone when the
 *     pass runs out; key-only and off-list members counted as skipped; the
 *     picker's live counts; the send queues exactly the group with the
 *     subscribed guard; unreadable = refused, never the whole list.
 *  B. `!img:` / `!banner:`: parsing (the URL rule; a bad line stays words),
 *     table-safe email html (width attributes, bgcolor fallback, escaped
 *     alt, no script), the banner edge to edge, the web view the same render.
 *  C. link / button builders (URL rule, site paths allowed).
 *  D. insert-at-cursor helpers: the block split, change, remove, the
 *     textarea twin; the stored body stays byte-faithful.
 */

/* ── the in-memory vault ─────────────────────────────────────────────────── */

const strings = new Map<string, string>();
const sets = new Map<string, Set<string>>();
const lists = new Map<string, string[]>();
const hashes = new Map<string, Map<string, string>>();
let failTierIndex = false;

function vaultReset() {
  strings.clear();
  sets.clear();
  lists.clear();
  hashes.clear();
  failTierIndex = false;
}

function vaultCmd(cmd: [string, ...string[]]): unknown {
  const [op, k, ...rest] = cmd;
  switch (op) {
    case "GET":
      return strings.get(k) ?? null;
    case "MGET":
      return [k, ...rest].map((x) => strings.get(x) ?? null);
    case "SET":
      if (rest.includes("NX") && strings.has(k)) return null;
      strings.set(k, rest[0]);
      return "OK";
    case "DEL":
      strings.delete(k);
      return 1;
    case "SADD": {
      const s = sets.get(k) ?? new Set<string>();
      s.add(rest[0]);
      sets.set(k, s);
      return 1;
    }
    case "SREM":
      sets.get(k)?.delete(rest[0]);
      return 1;
    case "SMEMBERS":
      return [...(sets.get(k) ?? [])];
    case "LPUSH": {
      const l = lists.get(k) ?? [];
      l.unshift(...rest);
      lists.set(k, l);
      return l.length;
    }
    case "LRANGE": {
      const l = lists.get(k) ?? [];
      return l.slice(Number(rest[0]), Number(rest[1]) === -1 ? undefined : Number(rest[1]) + 1);
    }
    case "LTRIM": {
      const l = lists.get(k) ?? [];
      lists.set(k, l.slice(Number(rest[0]), Number(rest[1]) + 1));
      return "OK";
    }
    case "LLEN":
      return lists.get(k)?.length ?? 0;
    case "INCR": {
      const n = Number(strings.get(k) ?? 0) + 1;
      strings.set(k, String(n));
      return n;
    }
    case "EXPIRE":
      return 1;
    case "HSET": {
      const h = hashes.get(k) ?? new Map<string, string>();
      for (let i = 0; i + 1 < rest.length; i += 2) h.set(rest[i], rest[i + 1]);
      hashes.set(k, h);
      return 1;
    }
    case "HGETALL": {
      const h = hashes.get(k);
      return h ? Object.fromEntries(h) : {};
    }
    case "HINCRBY": {
      const h = hashes.get(k) ?? new Map<string, string>();
      const n = Number(h.get(rest[0]) ?? 0) + Number(rest[1]);
      h.set(rest[0], String(n));
      hashes.set(k, h);
      return n;
    }
    default:
      return null;
  }
}

vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async () => {} }) } }));

let cookie: string;
const lettersGET = async () => (await import("@/app/api/admin/letters/route")).GET;
const sendRoute = async () => await import("@/app/api/admin/letters/send/route");
const req = (url: string, init?: RequestInit) =>
  new Request(`http://localhost${url}`, { ...init, headers: { cookie, "Content-Type": "application/json", ...(init?.headers ?? {}) } });
const queueItems = () => (lists.get("mail:queue") ?? []).map((raw) => JSON.parse(raw) as { to: string; guard?: { kind: string } });

beforeAll(async () => {
  process.env.KV_REST_API_URL = "https://kv.example";
  process.env.KV_REST_API_TOKEN = "test-token";
  process.env.NEXT_PUBLIC_SITE_URL = "https://test-site.example";
  process.env.SEAT_SECRET = "test-seat-secret";
  process.env.MAIL_HOURLY_CAP = "100";
  const pk = getPublicKey(generateSecretKey());
  process.env.OPERATOR_NPUBS = nip19.npubEncode(pk);
  const { makeOperatorToken } = await import("@/lib/operator-auth");
  cookie = `fe-operator=${makeOperatorToken(pk)}`;
  vi.stubGlobal("fetch", async (_url: unknown, init?: { body?: string }) => {
    const cmd = JSON.parse(init?.body ?? "[]");
    if (failTierIndex && cmd[0] === "SMEMBERS" && cmd[1] === "oco:tiers:index") return new Response("down", { status: 500 });
    return Response.json({ result: vaultCmd(cmd) });
  });
});

beforeEach(() => vaultReset());

/* ── fixtures: fake people only ──────────────────────────────────────────── */

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 10, 18, 0, 0);
type Grant = { npub: string; tier: "A" | "B" | "C"; orderId: string; grantedAtMs: number; expiresAtMs?: number; revokedAtMs?: number; under?: { tier: "A" | "B" | "C"; orderId: string; expiresAtMs?: number } };
const grant = (npub: string, tier: Grant["tier"], orderId: string, extra: Partial<Grant> = {}): Grant => ({ npub, tier, orderId, grantedAtMs: NOW - DAY, ...extra });
const sub = (email: string, source: string) => ({ email, joinedAtMs: NOW - 9 * DAY, source });

const ITEMS: Record<string, { kind: string; entitlementTier?: string; entitlementDays?: number }> = {
  "weekly-one-week": { kind: "package", entitlementTier: "A", entitlementDays: 7 },
  "observer-one-week": { kind: "package", entitlementTier: "B", entitlementDays: 7 },
  "weekly-intuitive": { kind: "package", entitlementTier: "A" },
  book: { kind: "physical" },
};
const ORDERS: Record<string, { entitlementSubject?: string; contact?: { email?: string }; lineItems: { itemId: string }[] }> = {
  "o-pass-a": { entitlementSubject: "pia@example.com@email", lineItems: [{ itemId: "weekly-one-week" }] },
  "o-pass-b": { entitlementSubject: "star@nostr", contact: { email: "star@example.com" }, lineItems: [{ itemId: "observer-one-week" }] },
  "o-pass-old": { entitlementSubject: "old@example.com@email", lineItems: [{ itemId: "weekly-one-week" }] },
  "o-tier": { entitlementSubject: "tia@example.com@email", lineItems: [{ itemId: "weekly-intuitive" }, { itemId: "book" }] },
  "o-keyonly": { entitlementSubject: "moon@nostr", lineItems: [{ itemId: "weekly-one-week" }] },
};

async function build(over: Partial<Parameters<typeof import("@/lib/member-letters").buildMemberAudience>[0]> = {}) {
  const { buildMemberAudience } = await import("@/lib/member-letters");
  return buildMemberAudience({
    listed: [],
    signedIn: new Set(),
    grants: [],
    paidEmails: [],
    paidKeyOnly: 0,
    now: NOW,
    orderFor: async (id) => ORDERS[id] ?? null,
    itemFor: async (id) => ITEMS[id] ?? null,
    emailFor: async (s) => (s.endsWith("@email") ? s.slice(0, -6) : null),
    ...over,
  });
}

/* ── A. the groups ───────────────────────────────────────────────────────── */

describe("All members: who counts", () => {
  it("a FREE sign-in is a member: the first-sign-in marker, even when the list record kept an older door", async () => {
    const a = await build({ listed: [sub("fern@example.com", "footer"), sub("ivy@example.com", "meditation")], signedIn: new Set(["fern@example.com"]) });
    expect(a.recipients["members:all"]).toEqual(["fern@example.com"]);
    expect(a.groups[0].mix).toEqual({ free: 1, pass: 0, paid: 0 });
  });

  it("a member door's source counts too (welcome = first door was the sign-in, welcome-link = a key member linked her email)", async () => {
    const a = await build({ listed: [sub("w@example.com", "welcome"), sub("l@example.com", "welcome-link"), sub("f@example.com", "footer")] });
    expect(a.recipients["members:all"]).toEqual(["l@example.com", "w@example.com"]);
  });

  it("list-only souls (footer, meditation, reading) who never signed in are NOT members", async () => {
    const a = await build({ listed: [sub("a@example.com", "footer"), sub("b@example.com", "meditation"), sub("c@example.com", "reading")] });
    expect(a.groups[0]).toMatchObject({ id: "members:all", count: 0, noEmail: 0, notListed: 0 });
  });

  it("pass and tier holders with a live grant, and paid monthly members, are members; one letter per email", async () => {
    const a = await build({
      listed: [sub("pia@example.com", "footer"), sub("tia@example.com", "footer"), sub("pay@example.com", "welcome"), sub("star@example.com", "footer")],
      grants: [grant("pia@example.com@email", "A", "o-pass-a", { expiresAtMs: NOW + 3 * DAY }), grant("tia@example.com@email", "A", "o-tier", { expiresAtMs: NOW + 20 * DAY }), grant("hexstar", "B", "o-pass-b", { expiresAtMs: NOW + 2 * DAY })],
      paidEmails: ["pay@example.com", "PIA@example.com"],
    });
    expect(a.recipients["members:all"]).toEqual(["pay@example.com", "pia@example.com", "star@example.com", "tia@example.com"]);
    // paid wins the mix, then grants, then free
    expect(a.groups[0].mix).toEqual({ free: 0, pass: 2, paid: 2 });
  });

  it("revoked and lapsed grants do not count; a lapsed pass over a live membership counts as that membership", async () => {
    const a = await build({
      listed: [sub("old@example.com", "footer"), sub("rev@example.com", "footer"), sub("pia@example.com", "footer")],
      grants: [
        grant("old@example.com@email", "A", "o-pass-old", { expiresAtMs: NOW - DAY }),
        grant("rev@example.com@email", "A", "o-tier", { revokedAtMs: NOW - DAY }),
        grant("pia@example.com@email", "B", "o-pass-b", { expiresAtMs: NOW - DAY, under: { tier: "A", orderId: "o-tier", expiresAtMs: NOW + 9 * DAY } }),
      ],
    });
    expect(a.recipients["members:all"]).toEqual(["pia@example.com"]);
    expect(a.recipients["members:pass"]).toEqual([]);
  });

  it("members with no email are skipped and counted; members off the list or unsubscribed are skipped and counted", async () => {
    const a = await build({
      listed: [sub("in@example.com", "welcome")],
      grants: [grant("hexmoon", "A", "o-keyonly", { expiresAtMs: NOW + DAY }), grant("pia@example.com@email", "A", "o-pass-a", { expiresAtMs: NOW + DAY })],
      paidEmails: ["gone@example.com"],
      paidKeyOnly: 2,
    });
    expect(a.groups[0]).toMatchObject({ count: 1, noEmail: 3, notListed: 2 });
    expect(a.groups[1]).toMatchObject({ id: "members:pass", count: 0, noEmail: 1, notListed: 1 });
    const { memberGroupNote } = await import("@/lib/member-letters");
    expect(memberGroupNote(a.groups[0])).toBe(
      "1 free sign-ins, 0 pass or tier holders, 0 paid monthly · 3 signed in with a key only (no email), skipped · 2 not on the letters list or unsubscribed, skipped",
    );
  });
});

describe("One-week pass holders", () => {
  it("a live grant paid by a taster order (entitlementDays) is a pass holder; a standing tier term is not", async () => {
    const a = await build({
      listed: [sub("pia@example.com", "footer"), sub("tia@example.com", "footer"), sub("star@example.com", "footer")],
      grants: [grant("pia@example.com@email", "A", "o-pass-a", { expiresAtMs: NOW + 6 * DAY }), grant("tia@example.com@email", "A", "o-tier", { expiresAtMs: NOW + 25 * DAY }), grant("hexstar", "B", "o-pass-b", { expiresAtMs: NOW + 1 })],
    });
    expect(a.recipients["members:pass"]).toEqual(["pia@example.com", "star@example.com"]);
  });

  it("the pass runs out: the next minute she is no longer in the group (and no longer a member, with nothing under it)", async () => {
    const g = [grant("pia@example.com@email", "A", "o-pass-a", { expiresAtMs: NOW + 60_000 })];
    const listed = [sub("pia@example.com", "footer")];
    expect((await build({ listed, grants: g })).recipients["members:pass"]).toEqual(["pia@example.com"]);
    const later = await build({ listed, grants: g, now: NOW + 120_000 });
    expect(later.recipients["members:pass"]).toEqual([]);
    expect(later.recipients["members:all"]).toEqual([]);
  });

  it("a pass item for ANOTHER tier on the order does not make this grant a pass", async () => {
    const { isTasterItemFor } = await import("@/lib/member-letters");
    expect(isTasterItemFor(ITEMS["weekly-one-week"], "A")).toBe(true);
    expect(isTasterItemFor(ITEMS["weekly-one-week"], "B")).toBe(false);
    expect(isTasterItemFor(ITEMS["weekly-intuitive"], "A")).toBe(false);
    expect(isTasterItemFor(null, "A")).toBe(false);
  });
});

/* the live house: the route reads the real stores (fake vault) */
async function seedHouse() {
  const { addSubscriber, removeSubscriber } = await import("@/lib/subscribers");
  for (const [e, src] of [["fern@example.com", "footer"], ["ivy@example.com", "meditation"], ["wil@example.com", "welcome"], ["pia@example.com", "footer"], ["una@example.com", "footer"]] as const) {
    await addSubscriber(e, src);
  }
  await removeSubscriber("una@example.com"); // a pass holder who said no to letters
  strings.set("auth:email:welcomed:fern@example.com", String(NOW - 5 * DAY)); // signed in once, first door was the footer
  strings.set("store:catalog", JSON.stringify({ schemaVersion: 2, items: [{ id: "weekly-one-week", kind: "package", title: "Weekly Intuitive one week", status: "live", entitlementTier: "A", entitlementDays: 7, price: { fiat: { amount: 1100, currency: "USD" } } }] }));
  const order = (id: string, subject: string) => {
    strings.set(`store:order:${id}`, JSON.stringify({ id, schemaVersion: 2, state: "settled", lineItems: [{ itemId: "weekly-one-week", title: "Weekly Intuitive one week", qty: 1 }], entitlementSubject: subject, priceSnapshot: {}, adapterId: "square", chargeIds: [], createdAtMs: Date.now() - DAY }));
  };
  order("a1b2c3d4e5f6a1b2c3d4e5f6", "pia@example.com@email");
  order("b1b2c3d4e5f6a1b2c3d4e5f6", "una@example.com@email");
  for (const [npub, orderId] of [["pia@example.com@email", "a1b2c3d4e5f6a1b2c3d4e5f6"], ["una@example.com@email", "b1b2c3d4e5f6a1b2c3d4e5f6"]]) {
    strings.set(`oco:tier:${npub}`, JSON.stringify({ npub, tier: "A", orderId, grantedAtMs: Date.now() - DAY, expiresAtMs: Date.now() + 6 * DAY }));
    const s = sets.get("oco:tiers:index") ?? new Set<string>();
    s.add(npub);
    sets.set("oco:tiers:index", s);
  }
}

async function composeLetter() {
  const { createLetter, saveLetterOverride } = await import("@/lib/letters");
  const { key } = await createLetter({ title: "For Members", audience: "list" });
  await saveLetterOverride(key, { subject: "For my members", body: "Beautiful soul,\n\nthank you.", audience: "members" });
  return key;
}

describe("the picker and the send", () => {
  it("the picker carries All members and One-week pass holders with live counts and the skipped words", async () => {
    await seedHouse();
    const d = await (await lettersGET())(req("/api/admin/letters")).then((r) => r.json());
    const seg = (id: string) => d.segments.find((s: { source: string }) => s.source === id);
    expect(d.segments[0]).toEqual({ source: "all", count: 4 });
    expect(seg("members:all")).toMatchObject({ count: 3, group: "members", label: "All members" }); // fern (signed in), wil (welcome), pia (pass)
    expect(seg("members:all").note).toBe("2 free sign-ins, 1 pass or tier holders, 0 paid monthly · 1 not on the letters list or unsubscribed, skipped");
    expect(seg("members:pass")).toMatchObject({ count: 1, group: "members", label: "One-week pass holders" });
  });

  it("a sign-up door named members:... is never offered (it would shadow a group)", async () => {
    const { addSubscriber } = await import("@/lib/subscribers");
    await addSubscriber("odd@example.com", "members:all");
    const d = await (await lettersGET())(req("/api/admin/letters")).then((r) => r.json());
    expect(d.segments.filter((s: { source: string; group?: string }) => s.source === "members:all" && !s.group)).toEqual([]);
  });

  it("sends to exactly the group, every copy with the subscribed guard; the count must match", async () => {
    await seedHouse();
    const key = await composeLetter();
    const { POST } = await sendRoute();
    const wrong = await POST(req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "members:pass", confirm: 4 }) }));
    expect(wrong.status).toBe(409);
    expect(queueItems()).toEqual([]);
    const ok = await POST(req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "members:pass", confirm: 1 }) }));
    expect(ok.status).toBe(200);
    expect(queueItems().map((q) => q.to)).toEqual(["pia@example.com"]);
    expect(queueItems().every((q) => q.guard?.kind === "subscribed")).toBe(true);
  });

  it("All members sends to free sign-ins and pass holders on the list, never the list-only souls", async () => {
    await seedHouse();
    const key = await composeLetter();
    const { POST } = await sendRoute();
    const ok = await POST(req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "members:all", confirm: 3 }) }));
    expect(ok.status).toBe(200);
    expect(queueItems().map((q) => q.to).sort()).toEqual(["fern@example.com", "pia@example.com", "wil@example.com"]);
  });

  it("the members records unreadable: the picker shows 0 with the reason and the send is refused, never widened", async () => {
    await seedHouse();
    failTierIndex = true;
    const d = await (await lettersGET())(req("/api/admin/letters")).then((r) => r.json());
    const all = d.segments.find((s: { source: string }) => s.source === "members:all");
    expect(all).toMatchObject({ count: 0, unavailable: true });
    expect(all.note).toMatch(/could not be read/);
    const key = await composeLetter();
    const { POST } = await sendRoute();
    for (const confirm of [0, 3, 4]) {
      const res = await POST(req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "members:all", confirm }) }));
      expect(res.status).toBe(503);
    }
    expect(queueItems()).toEqual([]);
  });

  it("an unknown members group is refused, never read as a door or the whole list", async () => {
    await seedHouse();
    const key = await composeLetter();
    const { POST } = await sendRoute();
    const res = await POST(req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "members:everyone", confirm: 4 }) }));
    expect(res.status).toBe(400);
    expect(queueItems()).toEqual([]);
  });

  it("the picker order is Love's: Public, All members, pass holders, the three tiers, All paid members (doors folded away)", async () => {
    const { orderPickerRows, segmentWords } = await import("@/app/a/letters/[key]/page");
    const rows = orderPickerRows([
      { source: "footer" }, { source: "paid:all", group: "paid" }, { source: "paid:C", group: "paid" }, { source: "members:pass", group: "members" },
      { source: "paid:A", group: "paid" }, { source: "all" }, { source: "paid:B", group: "paid" }, { source: "members:all", group: "members" },
    ]);
    expect(rows.map((r) => r.source)).toEqual(["all", "members:all", "members:pass", "paid:A", "paid:B", "paid:C", "paid:all"]);
    expect(segmentWords("members:all")).toBe("All members");
    expect(segmentWords("members:pass")).toBe("One-week pass holders");
  });
});

/* ── B. pictures in the letter language ──────────────────────────────────── */

describe("!img and !banner: parsing", () => {
  it("reads the address, the words and the optional link", async () => {
    const { parsePictureDirective, parseDirective } = await import("@/lib/letter-model");
    expect(parsePictureDirective("!img: /p/lake.jpg | Love by the lake | /memberships")).toEqual({ kind: "img", url: "/p/lake.jpg", alt: "Love by the lake", link: "/memberships" });
    expect(parsePictureDirective("!banner: https://cdn.example/b.png")).toEqual({ kind: "banner", url: "https://cdn.example/b.png", alt: "", link: undefined });
    expect(parsePictureDirective("  !banner: /b.png |  |  ")).toMatchObject({ kind: "banner", alt: "", link: undefined });
    expect(parseDirective("!img: /p.jpg | a")?.kind).toBe("img");
    expect(parseDirective("!pill: Join | /classes")?.kind).toBe("pill");
  });

  it("a bad address or link is not a picture: the line stays words", async () => {
    const { parsePictureDirective } = await import("@/lib/letter-model");
    for (const bad of ["!img: javascript:alert(1) | x", "!img: http://plain.example/x.jpg", "!img: //evil.example/x.jpg", "!img: picture.jpg", "!banner: /ok.jpg | x | javascript:alert(1)", "!img: /a b.jpg", "!img:"]) {
      expect(parsePictureDirective(bad)).toBeNull();
    }
  });
});

describe("!img and !banner: the email", () => {
  it("an inline picture is a table with a width attribute, a bgcolor fallback and escaped words; it lifts the letter into the rich shell", async () => {
    const { letterHtml } = await import("@/lib/letters");
    const html = letterHtml('Hello\n\n!img: /p/lake.jpg | Love "by" <the> lake & sky | /memberships\n\nBye');
    expect(html).toContain('<img src="https://test-site.example/p/lake.jpg" width="532" alt="Love &quot;by&quot; &lt;the&gt; lake &amp; sky"');
    expect(html).toContain('bgcolor="#2b2733"');
    expect(html).toContain('<a href="https://test-site.example/memberships" target="_blank"');
    expect(html).toContain("height:auto");
    expect(html).toContain("MEMBERSHIPS"); // the rich shell's header
    expect(html).not.toMatch(/<script|javascript:|onerror=/i);
    // the picture sits between the two paragraphs, never inside one
    expect(html.indexOf("Hello")).toBeLessThan(html.indexOf("lake.jpg"));
    expect(html.indexOf("lake.jpg")).toBeLessThan(html.indexOf("Bye"));
    expect(html).not.toMatch(/<p[^>]*>\s*<table/);
  });

  it("a banner closes the words cell and runs the full 600px row, then the words go on", async () => {
    const { letterHtml } = await import("@/lib/letters");
    const { RICH_BODY_TD } = await import("@/lib/mail");
    const html = letterHtml("First part\n\n!banner: https://cdn.example/sep.png | Stars\n\nSecond part");
    expect(html).toContain('<tr><td bgcolor="#0e0c18" align="center" style="background:#0e0c18;padding:0;font-size:0;line-height:0;"><img src="https://cdn.example/sep.png" width="600" alt="Stars"');
    const cells = html.split(`<tr><td style="${RICH_BODY_TD}">`).length - 1;
    expect(cells).toBe(2); // one words cell before, one after
    expect(html.indexOf("First part")).toBeLessThan(html.indexOf("sep.png"));
    expect(html.indexOf("sep.png")).toBeLessThan(html.indexOf("Second part"));
  });

  it("a banner first or last leaves no empty words cell behind", async () => {
    const { letterHtml } = await import("@/lib/letters");
    const { RICH_BODY_TD } = await import("@/lib/mail");
    const html = letterHtml("!banner: /top.png | Top\n\nWords\n\n!banner: /end.png | End");
    expect(html.split(`<tr><td style="${RICH_BODY_TD}">`).length - 1).toBe(1);
    expect(html).not.toMatch(new RegExp(`<td style="${RICH_BODY_TD.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&")}">\\s*</td>`));
  });

  it("a picture written right under a line of words still stands alone (no empty paragraph)", async () => {
    const { letterHtml } = await import("@/lib/letters");
    const html = letterHtml("Hello there\n!img: /a.png | A\nMore words");
    expect(html).not.toContain("@@PIC");
    expect(html).not.toMatch(/<p style="margin:0 0 1\.15em;line-height:1\.75;">\s*<\/p>/);
    expect(html).not.toMatch(/<p[^>]*>[^<]*<table/);
  });

  it("a bad picture line ships as plain words, never as an attribute", async () => {
    const { letterHtml } = await import("@/lib/letters");
    const html = letterHtml('!img: javascript:alert(1) | "><script>x</script>');
    expect(html).not.toMatch(/<script>|<img src="javascript/i);
    expect(html).toContain("!img: javascript:alert(1) | &quot;&gt;&lt;script&gt;");
  });

  it("letters with no pictures render byte for byte as before (no new shell)", async () => {
    const { letterHtml } = await import("@/lib/letters");
    const html = letterHtml("Just words.\n\nWith love.");
    expect(html).not.toContain("MEMBERSHIPS");
  });
});

/* ── C. link and button builders ─────────────────────────────────────────── */

describe("Insert link / Insert button", () => {
  it("a plain link is the letter's own Markdown; a site path is allowed; a bad address is refused in plain words", async () => {
    const { linkMarkdown, buttonLine, LINK_REFUSAL } = await import("@/lib/letter-model");
    expect(linkMarkdown("the replay", "/classes/heart-field")).toEqual({ ok: true, line: "[the replay](/classes/heart-field)" });
    expect(linkMarkdown("", "https://youtu.be/x")).toEqual({ ok: true, line: "[https://youtu.be/x](https://youtu.be/x)" });
    expect(linkMarkdown("x", "javascript:alert(1)")).toEqual({ ok: false, reason: LINK_REFUSAL });
    expect(linkMarkdown("x", "//evil.example")).toEqual({ ok: false, reason: LINK_REFUSAL });
    expect(linkMarkdown("x", "http://plain.example")).toEqual({ ok: false, reason: LINK_REFUSAL });
    expect(buttonLine("Join | the class", "/classes")).toEqual({ ok: true, line: "!pill: Join the class | /classes" });
    expect(buttonLine("  ", "/classes").ok).toBe(false);
    expect(buttonLine("Go", "mailto:x@example.com").ok).toBe(false);
  });

  it("the picture line: words cleaned of bars and breaks, addresses checked", async () => {
    const { pictureLine, altFromFileName } = await import("@/lib/letter-model");
    expect(pictureLine({ layout: "banner", url: "/letter-pictures/ab12cd34-stars.jpg", alt: "Stars | over\nthe sea", link: "" })).toEqual({ ok: true, line: "!banner: /letter-pictures/ab12cd34-stars.jpg | Stars over the sea" });
    expect(pictureLine({ layout: "img", url: "https://cdn.example/p.png", alt: "A", link: "/memberships" })).toEqual({ ok: true, line: "!img: https://cdn.example/p.png | A | /memberships" });
    expect(pictureLine({ layout: "img", url: "data:image/png;base64,xx", alt: "A" }).ok).toBe(false);
    expect(pictureLine({ layout: "img", url: "/p.png", alt: "A", link: "javascript:x" }).ok).toBe(false);
    expect(altFromFileName("love_by-the-lake.JPG")).toBe("Love by the lake");
    expect(altFromFileName("ab12cd34-sunrise.webp")).toBe("Sunrise");
  });
});

/* ── D. insert at the cursor ─────────────────────────────────────────────── */

const doc = (...paras: string[]) => ({ type: "doc" as const, content: paras.map((t) => ({ type: "paragraph" as const, content: t ? [{ type: "text" as const, text: t }] : [] })) });

describe("insert at the cursor", () => {
  it("the block splits at the cursor and the line stands alone between the two halves", async () => {
    const { parseLetter, insertLineAt, serializeLetter, parseDirective } = await import("@/lib/letter-model");
    const m = parseLetter("Hello there.\n\nSecond paragraph.");
    const r = insertLineAt(m, 0, doc("Hello there."), "!img: /p.png | Lake", doc("Second paragraph."));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(serializeLetter(r.model)).toBe("Hello there.\n\n!img: /p.png | Lake\n\nSecond paragraph.");
    expect(r.model.segments.map((s) => s.kind)).toEqual(["text", "directive", "text"]);
    expect(parseDirective("!img: /p.png | Lake")?.kind).toBe("img");
  });

  it("a cursor in the middle of a paragraph splits the words there", async () => {
    const { parseLetter, insertLineAt, serializeLetter } = await import("@/lib/letter-model");
    const m = parseLetter("One two");
    const r = insertLineAt(m, 0, doc("One"), "!pill: Join | /classes", doc("two"));
    expect(r.ok && serializeLetter(r.model)).toBe("One\n\n!pill: Join | /classes\n\ntwo");
  });

  it("refuses a line that is not a picture or button, and words it cannot keep", async () => {
    const { parseLetter, insertLineAt, REFUSE_STAR_OR_BRACKET } = await import("@/lib/letter-model");
    const m = parseLetter("Hi");
    expect(insertLineAt(m, 0, doc("Hi"), "!img: javascript:x", doc()).ok).toBe(false);
    expect(insertLineAt(m, 0, doc("a *b* c"), "!img: /p.png | x", doc())).toEqual({ ok: false, reason: REFUSE_STAR_OR_BRACKET });
  });

  it("Change rewrites the line in place; Remove joins the words on each side back up", async () => {
    const { parseLetter, replaceDirectiveAt, removeDirectiveAt, serializeLetter } = await import("@/lib/letter-model");
    const m = parseLetter("Before\n\n!banner: /a.png | A\n\nAfter");
    const c = replaceDirectiveAt(m, 1, "!img: /b.png | B | /x");
    expect(c.ok && serializeLetter(c.model)).toBe("Before\n\n!img: /b.png | B | /x\n\nAfter");
    expect(serializeLetter(removeDirectiveAt(m, 1))).toBe("Before\n\nAfter");
    expect(replaceDirectiveAt(m, 0, "!img: /b.png").ok).toBe(false);
  });

  it("an untouched letter with pictures and pills writes back byte for byte", async () => {
    const { parseLetter, serializeLetter, directivesOf } = await import("@/lib/letter-model");
    const body = "!hero: /h.webp\n\nHi\n!pill: Go | /x\n\n!banner: /b.png | B\n\n!cta: End | /y";
    const m = parseLetter(body);
    expect(serializeLetter(m)).toBe(body);
    // the positional lines never move into the legacy fixed places
    const d = directivesOf(m);
    expect(d.hero).toBe("/h.webp");
    expect(d.cta?.label).toBe("End");
    expect(d.cards).toEqual([]);
  });

  it("the textarea twin puts the line on its own line at the caret, never doubling blank lines", async () => {
    const { insertLineAtCaret } = await import("@/lib/letter-model");
    expect(insertLineAtCaret("Hello world", 5, "!img: /p.png | P")).toEqual({ text: "Hello\n\n!img: /p.png | P\n\nworld", caret: "Hello\n\n!img: /p.png | P".length });
    expect(insertLineAtCaret("Para one\n\n", 10, "!pill: Go | /x").text).toBe("Para one\n\n!pill: Go | /x");
    expect(insertLineAtCaret("", 0, "!banner: /b.png | B").text).toBe("!banner: /b.png | B");
    expect(insertLineAtCaret("A\n\nB", 1, "!pill: Go | /x").text).toBe("A\n\n!pill: Go | /x\n\nB");
  });
});

describe("the picture upload rules", () => {
  it("pictures only, and a big one is drawn at most 1200 wide keeping its shape", async () => {
    const { letterPictureType, fitWidth, LETTER_PICTURE_MAX_WIDTH } = await import("@/lib/letter-pictures");
    expect(letterPictureType("image/jpeg")).toBe(".jpg");
    expect(letterPictureType("image/svg+xml")).toBeNull();
    expect(letterPictureType("application/pdf")).toBeNull();
    expect(letterPictureType("x.JPEG")).toBe(".jpg");
    expect(LETTER_PICTURE_MAX_WIDTH).toBe(1200);
    expect(fitWidth(4000, 3000)).toEqual({ width: 1200, height: 900 });
    expect(fitWidth(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it("the upload route is operator only and refuses a non-picture", async () => {
    const { POST, GET } = await import("@/app/api/admin/letters/pictures/route");
    const anon = await GET(new Request("http://localhost/api/admin/letters/pictures"));
    expect(anon.status).toBe(401);
    const fd = new FormData();
    fd.append("file", new File(["<svg onload=alert(1)>"], "x.svg", { type: "image/svg+xml" }));
    const res = await POST(new Request("http://localhost/api/admin/letters/pictures", { method: "POST", body: fd, headers: { cookie } }));
    expect(res.status).toBe(415);
  });
});

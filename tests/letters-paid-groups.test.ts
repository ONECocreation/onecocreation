import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";

/**
 * pac's ruling (2026-12-07): Love can mail her PAID members from the Letters
 * room: "All paid members", and one group per tier (Weekly Intuitive,
 * Observer, Evening Star), each the member's CURRENT tier only.
 *
 * Pinned here: the paid rule (active · past_due in grace · cancelling while
 * paid through; never pending/canceled/paused/refunded) · the groups and
 * their live counts · key-only members skipped and counted · members off
 * the letters list or unsubscribed never mailed · the send-time subscribed
 * guard still drops a copy whose member leaves while it waits · test copy,
 * scheduling, cancel and the hourly cap unchanged for the paid groups ·
 * memberships off or unreadable = an honest 0 and a refused send, never the
 * whole list · operator only · no addresses in the logs.
 */

/* ── the in-memory vault (the same shape tests/letters-send.test.ts uses) ── */

const strings = new Map<string, string>();
const sets = new Map<string, Set<string>>();
const lists = new Map<string, string[]>();
const hashes = new Map<string, Map<string, string>>();
let failSubIndex = false;

function vaultReset() {
  strings.clear();
  sets.clear();
  lists.clear();
  hashes.clear();
  failSubIndex = false;
}

function vaultCmd(cmd: [string, ...string[]]): unknown {
  const [op, k, ...rest] = cmd;
  switch (op) {
    case "GET":
      return strings.get(k) ?? null;
    case "SET":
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
    case "SCARD":
      return sets.get(k)?.size ?? 0;
    case "LPUSH": {
      const l = lists.get(k) ?? [];
      l.unshift(...rest);
      lists.set(k, l);
      return l.length;
    }
    case "RPOP":
      return lists.get(k)?.pop() ?? null;
    case "LLEN":
      return lists.get(k)?.length ?? 0;
    case "LRANGE": {
      const l = lists.get(k) ?? [];
      return l.slice(Number(rest[0]), Number(rest[1]) + 1);
    }
    case "LTRIM": {
      const l = lists.get(k) ?? [];
      lists.set(k, l.slice(Number(rest[0]), Number(rest[1]) + 1));
      return "OK";
    }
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

const sentMail: { to: string; subject: string }[] = [];
vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({
      sendMail: async (args: (typeof sentMail)[number]) => {
        sentMail.push(args);
      },
    }),
  },
}));

let cookie: string;
const lettersGET = async () => (await import("@/app/api/admin/letters/route")).GET;
const sendRoute = async () => await import("@/app/api/admin/letters/send/route");

const req = (url: string, init?: RequestInit, withCookie = true) =>
  new Request(`http://localhost${url}`, {
    ...init,
    headers: { ...(withCookie ? { cookie } : {}), "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });

const queueItems = () =>
  (lists.get("mail:queue") ?? []).map((raw) => JSON.parse(raw) as { to: string; subject: string; notBefore?: number; guard?: { kind: string }; sendId?: string });

beforeAll(async () => {
  process.env.KV_REST_API_URL = "https://kv.example";
  process.env.KV_REST_API_TOKEN = "test-token";
  process.env.NEXT_PUBLIC_SITE_URL = "https://test-site.example";
  process.env.SEAT_SECRET = "test-seat-secret";
  process.env.MAIL_HOURLY_CAP = "2";
  process.env.SMTP_HOST = "smtp.example";
  process.env.SMTP_USER_NEWS = "news@example";
  process.env.SMTP_PASS_NEWS = "test";
  const pk = getPublicKey(generateSecretKey());
  process.env.OPERATOR_NPUBS = nip19.npubEncode(pk);
  const { makeOperatorToken } = await import("@/lib/operator-auth");
  cookie = `fe-operator=${makeOperatorToken(pk)}`;
  vi.stubGlobal("fetch", async (_url: unknown, init?: { body?: string }) => {
    const cmd = JSON.parse(init?.body ?? "[]");
    if (failSubIndex && cmd[0] === "SMEMBERS" && cmd[1] === "oco:sub:index") {
      return new Response("down", { status: 500 });
    }
    return Response.json({ result: vaultCmd(cmd) });
  });
});

beforeEach(() => {
  vaultReset();
  sentMail.length = 0;
});

/* ── fixtures: fake members only ─────────────────────────────────────────── */

const DAY = 86_400_000;
let seq = 0;
function subRec(subject: string, tier: "A" | "B" | "C", status: string, extra: Record<string, unknown> = {}) {
  seq += 1;
  return {
    subscriptionId: `fixture-sub-${String(seq).padStart(4, "0")}`,
    subject,
    grantKey: subject,
    tier,
    variant: "standard",
    planVariationId: "fixture-plan",
    squareCustomerId: "fixture-cust",
    cardId: "fixture-card",
    status,
    chargedThroughMs: Date.now() + 10 * DAY,
    expiresAtMs: Date.now() + 10 * DAY,
    createdAtMs: Date.now() - seq * 1000,
    updatedAtMs: Date.now(),
    ...extra,
  };
}

function putSub(rec: ReturnType<typeof subRec>) {
  strings.set(`oco:sub:rec:${rec.subscriptionId}`, JSON.stringify(rec));
  const s = sets.get("oco:sub:index") ?? new Set<string>();
  s.add(rec.subscriptionId);
  sets.set("oco:sub:index", s);
}

async function membershipsOn(on = true) {
  const { saveSiteConfig } = await import("@/lib/site-config");
  await saveSiteConfig({ features: { subscriptions: on } } as never);
}

/** A small house: three on the list and paid, one paid but unsubscribed,
 *  one paid but never on the list, one key-only, and the unpaid statuses. */
async function seedHouse() {
  const { addSubscriber, removeSubscriber } = await import("@/lib/subscribers");
  for (const e of ["ana@example.com", "ben@example.com", "cleo@example.com", "dee@example.com", "free@example.com", "pend@example.com"]) {
    await addSubscriber(e, "welcome");
  }
  await removeSubscriber("dee@example.com"); // paid, but said no to letters

  putSub(subRec("ana@example.com@email", "A", "active"));
  putSub(subRec("ben@example.com@email", "B", "past_due", { expiresAtMs: Date.now() + DAY })); // in grace
  putSub(subRec("cleo@example.com@email", "C", "cancelling", { expiresAtMs: Date.now() + 5 * DAY })); // still paid through
  putSub(subRec("dee@example.com@email", "A", "active")); // unsubscribed
  putSub(subRec("eve@example.com@email", "B", "active")); // never joined the letters list
  putSub(subRec("lumen@nostr", "C", "active")); // key-only: no address
  putSub(subRec("pend@example.com@email", "A", "pending"));
  putSub(subRec("gone@example.com@email", "B", "canceled"));
  putSub(subRec("paws@example.com@email", "C", "paused"));
  putSub(subRec("refd@example.com@email", "A", "refunded"));
}

async function composeLetter() {
  const { createLetter, saveLetterOverride } = await import("@/lib/letters");
  const { key } = await createLetter({ title: "For My Members", audience: "list" });
  await saveLetterOverride(key, { subject: "For my members", body: "Beautiful soul,\n\nthank you.", audience: "members" });
  return key;
}

/* ── the paid rule ───────────────────────────────────────────────────────── */

describe("the paid rule", () => {
  it("active counts; past_due only in grace; cancelling only while paid through; the rest never", async () => {
    const { isPaidRecord, PAID_STATUSES } = await import("@/lib/paid-letters");
    const now = Date.now();
    expect(PAID_STATUSES).toEqual(["active", "past_due", "cancelling"]);
    expect(isPaidRecord({ status: "active", expiresAtMs: now + DAY }, now)).toBe(true);
    expect(isPaidRecord({ status: "past_due", expiresAtMs: now + 1000 }, now)).toBe(true);
    expect(isPaidRecord({ status: "past_due", expiresAtMs: now - 1000 }, now)).toBe(false); // grace ran out
    expect(isPaidRecord({ status: "cancelling", expiresAtMs: now + DAY }, now)).toBe(true);
    expect(isPaidRecord({ status: "cancelling", expiresAtMs: now - 1 }, now)).toBe(false); // paid time over
    expect(isPaidRecord({ status: "cancelling" }, now)).toBe(false);
    for (const status of ["pending", "canceled", "paused", "refunded"] as const) {
      expect(isPaidRecord({ status, expiresAtMs: now + DAY }, now), status).toBe(false);
    }
  });
});

/* ── building the groups (pure) ──────────────────────────────────────────── */

describe("segment building", () => {
  it("each member lands in her CURRENT tier only, and in All paid members", async () => {
    const { buildPaidAudience } = await import("@/lib/paid-letters");
    const records = [
      subRec("a@x.example@email", "A", "active"),
      subRec("b@x.example@email", "B", "active"),
      subRec("c@x.example@email", "C", "active"),
      subRec("c2@x.example@email", "C", "active"),
    ] as never[];
    const out = await buildPaidAudience({
      records,
      now: Date.now(),
      emailFor: async (s) => s.slice(0, -"@email".length),
      listed: new Set(["a@x.example", "b@x.example", "c@x.example", "c2@x.example"]),
    });
    const count = (id: string) => out.groups.find((g) => g.id === id)?.count;
    expect(out.groups.map((g) => [g.id, g.label])).toEqual([
      ["paid:all", "All paid members"],
      ["paid:A", "Weekly Intuitive members"],
      ["paid:B", "Observer members"],
      ["paid:C", "Evening Star members"],
    ]);
    expect(count("paid:all")).toBe(4);
    expect(count("paid:A")).toBe(1);
    expect(count("paid:B")).toBe(1); // not "B and above"
    expect(count("paid:C")).toBe(2);
    expect([...out.recipients["paid:C"]].sort()).toEqual(["c2@x.example", "c@x.example"]);
  });

  it("the newest paid record stands; an old pending or ended record never adds a second tier", async () => {
    const { buildPaidAudience } = await import("@/lib/paid-letters");
    const now = Date.now();
    const old = { ...subRec("m@x.example@email", "A", "canceled"), createdAtMs: now - 90 * DAY };
    const cur = { ...subRec("m@x.example@email", "B", "active"), createdAtMs: now - DAY };
    const out = await buildPaidAudience({
      records: [old, cur] as never[],
      now,
      emailFor: async () => "m@x.example",
      listed: new Set(["m@x.example"]),
    });
    expect(out.recipients["paid:B"]).toEqual(["m@x.example"]);
    expect(out.recipients["paid:A"]).toEqual([]);
  });

  it("two linked sign-ins of one person are one letter, at her highest tier", async () => {
    const { buildPaidAudience } = await import("@/lib/paid-letters");
    const out = await buildPaidAudience({
      records: [subRec("m@x.example@email", "A", "active"), subRec("mkey@nostr", "C", "active")] as never[],
      now: Date.now(),
      emailFor: async () => "M@x.example",
      listed: new Set(["m@x.example"]),
    });
    expect(out.recipients["paid:all"]).toEqual(["m@x.example"]);
    expect(out.recipients["paid:C"]).toEqual(["m@x.example"]);
    expect(out.recipients["paid:A"]).toEqual([]);
  });

  it("key-only members and members off the list are counted as skipped, never mailed", async () => {
    const { buildPaidAudience, paidGroupNote } = await import("@/lib/paid-letters");
    const out = await buildPaidAudience({
      records: [subRec("k@nostr", "B", "active"), subRec("off@x.example@email", "B", "active"), subRec("on@x.example@email", "B", "active")] as never[],
      now: Date.now(),
      emailFor: async (s) => (s.endsWith("@email") ? s.slice(0, -"@email".length) : null),
      listed: new Set(["on@x.example"]),
    });
    const b = out.groups.find((g) => g.id === "paid:B")!;
    expect(b).toMatchObject({ count: 1, noEmail: 1, notListed: 1 });
    expect(out.recipients["paid:B"]).toEqual(["on@x.example"]);
    expect(paidGroupNote(b)).toBe("1 signed in with a key only (no email), skipped · 1 not on the letters list or unsubscribed, skipped");
    expect(paidGroupNote({ noEmail: 0, notListed: 0 })).toBeUndefined();
  });

  it("only known paid group ids parse", async () => {
    const { parsePaidSegment, isPaidSegment } = await import("@/lib/paid-letters");
    expect(parsePaidSegment("paid:all")).toEqual({ tier: null });
    expect(parsePaidSegment("paid:C")).toEqual({ tier: "C" });
    expect(parsePaidSegment("paid:Z")).toBeNull();
    expect(parsePaidSegment("paid:")).toBeNull();
    expect(isPaidSegment("meditation")).toBe(false);
  });
});

/* ── the room's picker (GET) ─────────────────────────────────────────────── */

describe("the picker's live counts", () => {
  it("paid groups ride beside the doors with live counts and the skipped words", async () => {
    await membershipsOn();
    await seedHouse();
    const d = await (await lettersGET())(req("/api/admin/letters")).then((r) => r.json());
    const seg = (id: string) => d.segments.find((s: { source: string }) => s.source === id);
    expect(d.segments[0]).toEqual({ source: "all", count: 5 }); // the whole list, unchanged
    expect(seg("paid:all")).toMatchObject({ count: 3, group: "paid", label: "All paid members" });
    expect(seg("paid:all").note).toBe(
      "1 signed in with a key only (no email), skipped · 2 not on the letters list or unsubscribed, skipped",
    );
    expect(seg("paid:A")).toMatchObject({ count: 1, label: "Weekly Intuitive members" }); // ana (dee unsubscribed, pend pending)
    expect(seg("paid:B")).toMatchObject({ count: 1, label: "Observer members" }); // ben in grace (eve off the list)
    expect(seg("paid:C")).toMatchObject({ count: 1, label: "Evening Star members" }); // cleo cancelling (lumen key-only)
    expect(seg("paid:all").unavailable).toBeUndefined();
  });

  it("memberships switched off: the paid groups show 0 with the reason, never the list", async () => {
    await membershipsOn(false);
    await seedHouse();
    const d = await (await lettersGET())(req("/api/admin/letters")).then((r) => r.json());
    const paid = d.segments.filter((s: { group?: string }) => s.group === "paid");
    expect(paid).toHaveLength(4);
    for (const s of paid) {
      expect(s).toMatchObject({ count: 0, unavailable: true });
      expect(s.note).toMatch(/switched off/);
    }
  });

  it("a signup door named paid:... is never offered (it would shadow a paid group)", async () => {
    await membershipsOn();
    const { addSubscriber } = await import("@/lib/subscribers");
    await addSubscriber("odd@example.com", "paid:all");
    const d = await (await lettersGET())(req("/api/admin/letters")).then((r) => r.json());
    const paidAll = d.segments.filter((s: { source: string }) => s.source === "paid:all");
    expect(paidAll).toHaveLength(1);
    expect(paidAll[0].group).toBe("paid");
  });

  it("operator only, as today", async () => {
    const res = await (await lettersGET())(req("/api/admin/letters", undefined, false));
    expect(res.status).toBe(401);
  });
});

/* ── sending to a paid group ─────────────────────────────────────────────── */

describe("send to a paid group", () => {
  it("queues exactly the group, each copy with the subscribed guard; no address in the logs", async () => {
    await membershipsOn();
    await seedHouse();
    const key = await composeLetter();
    const logs: string[] = [];
    const spies = (["log", "info", "warn", "error"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); }),
    );
    const d = await (await sendRoute()).POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:all", confirm: 3 }) }),
    ).then((r) => r.json());
    spies.forEach((s) => s.mockRestore());
    expect(d).toMatchObject({ ok: true, queued: 3, segment: "paid:all" });
    expect([...d.recipients].sort()).toEqual(["ana@example.com", "ben@example.com", "cleo@example.com"]);
    const items = queueItems();
    expect(items.map((i) => i.to).sort()).toEqual(["ana@example.com", "ben@example.com", "cleo@example.com"]);
    for (const i of items) expect(i.guard).toEqual({ kind: "subscribed" });
    // never the unsubscribed, the off-list, the key-only or the unpaid
    for (const no of ["dee@example.com", "eve@example.com", "free@example.com", "pend@example.com"]) {
      expect(items.some((i) => i.to === no), no).toBe(false);
    }
    expect(logs.join("\n")).not.toMatch(/@example\.com/);
  });

  it("one tier group sends to that tier only", async () => {
    await membershipsOn();
    await seedHouse();
    const key = await composeLetter();
    const d = await (await sendRoute()).POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:C", confirm: 1 }) }),
    ).then((r) => r.json());
    expect(d).toMatchObject({ ok: true, queued: 1, segment: "paid:C", recipients: ["cleo@example.com"] });
  });

  it("the typed count must match the group, as for every list send", async () => {
    await membershipsOn();
    await seedHouse();
    const key = await composeLetter();
    const res = await (await sendRoute()).POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:all", confirm: 5 }) }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, expected: 3 });
    expect(queueItems()).toHaveLength(0);
  });

  it("unsubscribe guard: a member who leaves while the letter waits is dropped at send time", async () => {
    await membershipsOn();
    await seedHouse();
    const key = await composeLetter();
    await (await sendRoute()).POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:all", confirm: 3 }) }),
    );
    const { removeSubscriber } = await import("@/lib/subscribers");
    await removeSubscriber("ben@example.com");
    const { tick } = await import("@/lib/mail-queue");
    const out = await tick(); // cap 2 an hour
    expect(out.sent).toBe(2);
    expect(sentMail.map((m) => m.to).sort()).toEqual(["ana@example.com", "cleo@example.com"]);
  });

  it("the hourly cap spreads a paid send like any other (honest finish time)", async () => {
    await membershipsOn();
    await seedHouse();
    const key = await composeLetter();
    const d = await (await sendRoute()).POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:all", confirm: 3 }) }),
    ).then((r) => r.json());
    expect(d.hourlyCap).toBe(2);
    expect(Date.parse(d.estimatedFinish)).toBeGreaterThan(Date.now() + 3_600_000);
  });

  it("scheduling and cancel work unchanged for a paid group", async () => {
    await membershipsOn();
    await seedHouse();
    const key = await composeLetter();
    const at = new Date(Date.now() + 2 * DAY).toISOString();
    const { POST, PATCH } = await sendRoute();
    const d = await POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:B", confirm: 1, at }) }),
    ).then((r) => r.json());
    expect(d).toMatchObject({ ok: true, queued: 1, scheduledFor: at, segment: "paid:B" });
    expect(queueItems()[0].notBefore).toBe(Date.parse(at));
    const c = await PATCH(
      req("/api/admin/letters/send", { method: "PATCH", body: JSON.stringify({ sendId: d.sendId, action: "cancel" }) }),
    ).then((r) => r.json());
    expect(c).toMatchObject({ ok: true, cancelled: true, segment: "paid:B" });
  });

  it("a test copy is unchanged: one address, the paid list never read", async () => {
    await membershipsOn();
    await seedHouse();
    const key = await composeLetter();
    const d = await (await sendRoute()).POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:all", testTo: "love@example.com" }) }),
    ).then((r) => r.json());
    expect(d).toEqual({ ok: true, queued: 1, test: true });
    expect(queueItems().map((i) => i.to)).toEqual(["love@example.com"]);
  });
});

/* ── refusal when the paid list can't be read ────────────────────────────── */

describe("refused, never widened", () => {
  it("memberships switched off: the send is refused and nothing is queued", async () => {
    await membershipsOn(false);
    await seedHouse();
    const key = await composeLetter();
    const res = await (await sendRoute()).POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:all", confirm: 5 }) }),
    );
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toMatch(/^Not sent\./);
    expect(queueItems()).toHaveLength(0);
  });

  it("the membership store unreadable: the picker shows 0 with the reason and the send is refused", async () => {
    await membershipsOn();
    await seedHouse();
    const key = await composeLetter();
    failSubIndex = true;
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { errors.push(a.map(String).join(" ")); });
    const d = await (await lettersGET())(req("/api/admin/letters")).then((r) => r.json());
    const paidAll = d.segments.find((s: { source: string }) => s.source === "paid:all");
    expect(paidAll).toMatchObject({ count: 0, unavailable: true });
    expect(paidAll.note).toMatch(/could not be read/);
    expect(d.segments[0]).toEqual({ source: "all", count: 5 }); // the doors still work
    for (const confirm of [0, 3, 5]) {
      const res = await (await sendRoute()).POST(
        req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:all", confirm }) }),
      );
      expect(res.status).toBe(503);
    }
    spy.mockRestore();
    expect(queueItems()).toHaveLength(0);
    expect(errors.join("\n")).not.toMatch(/@example\.com/);
  });

  it("an unknown paid group is refused, never read as a door or the whole list", async () => {
    await membershipsOn();
    await seedHouse();
    const key = await composeLetter();
    const res = await (await sendRoute()).POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key, source: "paid:Z", confirm: 5 }) }),
    );
    expect(res.status).toBe(400);
    expect(queueItems()).toHaveLength(0);
  });

  it("operator only, as today", async () => {
    const res = await (await sendRoute()).POST(
      req("/api/admin/letters/send", { method: "POST", body: JSON.stringify({ key: "x", source: "paid:all", confirm: 1 }) }, false),
    );
    expect(res.status).toBe(401);
  });
});

/* ── the panel's words for a paid send ───────────────────────────────────── */

describe("the send list's words", () => {
  it("a paid send's row names the group, not its id", async () => {
    const { sendRowWords, segmentWords } = await import("@/app/a/letters/[key]/page");
    expect(segmentWords("all")).toBe("everyone");
    expect(segmentWords("meditation")).toBe("meditation");
    expect(segmentWords("paid:all")).toBe("All paid members");
    expect(segmentWords("paid:C", { "paid:C": "Evening Star members" })).toBe("Evening Star members");
    const row = sendRowWords(
      { sendId: "s", queued: 3, sent: 0, dropped: 0, segment: "paid:C", scheduledFor: "next tick", createdAtMs: 0 },
      { "paid:C": "Evening Star members" },
    );
    expect(row).toBe("Waiting for the next mail run · Evening Star members · 3 people");
  });
});

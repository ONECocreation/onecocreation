import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";

/**
 * Lane B (block 978,929): the reading letter's button signs the reader in.
 * Plan: number-one/outbox/DONE-oc-letter-signin-scope-978214.md, ruled GO
 * 2026-12-05. Every item on the scope's "Tests that would prove it" list,
 * plus the link-rewrite edge cases.
 */

/* ── the in-memory vault (the letters-timed-test-copy.test.ts shape) ─────── */

const strings = new Map<string, string>();
const sets = new Map<string, Set<string>>();
const lists = new Map<string, string[]>();
const hashes = new Map<string, Map<string, string>>();
const commandLog: unknown[][] = [];

function vaultReset() {
  strings.clear();
  sets.clear();
  lists.clear();
  hashes.clear();
  commandLog.length = 0;
}

function vaultCmd(cmd: unknown[]): unknown {
  commandLog.push(cmd);
  const [op, k, ...rest] = cmd as [string, string, ...string[]];
  switch (op) {
    case "GET":
      return strings.get(k) ?? null;
    case "SET": {
      if (rest.includes("NX") && strings.has(k)) return null;
      strings.set(k, rest[0]);
      return "OK";
    }
    case "DEL":
      strings.delete(k);
      hashes.delete(k);
      lists.delete(k);
      return 1;
    case "SADD": {
      const s = sets.get(k) ?? new Set<string>();
      for (const v of rest) s.add(v);
      sets.set(k, s);
      return 1;
    }
    case "SREM":
      sets.get(k)?.delete(rest[0]);
      return 1;
    case "SMEMBERS":
      return [...(sets.get(k) ?? [])];
    case "SISMEMBER":
      return sets.get(k)?.has(rest[0]) ? 1 : 0;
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
      return l.slice(Number(rest[0]), Number(rest[1]) === -1 ? undefined : Number(rest[1]) + 1);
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
    case "HSET": {
      const h = hashes.get(k) ?? new Map<string, string>();
      for (let i = 0; i + 1 < rest.length; i += 2) h.set(rest[i], rest[i + 1]);
      hashes.set(k, h);
      return Math.floor(rest.length / 2);
    }
    case "HGETALL": {
      const h = hashes.get(k);
      if (!h) return {};
      return Object.fromEntries(h.entries());
    }
    case "HINCRBY": {
      const h = hashes.get(k) ?? new Map<string, string>();
      const next = Number(h.get(rest[0]) ?? "0") + Number(rest[1]);
      h.set(rest[0], String(next));
      hashes.set(k, h);
      return next;
    }
    case "EXPIRE":
    case "PERSIST":
      return 1;
    default:
      return null;
  }
}

/* ── nodemailer mocked at the seam: keep every sent html ─────────────────── */

const sentMail: { to: string; subject: string; html: string }[] = [];
vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({
      sendMail: async (args: { to: string; subject: string; html: string }) => {
        sentMail.push(args);
      },
    }),
  },
}));

const SITE = "https://test-site.example";
const SECRET = "test-seat-secret";
const OPERATOR = "love@onecocreation.example";
let operatorCookie: string;

beforeAll(async () => {
  process.env.KV_REST_API_URL = "https://kv.example";
  process.env.KV_REST_API_TOKEN = "test-token";
  process.env.NEXT_PUBLIC_SITE_URL = SITE;
  process.env.SEAT_SECRET = SECRET;
  process.env.MAIL_HOURLY_CAP = "100";
  process.env.SMTP_HOST = "smtp.example";
  process.env.SMTP_USER_NEWS = "news@example";
  process.env.SMTP_PASS_NEWS = "test";
  process.env.OPERATOR_EMAILS = OPERATOR;
  const pk = getPublicKey(generateSecretKey());
  process.env.OPERATOR_NPUBS = nip19.npubEncode(pk);
  const { makeOperatorToken } = await import("@/lib/operator-auth");
  operatorCookie = `fe-operator=${makeOperatorToken(pk)}`;
  vi.stubGlobal("fetch", async (_url: unknown, init?: { body?: string }) =>
    Response.json({ result: vaultCmd(JSON.parse(init?.body ?? "[]")) }),
  );
});

beforeEach(() => {
  vaultReset();
  sentMail.length = 0;
  process.env.SEAT_SECRET = SECRET;
  process.env.OPERATOR_EMAILS = OPERATOR;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const door = () => import("@/lib/reading-door");
const route = async () => (await import("@/app/reading/door/route")).GET;
const HOUR = 3_600_000;
const DOOR_HREF = new RegExp(`href="${SITE.replace(/\./g, "\\.")}/reading/door\\?k=([A-Za-z0-9_-]+\\.\\d+\\.[a-f0-9]{64})`);

async function keyFor(email: string, expMs = Date.now() + 2 * HOUR) {
  const { mintReadingDoorKey } = await door();
  const k = mintReadingDoorKey(email, expMs);
  if (!k) throw new Error("no key minted");
  return k;
}

function land(k: string | null, opts: { cookie?: string; extra?: string } = {}) {
  const q = k === null ? "" : `?k=${encodeURIComponent(k)}`;
  const extra = opts.extra ? (q ? `&${opts.extra}` : `?${opts.extra}`) : "";
  return new Request(`${SITE}/reading/door${q}${extra}`, { headers: opts.cookie ? { cookie: opts.cookie } : {} });
}

/* ═════════════════════════ 1. the key ═════════════════════════════════ */

describe("the key: signs reading-door|email|expiry with the reading-door-v1 sub-key", () => {
  it("a good key verifies MANY times inside its window (a mail scanner does not spend it)", async () => {
    const { verifyReadingDoorKey } = await door();
    const k = await keyFor("Reader@Example.com");
    for (let i = 0; i < 5; i++) expect(verifyReadingDoorKey(k)).toEqual({ ok: true, email: "reader@example.com" });
  });

  it("expired, tampered (sig, email, expiry), wrong secret, over-long and garbage keys all fail", async () => {
    const { verifyReadingDoorKey, mintReadingDoorKey } = await door();
    const now = Date.now();
    const k = await keyFor("reader@example.com", now + HOUR);
    const [e, exp, sig] = k.split(".");
    expect(verifyReadingDoorKey(k, now + HOUR + 1)).toEqual({ ok: false }); // expired
    const flip = sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0");
    expect(verifyReadingDoorKey(`${e}.${exp}.${flip}`)).toEqual({ ok: false });
    const other = Buffer.from("other@example.com").toString("base64url");
    expect(verifyReadingDoorKey(`${other}.${exp}.${sig}`)).toEqual({ ok: false });
    expect(verifyReadingDoorKey(`${e}.${Number(exp) + 1}.${sig}`)).toEqual({ ok: false });
    // a key from another secret
    process.env.SEAT_SECRET = "a-different-secret";
    const foreign = mintReadingDoorKey("reader@example.com", now + HOUR)!;
    process.env.SEAT_SECRET = SECRET;
    expect(verifyReadingDoorKey(foreign)).toEqual({ ok: false });
    // a key that claims more than seven days, even when signed with the real secret
    const crypto = await import("crypto");
    const sub = crypto.createHmac("sha256", SECRET).update("reading-door-v1").digest();
    const farExp = now + 30 * 24 * HOUR;
    const farSig = crypto.createHmac("sha256", sub).update(`reading-door|reader@example.com|${farExp}`).digest("hex");
    expect(verifyReadingDoorKey(`${e}.${farExp}.${farSig}`)).toEqual({ ok: false });
    expect(mintReadingDoorKey("reader@example.com", farExp)).toBeNull();
    // a second spelling of the email segment (padding, upper case) is refused
    expect(verifyReadingDoorKey(`${e}=.${exp}.${sig}`)).toEqual({ ok: false });
    const upper = Buffer.from("READER@example.com").toString("base64url");
    const upSig = crypto.createHmac("sha256", sub).update(`reading-door|READER@example.com|${exp}`).digest("hex");
    expect(verifyReadingDoorKey(`${upper}.${exp}.${upSig}`)).toEqual({ ok: false });
    for (const junk of ["", ".", "x.y.z", `${e}.${exp}`, `${e}.${exp}.${sig}.x`, "a".repeat(600), `${e}.-1.${sig}`])
      expect(verifyReadingDoorKey(junk)).toEqual({ ok: false });
  });

  it("the purpose and the sub-key are both bound: the same payload under SEAT_SECRET itself fails", async () => {
    const { verifyReadingDoorKey } = await door();
    const crypto = await import("crypto");
    const exp = Date.now() + HOUR;
    const e = Buffer.from("reader@example.com").toString("base64url");
    const raw = crypto.createHmac("sha256", SECRET).update(`reading-door|reader@example.com|${exp}`).digest("hex");
    expect(verifyReadingDoorKey(`${e}.${exp}.${raw}`)).toEqual({ ok: false });
    const sub = crypto.createHmac("sha256", SECRET).update("reading-door-v1").digest();
    const otherPurpose = crypto.createHmac("sha256", sub).update(`letter|reader@example.com|${exp}`).digest("hex");
    expect(verifyReadingDoorKey(`${e}.${exp}.${otherPurpose}`)).toEqual({ ok: false });
  });

  it("no secret: no key minted, nothing verifies", async () => {
    const { mintReadingDoorKey, verifyReadingDoorKey } = await door();
    const k = await keyFor("reader@example.com");
    delete process.env.SEAT_SECRET;
    expect(mintReadingDoorKey("reader@example.com", Date.now() + HOUR)).toBeNull();
    expect(verifyReadingDoorKey(k)).toEqual({ ok: false });
  });

  it("never minted for an operator address; a key minted before the address became an operator fails", async () => {
    const { mintReadingDoorKey, verifyReadingDoorKey } = await door();
    expect(mintReadingDoorKey(OPERATOR, Date.now() + HOUR)).toBeNull();
    expect(mintReadingDoorKey(OPERATOR.toUpperCase(), Date.now() + HOUR)).toBeNull();
    const k = await keyFor("new-op@example.com");
    expect(verifyReadingDoorKey(k).ok).toBe(true);
    process.env.OPERATOR_EMAILS = `${OPERATOR},new-op@example.com`;
    expect(verifyReadingDoorKey(k)).toEqual({ ok: false });
  });

  it("expiry: about 3 hours after the next reading starts, never longer than 7 days", async () => {
    const { readingDoorExpiry, READING_DOOR_MAX_MS } = await door();
    const now = 1_800_000_000_000;
    expect(readingDoorExpiry(now, now + 5 * HOUR)).toBe(now + 8 * HOUR);
    expect(readingDoorExpiry(now, now - 30 * 60_000)).toBe(now + 2.5 * HOUR); // the reading in progress
    expect(readingDoorExpiry(now, now + 9 * 24 * HOUR)).toBe(now + READING_DOOR_MAX_MS);
    expect(readingDoorExpiry(now, null)).toBe(now + READING_DOOR_MAX_MS);
  });
});

/* ═════════════════ 2. signature confusion, both ways ════════════════════ */

describe("no member, order or unsubscribe signature passes as a door key, and the reverse", () => {
  it("member, order and unsubscribe tokens are not door keys", async () => {
    const { verifyReadingDoorKey } = await door();
    const { makeMemberToken } = await import("@/lib/member-auth");
    const { mintOrderKeyFor } = await import("@/lib/order-receipt");
    const { unsubscribeToken } = await import("@/lib/subscribers");
    const e = Buffer.from("reader@example.com").toString("base64url");
    const member = makeMemberToken("reader@example.com", "email");
    expect(verifyReadingDoorKey(member)).toEqual({ ok: false });
    const memberSig = member.split(".").pop()!;
    const memberExp = member.split(".").slice(-2, -1)[0];
    expect(verifyReadingDoorKey(`${e}.${memberExp}.${memberSig}`)).toEqual({ ok: false });
    for (const purpose of ["letter", "return"] as const) {
      const order = mintOrderKeyFor("ord_1", "reader@example.com", purpose)!;
      const [exp, , sig] = order.split(".");
      expect(verifyReadingDoorKey(order)).toEqual({ ok: false });
      expect(verifyReadingDoorKey(`${e}.${exp}.${sig}`)).toEqual({ ok: false });
    }
    const u = unsubscribeToken("reader@example.com");
    expect(verifyReadingDoorKey(`${e}.${Date.now() + HOUR}.${u}${u}`)).toEqual({ ok: false });
  });

  it("a door key is not a member cookie, an order key or an unsubscribe token", async () => {
    const { sessionsFromCookieHeader } = await import("@/lib/member-auth");
    const { verifyOrderKey } = await import("@/lib/order-receipt");
    const { verifyUnsubscribeToken } = await import("@/lib/subscribers");
    const k = await keyFor("reader@example.com");
    const [, exp, sig] = k.split(".");
    expect(sessionsFromCookieHeader(`pa-fren=${k}`)).toEqual([]);
    expect(sessionsFromCookieHeader(`pa-fren=reader@example.com.email.${exp}.${sig}`)).toEqual([]);
    const order = { id: "ord_1", contact: { email: "reader@example.com" } } as never;
    expect(verifyOrderKey(order, `${exp}.l.${sig}`)).toEqual({ ok: false });
    expect(verifyOrderKey(order, `${exp}.${sig}`)).toEqual({ ok: false });
    expect(verifyUnsubscribeToken("reader@example.com", sig.slice(0, 32))).toBe(false);
  });
});

/* ═════════════════════ 3. the swap: /reading only ═══════════════════════ */

describe("withReadingDoor: only links to the site's own /reading change", () => {
  const K = "a2V5.1.0000";
  const swap = async (html: string) => (await door()).withReadingDoor(html, K);

  it("rewrites /reading, /reading/, ?part=1..4, #stage, the www twin", async () => {
    expect(await swap(`<a href="${SITE}/reading">x</a>`)).toBe(`<a href="${SITE}/reading/door?k=${K}">x</a>`);
    expect(await swap(`<a href="${SITE}/reading/">x</a>`)).toBe(`<a href="${SITE}/reading/door?k=${K}">x</a>`);
    expect(await swap(`<a href="${SITE}/reading?part=2#stage">x</a>`)).toBe(`<a href="${SITE}/reading/door?k=${K}&amp;part=2#stage">x</a>`);
    expect(await swap(`<a href="https://www.test-site.example/reading">x</a>`)).toBe(`<a href="https://www.test-site.example/reading/door?k=${K}">x</a>`);
    expect(await swap(`<a href="HTTPS://TEST-SITE.EXAMPLE/reading">x</a>`)).toBe(`<a href="${SITE}/reading/door?k=${K}">x</a>`);
  });

  it("leaves everything else byte for byte", async () => {
    const untouched = [
      `${SITE}/replays`,
      `${SITE}/reading-room`,
      `${SITE}/readings`,
      `${SITE}/reading/door`,
      `${SITE}/reading/x`,
      `${SITE}/Reading`,
      `${SITE}/rooms/reading`,
      `${SITE}/reading?part=5`,
      `${SITE}/reading?part=2&amp;next=https://evil.example`,
      `${SITE}/reading?next=/a`,
      `${SITE}/reading?k=stolen`,
      `${SITE}/reading#x&quot;y`,
      `${SITE}/reading#${"a".repeat(65)}`,
      `//evil.example/reading`,
      `//test-site.example/reading`,
      `/reading`,
      `https://evil.example/reading`,
      `https://test-site.example.evil.example/reading`,
      `https://evil.example/${SITE}/reading`,
      `https://user@test-site.example/reading`,
      `http://test-site.example/reading`,
      `https://test-site.example:8443/reading`,
      `https://www.www.test-site.example/reading`,
      `${SITE}/api/unsubscribe?e=reader%40example.com&amp;t=abc`,
      `mailto:reader@example.com?subject=/reading`,
      `javascript:alert('/reading')`,
    ];
    for (const href of untouched) {
      const html = `<p><a href="${href}" style="color:#E7B2C3">x</a></p>`;
      expect(await swap(html), href).toBe(html);
    }
    // a single-quoted attribute and a src are left alone; text mentioning the link too
    const other = `<a href='${SITE}/reading'>x</a><img src="${SITE}/reading"/> see ${SITE}/reading`;
    expect(await swap(other)).toBe(other);
  });

  it("no key: the html comes back identical", async () => {
    const { withReadingDoor } = await door();
    const html = `<a href="${SITE}/reading">x</a>`;
    expect(withReadingDoor(html, null)).toBe(html);
  });

  it("in a whole rendered letter only the /reading hrefs differ", async () => {
    const { letterHtml } = await import("@/lib/letters");
    const { unsubscribeUrl } = await import("@/lib/subscribers");
    const body = "Beautiful soul,\n\n!pill: 10:10 AM | /reading\n\n[Part two](/reading?part=2#stage) and [the replays](/replays) and [elsewhere](https://youtube.com/x).\n\n!cta: Join us | https://test-site.example/reading";
    const before = letterHtml(body, { webUrl: "/letters/x", unsubscribeUrl: unsubscribeUrl("reader@example.com") });
    const after = await swap(before);
    expect(after.match(/\/reading\/door\?k=/g)).toHaveLength(3);
    const strip = (s: string) => s.replace(/\/reading\/door\?k=a2V5\.1\.0000(&amp;part=2)?/g, (_m, p) => `/reading${p ? "?part=2" : ""}`);
    expect(strip(after)).toBe(before);
    expect(after).toContain(`href="${SITE}/replays"`);
    expect(after).toContain(`href="${unsubscribeUrl("reader@example.com")}"`);
    expect(after).toContain(`href="https://youtube.com/x"`);
    expect(after).toContain(`href="${SITE}/letters/x"`);
  });
});

/* ═════════════════════════ 4. the landing ═════════════════════════════ */

describe("GET /reading/door", () => {
  const cookieOf = (res: Response) => res.headers.get("set-cookie");

  it("a good key: 303 to a clean /reading, the same 30-day pa-fren cookie, no-referrer, no-store; many times", async () => {
    const GET = await route();
    const { sessionsFromCookieHeader } = await import("@/lib/member-auth");
    const k = await keyFor("reader@example.com");
    for (let i = 0; i < 3; i++) {
      const res = await GET(land(k));
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/reading");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("cache-control")).toContain("no-store");
      const c = cookieOf(res)!;
      expect(c).toMatch(/^pa-fren=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000$/);
      expect(sessionsFromCookieHeader(c.split(";")[0])).toEqual([
        expect.objectContaining({ handle: "reader@example.com", space: "email" }),
      ]);
      expect(res.headers.get("location")).not.toContain(k);
    }
  });

  it("carries only a valid ?part= through; ignores next= and anything else", async () => {
    const GET = await route();
    const k = await keyFor("reader@example.com");
    expect((await GET(land(k, { extra: "part=3" }))).headers.get("location")).toBe("/reading?part=3");
    expect((await GET(land(k, { extra: "part=9" }))).headers.get("location")).toBe("/reading");
    expect((await GET(land(k, { extra: "part=//evil.example" }))).headers.get("location")).toBe("/reading");
    expect((await GET(land(k, { extra: "next=https://evil.example" }))).headers.get("location")).toBe("/reading");
    expect((await GET(land(null, { extra: "next=//evil.example" }))).headers.get("location")).toBe("/reading");
  });

  it("bad, expired, tampered, foreign-secret, operator or missing key: the same 303, no cookie, never an error", async () => {
    const GET = await route();
    const { mintReadingDoorKey } = await door();
    const good = await keyFor("reader@example.com", Date.now() + HOUR);
    process.env.SEAT_SECRET = "a-different-secret";
    const foreign = mintReadingDoorKey("reader@example.com", Date.now() + HOUR)!;
    process.env.SEAT_SECRET = SECRET;
    const opKey = await keyFor("soon-op@example.com");
    process.env.OPERATOR_EMAILS = `${OPERATOR},soon-op@example.com`;
    const bads: (string | null)[] = [null, "", "garbage", good.slice(0, -1) + "x", foreign, opKey];
    for (const b of bads) {
      const res = await GET(land(b));
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/reading");
      expect(cookieOf(res)).toBeNull();
    }
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2 * HOUR);
    const late = await GET(land(good));
    expect(late.status).toBe(303);
    expect(cookieOf(late)).toBeNull();
  });

  it("the landing re-checks isOperatorEmail itself, even if the key's own check were bypassed", async () => {
    const lib = await door();
    const spy = vi.spyOn(lib, "verifyReadingDoorKey").mockReturnValue({ ok: true, email: OPERATOR });
    const GET = await route();
    const res = await GET(land("anything"));
    expect(spy).toHaveBeenCalled(); // the bypass really happened
    expect(res.status).toBe(303);
    expect(cookieOf(res)).toBeNull();
    // and the same bypass for a non-operator WOULD sign in: the re-check is what stopped it
    spy.mockReturnValue({ ok: true, email: "reader@example.com" });
    expect(cookieOf(await GET(land("anything")))).not.toBeNull();
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/reading/door/route.ts"), "utf8");
    expect(src).toMatch(/!isOperatorEmail\(checked\.email\)/);
  });

  it("a browser already signed in keeps its cookie exactly as it was", async () => {
    const GET = await route();
    const { makeMemberToken } = await import("@/lib/member-auth");
    const k = await keyFor("reader@example.com");
    const someoneElse = `pa-fren=${makeMemberToken("partner@example.com", "email")}`;
    const res = await GET(land(k, { cookie: someoneElse }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/reading");
    expect(cookieOf(res)).toBeNull();
    const same = `pa-fren=${makeMemberToken("reader@example.com", "email")}`;
    expect(cookieOf(await GET(land(k, { cookie: same })))).toBeNull();
    // a dead or forged cookie is not a session: the door signs the reader in
    expect(cookieOf(await GET(land(k, { cookie: "pa-fren=junk.email.1.abc" })))).not.toBeNull();
  });

  it("an opted-out reader stays opted out; no list write, no welcome, no first-sign-in marker, no mail", async () => {
    const GET = await route();
    const { addSubscriber, removeSubscriber, isSubscribed, isOptedOut } = await import("@/lib/subscribers");
    await addSubscriber("reader@example.com", "readwithlove");
    await removeSubscriber("reader@example.com");
    expect(await isOptedOut("reader@example.com")).toBe(true);
    expect(await isSubscribed("reader@example.com")).toBe(false);
    const k = await keyFor("reader@example.com");
    commandLog.length = 0;
    const res = await GET(land(k));
    expect(cookieOf(res)).not.toBeNull();
    const writes = commandLog.filter((c) => ["SET", "SADD", "SREM", "LPUSH", "HSET", "DEL", "INCR"].includes(String(c[0])));
    expect(writes).toEqual([]);
    expect(await isSubscribed("reader@example.com")).toBe(false);
    expect(await isOptedOut("reader@example.com")).toBe(true);
    expect(sentMail).toEqual([]);
    expect(lists.get("mail:queue") ?? []).toEqual([]);
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/reading/door/route.ts"), "utf8");
    expect(src).not.toMatch(/import[^;]*addSubscriber/);
    expect(src).not.toMatch(/import[^;]*claimFirstSignIn/);
  });

  it("an image, frame or fetch from another page gets no cookie; a page load (or no header) does", async () => {
    const GET = await route();
    const k = await keyFor("reader@example.com");
    for (const dest of ["image", "iframe", "script", "empty", "style"]) {
      const r = new Request(`${SITE}/reading/door?k=${k}`, { headers: { "sec-fetch-dest": dest } });
      const res = await GET(r);
      expect(res.status).toBe(303);
      expect(cookieOf(res), dest).toBeNull();
    }
    const page = new Request(`${SITE}/reading/door?k=${k}`, { headers: { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" } });
    expect(cookieOf(await GET(page))).not.toBeNull();
  });

  it("logs only 'ok' or 'bad': never the key, never the address", async () => {
    const GET = await route();
    const logs: string[] = [];
    for (const m of ["log", "error", "warn", "info"] as const)
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
    const k = await keyFor("reader@example.com");
    await GET(land(k));
    await GET(land("garbage"));
    expect(logs).toEqual(["reading-door: ok", "reading-door: bad"]);
  });
});

/* ═════════════ 5. where the key rides, and where it never does ══════════ */

async function composeLetter(body: string) {
  const { createLetter, saveLetterOverride } = await import("@/lib/letters");
  const { key } = await createLetter({ title: "Sunday Reading", audience: "list" });
  await saveLetterOverride(key, { subject: "Today: Read with Love", body, audience: "members" });
  return key;
}
const LOVE_BODY = "Beautiful soul,\n\n!pill: 10:10 AM | https://test-site.example/reading\n\n[Watch the replays](/replays)";
const sendPOST = async () => (await import("@/app/api/admin/letters/send/route")).POST;
const adminReq = (body: unknown) =>
  new Request(`http://localhost/api/admin/letters/send`, {
    method: "POST",
    headers: { cookie: operatorCookie, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
async function tickAt(ms?: number) {
  const { tick } = await import("@/lib/mail-queue");
  if (ms === undefined) return tick();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(ms);
  try {
    return await tick();
  } finally {
    vi.useRealTimers();
  }
}

describe("a list copy carries the reader's own key, added as it LEAVES the queue", () => {
  it("queued html is plain; each sent copy has its own reader's door; replays and unsubscribe untouched", async () => {
    const { addSubscriber } = await import("@/lib/subscribers");
    const { verifyReadingDoorKey } = await door();
    await addSubscriber("ana@example.com", "readwithlove");
    await addSubscriber("ben@example.com", "readwithlove");
    await addSubscriber(OPERATOR, "readwithlove");
    const { sendLetterToList } = await import("@/lib/list-send");
    const key = await composeLetter(LOVE_BODY);
    const { getLetterOverride } = await import("@/lib/letters");
    const override = await getLetterOverride(key);
    await sendLetterToList({ key, subject: "Today: Read with Love", body: override!.body });
    const queued = (lists.get("mail:queue") ?? []).map((r) => JSON.parse(r));
    expect(queued).toHaveLength(3);
    for (const q of queued) {
      expect(q.readingDoor).toBe(true);
      expect(q.html).not.toContain("/reading/door");
      expect(q.html).toContain(`href="${SITE}/reading"`);
    }
    await tickAt();
    expect(sentMail).toHaveLength(3);
    for (const m of sentMail) {
      expect(m.html).toContain(`href="${SITE}/replays"`);
      if (m.to === OPERATOR) {
        expect(m.html).not.toContain("/reading/door"); // Love's own copy never signs her in
        expect(m.html).toContain(`href="${SITE}/reading"`);
        continue;
      }
      const hit = m.html.match(DOOR_HREF);
      expect(hit, m.to).not.toBeNull();
      expect(verifyReadingDoorKey(hit![1])).toEqual({ ok: true, email: m.to });
      expect(m.html).not.toContain(`href="${SITE}/reading"`);
    }
    // the stored letter body, which the /letters/<key> web copy renders, never holds a key
    expect((await getLetterOverride(key))!.body).toBe(LOVE_BODY);
    expect([...strings.values()].join("\n")).not.toContain("/reading/door");
    expect((lists.get("mail:queue") ?? []).join("\n")).not.toContain("/reading/door");
  });

  it("a scheduled list copy mints its key at send time, with the window measured from then", async () => {
    const { addSubscriber } = await import("@/lib/subscribers");
    const { nextReading, DEFAULT_READING_SCHEDULE } = await import("@/lib/reading-schedule");
    await addSubscriber("ana@example.com", "readwithlove");
    const { sendLetterToList } = await import("@/lib/list-send");
    const later = Date.now() + 3 * 24 * HOUR;
    await sendLetterToList({ key: "k1", subject: "s", body: LOVE_BODY, notBefore: later });
    expect((lists.get("mail:queue") ?? []).join("")).not.toContain("/reading/door");
    await tickAt(later + 1000);
    const k = sentMail[0].html.match(DOOR_HREF)![1];
    const exp = Number(k.split(".")[1]);
    const start = nextReading(DEFAULT_READING_SCHEDULE, later + 1000)!.startsAtMs;
    expect(exp).toBe(Math.min(start + 3 * HOUR, later + 1000 + 7 * 24 * HOUR));
  });

  it("test copies, timed or not, never carry a key", async () => {
    const key = await composeLetter(LOVE_BODY);
    const untimed = await (await sendPOST())(adminReq({ key, testTo: "tester@example.com" }));
    expect((await untimed.json()).ok).toBe(true);
    const at = Date.now() + 60_000;
    const timed = await (await sendPOST())(adminReq({ key, testTo: "tester@example.com", at: new Date(at).toISOString() }));
    expect((await timed.json()).ok).toBe(true);
    for (const q of (lists.get("mail:queue") ?? []).map((r) => JSON.parse(r))) expect(q.readingDoor).toBeUndefined();
    await tickAt();
    await tickAt(at + 1000);
    expect(sentMail).toHaveLength(2);
    for (const m of sentMail) {
      expect(m.subject).toMatch(/^\[test\]/);
      expect(m.html).not.toContain("/reading/door");
      expect(m.html).toContain(`href="${SITE}/reading"`);
    }
  });

  it("the /letters/<key> web copy and test-send never call the door", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/letters/[key]/page.tsx"), "utf8");
    expect(page).not.toMatch(/reading-door|readingDoor/);
    expect(page).toMatch(/letterHtml\(tpl\.body, \{ webUrl: `\/letters\/\$\{key\}` \}\)/);
    const test = fs.readFileSync(path.join(process.cwd(), "src/lib/test-send.ts"), "utf8");
    expect(test).not.toMatch(/reading-door|readingDoor/);
  });
});

describe("her composed day-of and confirmation letters, and the built-in ones, carry a key when SENT", () => {
  it("day-of: the sent copy has the door; the pure builder (previews) stays plain", async () => {
    const { addSubscriber } = await import("@/lib/subscribers");
    const { sendReadingDayOf, buildReadingDayOfLetter, READING_DAYOF_LETTER_KEY } = await import("@/lib/reading-letters");
    const { saveLetterOverride } = await import("@/lib/letters");
    const { verifyReadingDoorKey } = await door();
    await addSubscriber("ana@example.com", "readwithlove");
    await saveLetterOverride(READING_DAYOF_LETTER_KEY, { subject: "Today: Read with Love", body: LOVE_BODY, audience: "members" });
    const startsAt = Date.now() + 5 * HOUR;
    expect(await sendReadingDayOf("ana@example.com", startsAt, "America/Denver")).toBe("sent");
    const m = sentMail.at(-1)!;
    const k = m.html.match(DOOR_HREF)![1];
    expect(verifyReadingDoorKey(k)).toEqual({ ok: true, email: "ana@example.com" });
    expect(m.html).toContain(`href="${SITE}/replays"`);
    const preview = await buildReadingDayOfLetter("ana@example.com", startsAt, "America/Denver");
    expect(preview.html).not.toContain("/reading/door");
  });

  it("confirmation: the built-in 'Open the Playground' button carries the door", async () => {
    const { addSubscriber } = await import("@/lib/subscribers");
    const { sendReadingConfirmation } = await import("@/lib/reading-letters");
    const { setAutoSlotRaw, AUTO_SLOT_BUILTIN } = await import("@/lib/letters");
    await addSubscriber("ben@example.com", "readwithlove");
    await setAutoSlotRaw("reading-confirm", AUTO_SLOT_BUILTIN);
    expect(await sendReadingConfirmation("ben@example.com")).toBe("sent");
    const m = sentMail.at(-1)!;
    expect(m.html).toMatch(DOOR_HREF);
    expect(m.html).toContain("Open the Playground");
  });

  it("an operator on the reading list gets a plain link", async () => {
    const { addSubscriber } = await import("@/lib/subscribers");
    const { sendReadingDayOf } = await import("@/lib/reading-letters");
    await addSubscriber(OPERATOR, "readwithlove");
    expect(await sendReadingDayOf(OPERATOR, Date.now() + 5 * HOUR, "America/Denver")).toBe("sent");
    expect(sentMail.at(-1)!.html).not.toContain("/reading/door");
    expect(sentMail.at(-1)!.html).toContain(`${SITE}/reading`);
  });
});

describe("join letters: the reading half carries the door, the booking half never does", () => {
  it("a booking reminder whose link happens to be /reading stays plain", async () => {
    const { sendJoinReminder, sendJoinStart } = await import("@/lib/join-letters");
    const parts = { session: "A session", startsAtMs: Date.now() + HOUR, tz: "America/Denver", link: `${SITE}/reading`, linkWords: "Open" };
    expect(await sendJoinReminder("buyer@example.com", "join-reminder:booking:b1", parts, "not-opted-out")).toBe("sent");
    expect(sentMail.at(-1)!.html).not.toContain("/reading/door");
    const started = { ...parts, startsAtMs: Date.now() - 60_000 };
    expect(await sendJoinStart("buyer@example.com", "join-start:booking:b1", started, "not-opted-out")).toBe("sent");
    expect(sentMail.at(-1)!.html).not.toContain("/reading/door");
  });

  it("a reading-half reminder carries the reader's door", async () => {
    const { addSubscriber } = await import("@/lib/subscribers");
    const { sendJoinReminder } = await import("@/lib/join-letters");
    await addSubscriber("ana@example.com", "readwithlove");
    const parts = { session: "the reading", startsAtMs: Date.now() + HOUR, tz: "America/Denver", link: `${SITE}/reading`, linkWords: "Open the reading page" };
    expect(await sendJoinReminder("ana@example.com", "join-reminder:reading:1:ana@example.com", parts)).toBe("sent");
    expect(sentMail.at(-1)!.html).toMatch(DOOR_HREF);
  });
});

describe("fails closed: a hiccup never costs the letter, it only costs the door", () => {
  it("no secret: the copy goes with plain links", async () => {
    const { readingDoorHtmlFor } = await door();
    delete process.env.SEAT_SECRET;
    const html = `<a href="${SITE}/reading">x</a>`;
    expect(await readingDoorHtmlFor("ana@example.com", html)).toBe(html);
  });
});

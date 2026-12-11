import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import {
  MEMBER_COOKIE_NAME,
  OPERATOR_COOKIE_NAME,
  OPERATOR_WRITE_PATHS,
  carriesSession,
  isOperatorWritePath,
  operatorRequestRefusal,
} from "@/lib/operator-csrf";

/**
 * Block 979,629: the operator cookie is SameSite=Lax now (Love arriving from
 * an email link stays signed in), so Strict no longer does CSRF's job. The
 * proxy runs ONE same-origin check in front of every operator write.
 */

const ROOT = process.cwd();
const H = (o: Record<string, string>) => new Headers(o);
const OP = `${OPERATOR_COOKIE_NAME}=abc.123.def`;
const MEM = `${MEMBER_COOKIE_NAME}=tok`;

describe("the operator write check", () => {
  it("same-site write with a session cookie: passes", () => {
    expect(operatorRequestRefusal("POST", "/api/admin/live", H({ cookie: OP, origin: "https://onecocreation.com", host: "onecocreation.com" }))).toBeNull();
    expect(operatorRequestRefusal("PUT", "/api/admin/site", H({ cookie: MEM, origin: "http://127.0.0.1:6901", host: "127.0.0.1:6901" }))).toBeNull();
  });

  it("a cross-site form or fetch carrying the cookie: refused", () => {
    for (const origin of ["https://evil.example", "null", "not a url", "https://onecocreation.com.evil.example"]) {
      expect(operatorRequestRefusal("POST", "/api/admin/letters/send", H({ cookie: OP, origin, host: "onecocreation.com" }))).toBe("bad origin");
    }
    // no Origin at all, with the cookie (a browser always sends one on POST)
    expect(operatorRequestRefusal("DELETE", "/api/admin/store", H({ cookie: `x=1; ${OP}`, host: "onecocreation.com" }))).toBe("bad origin");
    // the email seat rides the member cookie: same rule
    expect(operatorRequestRefusal("PUT", "/api/puck", H({ cookie: MEM, origin: "https://evil.example", host: "onecocreation.com" }))).toBe("bad origin");
  });

  it("a machine caller with no session cookie (cron bearer, seat secret, webhook): passed on to the route's own gate", () => {
    expect(operatorRequestRefusal("POST", "/api/mail/tick", H({ authorization: "Bearer x", host: "onecocreation.com" }))).toBeNull();
    expect(operatorRequestRefusal("POST", "/api/recordings/ingest", H({ cookie: "theme=dawn", host: "onecocreation.com" }))).toBeNull();
  });

  it("reads never need an Origin, except the GET that acts (the mail tick) from another site", () => {
    expect(operatorRequestRefusal("GET", "/api/admin/session", H({ cookie: OP, "sec-fetch-site": "cross-site" }))).toBeNull();
    expect(operatorRequestRefusal("GET", "/api/mail/tick", H({ cookie: OP, "sec-fetch-site": "cross-site" }))).toBe("cross-site request");
    expect(operatorRequestRefusal("GET", "/api/mail/tick", H({ cookie: OP, "sec-fetch-site": "same-site" }))).toBe("cross-site request");
    expect(operatorRequestRefusal("GET", "/api/mail/tick", H({ cookie: OP, "sec-fetch-site": "same-origin" }))).toBeNull();
    expect(operatorRequestRefusal("GET", "/api/mail/tick", H({ authorization: "Bearer cron" }))).toBeNull();
  });

  it("paths outside the operator list are not touched", () => {
    expect(operatorRequestRefusal("POST", "/api/member/session", H({ cookie: MEM, origin: "https://evil.example", host: "x" }))).toBeNull();
    expect(isOperatorWritePath("/api/administrator")).toBe(false);
    expect(isOperatorWritePath("/api/admin")).toBe(true);
    expect(isOperatorWritePath("/api/admin/x/y")).toBe(true);
  });

  it("reads cookie NAMES, not values that happen to contain them", () => {
    expect(carriesSession("x=fe-operator=1")).toBe(false);
    expect(carriesSession(` ${OPERATOR_COOKIE_NAME}=v`)).toBe(true);
  });
});

describe("the mirrored names and the proxy's matcher stay true", () => {
  it("cookie names equal their real definitions", async () => {
    process.env.SEAT_SECRET ??= "test-seat-979629";
    const { OPERATOR_COOKIE } = await import("@/lib/operator-auth");
    const { MEMBER_COOKIE } = await import("@/lib/member-auth");
    expect(OPERATOR_COOKIE_NAME).toBe(OPERATOR_COOKIE);
    expect(MEMBER_COOKIE_NAME).toBe(MEMBER_COOKIE);
  });

  it("proxy.ts matches every operator path and runs the check first", () => {
    const src = readFileSync(path.join(ROOT, "src/proxy.ts"), "utf8");
    for (const base of OPERATOR_WRITE_PATHS) expect(src).toContain(`"${base}/:path*"`);
    expect(src).toMatch(/operatorRequestRefusal\(request\.method, path, request\.headers\)/);
  });

  it("the proxy itself refuses a cross-site write and lets a same-site one through", async () => {
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const bad = await proxy(new NextRequest("https://onecocreation.com/api/admin/live", {
      method: "POST", headers: { cookie: OP, origin: "https://evil.example", host: "onecocreation.com", "content-type": "text/plain" }, body: "{}",
    }));
    expect(bad.status).toBe(403);
    const good = await proxy(new NextRequest("https://onecocreation.com/api/admin/live", {
      method: "POST", headers: { cookie: OP, origin: "https://onecocreation.com", host: "onecocreation.com" }, body: "{}",
    }));
    expect(good.status).toBe(200);
    expect(good.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("every operator write route is covered", () => {
  function routes(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const p = path.join(dir, n);
      return statSync(p).isDirectory() ? routes(p) : n === "route.ts" ? [p] : [];
    });
  }
  it("a route that reads the operator cookie and changes something sits under OPERATOR_WRITE_PATHS or checks the origin itself", () => {
    const missing: string[] = [];
    let counted = 0;
    const viaHelper = readFileSync(path.join(ROOT, "src/lib/subscription-route.ts"), "utf8");
    for (const file of routes(path.join(ROOT, "src/app"))) {
      const src = readFileSync(file, "utf8");
      const operatorGated = src.includes("operatorFromCookieHeader") || src.includes("@/lib/subscription-route");
      const writes = /export (async )?function (POST|PUT|PATCH|DELETE)\b|export const (POST|PUT|PATCH|DELETE)\b/.test(src);
      if (!operatorGated || !writes) continue;
      counted += 1;
      const urlPath = "/" + path.relative(path.join(ROOT, "src/app"), path.dirname(file)).split(path.sep).join("/");
      if (isOperatorWritePath(urlPath) || /strictSameOrigin\(/.test(src)) continue;
      // the member subscription routes hand every write to subscription-route.ts, which checks it
      if (src.includes("@/lib/subscription-route") && /strictSameOrigin\(/.test(viaHelper)) continue;
      missing.push(urlPath);
    }
    expect(counted).toBeGreaterThan(40);
    expect(missing).toEqual([]);
  });
});

describe("the operator cookie: Lax, a month, renewed on use", () => {
  let auth: typeof import("@/lib/operator-auth");
  let pubkey: string;
  beforeAll(async () => {
    const { generateSecretKey, getPublicKey, nip19 } = await import("nostr-tools");
    pubkey = getPublicKey(generateSecretKey());
    process.env.SEAT_SECRET = "test-seat-979629";
    process.env.OPERATOR_NPUBS = nip19.npubEncode(pubkey);
    auth = await import("@/lib/operator-auth");
  });

  it("is SameSite=Lax, HttpOnly, Secure, 30 days", () => {
    const c = auth.operatorSetCookie("tok");
    expect(c).toBe(`${auth.OPERATOR_COOKIE}=tok; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`);
    expect(auth.OPERATOR_SESSION_MAX_AGE_S).toBe(30 * 24 * 60 * 60);
  });

  it("no route still writes SameSite=Strict", () => {
    const hits: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((n) => {
      const p = path.join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(n) && /SameSite=Strict;/.test(readFileSync(p, "utf8"))) hits.push(p);
    });
    walk(path.join(ROOT, "src"));
    expect(hits).toEqual([]);
  });

  it("a fresh token is left alone; one older than a day is re-issued for a full month", () => {
    const fresh = auth.makeOperatorToken(pubkey);
    expect(auth.renewedOperatorCookie(`${auth.OPERATOR_COOKIE}=${fresh}`)).toBeNull();
    const twoDaysOn = Date.now() + 2 * 86400_000;
    const renewed = auth.renewedOperatorCookie(`a=b; ${auth.OPERATOR_COOKIE}=${fresh}`, twoDaysOn);
    expect(renewed).toMatch(/SameSite=Lax; Max-Age=2592000$/);
    const token = renewed!.split(";")[0].split("=")[1];
    expect(auth.verifyOperatorToken(token)).toBe(pubkey);
    expect(Number(token.split(".")[1])).toBeGreaterThan(Date.now() + 29 * 86400_000);
  });

  it("nothing is issued for a bad, foreign or missing token", () => {
    expect(auth.renewedOperatorCookie(null, Date.now() + 5 * 86400_000)).toBeNull();
    expect(auth.renewedOperatorCookie(`${auth.OPERATOR_COOKIE}=${pubkey}.1.bad`, Date.now())).toBeNull();
  });

  it("GET /api/admin/session renews an older keyed session and says so in Set-Cookie", async () => {
    const { GET } = await import("@/app/api/admin/session/route");
    const fresh = auth.makeOperatorToken(pubkey);
    const r1 = await GET(new Request("http://localhost/api/admin/session", { headers: { cookie: `${auth.OPERATOR_COOKIE}=${fresh}` } }));
    expect(r1.status).toBe(200);
    expect(r1.headers.get("set-cookie")).toBeNull();
    // a token minted 3 days ago (exp 27 days out), signed with the real secret
    const crypto = await import("node:crypto");
    const exp = Date.now() + 27 * 86400_000;
    const sig = crypto.createHmac("sha256", process.env.SEAT_SECRET!).update(`${pubkey}|${exp}`).digest("hex");
    const r2 = await GET(new Request("http://localhost/api/admin/session", { headers: { cookie: `${auth.OPERATOR_COOKIE}=${pubkey}.${exp}.${sig}` } }));
    expect(r2.status).toBe(200);
    expect(r2.headers.get("set-cookie")).toMatch(/^fe-operator=[0-9a-f]+\.\d+\.[0-9a-f]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000$/);
  });
});

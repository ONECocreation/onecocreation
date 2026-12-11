import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { isolateCwd } from "./helpers/isolate-cwd";
import { readFileSync } from "fs";
import { join } from "path";

/**
 * Block 979,318 (lane oc-jibri-record): Love's Record button + the recording
 * intake. The other end of every contract here is the Admiral kit
 * briefings/vps-scripts/jibri-979318/files/oc-recordings.py and its nginx
 * vhost. The two cross-language vectors below were produced by that Python
 * and by a real nginx:stable container running the kit's vhost (block
 * 979,318), so a drift on either side fails here.
 */

const iso = isolateCwd("oc-jibri-record-");
afterAll(() => iso.cleanup());

const INGEST = "a".repeat(64);
const LINK = "b".repeat(64);
const BASE = "https://recordings.onecocreation.com";

function flagOn() {
  process.env.RECORDINGS_INGEST_SECRET = INGEST;
  process.env.RECORDINGS_LINK_SECRET = LINK;
  process.env.RECORDINGS_BASE_URL = BASE;
}
function flagOff() {
  delete process.env.RECORDINGS_INGEST_SECRET;
  delete process.env.RECORDINGS_LINK_SECRET;
  delete process.env.RECORDINGS_BASE_URL;
}

let operatorCookie = "";
beforeAll(async () => {
  delete process.env.KV_REST_API_URL;
  delete process.env.KV_REST_API_TOKEN;
  delete process.env.REDIS_URL;
  process.env.SEAT_SECRET = "oc-jibri-record-seat-secret";
  const pk = getPublicKey(generateSecretKey());
  process.env.OPERATOR_NPUBS = nip19.npubEncode(pk);
  const { makeOperatorToken } = await import("@/lib/operator-auth");
  operatorCookie = `fe-operator=${makeOperatorToken(pk)}`;
});
beforeEach(() => flagOff());

describe("HMAC on the box→site webhook", () => {
  it("matches the kit's Python signature byte for byte", async () => {
    const { signIngest } = await import("@/lib/recordings");
    // python3: hmac.new(b"a"*64, b"1796750000." + b'{"v":1}', sha256).hexdigest()
    expect(signIngest(INGEST, "1796750000", '{"v":1}')).toBe(
      "v1=1375d673658a34490ca057af0841bd29a92a591af2f1c8cdeabc2ce0334a5756",
    );
  });

  it("accepts a fresh, correct signature and refuses everything else", async () => {
    const { signIngest, verifyIngest } = await import("@/lib/recordings");
    const now = 1_796_750_000;
    const body = '{"v":1,"room":"x"}';
    const ts = String(now);
    const sig = signIngest(INGEST, ts, body);
    expect(verifyIngest(INGEST, body, ts, sig, now)).toEqual({ ok: true });
    expect(verifyIngest(INGEST, body + " ", ts, sig, now)).toMatchObject({ ok: false, status: 401, reason: "bad signature" });
    expect(verifyIngest("c".repeat(64), body, ts, sig, now)).toMatchObject({ ok: false, status: 401 });
    expect(verifyIngest(INGEST, body, ts, sig, now + 301)).toMatchObject({ ok: false, reason: "stale timestamp" });
    expect(verifyIngest(INGEST, body, ts, sig, now - 301)).toMatchObject({ ok: false, reason: "stale timestamp" });
    expect(verifyIngest(INGEST, body, null, sig, now)).toMatchObject({ ok: false, reason: "unsigned" });
    expect(verifyIngest(INGEST, body, "12ab", sig, now)).toMatchObject({ ok: false, reason: "bad timestamp" });
    expect(verifyIngest("", body, ts, sig, now)).toMatchObject({ ok: false, status: 503 });
  });
});

describe("signed playback links (nginx secure_link)", () => {
  it("matches a link a real nginx with the kit's vhost served (200)", async () => {
    const { signPlaybackUrl } = await import("@/lib/recordings");
    expect(signPlaybackUrl(BASE, "2026/x.mp4", LINK, 1796757278)).toBe(
      `${BASE}/2026/x.mp4?md5=NAzrF9hLZ6Ea2rtPtX0rHw&expires=1796757278`,
    );
    expect(signPlaybackUrl(BASE + "/", "/2026/x.mp4", LINK, 1796757278)).toBe(
      `${BASE}/2026/x.mp4?md5=NAzrF9hLZ6Ea2rtPtX0rHw&expires=1796757278`,
    );
  });

  it("only signs /<year>/<name>.mp4 paths", async () => {
    const { signPlaybackUrl } = await import("@/lib/recordings");
    for (const bad of ["../etc/passwd", "2026/a b.mp4", "/.jibri/x.mp4", "2026/x.json", "20261/x.mp4", "2026/sub/x.mp4"]) {
      expect(signPlaybackUrl(BASE, bad, LINK, 1)).toBeNull();
    }
  });

  it("playbackUrl is null while the flag is off, signed for 6 hours when on", async () => {
    const { playbackUrl } = await import("@/lib/recordings");
    expect(playbackUrl("2026/x.mp4", 1000)).toBeNull();
    flagOn();
    expect(playbackUrl("2026/x.mp4", 1000)).toMatch(new RegExp(`^${BASE}/2026/x\\.mp4\\?md5=[A-Za-z0-9_-]{22}&expires=${1000 + 6 * 3600}$`));
  });
});

async function post(body: object, opts: { ts?: number; sig?: string } = {}) {
  const { signIngest } = await import("@/lib/recordings");
  const raw = JSON.stringify(body);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const { POST } = await import("@/app/api/recordings/ingest/route");
  const sig = opts.sig ?? signIngest(INGEST, ts, raw);
  const res = await POST(
    new Request("http://x/api/recordings/ingest", {
      method: "POST",
      headers: { "content-type": "application/json", "x-oc-timestamp": ts, "x-oc-signature": sig },
      body: raw,
    }),
  );
  return { res, sig, raw, ts };
}

const FILE = {
  v: 1,
  room: "onecocreation-heart-field",
  file: "2026/2026-12-08_1830Z_onecocreation-heart-field.mp4",
  size: 734003200,
  duration: 3605.2,
  url: `${BASE}/2026/2026-12-08_1830Z_onecocreation-heart-field.mp4`,
  recordedAt: "2026-12-08T18:30:00Z",
  sessionId: "abc123",
};

describe("flag OFF (no env vars): harmless", () => {
  it("the ingest door answers 503 and stores nothing", async () => {
    const { res } = await post(FILE);
    expect(res.status).toBe(503);
    flagOn();
    const { recordingsForRoom } = await import("@/lib/recordings");
    expect(await recordingsForRoom("heart-field")).toEqual([]);
  });

  it("state GET says enabled:false; POST 503 even for an operator", async () => {
    const { GET, POST } = await import("@/app/api/recordings/state/route");
    const g = await GET(new Request("http://x/api/recordings/state?room=heart-field"));
    expect(await g.json()).toEqual({ enabled: false, on: false });
    const p = await POST(
      new Request("http://x/api/recordings/state", {
        method: "POST",
        headers: { cookie: operatorCookie, "content-type": "application/json" },
        body: JSON.stringify({ room: "heart-field", on: true }),
      }),
    );
    expect(p.status).toBe(503);
  });

  it("recordingsEnabled needs ALL three vars", async () => {
    const { recordingsEnabled } = await import("@/lib/recordings");
    expect(recordingsEnabled({ RECORDINGS_INGEST_SECRET: "x", RECORDINGS_LINK_SECRET: "y" })).toBe(false);
    expect(recordingsEnabled({ RECORDINGS_LINK_SECRET: "y", RECORDINGS_BASE_URL: "z" })).toBe(false);
    expect(
      recordingsEnabled({ RECORDINGS_INGEST_SECRET: "x", RECORDINGS_LINK_SECRET: "y", RECORDINGS_BASE_URL: "z" }),
    ).toBe(true);
  });

  it("the room page only mounts the control behind recordingsEnabled()", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const src = fs.readFileSync(path.join(__dirname, "..", "src/app/rooms/[slug]/page.tsx"), "utf8");
    expect(src).toMatch(/const recordingOn = recordingsEnabled\(\) && !!liveRoom;/);
    expect(src).toMatch(/\{recordingOn && liveRoom && <RecordingLine slug=\{slug\} liveRoom=\{liveRoom\} \/>\}/);
    expect(src).toContain("recordingOn={recordingOn}");
  });

  /* round 2 (pac's marks, 2026-12-08): Record / Stop lives in Love's Host card */
  it("Record / Stop renders INSIDE the Host card, beside End, in one two-column row", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const RoomHostControls = (await import("@/components/rooms/RoomHostControls")).default;
    const { RecordControl } = await import("@/components/rooms/RoomRecording");
    const base = { slug: "heart-field", roomTitle: "The Heart Field", liveElsewhere: null, memberShare: false, directCallUrl: null, onChanged: () => {} };
    const live = renderToStaticMarkup(
      createElement(RoomHostControls, { ...base, live: true, record: createElement(RecordControl, { slug: "heart-field", liveRoom: "x" }) }),
    );
    expect(live).toMatch(/<div class="cl-host__actions cl-host__actions--two"><button[^>]*>End<\/button><button[^>]*>● Record<\/button><p class="cl-host__rec-hint">Open the call first, then press Record\.<\/p><\/div>/);
    // not live: Go live alone, no Record
    const dark = renderToStaticMarkup(
      createElement(RoomHostControls, { ...base, live: false, record: createElement(RecordControl, { slug: "heart-field", liveRoom: "x" }) }),
    );
    expect(dark).toContain("Go live here");
    expect(dark).not.toContain("Record");
    // without the flag (no record slot) the card is the plain one-button row
    const off = renderToStaticMarkup(createElement(RoomHostControls, { ...base, live: true }));
    expect(off).toContain('<div class="cl-host__actions">');
    expect(off).not.toContain("Record");
    const sv = fs_src("src/components/rooms/StageView.tsx");
    expect(sv).toContain("record={recordingOn && liveRoom ? <RecordControl slug={slug} liveRoom={liveRoom} /> : null}");
    const css = fs_src("src/components/rooms/classroom.css");
    expect(css).toContain(".cl-host__actions--two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); max-width: 400px; }");
    expect(css).toContain(".cl-host__actions--two .btn { width: 100%; min-width: 0; white-space: nowrap; }");
  });
});

function fs_src(p: string): string {
  return readFileSync(join(__dirname, "..", p), "utf8");
}

describe("flag ON: the intake", () => {
  beforeEach(() => flagOn());

  it("files a signed recording against its room + time, and ends the live state", async () => {
    const { setLive, getLive, recordingsForRoom } = await import("@/lib/recordings");
    await setLive("heart-field", true);
    const { res } = await post(FILE);
    expect(res.status).toBe(200);
    const list = await recordingsForRoom("heart-field");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ slug: "heart-field", file: FILE.file, recordedAt: FILE.recordedAt, size: FILE.size });
    expect((await getLive("heart-field")).on).toBe(false);
  });

  it("a retry of the same file (new signature) is 409 duplicate, never a second entry", async () => {
    // the box retries a minute later, so its timestamp (and signature) differ
    const { res } = await post(FILE, { ts: Math.floor(Date.now() / 1000) - 60 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ duplicate: true });
    const { recordingsForRoom } = await import("@/lib/recordings");
    expect(await recordingsForRoom("heart-field")).toHaveLength(1);
  });

  it("replaying the exact same signed request is refused", async () => {
    const other = { ...FILE, file: "2026/2026-12-09_1830Z_onecocreation-heart-field.mp4" };
    const first = await post(other);
    expect(first.res.status).toBe(200);
    const again = await post(other, { ts: Number(first.ts), sig: first.sig });
    expect(again.res.status).toBe(409);
    expect(await again.res.json()).toMatchObject({ error: "replay" });
  });

  it("bad signature 401, stale 401, malformed 400, test ping 202 (not stored)", async () => {
    expect((await post(FILE, { sig: "v1=" + "0".repeat(64) })).res.status).toBe(401);
    expect((await post(FILE, { ts: Math.floor(Date.now() / 1000) - 3600 })).res.status).toBe(401);
    expect((await post({ ...FILE, file: "../../etc/passwd" })).res.status).toBe(400);
    const ping = await post({ ...FILE, test: true, room: "selftest", file: "0000/selftest.mp4" });
    expect(ping.res.status).toBe(202);
    const { recordingsForRoom } = await import("@/lib/recordings");
    expect(await recordingsForRoom("selftest")).toEqual([]);
  });

  it("state: members read on/off; only an operator may set it", async () => {
    const { GET, POST } = await import("@/app/api/recordings/state/route");
    const set = (cookie: string, on: boolean) =>
      POST(
        new Request("http://x/api/recordings/state", {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({ room: "heart-field", on }),
        }),
      );
    expect((await set("", true)).status).toBe(403);
    expect((await set(operatorCookie, true)).status).toBe(200);
    const g = await GET(new Request("http://x/api/recordings/state?room=heart-field"));
    expect(await g.json()).toMatchObject({ enabled: true, on: true });
    expect((await GET(new Request("http://x/api/recordings/state?room=Bad Room"))).status).toBe(400);
    await set(operatorCookie, false);
  });

  it("maps the Jitsi room name to the site's slug", async () => {
    const { slugFromJitsiRoom } = await import("@/lib/recordings");
    expect(slugFromJitsiRoom("onecocreation-heart-field", "onecocreation-")).toBe("heart-field");
    expect(slugFromJitsiRoom("Some-Other-Room", "onecocreation-")).toBe("some-other-room");
  });
});

describe("the Record control + the red line (pure)", () => {
  it("members see nothing until a recording runs, then the red line, never a button", async () => {
    const { recordControlModel } = await import("@/lib/recording-bus");
    expect(recordControlModel({ host: false, attached: true, on: false, pending: false, error: null })).toMatchObject({ showLine: false, button: null });
    expect(recordControlModel({ host: false, attached: false, on: true, pending: false, error: null })).toMatchObject({ showLine: true, button: null });
  });

  it("Love: disabled until the call is open; Record → Stop; Jitsi's error shown", async () => {
    const { recordControlModel } = await import("@/lib/recording-bus");
    expect(recordControlModel({ host: true, attached: false, on: false, pending: false, error: null })).toMatchObject({
      button: { label: "● Record", disabled: true },
      hint: "Open the call first, then press Record.",
    });
    expect(recordControlModel({ host: true, attached: true, on: false, pending: false, error: null }).button).toEqual({
      label: "● Record",
      action: "start",
      disabled: false,
    });
    expect(recordControlModel({ host: true, attached: true, on: true, pending: false, error: null })).toMatchObject({
      showLine: true,
      button: { label: "■ Stop recording", action: "stop" },
    });
    expect(recordControlModel({ host: true, attached: true, on: false, pending: false, error: "not-allowed" })).toMatchObject({ hintIsError: true });
  });

  it("the bus drives the embedded call and follows Jitsi's file-recording events only", async () => {
    const bus = await import("@/lib/recording-bus");
    const calls: unknown[][] = [];
    const api = { executeCommand: (...a: unknown[]) => calls.push(a) };
    const seen: boolean[] = [];
    const off = bus.subscribeRecording("onecocreation-heart-field", (s) => seen.push(s.on));
    expect(bus.commandRecording("onecocreation-heart-field", true)).toBe(false);
    bus.attachJitsi("onecocreation-heart-field", api);
    expect(bus.commandRecording("onecocreation-heart-field", true)).toBe(true);
    expect(bus.commandRecording("onecocreation-heart-field", false)).toBe(true);
    expect(calls).toEqual([["startRecording", { mode: "file" }], ["stopRecording", "file"]]);
    bus.recordingStatusFromJitsi("onecocreation-heart-field", { on: true, mode: "stream" });
    expect(seen.at(-1)).toBe(false);
    bus.recordingStatusFromJitsi("onecocreation-heart-field", { on: true, mode: "file" });
    expect(seen.at(-1)).toBe(true);
    expect(bus.indicatorOn({ attached: false, on: false, error: null }, true)).toBe(true);
    bus.detachJitsi("onecocreation-heart-field", api);
    expect(seen.at(-1)).toBe(false);
    off();
  });
});

/* #215 made the call name secret (`onecocreation-heart-field-<16 hex>`);
   the intake must still file it under the site slug the class desk's
   picker reads, and the hex must never leak into a slug. */
describe("the secret call name files under the site's room", () => {
  beforeEach(() => flagOn());

  it("hex-suffixed name → heart-field; legacy name → heart-field; unknown keeps its name", async () => {
    const { slugFromJitsiRoom } = await import("@/lib/recordings");
    const { liveCallRoomName } = await import("@/lib/live-call-name");
    const secretName = liveCallRoomName("onecocreation", "heart-field");
    expect(secretName).toMatch(/^onecocreation-heart-field-[0-9a-f]{16}$/);
    // the kit's NAME_OK regex (oc-recordings.py) lets the secret name through
    expect(secretName).toMatch(/^[a-z0-9-]{1,80}$/);
    expect(slugFromJitsiRoom(secretName)).toBe("heart-field");
    expect(slugFromJitsiRoom(secretName.toUpperCase())).toBe("heart-field");
    expect(slugFromJitsiRoom("onecocreation-heart-field")).toBe("heart-field");
    expect(slugFromJitsiRoom(liveCallRoomName("onecocreation", "weekly-reading"))).toBe("weekly-reading");
    // a rotated secret / unlisted room: prefix and hex both stripped
    expect(slugFromJitsiRoom("onecocreation-heart-field-0123456789abcdef")).toBe("heart-field");
    expect(slugFromJitsiRoom("onecocreation-new-room-fedcba9876543210")).toBe("new-room");
    // outside the prefix: kept whole
    expect(slugFromJitsiRoom("someone-elses-room")).toBe("someone-elses-room");
    expect(slugFromJitsiRoom("unknown-room")).toBe("unknown-room");
  });

  it("ingest with the hex room lands in recordingsForRoom('heart-field') and ends the live state there", async () => {
    const { liveCallRoomName } = await import("@/lib/live-call-name");
    const { setLive, getLive, recordingsForRoom } = await import("@/lib/recordings");
    const room = liveCallRoomName("onecocreation", "heart-field");
    await setLive("heart-field", true);
    const before = (await recordingsForRoom("heart-field")).length;
    const file = `2026/2026-12-10_1830Z_${room}.mp4`;
    const { res } = await post({ ...FILE, room, file, url: `${BASE}/${file}`, recordedAt: "2026-12-10T18:30:00Z" });
    expect(res.status).toBe(200);
    const list = await recordingsForRoom("heart-field");
    expect(list).toHaveLength(before + 1);
    expect(list.find((e) => e.file === file)).toMatchObject({ slug: "heart-field", room });
    expect((await getLive("heart-field")).on).toBe(false);
    expect(await recordingsForRoom(room.slice("onecocreation-".length))).toEqual([]);
  });

  it("an entry already stored under recordings:room:heart-field-<hex> reads as heart-field", async () => {
    const { liveCallRoomName } = await import("@/lib/live-call-name");
    const { recordingsForRoom } = await import("@/lib/recordings");
    const fs = await import("fs");
    const path = await import("path");
    const hexSlug = liveCallRoomName("onecocreation", "heart-field").slice("onecocreation-".length);
    const store = path.join(process.cwd(), "data", "recordings.json");
    const doc = fs.existsSync(store) ? JSON.parse(fs.readFileSync(store, "utf8")) : {};
    const legacyFile = "2026/2026-12-09_0100Z_legacy.mp4";
    doc[`recordings:room:${hexSlug}`] = {
      v: JSON.stringify([{ room: `onecocreation-${hexSlug}`, slug: hexSlug, file: legacyFile, size: 1, duration: null, recordedAt: "2026-12-09T01:00:00Z", receivedAt: "2026-12-09T02:00:00Z", sessionId: "old" }]),
    };
    fs.mkdirSync(path.dirname(store), { recursive: true });
    fs.writeFileSync(store, JSON.stringify(doc));
    const list = await recordingsForRoom("heart-field");
    const hit = list.find((e) => e.file === legacyFile);
    expect(hit).toMatchObject({ slug: "heart-field" });
    expect(list.filter((e) => e.file === legacyFile)).toHaveLength(1);
    expect(list.every((e) => !/[0-9a-f]{16}/.test(e.slug))).toBe(true);
  });
});

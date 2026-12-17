import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { readFileSync } from "fs";
import { join } from "path";
import { isolateCwd } from "./helpers/isolate-cwd";
import { recordingShelf, shelfRowWords, type SiteRecordingChoice } from "@/lib/class-archive-model";

/**
 * Block 980,3xx (lane oc-studio-recordings): the Recordings shelf in
 * /a/studio. Love could only reach a finished recording through a class's
 * "Or attach a site recording" picker and could not watch it first. The
 * shelf lists every recording in the room; Watch asks the operator-only
 * route for a fresh signed link to that one file.
 */

const iso = isolateCwd("oc-studio-recordings-");
afterAll(() => iso.cleanup());

const BASE = "https://recordings.onecocreation.com";
const A = "2026/2026-12-08_0102Z_onecocreation-heart-field.mp4";
const B = "2026/2026-12-10_0100Z_onecocreation-heart-field.mp4";

function flagOn() {
  process.env.RECORDINGS_INGEST_SECRET = "a".repeat(64);
  process.env.RECORDINGS_LINK_SECRET = "b".repeat(64);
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
  process.env.SEAT_SECRET = "oc-studio-recordings-seat-secret";
  const pk = getPublicKey(generateSecretKey());
  process.env.OPERATOR_NPUBS = nip19.npubEncode(pk);
  const { makeOperatorToken } = await import("@/lib/operator-auth");
  operatorCookie = `fe-operator=${makeOperatorToken(pk)}`;
  flagOn();
  const { fileRecording } = await import("@/lib/recordings");
  for (const [file, recordedAt] of [[A, "2026-12-08T01:02:00Z"], [B, "2026-12-10T01:00:00Z"]] as const) {
    await fileRecording({ v: 1, room: "onecocreation-heart-field", file, size: 1000, duration: 3480, url: `${BASE}/${file}`, recordedAt, sessionId: "s" });
  }
});
beforeEach(() => flagOn());

async function watch(query: string, cookie = operatorCookie) {
  const { GET } = await import("@/app/api/admin/classes/recording/route");
  return GET(new Request(`http://x/api/admin/classes/recording?${query}`, { headers: cookie ? { cookie } : {} }));
}

describe("recordingShelf (pure)", () => {
  const list: SiteRecordingChoice[] = [
    { file: A, recordedAt: "2026-12-08T01:02:00Z", duration: 3480, classId: "2026-12-07-opening" },
    { file: B, recordedAt: "2026-12-10T01:00:00Z", duration: null },
  ];
  const classes = [
    { id: "2026-12-07-opening", title: "Opening the heart" },
    { id: "2026-12-09-breath", title: "Breath", video: { kind: "file" as const, url: "", recording: B } },
    { id: "2026-12-11-yt", title: "On YouTube", video: { kind: "youtube" as const, id: "abc" } },
  ];

  it("lists every recording, newest first", () => {
    expect(recordingShelf(list, classes).map((r) => r.file)).toEqual([B, A]);
  });

  it("names the class a recording plays on, and the class it was recorded from", () => {
    const [b, a] = recordingShelf(list, classes);
    expect(b.onClass).toEqual({ id: "2026-12-09-breath", title: "Breath" });
    expect(b.fromClass).toBeNull();
    expect(a.onClass).toBeNull();
    expect(a.fromClass).toEqual({ id: "2026-12-07-opening", title: "Opening the heart" });
  });

  it("a recording whose class was removed is simply on no class", () => {
    const [only] = recordingShelf([{ ...list[0], classId: "gone" }], classes);
    expect(only.onClass).toBeNull();
    expect(only.fromClass).toBeNull();
  });
});

describe("shelfRowWords (pure): what one row of the shelf says", () => {
  const LONG = "Universal Laws: Divine Oneness and the Law of Vibration";

  it("on a class: the chip is fixed words and the class is named on its own line", () => {
    expect(shelfRowWords({ onClass: { id: "c", title: LONG }, fromClass: null })).toMatchObject({
      state: "on", chip: "on a class", classLine: `Plays on ${LONG}`, action: "open", actionWords: "Open class", actionHint: `Open ${LONG}`,
    });
  });

  it("recorded from a class page and not on it yet: the button offers that class", () => {
    expect(shelfRowWords({ onClass: null, fromClass: { id: "c", title: "Opening the Heart" } })).toMatchObject({
      state: "off", chip: "not on a class yet", classLine: "Recorded from Opening the Heart", action: "put", actionWords: "Put on its class", actionHint: "Put on Opening the Heart",
    });
  });

  it("tied to no class: no class line, and a new class is the offer", () => {
    expect(shelfRowWords({ onClass: null, fromClass: null })).toMatchObject({ state: "off", chip: "not on a class yet", classLine: null, action: "new", actionWords: "New class for it" });
  });

  it("the class it plays on wins over the class it was recorded from", () => {
    expect(shelfRowWords({ onClass: { id: "a", title: "A" }, fromClass: { id: "b", title: "B" } }).action).toBe("open");
  });

  it("a class name never rides in the chip or the button, whatever its length (block 980,451)", () => {
    for (const r of [{ onClass: { id: "c", title: LONG }, fromClass: null }, { onClass: null, fromClass: { id: "c", title: LONG } }]) {
      const w = shelfRowWords(r);
      expect(w.chip).not.toContain("Universal");
      expect(w.actionWords).not.toContain("Universal");
      expect(w.actionWords.length).toBeLessThanOrEqual(16);
      expect(w.classLine).toContain(LONG);
      expect(w.actionHint).toContain(LONG);
    }
  });
});

describe("Watch: a private link for one recording", () => {
  it("an operator gets a signed, expiring link to a recording filed in that room", async () => {
    const res = await watch(`room=heart-field&file=${encodeURIComponent(A)}`);
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(d.ok).toBe(true);
    expect(d.url.startsWith(`${BASE}/${A}?md5=`)).toBe(true);
    expect(d.url).toMatch(/&expires=\d{10}$/);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("nobody else gets one", async () => {
    expect((await watch(`room=heart-field&file=${encodeURIComponent(A)}`, "")).status).toBe(401);
    expect((await watch(`room=heart-field&file=${encodeURIComponent(A)}`, "fe-operator=forged")).status).toBe(401);
  });

  it("will not sign a path that is not one of the room's recordings", async () => {
    expect((await watch(`room=heart-field&file=${encodeURIComponent("2026/someone-elses.mp4")}`)).status).toBe(404);
    expect((await watch(`room=heart-field&file=${encodeURIComponent("../../etc/passwd")}`)).status).toBe(404);
    expect((await watch(`room=no-such-room&file=${encodeURIComponent(A)}`)).status).toBe(404);
    expect((await watch("room=heart-field")).status).toBe(404);
  });

  it("flag off: 503, no link", async () => {
    flagOff();
    const res = await watch(`room=heart-field&file=${encodeURIComponent(A)}`);
    expect(res.status).toBe(503);
    expect((await res.json()).url).toBeUndefined();
  });
});

describe("the desk", () => {
  const desk = readFileSync(join(__dirname, "..", "src/components/console/ClassesDesk.tsx"), "utf8");
  const route = readFileSync(join(__dirname, "..", "src/app/api/admin/classes/route.ts"), "utf8");

  it("shows the shelf only while recordings are switched on", () => {
    expect(route).toContain("recordingsOn: recordingsEnabled()");
    expect(desk).toContain("{recordingsOn && classes !== null && (");
  });

  it("says Watch is private, and that an empty room has none yet", () => {
    expect(desk).toContain("Watch is private to you.");
    expect(desk).toContain("No recordings in {roomTitle} yet.");
  });

  it("one row per recording: the words left, the two actions beside them, one width each (block 980,451)", () => {
    const shelf = desk.slice(desk.indexOf("function RecordingShelf"), desk.indexOf("const WEEKDAYS"));
    expect(shelf).toContain("shelfRowWords(r)");
    expect(shelf).not.toMatch(/\.title\}/); // no class name typed into a chip or a button
    expect(shelf).toContain("{w.actionWords}");
    const css = readFileSync(join(__dirname, "..", "src/app/kit.css"), "utf8");
    expect(css).toMatch(/\.kitx-desk-rec\{[^}]*grid-template-columns:minmax\(0,1fr\) auto/);
    expect(css).toMatch(/\.kitx-desk-rec-acts\{display:grid;grid-template-columns:1fr 1fr/);
    expect(css).not.toContain(".kitx-desk-rec-row");
  });

  it("putting a recording on a class only fills the form: Love still presses Save", () => {
    expect(desk).toContain("Press Save to put it on the class page.");
    const shelf = desk.slice(desk.indexOf("function RecordingShelf"), desk.indexOf("const WEEKDAYS"));
    expect(shelf).not.toContain('method: "POST"');
  });
});

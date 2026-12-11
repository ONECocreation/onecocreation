import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";

/**
 * Block 980,0xx (lane oc-class-page-template), pac's screenshot of the live
 * class page /rooms/tune-up/classes/2026-12-11-universal-laws-law-of-
 * assumption, three fixes in one PR:
 *  1. THE FIT RULE — a long pink button label stays inside its button;
 *  2. the class page IS the room template (ClassroomView in class mode);
 *  3. Love's Host card on a class page: Go live names the class, and the
 *     live session and its recording belong to that class.
 * Plus the door: own level and the levels below; signed out → sign in.
 */

const read = (rel: string) => readFileSync(rel, "utf8");
const CLASS_PAGE = "src/app/rooms/[slug]/classes/[classId]/page.tsx";

vi.mock("@/lib/matrix", () => ({
  matrixConfigured: () => true,
  postToRoom: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/class-archive", () => ({
  getClass: vi.fn(async (slug: string, id: string) =>
    slug === "tune-up" && id === "2026-12-11-universal-laws-law-of-assumption" ? { id, roomSlug: slug } : null,
  ),
}));
const ties: { start: unknown[][]; end: unknown[][] } = { start: [], end: [] };
vi.mock("@/lib/recordings", async (orig) => {
  const real = await orig<typeof import("@/lib/recordings")>();
  return {
    ...real,
    startClassTie: vi.fn(async (...a: unknown[]) => { ties.start.push(a); }),
    endClassTie: vi.fn(async (...a: unknown[]) => { ties.end.push(a); }),
  };
});

/* ── 1. the fit rule ─────────────────────────────────────────────────── */

describe("1 · the fit rule: a long label never spills out of its pink button", () => {
  const css = read("src/app/kit.css");
  const ruleOf = (sel: string) => css.match(new RegExp(`\\${sel}\\{[^}]*\\}`))?.[0] ?? "";

  it("main and second buttons wrap ONLY when the label is wider than the row, inside the button", () => {
    for (const sel of [".kit-btn-main", ".kit-btn-second"]) {
      const rule = ruleOf(sel);
      expect(rule, sel).toContain("border-radius:var(--btn-radius)");
      expect(rule, sel).toContain("white-space:normal");
      expect(rule, sel).toContain("min-width:fit-content"); // a label that fits stays on one line (the stack law holds)
      expect(rule, sel).toContain("max-width:100%"); // the button never outgrows its box
      expect(rule, sel).toContain("box-sizing:border-box");
      expect(rule, sel).toContain("text-wrap:balance");
    }
  });

  it("the old cause is still the shape it was (the 320px cap on .kitx-actions), and the fit rule overrides it", () => {
    expect(css).toContain(".kitx-actions>.kit-btn{flex:1 1 240px;max-width:320px}");
    // min-width beats max-width in CSS, so a 340px label is 340px wide, not clipped at 320
    expect(ruleOf(".kit-btn-main")).toContain("min-width:fit-content");
  });

  it("the base keeps nowrap for every other kit button (quiet, switches, tools)", () => {
    const base = css.match(/\.kit-btn\{[^}]*\}/)?.[0] ?? "";
    expect(base).toContain("white-space:nowrap");
    expect(css).not.toMatch(/\.kit-btn-quiet\{[^}]*white-space:\s*normal/);
  });
});

/* ── 2. the class page is the room template ─────────────────────────── */

describe("2 · the class page reuses the room template", () => {
  const page = read(CLASS_PAGE);
  const view = read("src/components/rooms/ClassroomView.tsx");
  const stage = read("src/components/rooms/StageView.tsx");

  it("mounts the room's own ClassroomView in class mode (no forked stage)", () => {
    expect(page).toContain("<ClassroomView");
    expect(page).toContain("classMode={{");
    expect(page).toContain("stageEvent: classStageEvent(cls, nowMs)");
    expect(page).toContain("classPanel: <ClassPanel");
    expect(page).not.toContain("ClassPageView");
  });

  it("class mode is the Stage, whatever tab the member last left the room on, and drops the tab bar", () => {
    expect(view).toContain('const vantage = classMode ? "stage" : pickedVantage;');
    expect(view).toContain('{!classMode && <div className="cls-bar">');
    expect(view).toContain("nextEvent={classMode ? classMode.stageEvent : stageEventFrom(reading)}");
    expect(view).toContain("{classMode?.classPanel}");
  });

  it("the replay holds the stage after the class, never while the room is live", () => {
    expect(stage).toContain(") : idleStage && !live ? (");
  });

  it("the stage's Next here card is the class itself, before it starts; nothing after", async () => {
    const { classStageEvent, classPagePhase } = await import("@/components/rooms/ClassPage");
    const cls = { title: "Universal Laws: Law of Assumption", startsAtMs: Date.UTC(2026, 11, 12, 1), tz: "America/Denver", durationMin: 60 };
    expect(classStageEvent(cls, Date.UTC(2026, 11, 11))).toEqual({ title: cls.title, startsAtMs: cls.startsAtMs, tz: cls.tz });
    expect(classStageEvent(cls, Date.UTC(2026, 11, 13))).toBeNull();
    expect(classPagePhase(cls, Date.UTC(2026, 11, 11), false)).toBe("before");
    expect(classPagePhase(cls, Date.UTC(2026, 11, 11), true)).toBe("during");
    expect(classPagePhase(cls, Date.UTC(2026, 11, 13), false)).toBe("after");
  });

  it("the date line: Dec 11 2026 IS a Friday, and the words follow the viewer's zone", async () => {
    const { classWhenWords } = await import("@/components/rooms/ClassWhen");
    const ms = Date.UTC(2026, 11, 12, 1); // 6 pm Denver = 5 pm Los Angeles, Friday Dec 11
    expect(new Date(ms).getUTCDay()).toBe(6); // Saturday in UTC…
    expect(classWhenWords(ms, "America/Los_Angeles")).toBe("Friday, December 11, 2026 · 5:00 PM PST");
    expect(classWhenWords(ms, "America/Denver")).toBe("Friday, December 11, 2026 · 6:00 PM MST");
    expect(classWhenWords(ms, "Europe/London")).toBe("Saturday, December 12, 2026 · 1:00 AM GMT"); // …and the weekday moves with the zone
  });

  it("Add to calendar is a one-event .ics that links back to the class page", async () => {
    const { classIcsHref } = await import("@/components/rooms/ClassPage");
    const cls = { id: "2026-12-11-universal-laws-law-of-assumption", roomSlug: "tune-up", title: "Universal Laws: Law of Assumption", description: "Assume the feeling.", startsAtMs: Date.UTC(2026, 11, 12, 1), durationMin: 60 };
    const { href, filename } = classIcsHref(cls, "Daily Tune-Up & Check-ins", "https://onecocreation.com/rooms/tune-up/classes/x", 0);
    const ics = decodeURIComponent(href.replace(/^data:text\/calendar;charset=utf-8,/, ""));
    expect(ics).toContain("DTSTART:20261212T010000Z");
    expect(ics).toContain("DTEND:20261212T020000Z");
    expect(ics).toContain("URL:https://onecocreation.com/rooms/tune-up/classes/x");
    expect(ics).toContain("TRIGGER:-PT60M");
    expect(filename).toMatch(/^universal-laws-law-of-assumption-20261212\.ics$/);
  });
});

/* ── 3. the Host card on a class page ────────────────────────────────── */

describe("3 · Love's Host card on a class page", () => {
  it("the page gives an operator the host view, the direct call link and the room's secret call name", () => {
    const page = read(CLASS_PAGE);
    expect(page).toContain("isHost = !!operatorFromCookieHeader(cookieHeader);");
    expect(page).toContain('callView={isHost ? "host" : "member"}');
    expect(page).toContain("directCallUrl={isHost ? `https://${switches.meeting.jitsiDomain}/${liveRoom}` : null}");
    expect(page).toContain("const liveRoom = liveCallRoomName(SPACE_NAME, slug);");
  });

  it("Go live on a class page names the class; on the room page it does not", async () => {
    const { hostLiveBody } = await import("@/components/rooms/RoomHostControls");
    expect(hostLiveBody("open", "tune-up", "2026-12-11-universal-laws-law-of-assumption")).toEqual({ action: "open", room: "tune-up", classId: "2026-12-11-universal-laws-law-of-assumption" });
    expect(hostLiveBody("open", "heart-field")).toEqual({ action: "open", room: "heart-field" });
    expect(hostLiveBody("close", "tune-up", "x")).toEqual({ action: "close" });
  });

  it("the card itself: Go live here + the share switch + the class line", async () => {
    const { default: RoomHostControls } = await import("@/components/rooms/RoomHostControls");
    const html = renderToStaticMarkup(
      h(RoomHostControls, { slug: "tune-up", roomTitle: "Daily Tune-Up & Check-ins", live: false, liveElsewhere: null, memberShare: false, directCallUrl: null, onChanged: () => {}, classId: "2026-12-11-universal-laws-law-of-assumption", classTitle: "Universal Laws: Law of Assumption" }),
    );
    expect(html).toContain("Host · only you see this");
    expect(html).toContain("Go live here");
    expect(html).toContain("Members may share screen");
    expect(html).toContain("A recording made now is saved with this class.");
    const live = renderToStaticMarkup(
      h(RoomHostControls, { slug: "tune-up", roomTitle: "Daily Tune-Up & Check-ins", live: true, liveElsewhere: null, memberShare: false, directCallUrl: "https://meet.example/x", onChanged: () => {}, record: h("button", null, "Record"), classId: "c", classTitle: "T" }),
    );
    expect(live).toContain("End");
    expect(live).toContain("Record");
    expect(live).not.toContain("Go live here");
  });

  it("the stage hands the class to the Host card", () => {
    const stage = read("src/components/rooms/StageView.tsx");
    expect(stage).toContain("classId={classId}\n          classTitle={classTitle}");
  });
});

/* ── 3b. the class-scoped live flag and recording tie ───────────────── */

function fakeKv() {
  const store = new Map<string, string>();
  return async (_url: string, init?: RequestInit) => {
    const cmd = JSON.parse(String(init?.body)) as string[];
    if (cmd[0] === "SET") store.set(cmd[1], cmd[2]);
    return new Response(JSON.stringify({ result: cmd[0] === "GET" ? (store.get(cmd[1]) ?? null) : "OK" }), { status: 200 });
  };
}

describe("3b · Go live from a class ties the live session and its recording to the class", () => {
  let operatorCookie = "";
  const realFetch = global.fetch;
  beforeAll(async () => {
    process.env.SEAT_SECRET = "class-page-template-test-seat";
    const pk = getPublicKey(generateSecretKey());
    process.env.OPERATOR_NPUBS = nip19.npubEncode(pk);
    const { makeOperatorToken } = await import("@/lib/operator-auth");
    operatorCookie = `fe-operator=${makeOperatorToken(pk)}`;
  });
  beforeEach(() => {
    process.env.KV_REST_API_URL = "https://kv.test.local/exec";
    process.env.KV_REST_API_TOKEN = "t";
    global.fetch = fakeKv() as unknown as typeof fetch;
    ties.start = [];
    ties.end = [];
  });
  afterEach(() => {
    global.fetch = realFetch;
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
  });
  const post = async (body: unknown, cookie = operatorCookie) => {
    const { POST } = await import("@/app/api/admin/live/route");
    return POST(new Request("http://t/api/admin/live", { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(body) }));
  };

  it("open with a class of THAT room: the SAME flag lights (room tune-up), carrying the class; the tie starts", async () => {
    const res = await post({ action: "open", room: "tune-up", classId: "2026-12-11-universal-laws-law-of-assumption" });
    const d = await res.json();
    expect(res.status).toBe(200);
    expect(d.opened).toMatchObject({ live: true, room: "tune-up", classId: "2026-12-11-universal-laws-law-of-assumption" });
    const { getLiveState } = await import("@/lib/live");
    expect(await getLiveState()).toMatchObject({ live: true, room: "tune-up", classId: "2026-12-11-universal-laws-law-of-assumption" });
    expect(ties.start).toHaveLength(1);
    expect(ties.start[0].slice(0, 2)).toEqual(["tune-up", "2026-12-11-universal-laws-law-of-assumption"]);
  });

  it("the public /api/live never repeats the class (a lower tier learns nothing of it)", async () => {
    await post({ action: "open", room: "tune-up", classId: "2026-12-11-universal-laws-law-of-assumption" });
    const { GET } = await import("@/app/api/live/route");
    const body = JSON.stringify(await (await GET()).json());
    expect(body).toContain('"room":"tune-up"');
    expect(body).not.toContain("universal-laws");
  });

  it("refuses a class that is not one of the room's, and a non-operator", async () => {
    expect((await post({ action: "open", room: "tune-up", classId: "2026-12-11-nope" })).status).toBe(400);
    expect((await post({ action: "open", room: "heart-field", classId: "2026-12-11-universal-laws-law-of-assumption" })).status).toBe(400);
    expect((await post({ action: "open", room: "tune-up", classId: "../x" })).status).toBe(400);
    expect((await post({ action: "open", room: "tune-up", classId: "2026-12-11-universal-laws-law-of-assumption" }, "")).status).toBe(401);
    expect(ties.start).toHaveLength(0);
  });

  it("opening the room itself (no class) carries no class and ends any old tie; End ends the tie", async () => {
    const res = await post({ action: "open", room: "tune-up" });
    expect((await res.json()).opened.classId).toBeUndefined();
    expect(ties.end).toHaveLength(1);
    await post({ action: "close" });
    expect(ties.end).toHaveLength(2);
    expect(ties.end[1][0]).toBe("tune-up");
  });

  it("a recording that STARTED inside the session belongs to the class (Record a beat early counts; after End does not)", async () => {
    const { classForRecording, TIE_LEAD_MS } = await import("@/lib/recordings");
    const tie = { classId: "c1", fromMs: 1_000_000_000, untilMs: 1_000_000_000 + 3_600_000 };
    expect(classForRecording(tie, tie.fromMs + 60_000)).toBe("c1");
    expect(classForRecording(tie, tie.fromMs - TIE_LEAD_MS + 1)).toBe("c1");
    expect(classForRecording(tie, tie.fromMs - TIE_LEAD_MS - 1)).toBeNull();
    expect(classForRecording(tie, tie.untilMs + 1)).toBeNull();
    expect(classForRecording({ ...tie, untilMs: null }, tie.fromMs + 9_000_000, tie.fromMs + 9_000_001)).toBe("c1");
    expect(classForRecording(null, tie.fromMs)).toBeNull();
  });

  it("the desk lists the class's own recording FIRST under Or attach a site recording, even a day late", async () => {
    const { recordingsForClass } = await import("@/lib/class-archive-model");
    const start = Date.UTC(2026, 11, 12, 1);
    const list = [
      { file: "2026/during.mp4", recordedAt: "2026-12-12T01:02:00Z", duration: 3500 },
      { file: "2026/late-but-ours.mp4", recordedAt: "2026-12-13T19:00:00Z", duration: 3000, classId: "2026-12-11-universal-laws-law-of-assumption" },
      { file: "2026/newest.mp4", recordedAt: "2026-12-14T01:00:00Z", duration: 600 },
    ];
    const ranked = recordingsForClass(list, { id: "2026-12-11-universal-laws-law-of-assumption", startsAtMs: start, durationMin: 60 });
    expect(ranked.map((r) => [r.file, r.tied, r.during])).toEqual([
      ["2026/late-but-ours.mp4", true, true],
      ["2026/during.mp4", false, true],
      ["2026/newest.mp4", false, false],
    ]);
    expect(read("src/components/console/ClassesDesk.tsx")).toContain('r.tied ? " · recorded from this class"');
    expect(read("src/app/api/admin/classes/route.ts")).toContain("...(r.classId ? { classId: r.classId } : {})");
  });

  it("fileRecording stamps the class from the room's tie (the ingest path)", () => {
    const src = read("src/lib/recordings.ts");
    expect(src).toContain("const tied = classForRecording(await getClassTie(slug).catch(() => null), Date.parse(p.recordedAt), now.getTime());");
    expect(src).toContain("if (tied) entry.classId = tied;");
  });
});

/* ── every room, not only the Heart Field ───────────────────────────── */

describe("every room has its own secret call and can go live", () => {
  it("tune-up (the screenshot's room) is a live-able room with its own secret call name", async () => {
    const { ROOMS } = await import("@/lib/matrix-rooms");
    const { liveCallRoomName } = await import("@/lib/live-call-name");
    const { roomForSlug } = await import("@/lib/live");
    const tune = ROOMS.find((r) => r.id.startsWith("#tune-up:"));
    expect(tune && !tune.hidden).toBe(true);
    expect(roomForSlug("tune-up")).toBeDefined();
    const name = liveCallRoomName("onecocreation", "tune-up", "s3cret");
    expect(name).toMatch(/^onecocreation-tune-up-[0-9a-f]{16}$/);
    expect(name).not.toBe(liveCallRoomName("onecocreation", "heart-field", "s3cret"));
  });

  it("the class page builds the stage from the slug for any room (no heart-field special case)", () => {
    const page = read(CLASS_PAGE);
    expect(page).not.toMatch(/heart-field/);
  });
});

/* ── the door ───────────────────────────────────────────────────────── */

describe("the door: own level and the levels below; signed out → sign in; operator always", () => {
  it("the tier cascade", async () => {
    const { classGate } = await import("@/lib/class-archive-model");
    expect(classGate("A", { signedIn: true, tier: "A" })).toBe("open"); // Weekly Intuitive → tune-up
    expect(classGate("A", { signedIn: true, tier: "C" })).toBe("open"); // Evening Star sees the levels below
    expect(classGate("B", { signedIn: true, tier: "A" })).toBe("package"); // never a level above
    expect(classGate("A", { signedIn: true, tier: null })).toBe("package"); // Heart Field only
    expect(classGate("all", { signedIn: true, tier: null })).toBe("open");
  });

  it("the page: signed out (and not the operator) goes to sign in; the operator opens any room; a closed door names nothing", () => {
    const page = read(CLASS_PAGE);
    expect(page).toContain("if (!session && !isHost) redirect(`/login?next=${encodeURIComponent(`/rooms/${slug}/classes/${classId}`)}`);");
    expect(page).toContain('const door = isHost ? "open" : classGate(room.minTier, { signedIn: true, tier });');
    // the class is read only AFTER the door opened
    expect(page.indexOf("await getClass(slug, classId)")).toBeGreaterThan(page.indexOf('if (door !== "open")'));
    // the roster/stage reads ride behind the open door too
    expect(page.indexOf("rosterForRequest(room.id)")).toBeGreaterThan(page.indexOf('if (door !== "open")'));
  });
});

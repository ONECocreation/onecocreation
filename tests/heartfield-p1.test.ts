import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * HEART FIELD PHASE 1 (block 979,3xx) — pac's rulings of 2026-12-08
 * (briefings/oc-rooms-rulings-2026-12-08.md):
 *  - the call settings (member/host views, toolbar, show/hide default),
 *  - the secret call name,
 *  - the never-an-email display-name rule,
 *  - the room's share switch, the /api/live reading-stage report,
 *  - who receives the call name (the access rule), on the room page AND /live,
 *  - the stage's next-event card and Love's host controls.
 */

import {
  MEMBER_TOOLBAR_BASE,
  MAIN_BAR_LENGTHS,
  memberToolbarButtons,
  mainToolbarButtons,
  memberCallOverwrite,
  hostCallOverwrite,
  defaultToolbarPref,
  parseToolbarPref,
  toolbarAlwaysVisible,
} from "@/lib/call-config";
import { GUEST_TOOLBAR_BUTTONS, jitsiEmbedOptions } from "@/components/booking/JitsiRoom";
import { liveCallRoomName } from "@/lib/live-call-name";
import {
  looksLikeEmail,
  safeMemberName,
  chatLabel,
  nameIsSafe,
  placeholderName,
  emailLocalPart,
  displayNameNeedsReplacing,
} from "@/lib/call-name";
import { memberRoomName } from "@/lib/member-call-name";
import { memberShareFor, memberShareDefault } from "@/lib/site-config-rooms";
import { readingStageRoom, READING_ROOM_SLUG } from "@/lib/reading-room";
import { stageLive, stageEventFrom } from "@/components/rooms/ClassroomView";
import { hostLiveBody, memberSharePatch } from "@/components/rooms/RoomHostControls";
import RoomHostControls from "@/components/rooms/RoomHostControls";
import RoomVideoSlot from "@/components/rooms/RoomVideoSlot";
import NextEventCard, { eventWhen } from "@/components/rooms/NextEventCard";
import VantageSwitcher from "@/components/rooms/VantageSwitcher";
import RoomPresence from "@/components/rooms/RoomPresence";
import { nextShareOrder, shouldStopMyShare, moderatorIdsFromRoomsInfo, shareStopNote } from "@/lib/share-arbiter";

const src = (p: string) => readFileSync(p, "utf8");

/* ── item 3: the member's call ─────────────────────────────────────────── */

describe("member call settings (item 3, rulings 3–5)", () => {
  const m = memberCallOverwrite({ allowShare: false, toolbarAlwaysVisible: true });

  it("joins muted, camera off until the member chooses it on the prejoin card", () => {
    expect(m.startWithAudioMuted).toBe(true);
    expect(m.startWithVideoMuted).toBe(true);
    expect(m.prejoinConfig).toEqual({ enabled: true });
  });

  it("the safe toolbar: no screen share by default, raise hand and participants kept", () => {
    const tb = m.toolbarButtons as string[];
    expect(tb).not.toContain("desktop");
    expect(tb).toContain("raisehand");
    expect(tb).toContain("camera");
    expect(tb).toContain("microphone");
  });

  it("the member base list IS the /reading guest list (one safe list, two names)", () => {
    expect([...MEMBER_TOOLBAR_BASE].sort()).toEqual([...GUEST_TOOLBAR_BUTTONS].sort());
  });

  it("screen share appears ONLY when the room allows it", () => {
    expect(memberToolbarButtons(false)).not.toContain("desktop");
    expect(memberToolbarButtons(true)).toContain("desktop");
    const on = memberCallOverwrite({ allowShare: true, toolbarAlwaysVisible: false });
    expect(on.toolbarButtons as string[]).toContain("desktop");
  });

  it("main bar rows match Jitsi's own row lengths, and the phone rows keep raise hand out front", () => {
    const rows = m.mainToolbarButtons as string[][];
    for (const r of rows) expect(MAIN_BAR_LENGTHS as readonly number[]).toContain(r.length);
    const phone3 = rows.find((r) => r.length === 3)!;
    expect(phone3).toEqual(["microphone", "camera", "raisehand"]);
    expect(rows.find((r) => r.length === 4)).toEqual(["microphone", "camera", "raisehand", "chat"]);
    // never a button the toolbar doesn't carry
    for (const r of rows) for (const b of r) expect(m.toolbarButtons as string[]).toContain(b);
  });

  it("mainToolbarButtons never offers more rows than buttons exist", () => {
    expect(mainToolbarButtons(["microphone", "camera"])).toEqual([]);
    expect(mainToolbarButtons(["microphone", "camera", "raisehand", "chat"]).map((r) => r.length)).toEqual([3, 4]);
  });

  it("the toolbar show/hide rides toolbarConfig.alwaysVisible", () => {
    expect(m.toolbarConfig).toEqual({ alwaysVisible: true });
    expect(memberCallOverwrite({ allowShare: false, toolbarAlwaysVisible: false }).toolbarConfig).toEqual({ alwaysVisible: false });
  });
});

describe("the per-person show/hide default (pac, block 979,629: hide when idle again)", () => {
  it("HIDE WHEN IDLE by default on every device, until the person chooses", () => {
    for (const w of [320, 390, 640, 641, 1024, 1440, 2560]) {
      expect(defaultToolbarPref(w)).toBe("auto");
      expect(toolbarAlwaysVisible(null, w)).toBe(false);
    }
  });
  it("a stored choice wins either way; junk reads as no choice (= hide when idle)", () => {
    expect(toolbarAlwaysVisible("auto", 390)).toBe(false);
    expect(toolbarAlwaysVisible("auto", 1440)).toBe(false);
    expect(toolbarAlwaysVisible("shown", 390)).toBe(true);
    expect(toolbarAlwaysVisible("shown", 1440)).toBe(true);
    expect(parseToolbarPref("yes")).toBeNull();
    expect(toolbarAlwaysVisible("yes", 1440)).toBe(false);
  });
  it("the switch's first paint is the default (unticked), and its label never swaps", () => {
    const t = src("src/components/rooms/CallToolbarToggle.tsx");
    expect(t).toContain("useSyncExternalStore(subscribe, snapshot, () => false)");
    expect(t).toContain("<span>Always show the call buttons</span>");
    expect(t).not.toContain("Call buttons: hide when idle");
  });
});

/* ── item 1: Love's host view ──────────────────────────────────────────── */

describe("host call settings (item 1)", () => {
  const h = hostCallOverwrite({ toolbarAlwaysVisible: false });
  it("keeps the server's FULL toolbar (no toolbarButtons override), screen share included", () => {
    expect(h).not.toHaveProperty("toolbarButtons");
    expect((h.mainToolbarButtons as string[][]).flat()).toContain("desktop");
  });
  it("one click: straight in, no prejoin card, her mic and camera on", () => {
    expect(h.prejoinConfig).toEqual({ enabled: false });
    expect(h.startWithAudioMuted).toBe(false);
    expect(h.startWithVideoMuted).toBe(false);
  });
});

describe("jitsiEmbedOptions — the two views ride the existing builder", () => {
  const base = { room: "r", parentNode: null, markUrl: "m", origin: "o" };
  it("no callView = byte-identical to every pre-phase-1 caller", () => {
    expect(jitsiEmbedOptions(base)).toEqual(jitsiEmbedOptions({ ...base, allowShare: true, toolbarAlwaysVisible: true }));
    expect(jitsiEmbedOptions(base).configOverwrite).not.toHaveProperty("startWithAudioMuted");
  });
  it("member view merges the member settings over the base (branding kept)", () => {
    const o = jitsiEmbedOptions({ ...base, callView: "member" }).configOverwrite as Record<string, unknown>;
    expect(o.startWithAudioMuted).toBe(true);
    expect(o.startWithVideoMuted).toBe(true);
    expect(o.toolbarButtons as string[]).not.toContain("desktop");
    expect(o.defaultLogoUrl).toBe("m");
    expect(o.disableDeepLinking).toBe(true);
  });
  it("host view never narrows the toolbar", () => {
    const o = jitsiEmbedOptions({ ...base, callView: "host" }).configOverwrite as Record<string, unknown>;
    expect(o).not.toHaveProperty("toolbarButtons");
    expect(o.prejoinConfig).toEqual({ enabled: false });
  });
  it("a live switch change is pushed with overwriteConfig, never by tearing the call down", () => {
    const j = src("src/components/booking/JitsiRoom.tsx");
    expect(j).toContain('executeCommand("overwriteConfig", push)');
    expect(j).toContain("}, [domain, room, displayName, onEnded, guestView, onHostVideo, onJoined, callView]);");
  });
});

/* ── item 5: the call's name ───────────────────────────────────────────── */

describe("the secret call name (item 5)", () => {
  const SECRET = "test-seat-secret-979";
  it("is the old prefix plus a 16-hex HMAC tag — never the old guessable name", () => {
    const n = liveCallRoomName("onecocreation", "heart-field", SECRET);
    expect(n).toMatch(/^onecocreation-heart-field-[0-9a-f]{16}$/);
    expect(n).not.toBe("onecocreation-heart-field");
  });
  it("is stable for one secret, and different per room, per tenant and per secret", () => {
    const a = liveCallRoomName("onecocreation", "heart-field", SECRET);
    expect(liveCallRoomName("onecocreation", "heart-field", SECRET)).toBe(a);
    expect(liveCallRoomName("onecocreation", "inner-sanctum", SECRET)).not.toBe(a.replace("heart-field", "inner-sanctum"));
    expect(liveCallRoomName("othersite", "heart-field", SECRET).endsWith(a.slice(-16))).toBe(false);
    expect(liveCallRoomName("onecocreation", "heart-field", "another-secret")).not.toBe(a);
  });
  it("never carries the secret itself", () => {
    expect(liveCallRoomName("onecocreation", "heart-field", SECRET)).not.toContain(SECRET);
  });
  it("without SEAT_SECRET (a dev box) falls back to the old name rather than inventing one", () => {
    expect(liveCallRoomName("onecocreation", "heart-field", "")).toBe("onecocreation-heart-field");
    expect(liveCallRoomName("onecocreation", "heart-field", null)).toBe("onecocreation-heart-field");
  });
});

/* ── item 5 + 8: who receives the name (access) ────────────────────────── */

describe("access: the call name reaches only a visitor the room admits", () => {
  it("the room page derives the name only behind door === \"open\" and never uses the old guessable helper", () => {
    const page = src("src/app/rooms/[slug]/page.tsx");
    expect(page).toContain('const liveRoom = door === "open" ? liveCallRoomName(SPACE_NAME, slug) : undefined;');
    expect(page).not.toMatch(/import \{[^}]*\bliveRoomName\b/);
    expect(page).toContain("liveRoom={liveRoom}");
  });
  it("an operator session is the host and sees the room open", () => {
    const page = src("src/app/rooms/[slug]/page.tsx");
    expect(page).toContain("const isHost = !!operatorFromCookieHeader(cookieHeader);");
    expect(page).toContain('callView={isHost ? "host" : "member"}');
    expect(page).toContain("directCallUrl={isHost && liveRoom ?");
  });
  it("/live mounts the call only for a signed-in visitor the room's gate admits (or the host), never the bare embed", () => {
    const live = src("src/app/live/page.tsx");
    expect(live).toContain("if (state.live && room && (session || isHost)) {");
    expect(live).toContain('if (gate === "open") {');
    expect(live).toContain("liveRoom: liveCallRoomName(SPACE_NAME, state.room!)");
    expect(live).not.toContain("<JitsiRoom");
    expect(live).not.toMatch(/import \{[^}]*\bliveRoomName\b/);
    const door = src("src/lib/puck-blocks/live-door.tsx");
    expect(door).not.toContain("<JitsiRoom");
    expect(door).toContain('callView={embed.callView ?? "member"}');
  });
});

/* ── item 6: the name a room shows ─────────────────────────────────────── */

describe("the display-name rule (item 6 + round 2 decision 4): never an email, the front part is fine", () => {
  const EMAILS = [
    "pac@onecocreation.org",
    "a.b+c@x.io",
    " love@example.com ",
    "pac.at.onecocreation.org",
    "pac.at.pacsarcade.org",
    "pac.at.pacsarcade.dot.org",
    "PAC@PACSARCADE.ORG",
  ];
  /* nothing the room shows may carry an "@", the Matrix ".at." spelling,
     a spoken ".dot.", or any part of the domain */
  const clean = (out: string) => {
    expect(out).not.toContain("@");
    expect(out.toLowerCase()).not.toContain(".at.");
    expect(out.toLowerCase()).not.toContain(".dot.");
    for (const part of ["onecocreation", "pacsarcade", "example", ".org", ".com", ".io", "x.io"]) expect(out.toLowerCase()).not.toContain(part);
    expect(looksLikeEmail(out)).toBe(false);
  };

  it("recognises an email in either spelling", () => {
    for (const e of EMAILS) expect(looksLikeEmail(e)).toBe(true);
    expect(looksLikeEmail("Firefly")).toBe(false);
    expect(emailLocalPart("pac@onecocreation.org")).toBe("pac");
    expect(emailLocalPart("pac.at.onecocreation.org")).toBe("pac");
  });

  it("nothing shown ever carries '@', '.at.', '.dot.' or a domain part, whatever goes in", () => {
    const inputs = [...EMAILS, "", "   ", "@", "x@", "@y", null, undefined, "Firefly", "pac"];
    for (const a of inputs)
      for (const b of inputs) {
        clean(safeMemberName([a, b], "seed", "pac@onecocreation.org"));
        clean(safeMemberName([a, b], "seed"));
        clean(chatLabel(a ?? null, "@pac.at.pacsarcade.org:onecocreation.com"));
      }
  });

  it("the chosen name wins (even when it IS the email's front part); else the front part; else 'Member' + tag", () => {
    expect(safeMemberName(["Firefly"], "s", "pac@x.org")).toBe("Firefly");
    expect(safeMemberName(["pac"], "s", "pac@x.org")).toBe("pac");
    expect(safeMemberName([], "s", "pac@pacsarcade.org")).toBe("pac");
    expect(safeMemberName(["pac@pacsarcade.org"], "s")).toBe("pac");
    expect(safeMemberName(["pac.at.pacsarcade.dot.org"], "s")).toBe("pac");
    expect(safeMemberName([], "s")).toBe(placeholderName("s"));
    expect(safeMemberName(["@"], "s", "@x.org")).toBe(placeholderName("s")); // no front part at all
    expect(placeholderName("s")).toBe(placeholderName("s")); // stable per person
    expect(placeholderName("a")).not.toBe(placeholderName("b"));
  });

  it("pac's own case: the spelled-out Matrix form shows as just 'pac'", () => {
    // the old chat/who's-here fell back to the mxid's localpart, which
    // mxidForSubject spells `pac.at.pacsarcade.org` for pac@pacsarcade.org
    expect(chatLabel(null, "@pac.at.pacsarcade.org:onecocreation.com")).toBe("pac");
    expect(chatLabel("pac@pacsarcade.org", "@pac.at.pacsarcade.org:onecocreation.com")).toBe("pac");
    expect(chatLabel("pac.at.pacsarcade.dot.org", "@pac.at.pacsarcade.org:onecocreation.com")).toBe("pac");
    expect(chatLabel("", "@pac.at.pacsarcade.org:onecocreation.com")).toBe("pac");
  });

  it("chat labels: a chosen name shows; an email member's mxid or email display name shows only its front; a key member's tag shows", () => {
    expect(chatLabel("pac@onecocreation.org", "@pac.at.onecocreation.org:onecocreation.com")).toBe("pac");
    expect(chatLabel(null, "@pac.at.onecocreation.org:onecocreation.com")).toBe("pac");
    expect(chatLabel("pac", "@pac.at.onecocreation.org:onecocreation.com")).toBe("pac");
    expect(chatLabel("Firefly", "@pac.at.onecocreation.org:onecocreation.com")).toBe("Firefly");
    expect(chatLabel(null, "@ana.rivers.at.example.com:onecocreation.com")).toBe("ana.rivers");
    expect(chatLabel(null, "@ada:onecocreation.com")).toBe("ada");
    expect(chatLabel("Ada Lovelace", "@ada:onecocreation.com")).toBe("Ada Lovelace");
  });

  it("the server's room name (Matrix name + Jitsi call name): profile 'call me' name, else community name, else the email's front", async () => {
    const read = (p: Record<string, unknown> | null) => async () => p;
    const em = { handle: "pac@onecocreation.org", space: "email" };
    expect(await memberRoomName(em, read({ displayName: "Firefly", accountName: "fire" }))).toBe("Firefly");
    expect(await memberRoomName(em, read({ displayName: "", accountName: "fire" }))).toBe("fire");
    expect(await memberRoomName(em, read(null))).toBe("pac");
    expect(await memberRoomName({ handle: "pac@pacsarcade.org", space: "email" }, read(null))).toBe("pac");
    expect(await memberRoomName(em, read({ displayName: "pac@onecocreation.org" }))).toBe("pac");
    clean(await memberRoomName(em, read({ displayName: "pac.at.onecocreation.org" })));
    // a name the member TYPED stands, even when it equals their email's first half
    expect(await memberRoomName(em, read({ displayName: "pac" }))).toBe("pac");
    expect(await memberRoomName({ handle: "love@example.com", space: "email" }, read({ displayName: "Love" }))).toBe("Love");
    expect(await memberRoomName({ handle: "ada", space: "onecocreation" })).toBe("ada");
  });

  it("the login route's repair rule", () => {
    const em = { handle: "pac@onecocreation.org", space: "email" };
    const key = { handle: "ada", space: "onecocreation" };
    expect(displayNameNeedsReplacing("pac@onecocreation.org", "Firefly", em)).toBe(true);
    expect(displayNameNeedsReplacing("pac.at.onecocreation.org", "pac", em)).toBe(true);
    expect(displayNameNeedsReplacing("Member 1a2b", "pac", em)).toBe(true); // round 2: the front part replaces our old stand-in
    expect(displayNameNeedsReplacing("Old Name", "Firefly", em)).toBe(true); // the profile is the source
    expect(displayNameNeedsReplacing("Firefly", "Firefly", em)).toBe(false);
    expect(displayNameNeedsReplacing("pac", "pac", em)).toBe(false); // their own choice
    expect(displayNameNeedsReplacing("Ada the Great", "ada", key)).toBe(false); // a key member's own name stands
    expect(displayNameNeedsReplacing("ada@example.com", "ada", key)).toBe(true);
    expect(displayNameNeedsReplacing("Member 1a2b", "ada", key)).toBe(true);
    expect(nameIsSafe("Member 1a2b")).toBe(true);
  });

  it("the login route no longer hands the handle (the email, for an email member) to Matrix", () => {
    const route = src("src/app/api/matrix/login/route.ts");
    expect(route).not.toContain("ensureDisplayName(HOMESERVER, data.access_token, mxid, fren.handle)");
    expect(route).toContain("const roomName = await memberRoomName(fren);");
    expect(src("src/components/rooms/RoomView.tsx")).toContain("const label = chatLabel(names[m.sender] || null, m.sender);");
    expect(src("src/components/rooms/RoomPresence.tsx")).toContain("name: chatLabel(display || null, mxid)");
  });

  it("the room page ships the roster to the browser with every display name already cleaned", () => {
    const page = src("src/app/rooms/[slug]/page.tsx");
    expect(page).toContain("roster={safeRoster}");
    expect(page).toContain("display_name: chatLabel(info.display_name || null, m)");
  });
});

describe("ensureDisplayName's replace rule against a stub homeserver", () => {
  afterEach(() => vi.unstubAllGlobals());
  function stub(current: string | null) {
    const puts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)).displayname);
        return new Response("{}", { status: 200 });
      }
      return new Response(JSON.stringify(current === null ? {} : { displayname: current }), { status: 200 });
    }));
    return puts;
  }
  it("repairs an email-named account, leaves a fine one alone, and keeps the old never-overwrite default", async () => {
    const { ensureDisplayName } = await import("@/lib/matrix");
    const rule = (c: string) => displayNameNeedsReplacing(c, "Firefly", { handle: "pac@x.org", space: "email" });
    let puts = stub("pac@x.org");
    expect(await ensureDisplayName("http://hs", "t", "@p:hs", "Firefly", rule)).toEqual({ ok: true, set: true });
    expect(puts).toEqual(["Firefly"]);
    puts = stub("Firefly");
    expect(await ensureDisplayName("http://hs", "t", "@p:hs", "Firefly", rule)).toEqual({ ok: true, set: false });
    expect(puts).toEqual([]);
    puts = stub("pac@x.org");
    expect(await ensureDisplayName("http://hs", "t", "@p:hs", "Firefly")).toEqual({ ok: true, set: false });
    expect(puts).toEqual([]);
  });
});

/* ── item 4: the room's share switch ───────────────────────────────────── */

describe("member screen share switch (item 4)", () => {
  it("OFF by default in every room today, the saved switch wins", () => {
    expect(memberShareDefault("heart-field")).toBe(false);
    expect(memberShareFor(undefined, "heart-field")).toBe(false);
    expect(memberShareFor({ "heart-field": { chat: "on" } }, "heart-field")).toBe(false);
    expect(memberShareFor({ "heart-field": { memberShare: "on" } }, "heart-field")).toBe(true);
    expect(memberShareFor({ "heart-field": { memberShare: "off" } }, "heart-field")).toBe(false);
  });
  it("the host card's two writes ride the existing routes", () => {
    expect(hostLiveBody("open", "heart-field")).toEqual({ action: "open", room: "heart-field" });
    expect(hostLiveBody("close", "heart-field")).toEqual({ action: "close" });
    expect(memberSharePatch("heart-field", true)).toEqual({ rooms: { "heart-field": { memberShare: "on" } } });
  });
});

/* ── item 2: the reading plays on the stage ────────────────────────────── */

describe("the weekly reading on the Heart Field stage (item 2)", () => {
  it("/api/live names the reading room's stage while The Reading (part 2) is open, nothing else", () => {
    expect(readingStageRoom(2)).toBe(READING_ROOM_SLUG);
    expect(readingStageRoom(1)).toBeNull();
    expect(readingStageRoom(3)).toBeNull();
    expect(readingStageRoom(null)).toBeNull();
    const route = src("src/app/api/live/route.ts");
    expect(route).toContain("stageRoom: readingStageRoom(reading?.part ?? null),");
    expect(route).toContain("room: reading ? null :"); // the door's Jitsi name still never rides
  });
  it("the stage plays it without a click, through the same authorizing re-check, and respects a hang-up", () => {
    const sv = src("src/components/rooms/StageView.tsx");
    expect(sv).toContain("void storyTimeRef.current();");
    expect(sv).toContain('if (callView === "host" || live || stage2Room || storyRoom || storyDismissedRef.current) return;');
    expect(sv).toContain("storyDismissedRef.current = true;");
  });
  it("stageLive: the poll's flag, or the host's own optimistic press", () => {
    expect(stageLive({ live: true, room: "heart-field" }, "heart-field", null)).toBe(true);
    expect(stageLive({ live: true, room: "other" }, "heart-field", null)).toBe(false);
    expect(stageLive(null, "heart-field", true)).toBe(true);
    expect(stageLive({ live: true, room: "heart-field" }, "heart-field", false)).toBe(false);
  });
});

/* ── item 7 + 1: what renders ──────────────────────────────────────────── */

describe("the stage when not live (item 7)", () => {
  const schedule = { on: true, weekday: 3, time: "13:11", tz: "America/Denver", durationMin: 60 };
  it("stageEventFrom: the weekly reading, or nothing", () => {
    expect(stageEventFrom({ schedule, next: { startsAtMs: 1_000, endsAtMs: 2_000 }, asOfMs: 0 })).toEqual({
      title: "The weekly reading with Love",
      startsAtMs: 1_000,
      tz: "America/Denver",
    });
    expect(stageEventFrom({ schedule: { ...schedule, on: false }, next: { startsAtMs: 1, endsAtMs: 2 }, asOfMs: 0 })).toBeNull();
    expect(stageEventFrom(null)).toBeNull();
  });
  it("the card says what, when (with its zone) and how joining feels", () => {
    const at = Date.UTC(2026, 11, 9, 20, 11);
    const html = renderToStaticMarkup(
      createElement(NextEventCard, { event: { title: "The weekly reading with Love", startsAtMs: at, tz: "America/Denver" }, stageWord: "The Playground" }),
    );
    expect(html).toContain("The weekly reading with Love");
    expect(html).toContain("Wednesday, December 9");
    expect(html).toContain("1:11 PM MST");
    expect(html).toContain("You join muted");
    expect(eventWhen(at, "America/Los_Angeles").clock).toBe("12:11 PM");
  });
  it("RoomVideoSlot shows the card when dark, and the honest dark line with nothing on the calendar", () => {
    const withEvent = renderToStaticMarkup(
      createElement(RoomVideoSlot, { live: false, roomTitle: "The Heart Field", nextEvent: { title: "The weekly reading with Love", startsAtMs: 0, tz: "UTC" } }),
    );
    expect(withEvent).toContain("cl-next-event");
    const none = renderToStaticMarkup(createElement(RoomVideoSlot, { live: false, roomTitle: "The Heart Field", nextEvent: null }));
    expect(none).toContain("is dark until this room goes live");
    expect(none).toContain("Nothing on the calendar yet");
  });
  it("the live member stage wears the phone call frame and our show/hide switch", () => {
    const html = renderToStaticMarkup(
      createElement(RoomVideoSlot, { live: true, roomTitle: "The Heart Field", jitsiDomain: "meet.example", liveRoom: "x", callView: "member" }),
    );
    expect(html).toContain("cl-call-frame");
    expect(html).toContain("cl-call-toggle");
    const css = src("src/components/rooms/classroom.css");
    expect(css).toContain("height: min(78dvh, 720px);");
    expect(src("src/app/kit.css")).toContain(".lrd-dock.lrd-grown{height:min(72dvh,560px)}");
  });
});

describe("Love's host controls (item 1)", () => {
  const base = { slug: "heart-field", roomTitle: "The Heart Field", liveElsewhere: null, memberShare: false, directCallUrl: null, onChanged: () => {} };
  it("not live: one Go live button and the share switch", () => {
    const html = renderToStaticMarkup(createElement(RoomHostControls, { ...base, live: false }));
    expect(html).toContain("Go live here");
    expect(html).toContain("Members may share screen");
    expect(html).not.toContain(">End<");
  });
  it("live: End, and her own direct link", () => {
    const html = renderToStaticMarkup(createElement(RoomHostControls, { ...base, live: true, directCallUrl: "https://meet.example/x" }));
    expect(html).toContain(">End<");
    expect(html).toContain("https://meet.example/x");
  });
  it("only an operator session renders them", () => {
    expect(src("src/components/rooms/StageView.tsx")).toContain('{callView === "host" && (');
  });
});

/* ── round 2: pac's marks (2026-12-08) ─────────────────────────────────── */

describe("round 2: one screen share at a time (pac's decision 3)", () => {
  it("nextShareOrder keeps arrival order: stayers keep their place, newcomers join the end", () => {
    expect(nextShareOrder([], ["a"])).toEqual(["a"]);
    expect(nextShareOrder(["a"], ["b", "a"])).toEqual(["a", "b"]);
    expect(nextShareOrder(["a", "b"], ["b"])).toEqual(["b"]);
    expect(nextShareOrder(["a", "b"], ["c", "b", "a"])).toEqual(["a", "b", "c"]);
  });
  it("Love (a moderator) takes over: a member sharing stops when she shares, whoever was first", () => {
    expect(shouldStopMyShare({ selfId: "m1", order: ["m1", "love"], moderatorIds: ["love"], selfIsHost: false })).toBe("host");
    expect(shouldStopMyShare({ selfId: "m1", order: ["love", "m1"], moderatorIds: ["love"], selfIsHost: false })).toBe("host");
  });
  it("Love's own page never stops her share", () => {
    expect(shouldStopMyShare({ selfId: "love", order: ["love", "m1"], moderatorIds: ["love"], selfIsHost: true })).toBeNull();
    expect(shouldStopMyShare({ selfId: "love", order: ["m1", "love"], moderatorIds: [], selfIsHost: true })).toBeNull();
  });
  it("member vs member: the newest share wins, the earlier one stops", () => {
    expect(shouldStopMyShare({ selfId: "m1", order: ["m1", "m2"], moderatorIds: [], selfIsHost: false })).toBe("newer");
    expect(shouldStopMyShare({ selfId: "m2", order: ["m1", "m2"], moderatorIds: [], selfIsHost: false })).toBeNull();
  });
  it("nothing to do when I'm not sharing, alone, or not yet joined", () => {
    expect(shouldStopMyShare({ selfId: "m1", order: ["m2"], moderatorIds: [], selfIsHost: false })).toBeNull();
    expect(shouldStopMyShare({ selfId: "m1", order: ["m1"], moderatorIds: [], selfIsHost: false })).toBeNull();
    expect(shouldStopMyShare({ selfId: null, order: ["m1", "m2"], moderatorIds: [], selfIsHost: false })).toBeNull();
  });
  it("reads moderators out of 9365's getRoomsInfo answer", () => {
    const info = { rooms: [{ isMainRoom: true, participants: [{ id: "love", role: "moderator" }, { id: "m1", role: "participant" }] }, { isMainRoom: false, participants: [{ id: "b", role: "moderator" }] }] };
    expect(moderatorIdsFromRoomsInfo(info)).toEqual(["love"]);
    expect(moderatorIdsFromRoomsInfo(null)).toEqual([]);
    expect(moderatorIdsFromRoomsInfo({ rooms: "x" })).toEqual([]);
  });
  it("our words say what happened, on our page", () => {
    expect(shareStopNote("host")).toContain("Love is sharing her screen now");
    expect(shareStopNote("newer")).toContain("One screen at a time");
  });
  it("the member embed wires it to the supported 9365 API: the sharing event, roles, and its OWN toggle", () => {
    const j = src("src/components/booking/JitsiRoom.tsx");
    expect(j).toContain('a.addListener("contentSharingParticipantsChanged"');
    expect(j).toContain("a.getRoomsInfo");
    expect(j).toContain('a.executeCommand?.("toggleShareScreen", { enable: false })');
    expect(j).toContain('if (callView === "member") {');
    // never the no-op 9365 path
    expect(j).not.toContain("muteEveryone");
    const slot = src("src/components/rooms/RoomVideoSlot.tsx");
    expect(slot).toContain('onShareStopped={callView === "member" ? (r) => setShareNote(shareStopNote(r)) : undefined}');
  });
});

describe("round 2: the layout marks", () => {
  it("pair 02: the Heart Field's stage TAB says 'Playground' (no 'The'); sentences keep it", () => {
    const html = renderToStaticMarkup(createElement(VantageSwitcher, { stageLabel: "Playground" } as never));
    expect(html).toContain(">Playground<");
    expect(src("src/components/rooms/ClassroomView.tsx")).toContain('stageLabel={stageIsThePlayground(slug) ? "Playground" : undefined}');    // and the tab row holds one line on a phone
    expect(src("src/components/rooms/classroom.css")).toMatch(/@media \(max-width: 480px\) \{\s*\.cls-bar \{ justify-content: stretch; \}\s*\.cls-vantage \{ flex-wrap: nowrap; width: 100%; \}/);
  });
  it("pair 14: 'Open it in its own tab' sits on a line of its own", () => {
    const html = renderToStaticMarkup(
      createElement(RoomHostControls, { slug: "heart-field", roomTitle: "The Heart Field", liveElsewhere: null, memberShare: false, directCallUrl: "https://meet.example/x", onChanged: () => {}, live: true }),
    );
    expect(html).toMatch(/<p class="cl-host__tab"><a [^>]*>Open it in its own tab<\/a><\/p>/);
  });
  it("pair 17: who's here is a vertical list, scrolling, as tall as the chat beside it on desktop", () => {
    const html = renderToStaticMarkup(
      createElement(RoomPresence, {
        roster: { ok: true, joined: { "@a:x": { display_name: "Ana" }, "@b.at.example.com:x": {} }, presence: { "@a:x": { presence: "online" }, "@b.at.example.com:x": { presence: "online" } } } as never,
      }),
    );
    expect(html).toContain('class="cl-presence__list"');
    expect(html).toContain('class="cl-presence__row"');
    expect(html).not.toContain("@b");
    const css = src("src/components/rooms/classroom.css");
    expect(css).toMatch(/\.cl-presence__list \{[^}]*flex-direction: column;[^}]*overflow-y: auto;/);
    expect(css).toContain("> .cl-area-people { contain: size; display: flex; flex-direction: column; }");
    expect(css).toContain("> .cl-area-people { align-self: stretch; }");
  });
});

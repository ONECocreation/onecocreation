import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  LIVE_ROOM_IDLE,
  LiveRoomsProvider,
  callStillLive,
  liveRoomDetach,
  liveRoomJoin,
  liveRoomPatch,
  liveRoomRect,
  liveRoomSeat,
  type LiveRoomIdentity,
} from "@/components/live/LiveRoomContext";
import RoomVideoSlot from "@/components/rooms/RoomVideoSlot";

/**
 * Block 979,634, lane oc-call-pip. pac: "When users are in the Heart Field
 * meeting and I'm scrolling or moving through the site, the meeting is
 * meant to keep the user in it. The video player was supposed to stay
 * running, in a picture-in-picture kind of focus."
 *
 * Root cause: RoomVideoSlot mounted the room call's JitsiRoom INSIDE the
 * page, so a client navigation unmounted it (api.dispose = left the call)
 * and scrolling past simply scrolled it away. The fix hands the call to
 * the layout-owned dock (the "call" kind). The repo runs no jsdom: the
 * state machine and the seat maths are pinned here directly, the wiring at
 * source level; the browser proof (the stand-in counts its iframe loads:
 * 1 across scroll and navigation) lives in the forge set oc-call-pip-979634.
 */

const src = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const CALL: LiveRoomIdentity = { kind: "call", domain: "meet.example", room: "onecocreation-heart-field-0123abcd" };
const FIELDS = {
  title: "The Heart Field",
  homePath: "/rooms/heart-field",
  homeLabel: "Back to The Heart Field",
  callView: "member" as const,
  allowShare: false,
  displayName: "Ana Rivers",
  liveSlug: "heart-field",
};

describe("the call never remounts on its way around the site (the store)", () => {
  it("join, scroll, walk away, walk back: ONE mount the whole way (mountKey stays 0)", () => {
    let s = liveRoomJoin(LIVE_ROOM_IDLE, CALL, FIELDS);
    expect(s.session?.mountKey).toBe(0);
    s = liveRoomRect(s, CALL, { top: 200, left: 20, width: 800, height: 450 });
    s = liveRoomRect(s, CALL, { top: -600, left: 20, width: 800, height: 450 }); // scrolled past
    s = liveRoomDetach(s, CALL); // client navigation: the page unmounted
    expect(s.session).not.toBeNull();
    expect(s.session?.rect).toBeNull();
    expect(s.phase).toBe("live");
    const back = liveRoomJoin(s, CALL, FIELDS); // the room page again
    expect(back).toBe(s); // the very same state: no render, no remount
    expect(back.session?.mountKey).toBe(0);
  });

  it("Love's share switch reaches the running call as a patch, never a remount", () => {
    const s = liveRoomJoin(LIVE_ROOM_IDLE, CALL, FIELDS);
    const on = liveRoomJoin(s, CALL, { ...FIELDS, allowShare: true });
    expect(on.session?.allowShare).toBe(true);
    expect(on.session?.mountKey).toBe(0);
    const patched = liveRoomPatch(s, CALL, { allowShare: true });
    expect(patched.session?.allowShare).toBe(true);
    expect(patched.session?.mountKey).toBe(0);
    expect(liveRoomPatch(patched, CALL, { allowShare: true })).toBe(patched); // unchanged = same object
    expect(liveRoomPatch(patched, { ...CALL, room: "other" }, { allowShare: false })).toBe(patched); // another room: untouched
    expect(liveRoomPatch({ ...patched, phase: "left" }, CALL, { allowShare: false }).session?.allowShare).toBe(true); // a left call: untouched
  });

  it("the call is its own kind: a reading watch with the same room name is a different session", () => {
    const s = liveRoomJoin(LIVE_ROOM_IDLE, CALL, FIELDS);
    const watch = liveRoomJoin(s, { ...CALL, kind: "watch" }, FIELDS);
    expect(watch.session?.kind).toBe("watch");
    expect(watch.session?.mountKey).toBe(1);
  });
});

describe("stage or corner (liveRoomSeat)", () => {
  const vh = 900;
  const header = 72;
  it("the stage seat fully on screen: the window sits on it, nothing clipped", () => {
    expect(liveRoomSeat({ top: 200, left: 0, width: 800, height: 450 }, vh, header)).toEqual({ stage: true, clipTop: 0 });
  });
  it("partly under the sticky header: still the stage, the header's part clipped (the call never covers the menu)", () => {
    expect(liveRoomSeat({ top: 0, left: 0, width: 800, height: 450 }, vh, header)).toEqual({ stage: true, clipTop: 72 });
  });
  it("scrolled past (less than 40% showing below the header): the corner", () => {
    expect(liveRoomSeat({ top: -200, left: 0, width: 800, height: 450 }, vh, header).stage).toBe(false);
    expect(liveRoomSeat({ top: -900, left: 0, width: 800, height: 450 }, vh, header).stage).toBe(false);
  });
  it("still below the fold: the corner until enough of the stage shows", () => {
    expect(liveRoomSeat({ top: 860, left: 0, width: 800, height: 450 }, vh, header).stage).toBe(false);
    expect(liveRoomSeat({ top: 600, left: 0, width: 800, height: 450 }, vh, header).stage).toBe(true);
  });
  it("no seat (another page): the corner", () => {
    expect(liveRoomSeat(null, vh, header)).toEqual({ stage: false, clipTop: 0 });
  });
});

describe("the room going dark ends the call on any page (callStillLive)", () => {
  it("live in this room: on; dark or another room: off; a failed read: unknown (never ends a call)", () => {
    expect(callStillLive({ ok: true, live: true, room: "heart-field" }, "heart-field")).toBe(true);
    expect(callStillLive({ ok: true, live: false, room: null }, "heart-field")).toBe(false);
    expect(callStillLive({ ok: true, live: true, room: "tune-up" }, "heart-field")).toBe(false);
    expect(callStillLive(null, "heart-field")).toBeNull();
    expect(callStillLive({ ok: false }, "heart-field")).toBeNull();
  });
});

describe("the room stage hands its call to the dock", () => {
  const props = {
    live: true,
    roomTitle: "The Heart Field",
    jitsiDomain: "meet.example",
    liveRoom: "onecocreation-heart-field-0123abcd",
    callView: "member" as const,
  };
  it("inside the site (the provider): the seat holds the bridge, never an in-page embed", () => {
    const html = renderToStaticMarkup(createElement(LiveRoomsProvider, null, createElement(RoomVideoSlot, props)));
    expect(html).toContain("lrd-bridge");
    expect(html).toContain("cl-call-seat");
    expect(html).toContain("cl-call-frame");
    expect(html).toContain("cl-call-toggle"); // our show/hide stays under the stage
    expect(html).not.toContain("border-radius:18px"); // JitsiRoom's own holder is not in the page
  });
  it("outside the provider (no layout): the in-page call is unchanged", () => {
    const html = renderToStaticMarkup(createElement(RoomVideoSlot, props));
    expect(html).not.toContain("lrd-bridge");
    expect(html).toContain("border-radius:18px");
  });
  it("a signed-out or lower-tier visitor never gets the bridge (the secret room name stays with admitted members)", () => {
    for (const door of ["signin", "package"] as const) {
      const html = renderToStaticMarkup(createElement(LiveRoomsProvider, null, createElement(RoomVideoSlot, { ...props, door })));
      expect(html).not.toContain("lrd-bridge");
      expect(html).not.toContain("0123abcd");
    }
  });
  it("the seat hands the dock the call's own settings and its share note, and dismisses a call that went dark", () => {
    const slot = src("src/components/rooms/RoomVideoSlot.tsx");
    expect(slot).toContain('kind="call"');
    expect(slot).toContain("callView={callView}");
    expect(slot).toContain("allowShare={allowShare}");
    expect(slot).toContain("displayName={displayName}");
    expect(slot).toContain('onShareStopped={callView === "member" ? callShareStopped : undefined}');
    expect(slot).toContain("liveStoreRef.current?.dismissIf(was)");
    // the in-page fallback keeps every rule it had
    expect(slot).toContain('onShareStopped={callView === "member" ? (r) => setShareNote(shareStopNote(r)) : undefined}');
  });
  it("a hang-up on the room page leaves a note and waits for their tap (the seat never rejoins on its own)", () => {
    const slot = src("src/components/rooms/RoomVideoSlot.tsx");
    expect(slot).toContain("docked && callLeft ? (");
    expect(slot).toContain("<CallLeftNote");
    const note = src("src/components/rooms/CallLeftNote.tsx");
    expect(note).toContain("Join the call again");
  });
});

describe("the dock holds the ONE call iframe and moves it with CSS only", () => {
  const dock = src("src/components/live/LiveRoomDock.tsx");
  it("the call's JitsiRoom carries the same member/host rules the page's did", () => {
    const start = dock.indexOf('session.kind === "call" ? (');
    const call = dock.slice(start, dock.indexOf("/>", start));
    expect(call).toContain("callView={session.callView}");
    expect(call).toContain("allowShare={session.allowShare}");
    expect(call).toContain("displayName={session.displayName}");
    expect(call).toContain("toolbarAlwaysVisible={session.callView ? toolbarShown : undefined}");
    expect(call).toContain('onShareStopped={session.callView === "member" ? shareStoppedFromEmbed : undefined}');
    expect(call).toContain("key={embedKey}");
  });
  it("one embed, one place in the tree: the modes restyle the window around it (no reparent, no portal of the embed)", () => {
    expect(dock.match(/\{embed\}/g)?.length).toBe(1);
    expect(dock).toContain("clipPath: `inset(${seat.clipTop}px 0 0 0)`");
    expect(dock).toContain("liveRoomSeat(");
  });
  it("the corner's controls are words: Back to the stage, Shrink, Undock, Hang up (asks first)", () => {
    expect(dock).toContain("Back to the stage");
    expect(dock).toContain('aria-label="hang up the call"');
    expect(dock).toContain("Hang up");
    expect(dock).toContain('session?.kind === "twoway" || session?.kind === "call"');
    expect(dock).toContain("Hang up and leave the call in");
  });
  it("with no room page mounted, the dock keeps the call honest on the room page's own 20 s clock", () => {
    expect(dock).toContain("CALL_POLL_MS = 20_000");
    expect(dock).toContain('fetch("/api/live", { cache: "no-store" })');
    expect(dock).toContain("callStillLive(d, slug) === false");
    expect(dock).toContain("memberShareFor(");
  });
  it("the phone corner is a small picture above the bottom edge, not the strip; drag is desktop only", () => {
    const kit = src("src/app/kit.css");
    expect(kit).toContain(".lrd-call.lrd-stage .lrd-bar{display:none}");
    expect(kit).toContain(".lrd-call.lrd-dock{left:auto;right:8px;bottom:calc(8px + env(safe-area-inset-bottom));width:min(70vw,280px);height:min(300px,44dvh)}");
    expect(kit).toContain(".lrd-call.lrd-dock .lrd-strip{display:none}");
    expect(kit).toContain(".lrd-call .lrd-ctl-drag{display:none}");
    expect(src("src/components/rooms/classroom.css")).toContain(".cl-stage-embed.cl-call-seat { position: relative; }");
  });
});

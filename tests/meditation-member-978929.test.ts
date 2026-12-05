import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  SUBSCRIBED_KEY,
  MEMBER_SKIP_POPUPS,
  hasSubscribedMarker,
  markSubscribed,
  isSignedInMember,
  skipPopupForVisitor,
} from "@/lib/meditation-member";
import MeditationSignup, {
  MEMBER_LINE,
  MEMBER_DOWNLOAD,
  MEDITATION_DOWNLOAD_PATH,
} from "@/components/MeditationSignup";
import { FreeMeditation } from "@/components/sections";
import { DEFAULT_POPUP_TRIGGERS, popupShouldFireOn } from "@/lib/puck-popups";

const read = (p: string) => readFileSync(p, "utf8");

/* a tiny in-memory Storage */
function mem(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}
/* a fetch that answers /api/me/letters */
const lettersFetch = (body: unknown, ok = true) =>
  vi.fn(async () => ({ ok, json: async () => body }) as unknown as Response) as unknown as typeof fetch;

/* lane/oc-meditation-member (block 978,929): people who are already signed
   up stop seeing the free-meditation sign-up. */
describe("the free-guide popup skips people already on the list (978,929)", () => {
  it("guest: the popup opens as today", async () => {
    expect(popupShouldFireOn(DEFAULT_POPUP_TRIGGERS["free-guide"], "/")).toBe(true);
    const f = lettersFetch({ ok: true, signedIn: false });
    expect(await skipPopupForVisitor("free-guide", { storage: mem(), fetchFn: f })).toBe(false);
    expect(f).toHaveBeenCalledWith("/api/me/letters", { cache: "no-store" });
  });

  it("signed-in member: no popup", async () => {
    const f = lettersFetch({ ok: true, signedIn: true });
    expect(await skipPopupForVisitor("free-guide", { storage: mem(), fetchFn: f })).toBe(true);
  });

  it("subscribed-marker browser: no popup, and no session request at all", async () => {
    const f = lettersFetch({ ok: true, signedIn: false });
    expect(await skipPopupForVisitor("free-guide", { storage: mem({ [SUBSCRIBED_KEY]: "1" }), fetchFn: f })).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it("any failure answers 'a guest' (fail silent, the popup shows as today)", async () => {
    expect(await isSignedInMember(lettersFetch(null, false))).toBe(false);
    expect(await isSignedInMember(lettersFetch(null))).toBe(false);
    const boom = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await isSignedInMember(boom)).toBe(false);
    const broken = { getItem: () => { throw new Error("private mode"); } };
    expect(hasSubscribedMarker(broken)).toBe(false);
    expect(await skipPopupForVisitor("free-guide", { storage: broken, fetchFn: boom })).toBe(false);
  });

  it("scoped to the letters popups only: any other popup still shows to members", async () => {
    expect(MEMBER_SKIP_POPUPS).toEqual(["free-guide"]);
    const f = lettersFetch({ ok: true, signedIn: true });
    expect(await skipPopupForVisitor("retreat-news", { storage: mem({ [SUBSCRIBED_KEY]: "1" }), fetchFn: f })).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("PopupHost asks before it loads the doc, and keeps its old rules", () => {
    const src = read("src/components/PopupHost.tsx");
    const skip = src.indexOf("if (await skipPopupForVisitor(name)) return;");
    expect(skip).toBeGreaterThan(src.indexOf("sessionStorage.getItem(seenKey(name))"));
    expect(skip).toBeLessThan(src.indexOf("?slug=popup:"));
    expect(src).toContain(`if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;`);
    expect(src).toContain("} catch { /* registry/doc unreachable — nothing renders */ }");
  });
});

describe("the subscribe form marks the browser (978,929)", () => {
  it("markSubscribed writes oc-subscribed=1, and it reads back", () => {
    const s = mem();
    expect(hasSubscribedMarker(s)).toBe(false);
    markSubscribed(s);
    expect(s.getItem("oc-subscribed")).toBe("1");
    expect(hasSubscribedMarker(s)).toBe(true);
    expect(() => markSubscribed({ setItem: () => { throw new Error("quota"); } })).not.toThrow();
  });

  it("only on a successful join, before any `next` hop", () => {
    const src = read("src/components/SubscribeForm.tsx");
    const ok = src.indexOf("if (data.ok) {");
    const mark = src.indexOf("markSubscribed();");
    expect(mark).toBeGreaterThan(ok);
    expect(mark).toBeLessThan(src.indexOf("window.location.assign(nextUrl(next));"));
    expect(src.match(/markSubscribed\(\);/g)?.length).toBe(1);
  });
});

describe("the free-meditation section (978,929)", () => {
  it("Love's words", () => {
    expect(MEMBER_LINE).toBe("You're on the list 💞");
    expect(MEMBER_DOWNLOAD.length).toBeGreaterThan(0);
    expect(MEDITATION_DOWNLOAD_PATH).toBe("/meditation/download");
  });

  it("member: the line and the download, no email box", () => {
    const html = renderToStaticMarkup(createElement(MeditationSignup, { member: true }));
    expect(html).toContain("You&#x27;re on the list 💞");
    expect(html).toContain(`href="/meditation/download"`);
    expect(html).toContain(MEMBER_DOWNLOAD);
    expect(html).not.toContain('type="email"');
  });

  it("guest: today's box, server-rendered (no swap for a guest)", () => {
    const html = renderToStaticMarkup(createElement(MeditationSignup, {}));
    expect(html).toContain('type="email"');
    expect(html).toContain("Send My Free Meditation");
    expect(html).not.toContain("on the list");
  });

  it("the section keeps its picture, kicker and heading either way", () => {
    for (const member of [false, true]) {
      const html = renderToStaticMarkup(FreeMeditation({ member }));
      expect(html).toContain("/images/dusk-lake-storm-light.webp");
      expect(html).toContain("A Free Meditation, With Love");
      expect(html).toContain("Be in the Know");
      expect(html.includes('type="email"')).toBe(!member);
      expect(html.includes('href="/meditation/download"')).toBe(member);
    }
    const bare = renderToStaticMarkup(FreeMeditation({ heading: false, member: true }));
    expect(bare).not.toContain("A Free Meditation, With Love");
  });

  it("guest section still carries the form, not the member line", () => {
    const html = renderToStaticMarkup(FreeMeditation());
    expect(html).toContain(`<form`);
    expect(html).not.toContain("oc-meditation-member");
  });

  it("home and /meditation pass their own server-side session read", () => {
    expect(read("src/app/page.tsx")).toContain("<FreeMeditation member={!!session} />");
    const med = read("src/app/meditation/page.tsx");
    expect(med).toContain(`sessionsFromCookieHeader((await headers()).get("cookie")).length > 0`);
    expect(med).toContain("<FreeMeditation heading={false} member={member} />");
  });

  it("the download door needs no sign-in (so the line works for everyone it shows to)", () => {
    const route = read("src/app/meditation/download/route.ts");
    expect(route).not.toMatch(/memberFromRequest|sessionsFrom|cookie/);
  });
});

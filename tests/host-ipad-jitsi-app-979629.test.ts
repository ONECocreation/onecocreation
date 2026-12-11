import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  APP_FALLBACK_MS,
  JITSI_APP_SCHEME,
  JITSI_IOS_APP_STORE_URL,
  JITSI_PLAY_STORE_URL,
  appDevice,
  appleDeviceNoun,
  isAppleTouchDevice,
  jitsiAppLink,
} from "@/lib/jitsi-app";
import RoomHostControls, { JitsiAppButton, appShareNote } from "@/components/rooms/RoomHostControls";

/**
 * Block 979,629: Love hosts from Safari on an iPad Pro, where no web page can
 * share a screen, and "Open it in its own tab" only opened another Safari
 * tab. The Host card now offers "Open in Jitsi Meet app" beside it (the app
 * can share, through its broadcast extension), host only.
 */

const SECRET_CALL = "https://meet.example.test/oc-heart-field-7f3a9c";
const IPAD_DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";

describe("the app link is Jitsi's own format (deep-linking/functions.web.ts)", () => {
  it("iPhone/iPad: the https protocol swapped for org.jitsi.meet, host and room kept", () => {
    expect(JITSI_APP_SCHEME).toBe("org.jitsi.meet");
    expect(jitsiAppLink("https://meet.onecocreation.com/oc-room-abc123")).toBe("org.jitsi.meet://meet.onecocreation.com/oc-room-abc123");
  });
  it("Android: Jitsi's intent link", () => {
    expect(jitsiAppLink("https://meet.onecocreation.com/oc-room-abc123", "android")).toBe(
      "intent://meet.onecocreation.com/oc-room-abc123#Intent;scheme=org.jitsi.meet;package=org.jitsi.meet;end",
    );
  });
  it("refuses anything that is not an https call address", () => {
    for (const bad of [null, undefined, "", "http://meet.example/x", "https://meet.example/", "javascript:alert(1)", "not a url"]) {
      expect(jitsiAppLink(bad)).toBeNull();
    }
  });
  it("the store fallbacks are Jitsi Meet's own listings; the wait is short", () => {
    expect(JITSI_IOS_APP_STORE_URL).toBe("https://apps.apple.com/app/jitsi-meet/id1165103905");
    expect(JITSI_PLAY_STORE_URL).toBe("https://play.google.com/store/apps/details?id=org.jitsi.meet");
    expect(APP_FALLBACK_MS).toBeGreaterThanOrEqual(1500);
    expect(APP_FALLBACK_MS).toBeLessThanOrEqual(3000);
  });
});

describe("which devices get the app button", () => {
  it("iPad posing as a Mac, iPad, iPhone: apple", () => {
    expect(isAppleTouchDevice({ userAgent: IPAD_DESKTOP_UA, platform: "MacIntel", maxTouchPoints: 5 })).toBe(true);
    expect(appDevice({ userAgent: IPAD_DESKTOP_UA, platform: "MacIntel", maxTouchPoints: 5 })).toBe("apple");
    expect(appDevice({ userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15", maxTouchPoints: 5 })).toBe("apple");
    expect(appDevice({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", maxTouchPoints: 5 })).toBe("apple");
  });
  it("Android phone or tablet: android", () => {
    expect(appDevice({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)", platform: "Linux armv8l", maxTouchPoints: 5 })).toBe("android");
  });
  it("the note names the device in hand", () => {
    expect(appleDeviceNoun("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(appleDeviceNoun(IPAD_DESKTOP_UA)).toBe("iPad");
  });
  it("a real Mac, Windows (touch laptop too), Linux: none, their browsers can share", () => {
    expect(appDevice({ userAgent: IPAD_DESKTOP_UA, platform: "MacIntel", maxTouchPoints: 0 })).toBeNull();
    expect(appDevice({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", platform: "Win32", maxTouchPoints: 10 })).toBeNull();
    expect(appDevice({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)", platform: "Linux x86_64", maxTouchPoints: 0 })).toBeNull();
  });
});

describe("the Host card's app button and note", () => {
  it("the button carries the deep link; the store link waits until the app didn't open", () => {
    const html = renderToStaticMarkup(createElement(JitsiAppButton, { device: "apple", directCallUrl: SECRET_CALL }));
    expect(html).toContain('href="org.jitsi.meet://meet.example.test/oc-heart-field-7f3a9c"');
    expect(html).toContain(">Open in Jitsi Meet app<");
    expect(html).not.toContain(JITSI_IOS_APP_STORE_URL);
    const after = renderToStaticMarkup(createElement(JitsiAppButton, { device: "apple", directCallUrl: SECRET_CALL, initialFallback: true }));
    expect(after).toContain(`href="${JITSI_IOS_APP_STORE_URL}"`);
    expect(after).toContain("Get Jitsi Meet from the App Store");
    // the secret name only ever inside an href, never as words
    expect(after.replace(/<[^>]+>/g, " ")).not.toContain("oc-heart-field-7f3a9c");
  });
  it("Android gets its intent link and Google Play", () => {
    const html = renderToStaticMarkup(createElement(JitsiAppButton, { device: "android", directCallUrl: SECRET_CALL, initialFallback: true }));
    expect(html).toContain('href="intent://meet.example.test/oc-heart-field-7f3a9c#Intent;scheme=org.jitsi.meet;package=org.jitsi.meet;end"');
    expect(html).toContain(`href="${JITSI_PLAY_STORE_URL}"`);
  });
  it("the note in plain words, live and not live", () => {
    expect(appShareNote("apple", true)).toContain("Screen sharing isn't possible in Safari on iPad. To share, open this room in the Jitsi Meet app");
    expect(appShareNote("apple", true)).toContain("Go live, Record and End are pressed here");
    expect(appShareNote("apple", false)).toContain("Go live first");
    expect(appShareNote("android", true)).toContain("a phone's browser");
    expect(appShareNote("apple", true, "iPhone")).toContain("Safari on iPhone");
  });
  it("the button sits next to 'Open it in its own tab', inside the host-only live block", () => {
    const src = readFileSync("src/components/rooms/RoomHostControls.tsx", "utf8");
    expect(src).toMatch(/Open it in its own tab<\/a>\s*\{device && <JitsiAppButton device=\{device\} directCallUrl=\{directCallUrl\} \/>\}/);
    expect(src).toMatch(/\{live && directCallUrl && \(/);
  });
  it("the server render of the whole card leaves the device part out (decided in the browser)", () => {
    const html = renderToStaticMarkup(createElement(RoomHostControls, {
      slug: "heart-field", roomTitle: "Heart Field", live: true, liveElsewhere: null, memberShare: false,
      directCallUrl: SECRET_CALL, onChanged: () => {},
    }));
    expect(html).toContain("Open it in its own tab");
    expect(html).not.toContain("Open in Jitsi Meet app");
    expect(html).not.toContain("host-app-note");
  });
});

describe("members never get the address", () => {
  it("the room and class pages hand the call address to the host only, and only the host card renders it", () => {
    for (const f of ["src/app/rooms/[slug]/page.tsx", "src/app/rooms/[slug]/classes/[classId]/page.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src).toMatch(/directCallUrl=\{isHost (&& liveRoom )?\? `https:\/\/\$\{switches\.meeting\.jitsiDomain\}\/\$\{liveRoom\}` : null\}/);
    }
    const stage = readFileSync("src/components/rooms/StageView.tsx", "utf8");
    expect(stage).toMatch(/\{callView === "host" && \(\s*<RoomHostControls/);
  });
});

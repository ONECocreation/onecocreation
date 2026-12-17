/**
 * HOSTING FROM AN iPAD OR A PHONE (block 979,629). iPadOS/iOS Safari, and
 * phone browsers generally, have no getDisplayMedia, so no web page can share
 * the screen there, and Jitsi hides its share button. The official Jitsi
 * Meet app CAN: on iOS it ships a ReplayKit broadcast extension
 * (jitsi-meet ios/app/src/Info.plist: RTCScreenSharingExtension =
 * org.jitsi.meet.broadcast.extension). Joined to our own server, Love
 * shares from the app.
 *
 * WHY A CUSTOM SCHEME, NOT THE https ADDRESS: the app's universal links
 * (ios/app/app.entitlements, com.apple.developer.associated-domains) and
 * Android app links (AndroidManifest.xml) cover only meet.jit.si,
 * beta.meet.jit.si and alpha.jitsi.net. Our server is not among them, so
 * an https link to it always opens in the browser (it did: "Open it in its
 * own tab" opened a Safari tab on Love's iPad).
 *
 * THE FORMAT IS JITSI'S OWN (react/features/deep-linking/functions.web.ts,
 * generateDeepLinkingURL):
 *  - iOS: "Replace the protocol part with the app scheme", the scheme the app
 *    registers being `org.jitsi.meet` (ios/app/src/Info.plist
 *    CFBundleURLSchemes; config.js deeplinking.ios.appScheme):
 *      https://meet.onecocreation.com/<room> → org.jitsi.meet://meet.onecocreation.com/<room>
 *  - Android: an intent link, "custom schemes don't work in all browsers":
 *      intent://meet.onecocreation.com/<room>#Intent;scheme=org.jitsi.meet;package=org.jitsi.meet;end
 *    (AndroidManifest.xml registers android:scheme="org.jitsi.meet").
 * Checked against jitsi/jitsi-meet master 900a791b (2026-12-10).
 *
 * Client-safe and pure; the Host card is the only caller, and it only ever
 * receives the call address when the room page found an operator session.
 */

/** Jitsi's own app scheme and Android package (config.js deeplinking). */
export const JITSI_APP_SCHEME = "org.jitsi.meet";
export const JITSI_ANDROID_PACKAGE = "org.jitsi.meet";

/** The stores' pages for Jitsi Meet (config.js deeplinking.*.downloadLink). */
export const JITSI_IOS_APP_STORE_URL = "https://apps.apple.com/app/jitsi-meet/id1165103905";
export const JITSI_PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=org.jitsi.meet";

/** How long the page waits for the app to take over before offering the store. */
export const APP_FALLBACK_MS = 2000;

/** A device whose browser cannot share a screen, so the app is the way. */
export type AppDevice = "apple" | "android";

/** The meeting's https address → the app's deep link for this device, or null. */
export function jitsiAppLink(callUrl: string | null | undefined, device: AppDevice = "apple"): string | null {
  if (!callUrl) return null;
  let u: URL;
  try {
    u = new URL(callUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !u.host || u.pathname.length < 2) return null;
  if (device === "android") {
    return `intent://${u.host}${u.pathname}#Intent;scheme=${JITSI_APP_SCHEME};package=${JITSI_ANDROID_PACKAGE};end`;
  }
  return `${JITSI_APP_SCHEME}://${u.host}${u.pathname}`;
}

export function appStoreUrl(device: AppDevice): string {
  return device === "android" ? JITSI_PLAY_STORE_URL : JITSI_IOS_APP_STORE_URL;
}

/** What the browser says about itself (navigator's fields, passed in so tests can play any device). */
export interface DeviceHints {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
}

/**
 * iPhone, iPod, or iPad, including an iPadOS 13+ iPad that reports itself as
 * a Mac ("Macintosh" user agent, "MacIntel" platform) but has a touch screen.
 * A real Mac has maxTouchPoints 0.
 */
export function isAppleTouchDevice(h: DeviceHints): boolean {
  if (/\b(iPad|iPhone|iPod)\b/.test(h.userAgent)) return true;
  const macLike = /Macintosh/.test(h.userAgent) || h.platform === "MacIntel";
  return macLike && (h.maxTouchPoints ?? 0) > 1;
}

/** What to call an Apple touch device in the Host card's note. */
export function appleDeviceNoun(userAgent: string): "iPhone" | "iPad" {
  return /\b(iPhone|iPod)\b/.test(userAgent) ? "iPhone" : "iPad";
}

/** Which app link this device needs, or null when its browser can share (a
    computer, a Windows touch laptop included). */
export function appDevice(h: DeviceHints): AppDevice | null {
  if (isAppleTouchDevice(h)) return "apple";
  if (/\bAndroid\b/.test(h.userAgent)) return "android";
  return null;
}

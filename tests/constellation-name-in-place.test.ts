import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  availabilityUrl,
  availabilityWords,
  canClaim,
  claimBody,
  cleanCallMe,
  cleanWish,
  readAvailability,
} from "@/components/me/name-claim";
import NameClaimField from "@/components/me/NameClaimField";
import { GET as availability } from "@/app/api/member/availability/route";

/**
 * Block 979,3xx (pac: "i'm not a fan of how the constellation pages link
 * you to another page to register your name. it should be a cohesive easy
 * process."). The /me constellation card names an email member IN PLACE:
 *
 *  A. name-claim.ts — the door's own rules, lifted out and shared.
 *  B. the live words come from the SAME availability API the door asks
 *     (3-20 characters, the reserved list), unchanged.
 *  C. NameClaimField — labelled, aria-live, gated on a free answer.
 *  D. ConstellationCard — the name stars open a field in place, never a
 *     link to /welcome; "hold your own key" is untouched.
 */

const ROOT = path.join(__dirname, "..");
const readSrc = (...p: string[]) => readFileSync(path.join(ROOT, "src", ...p), "utf8");

describe("A — name-claim.ts: the door's rules, said once", () => {
  it("cleans as you type exactly like the door: lowercase, a-z 0-9 and hyphen, 20 at most", () => {
    expect(cleanWish("Love Bug!")).toBe("lovebug");
    expect(cleanWish("Star_Seed-7")).toBe("starseed-7");
    expect(cleanWish("a".repeat(30))).toHaveLength(20);
  });

  it("asks the same availability endpoint the door asks", () => {
    expect(availabilityUrl("love bug")).toBe("/api/member/availability?handle=love%20bug");
    const door = readSrc("components", "door", "DoorSheet.tsx");
    expect(door).toContain("/api/member/availability?handle=${encodeURIComponent(name)}");
  });

  it("reads free / taken with the API's own reason, and drops a stale answer", () => {
    expect(readAvailability("lovebug", { handle: "lovebug", available: true, reason: null })).toEqual({ avail: "free", reason: null });
    expect(readAvailability("admin", { handle: "admin", available: false, reason: "reserved name" })).toEqual({ avail: "taken", reason: "reserved name" });
    // the member typed past the name this answer is about — never painted
    expect(readAvailability("lovebug", { handle: "starseed", available: true })).toBeNull();
  });

  it("speaks the door's words", () => {
    expect(availabilityWords("checking", null)).toBe("checking…");
    expect(availabilityWords("free", null)).toBe("✓ this name is free");
    expect(availabilityWords("taken", "3-20 characters")).toBe("✗ 3-20 characters");
    expect(availabilityWords("taken", null)).toBe("✗ not available — try another");
  });

  it("the claim only wakes once the live check says free", () => {
    expect(canClaim("lovebug", "free", false)).toBe(true);
    expect(canClaim("lovebug", "checking", false)).toBe(false);
    expect(canClaim("lovebug", "taken", false)).toBe(false);
    expect(canClaim("lo", "free", false)).toBe(false);
    expect(canClaim("lovebug", "free", true)).toBe(false);
  });

  it("the community name doubles as the call-me name only when there is none yet", () => {
    expect(claimBody("lovebug", true)).toEqual({ accountName: "lovebug", displayName: "lovebug" });
    expect(claimBody("lovebug", false)).toEqual({ accountName: "lovebug" });
  });

  it("the call-me name is trimmed and held to the route's 48", () => {
    expect(cleanCallMe("  Love  ")).toBe("Love");
    expect(cleanCallMe("x".repeat(60))).toHaveLength(48);
  });
});

describe("B — the live words come from the unchanged availability API", () => {
  const ask = async (h: string) =>
    (await availability(new Request(`http://localhost/api/member/availability?handle=${encodeURIComponent(h)}`))).json();

  it("too short → 3-20 characters", async () => {
    expect(await ask("ab")).toMatchObject({ available: false, reason: "3-20 characters" });
  });

  it("too long → 3-20 characters", async () => {
    expect(await ask("a".repeat(21))).toMatchObject({ available: false, reason: "3-20 characters" });
  });

  it("a reserved name → reserved name", async () => {
    const d = await ask("support");
    expect(d.available).toBe(false);
    expect(d.reason === "reserved name" || d.reason === "reserved").toBe(true);
  });
});

describe("C — NameClaimField: labelled, announced, keyboard-plain", () => {
  const html = renderToStaticMarkup(
    createElement(NameClaimField, { id: "t-name", alsoCallMe: true, onClaimed: () => {}, onCancel: () => {} }),
  );

  it("a real label bound to the input", () => {
    expect(html).toMatch(/<label for="t-name"[^>]*>Your community name<\/label>/);
    expect(html).toMatch(/<input id="t-name"/);
  });

  it("the availability line is aria-live and described-by the input", () => {
    expect(html).toMatch(/<p id="t-name-status" aria-live="polite"/);
    expect(html).toContain('aria-describedby="t-name-status"');
    expect(html).toContain("3–20 letters, numbers or hyphens");
  });

  it("the claim button is a real submit, asleep until the name is free; a way back is offered", () => {
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""/);
    expect(html).toContain(">not now</button>");
  });

  it("Escape closes it (when the caller offers a way back)", () => {
    expect(readSrc("components", "me", "NameClaimField.tsx")).toMatch(/e\.key === "Escape" && onCancel/);
  });
});

describe("D — ConstellationCard: the name stars light in place", () => {
  const card = () => readSrc("components", "me", "ConstellationCard.tsx");

  it("an email member's name star no longer links to /welcome — it opens the shared field", () => {
    const src = card();
    expect(src).toMatch(/"claim your community name", href: "", inline: "name" as const/);
    expect(src).toContain("<NameClaimField id={fieldId}");
  });

  it("the call-me star no longer links back to /me — it opens a field in place", () => {
    const src = card();
    expect(src).toMatch(/"a call-me name", w: "what Love says hello with", href: "", inline: "callme" as const/);
    expect(src).not.toContain('"a call-me name", w: "what Love says hello with", href: "/me"');
    expect(src).toContain("<CallMeField id={fieldId}");
  });

  it('"light it" is a button that says whether it is open', () => {
    const src = card();
    expect(src).toMatch(/aria-expanded=\{isOpen\}/);
    expect(src).toMatch(/aria-controls=\{`\$\{fieldId\}-panel`\}/);
  });

  it("a save lights the star in this card's own state and says so aloud", () => {
    const src = card();
    expect(src).toMatch(/setData\(\(d\) =>/);
    expect(src).toContain('<p aria-live="polite" className="kit-sr-only">{said}</p>');
    expect(src).toContain("onProfileSaved?.(p)");
  });

  it('"hold your own key" is unchanged — still the explainer link, still unlit for email members', () => {
    const src = card();
    expect(src).toMatch(/\{ done: !emailMember, icon: "🔑", t: "hold your own key", w: "when you're ready — your name becomes truly yours", href: "\/me\/your-key" \}/);
  });

  it("a key member's name star keeps its door (their name is claimed with the key)", () => {
    expect(card()).toMatch(/: "claim your community name", href: "\/welcome" \}/);
  });

  it("EmailMemberPanel's greeting follows a name lit on the card", () => {
    expect(readSrc("components", "me", "EmailMemberPanel.tsx")).toContain(
      "onProfileSaved={(p) => { if (p.displayName) setDisplayName(p.displayName); }}",
    );
  });
});

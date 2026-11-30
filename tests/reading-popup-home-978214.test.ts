import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  ReadingSignInCard,
  SIGN_IN_HEADING,
  BOX_HEADING,
} from "@/components/rooms/ReadingSignInBox";
import {
  HOME_WELCOME,
  HOME_SIGN_IN_ASK,
  HOME_SIGN_UP_ASK,
  HOME_THROUGH_LINK,
  HOME_FIRST_MODE,
  shouldOpenHomeSheet,
} from "@/components/reading/SignMeUpSheet";

const read = (p: string) => readFileSync(p, "utf8");

/* lane/oc-reading-popup-home (block 978,214): Love's welcome box on the home
   page's two weekly reading buttons. */
describe("home reading box (978,214)", () => {
  it("Love's words, as she wrote them", () => {
    expect(HOME_WELCOME).toBe("Welcome to the Heart Field where Magic Lives!");
    expect(HOME_SIGN_IN_ASK).toBe("Please login");
    expect(HOME_SIGN_UP_ASK).toBe("No login? Just one more step");
    expect(HOME_THROUGH_LINK.length).toBeGreaterThan(0);
    expect(HOME_FIRST_MODE).toBe("sign-in");
  });

  it("opens only for an answered signed-out visitor with a box mounted", () => {
    const base = { checked: true, member: null, status: "signed-out", mounted: true };
    expect(shouldOpenHomeSheet(base)).toBe(true);
    // signed in: straight to /reading
    expect(shouldOpenHomeSheet({ ...base, member: { handle: "a" }, status: "email" })).toBe(false);
    // the session check has not answered, or failed: the link goes
    expect(shouldOpenHomeSheet({ ...base, checked: false, status: "unknown" })).toBe(false);
    expect(shouldOpenHomeSheet({ ...base, status: "error" })).toBe(false);
    // no box on this page (Puck editor, /style preview, /support): the link goes
    expect(shouldOpenHomeSheet({ ...base, mounted: false })).toBe(false);
  });

  it("both home buttons stay real links to /reading", () => {
    const hero = read("src/components/sections.tsx");
    expect(hero).toContain('<HomeReadingDoor className="btn btn-rose" href={readingDoor.href}>Join the Weekly Reading</HomeReadingDoor>');
    const card = read("src/components/ReadWithLove.tsx");
    expect(card).toContain('<a className="wild-card" href={href} onClick={onClick}>');
    expect(card).toContain("const href = READING_PAGE_PATH;");
    const door = read("src/components/reading/HomeReadingDoor.tsx");
    expect(door).toContain("<Link className={className} href={href} onClick={onClick}>");
    // a modified click (new tab) is never swallowed
    expect(door).toMatch(/e\.metaKey \|\| e\.ctrlKey/);
  });

  it("home mounts the box on both branches; /reading keeps its own", () => {
    const home = read("src/app/page.tsx");
    expect(home.match(/<SignMeUpSheet \/>/g)?.length).toBe(2);
    expect(read("src/app/reading/page.tsx")).toContain("<SignMeUpSheet />");
  });

  it("the home box sends them to /reading after sign-in; /reading still refreshes in place", () => {
    const src = read("src/components/reading/SignMeUpSheet.tsx");
    expect(src).toContain("if (home) router.push(READING_PAGE_PATH);");
    expect(src).toContain("else router.refresh();");
    // closing resets the box, so /reading never wears the home words
    expect(src).toContain('if (!next) variant = "reading";');
    expect(src).not.toMatch(/style=\{/);
  });

  it("the card heading override shows her ask; without it, today's headings", () => {
    const asked = renderToStaticMarkup(
      createElement(ReadingSignInCard, { member: null, embedded: true, mode: "sign-in", heading: HOME_SIGN_IN_ASK }),
    );
    expect(asked).toContain(HOME_SIGN_IN_ASK);
    expect(asked).not.toContain(`>${SIGN_IN_HEADING}<`);
    expect(asked).toContain('type="email"');
    const plain = renderToStaticMarkup(createElement(ReadingSignInCard, { member: null, embedded: true, mode: "sign-up" }));
    expect(plain).toContain(BOX_HEADING);
  });

  it("the studio pop-up never lands on top of the open reading box", () => {
    const src = read("src/components/PopupHost.tsx");
    const guard = src.indexOf(`if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;`);
    expect(guard).toBeGreaterThan(-1);
    // checked before the once-per-session mark, so a skipped pop-up is not spent
    expect(guard).toBeLessThan(src.indexOf("sessionStorage.setItem(seenKey(name)"));
    const sheet = read("src/components/reading/SignMeUpSheet.tsx");
    expect(sheet).toContain('role="dialog"');
    expect(sheet).toContain('aria-modal="true"');
  });

  it("the sign-in itself is untouched: no auth route in this lane", () => {
    const src = read("src/components/reading/SignMeUpSheet.tsx") + read("src/components/reading/HomeReadingDoor.tsx");
    expect(src).not.toMatch(/fetch\(/);
  });
});

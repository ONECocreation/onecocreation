import { describe, it, expect } from "vitest";
import { promises as fs } from "fs";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Love's marks (via pac, block 979,231), mark 3: the Q&A question button
 * is back on the home page and the weekly reading page, opening the
 * Intuitive Q&A question box (/qa/questions). It is T-640's ruled-C build
 * (desk card 972830: R1 the reading-day Q&A row, R2 Love's host card, never
 * built), plus the home hero. The box needs no account, so the link is the
 * same for every visitor. Love's mark (via pac, 2026-12-08): the button
 * reads "Submit Q&A" (was "Ask a question"); markup escapes it Submit Q&amp;A.
 */

const read = (p: string) => fs.readFile(path.join(process.cwd(), p), "utf8");
const ASK = /<a [^>]*href="\/qa\/questions"[^>]*>Submit Q&amp;A<\/a>/;

describe("qa-ask.ts — the door said once", () => {
  it("names the question box and Love's label", async () => {
    const { QA_QUESTIONS_PATH, ASK_A_QUESTION, ASK_A_QUESTION_LINE } = await import("@/lib/qa-ask");
    expect(QA_QUESTIONS_PATH).toBe("/qa/questions");
    expect(ASK_A_QUESTION).toBe("Submit Q&A");
    expect(ASK_A_QUESTION_LINE).toContain("Intuitive Q&A");
    expect(ASK_A_QUESTION_LINE).not.toMatch(/—|–/);
  });

  it("the question box's heading matches the button: Submit Q&A", async () => {
    const QuestionsBox = (await import("@/app/qa/questions/QuestionsBox")).default;
    const html = renderToStaticMarkup(createElement(QuestionsBox));
    expect(html).toContain('<h2 class="kit-h2">Submit Q&amp;A</h2>');
    expect(html).not.toContain("Ask your question");
  });

  it("the question box itself is a public page: no sign-in wall in front of it", async () => {
    const proxy = await read("src/proxy.ts");
    expect(proxy).not.toContain("/qa");
    const page = await read("src/app/qa/questions/page.tsx");
    expect(page).not.toMatch(/redirect\(|sessionsFromCookieHeader/);
  });
});

describe("home — the hero carries Submit Q&A", () => {
  it("renders the button under the reading unit, before the meditation door", async () => {
    const { Hero } = await import("@/components/sections");
    const html = renderToStaticMarkup(createElement(Hero, { session: null }));
    expect(html).toMatch(ASK);
    const ask = html.search(ASK);
    expect(ask).toBeGreaterThan(html.indexOf("Join the Weekly Reading"));
    expect(ask).toBeGreaterThan(html.indexOf("reading-book.webp"));
    expect(ask).toBeLessThan(html.indexOf("Receive the Free Meditation"));
    expect(html).toMatch(/<a class="btn btn-ghost" href="\/qa\/questions">Submit Q&amp;A<\/a>/);
    /* the old label is gone */
    expect(html).not.toContain("Ask a question");
  });

  it("a signed-in visitor sees the same button", async () => {
    const { Hero } = await import("@/components/sections");
    const html = renderToStaticMarkup(
      createElement(Hero, { session: { handle: "ana", space: "onecocreation", tier: "A" } as never }),
    );
    expect(html).toMatch(ASK);
  });
});

describe("/reading — the host card carries Submit Q&A, apart from Back to the reading", () => {
  it("the source mounts it in its own row under its own Intuitive Q&A line", async () => {
    const src = await read("src/app/reading/page.tsx");
    const back = src.indexOf("Back to the reading");
    const line = src.indexOf("<p className=\"kit-body\">{ASK_A_QUESTION_LINE}</p>");
    const btn = src.indexOf('<a className="kit-btn kit-btn-second kit-btn-sm" href={QA_QUESTIONS_PATH}>');
    expect(back).toBeGreaterThan(-1);
    expect(line).toBeGreaterThan(back);
    expect(btn).toBeGreaterThan(line);
    /* not in the same button row as Back to the reading (pac's pin: break up the 2 buttons) */
    const between = src.slice(back, btn);
    expect(between).toContain("</div>");
    expect(between).toContain('<div className="kit-btn-row">');
  });
});

describe("/reading — the reading day's Q&A row carries Submit Q&A", () => {
  const base = {
    signedIn: false,
    tz: "America/Denver",
    readingStartsAtMs: Date.parse("2026-12-12T19:12:00Z"),
    housewarmingStartsAtMs: null,
    encoreStartsAtMs: null,
    qaStartsAtMs: Date.parse("2026-12-12T22:33:00Z"),
    encoreEntitled: false,
    qaEntitled: false,
  };

  it("the source stacks it under Join/Unlock in the Q&A row's end cell", async () => {
    const src = await read("src/components/reading/ReadingDayBody.tsx");
    const row = src.indexOf("The Q&A with Love");
    const stack = src.indexOf('<span className="kit-rows-end kitx-day-stack">');
    const unlock = src.indexOf('label="Unlock the Q&A"');
    const ask = src.indexOf("{ASK_A_QUESTION}");
    expect(row).toBeGreaterThan(-1);
    expect(stack).toBeGreaterThan(row);
    expect(unlock).toBeGreaterThan(stack);
    expect(ask).toBeGreaterThan(unlock);
    const css = await read("src/app/kit.css");
    expect(css).toContain(".kit-day .kitx-day-stack{display:flex;flex-direction:column;align-items:flex-end;gap:8px}");
  });

  const props = (extra: Record<string, unknown>) => ({
    ...base,
    encoreFloor: { tier: "A", name: "Weekly Intuitive", itemId: "weekly-intuitive", href: "/packages/weekly-intuitive", price: "$33", passLive: false },
    qaOffer: { itemId: "qa", passLive: true, price: "$33.33", eveningStar: { name: "Evening Star", price: "$111", href: "/packages/evening-star" } },
    ...extra,
  });

  it("renders under Unlock the Q&A for a signed-out visitor, and under Join the Q&A for an entitled member", async () => {
    const ReadingDayBody = (await import("@/components/reading/ReadingDayBody")).default;
    for (const [extra, first] of [
      [{}, "Unlock the Q&amp;A"],
      [{ signedIn: true, qaEntitled: true }, "Join the Q&amp;A"],
    ] as const) {
      const html = renderToStaticMarkup(createElement(ReadingDayBody, props(extra) as never));
      expect(html).toMatch(ASK);
      const row = html.slice(html.indexOf("The Q&amp;A with Love"));
      expect(row.indexOf(first)).toBeGreaterThan(-1);
      expect(row.search(ASK)).toBeGreaterThan(row.indexOf(first));
      expect(html).toContain('class="kit-rows-end kitx-day-stack"');
    }
  });

  it("no Q&A row (the switch off), no agenda button", async () => {
    const ReadingDayBody = (await import("@/components/reading/ReadingDayBody")).default;
    const html = renderToStaticMarkup(createElement(ReadingDayBody, props({ qaStartsAtMs: null }) as never));
    expect(html).not.toMatch(ASK);
  });
});

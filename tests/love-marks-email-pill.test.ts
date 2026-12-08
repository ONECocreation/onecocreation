import { describe, it, expect, vi } from "vitest";

/**
 * Love's marks (via pac, block 979,231), mark 2: in the reminder letter the
 * pill behind "Open the reading page" was gold (#b4862b). It wears the
 * site's pink gradient now (the rose 135deg #E7B2C3 -> #C56E8B, the same
 * `cta` paint Love's composed letters wear), with a solid #C56E8B bgcolor
 * for Outlook. The same button rides the join start letter, the booking
 * half of the join letters, the built-in reading confirmation and day-of
 * letters, and the Read with Love room line.
 */

vi.mock("@/lib/letters", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/letters")>();
  return { ...actual, getLetterOverride: async () => null };
});

const GOLD = "#b4862b";
const PINK = "linear-gradient(135deg,#E7B2C3,#C56E8B)";

/** the <td> that paints the button around `words` */
function buttonCell(html: string, words: string): string {
  const at = html.indexOf(words);
  expect(at, `"${words}" is missing`).toBeGreaterThan(-1);
  const td = html.lastIndexOf("<td ", at);
  return html.slice(td, at);
}

describe("letterButton — the pink, table-safe letter button", () => {
  it("wears the site's rose gradient with a solid pink fallback and the rose ink", async () => {
    const { letterButton } = await import("@/lib/mail");
    const html = letterButton("https://site.example.invalid/reading", "Open the reading page");
    const cell = buttonCell(html, "Open the reading page");
    expect(cell).toContain('bgcolor="#C56E8B"');
    expect(cell).toContain(`background:${PINK}`);
    expect(cell).toContain("background-color:#C56E8B");
    expect(cell).toContain("color:#2E0E1D");
    expect(html).not.toContain(GOLD);
    expect(html.startsWith('<table role="presentation"')).toBe(true); // a block, never a <p> wrapping a table
  });
});

describe("the reminder letter's Open the reading page button is pink", () => {
  const parts = {
    session: "the reading",
    startsAtMs: Date.parse("2026-09-23T19:11:00.000Z"),
    tz: "America/Denver",
    link: "https://site.example.invalid/reading",
    linkWords: "Open the reading page",
  };

  it("join reminder", async () => {
    const { joinReminderLetter } = await import("@/lib/join-letters");
    const m = await joinReminderLetter("reader@example.com", parts);
    const cell = buttonCell(m.html, "Open the reading page");
    expect(cell).toContain(PINK);
    expect(cell).toContain('bgcolor="#C56E8B"');
    expect(m.html).toContain('href="https://site.example.invalid/reading"');
    expect(m.html).not.toContain(GOLD);
  });

  it("join start (the same slot, the same button)", async () => {
    const { joinStartLetter } = await import("@/lib/join-letters");
    const m = await joinStartLetter("reader@example.com", parts);
    expect(buttonCell(m.html, "Open the reading page")).toContain(PINK);
    expect(m.html).not.toContain(GOLD);
  });

  it("the built-in confirmation and day-of letters", async () => {
    const { readingConfirmationLetter, readingDayOfLetter } = await import("@/lib/reading-letters");
    const c = readingConfirmationLetter("reader@example.com");
    expect(buttonCell(c.html, "Open the Playground")).toContain(PINK);
    expect(c.html).not.toContain(GOLD);
    const d = readingDayOfLetter("reader@example.com", parts.startsAtMs, parts.tz);
    expect(buttonCell(d.html, "Join the reading")).toContain(PINK);
    expect(d.html).not.toContain(GOLD);
  });
});

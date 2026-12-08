import { describe, it, expect } from "vitest";
import { promises as fs } from "fs";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Love's marks (via pac, block 979,231), mark 1: "the Stage" is called "the
 * Playground" in the words visitors and members read on the Heart Field and
 * reading pages. Words only: routes, ids, CSS classes and the operator's own
 * Stage 1 / Stage 2 cards keep "stage".
 */

const read = (p: string) => fs.readFile(path.join(process.cwd(), p), "utf8");
const strip = (h: string) => h.replace(/<!-- -->/g, "");

describe("stageIsThePlayground — the Heart Field and the Playground room only", () => {
  it("is true for the free reading room and the Playground room, false elsewhere", async () => {
    const { stageIsThePlayground, READING_ROOM_SLUG, PLAYGROUND_ROOM_SLUG } = await import("@/lib/reading-room");
    expect(READING_ROOM_SLUG).toBe("heart-field");
    expect(stageIsThePlayground("heart-field")).toBe(true);
    expect(stageIsThePlayground(PLAYGROUND_ROOM_SLUG)).toBe(true);
    expect(stageIsThePlayground("tune-up")).toBe(false);
    expect(stageIsThePlayground(null)).toBe(false);
    expect(stageIsThePlayground(undefined)).toBe(false);
  });
});

describe("the room's stage lines follow the room", () => {
  const BASE = { alias: "#x:onecocreation.com", kind: "community" as const, live: false, roster: null };

  it("the Heart Field: dark line says the Playground", async () => {
    const StageView = (await import("@/components/rooms/StageView")).default;
    const html = renderToStaticMarkup(createElement(StageView, { ...BASE, slug: "heart-field", title: "Heart Field" }));
    expect(html).toContain("The Playground is dark until this room goes live");
    expect(html).not.toContain("The stage is dark");
  });

  it("another room keeps its plain stage words", async () => {
    const StageView = (await import("@/components/rooms/StageView")).default;
    const html = renderToStaticMarkup(createElement(StageView, { ...BASE, slug: "tune-up", title: "Daily Tune-Up" }));
    expect(html).toContain("The stage is dark until this room goes live");
    expect(html).not.toContain("The Playground is dark");
  });

  it("the live line takes the Playground word when told to", async () => {
    const RoomVideoSlot = (await import("@/components/rooms/RoomVideoSlot")).default;
    const html = strip(
      renderToStaticMarkup(createElement(RoomVideoSlot, { live: true, roomTitle: "Heart Field", stageWord: "The Playground" } as never)),
    );
    expect(html).toContain("Love is live in Heart Field now.<br/>The Playground is lit.");
  });
});

describe("the reading page and the question box", () => {
  it("/reading's meta description names the Playground, not the stage", async () => {
    const src = await read("src/app/reading/page.tsx");
    expect(src).toContain('description: "Join Love\'s weekly live book reading — the day, the countdown, and the Playground itself."');
    expect(src).not.toContain("and the stage itself.\"");
  });

  it("the question box says Love takes questions in the Playground", async () => {
    const QuestionsBox = (await import("@/app/qa/questions/QuestionsBox")).default;
    const html = renderToStaticMarkup(createElement(QuestionsBox));
    expect(html).toContain("Love takes a few of these in the Playground.");
    expect(html).not.toMatch(/on stage/i);
    const src = await read("src/app/qa/questions/QuestionsBox.tsx");
    expect(src).toContain("A few questions are taken in the Playground at the end of the month");
    expect(src).not.toMatch(/on stage/);
  });
});

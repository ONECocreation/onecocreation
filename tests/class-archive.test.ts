import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  checkClassInput,
  classEmbedUrl,
  classGate,
  classIdFor,
  classPhase,
  groupClassesByMonth,
  materialIcons,
  normaliseClassVideo,
  recordingsForClass,
  replayLetterGroups,
  replayLetterKey,
  replayLetterRecipients,
  replayLetterWords,
  siteRecordingFile,
  splitRoomClasses,
  type ClassRecord,
} from "@/lib/class-archive-model";

/**
 * The class archive (pac, 2026-12-08): one page per class that becomes its
 * archive, an unlisted YouTube replay, the room's Past classes, the
 * calendar dots and the "Missed it?" letter. These pin the pure rules:
 * the replay link, the door, the month folds and the letter's audience.
 */

const DENVER = "America/Denver";
const at = (iso: string) => Date.parse(iso);

function cls(over: Partial<ClassRecord> & { id: string; startsAtMs: number }): ClassRecord {
  return {
    roomSlug: "heart-field",
    title: over.id,
    description: "",
    tz: DENVER,
    durationMin: 60,
    attachments: [],
    createdAtMs: 0,
    updatedAtMs: 0,
    ...over,
  };
}

describe("the replay link: paste anything YouTube gives, store the id, play from youtube-nocookie", () => {
  const ID = "dQw4w9WgXcQ";
  it.each([
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=abc123`,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/watch?v=${ID}&t=42s`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `  ${ID}  `,
  ])("%s → youtube %s", (raw) => {
    const r = normaliseClassVideo(raw);
    expect(r).toEqual({ ok: true, video: { kind: "youtube", id: ID } });
  });

  it("plays from the privacy-enhanced host, no autoplay, no tracking params kept", () => {
    expect(classEmbedUrl(ID)).toBe(`https://www.youtube-nocookie.com/embed/${ID}?playsinline=1&rel=0`);
  });

  it("accepts a plain https video FILE for the future self-hosted recordings", () => {
    expect(normaliseClassVideo("https://media.example.org/classes/heart.mp4#t=3")).toEqual({
      ok: true,
      video: { kind: "file", url: "https://media.example.org/classes/heart.mp4" },
    });
    expect(normaliseClassVideo("https://abc.public.blob.vercel-storage.com/classroom/materials/x-AbC")).toMatchObject({ ok: true, video: { kind: "file" } });
    expect(normaliseClassVideo("/classroom-uploads/1a2b3c4d-heart.webm")).toEqual({ ok: true, video: { kind: "file", url: "/classroom-uploads/1a2b3c4d-heart.webm" } });
  });

  it.each([
    ["", "Paste"],
    ["https://www.youtube.com/playlist?list=PL1234567890abcdef", "isn't one video"],
    ["https://www.youtube.com/@onecocreation", "isn't one video"],
    ["http://media.example.org/heart.mp4", "https://"],
    ["https://example.org/a-page", "isn't a video file"],
    ["https://user:pw@media.example.org/heart.mp4", "password"],
    ["javascript:alert(1)", "https://"],
    ["not a link at all", "isn't a link"],
  ])("refuses %j in words", (raw, words) => {
    const r = normaliseClassVideo(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain(words);
  });

  it("the admin save normalises too, and refuses a bad link instead of storing it", () => {
    const base = { title: "Heart", date: "2026-12-10", time: "18:00", tz: DENVER };
    const ok = checkClassInput({ ...base, video: `https://youtu.be/${ID}` }, () => true);
    expect(ok.ok && ok.value.video).toEqual({ kind: "youtube", id: ID });
    expect(checkClassInput({ ...base, video: "https://example.org/x" }, () => true).ok).toBe(false);
    // a "file" attachment must come from our upload shelf, a link must be https
    expect(checkClassInput({ ...base, attachments: [{ kind: "file", name: "x", url: "https://evil.example/x.pdf" }] }, () => true).ok).toBe(false);
    expect(checkClassInput({ ...base, attachments: [{ kind: "link", name: "x", url: "http://plain.example" }] }, () => true).ok).toBe(false);
    const good = checkClassInput(
      { ...base, attachments: [{ kind: "file", name: "Meditation.mp3", url: "/classroom-uploads/ab12cd34-meditation.mp3" }, { kind: "link", name: "Book", url: "https://example.org/book" }] },
      () => true,
    );
    expect(good.ok && good.value.attachments.map((a) => (a.kind === "file" ? a.fileKind : a.kind))).toEqual(["audio", "link"]);
  });
});

describe("the door: the tier cascade, fail closed", () => {
  const rooms = { heart: "all", wi: "A", obs: "B", es: "C" } as const;
  const sees = (tier: "A" | "B" | "C" | null) =>
    Object.entries(rooms)
      .filter(([, min]) => classGate(min, { signedIn: true, tier }) === "open")
      .map(([k]) => k);

  it("Evening Star sees every room", () => expect(sees("C")).toEqual(["heart", "wi", "obs", "es"]));
  it("Observer sees Observer, Weekly Intuitive and the Heart Field", () => expect(sees("B")).toEqual(["heart", "wi", "obs"]));
  it("Weekly Intuitive sees Weekly Intuitive and the Heart Field", () => expect(sees("A")).toEqual(["heart", "wi"]));
  it("a free member sees the Heart Field only", () => expect(sees(null)).toEqual(["heart"]));
  it("signed out meets the sign-in door everywhere, the Heart Field included", () => {
    for (const min of Object.values(rooms)) expect(classGate(min, { signedIn: false, tier: "C" })).toBe("signin");
  });
  it("an unknown tier string is no tier (never a guess upward)", () => {
    expect(classGate("A", { signedIn: true, tier: "Z" })).toBe("package");
    expect(classGate("all", { signedIn: true, tier: "Z" })).toBe("open");
  });
});

describe("Past classes: month fold-outs, newest first, series together", () => {
  const list = [
    cls({ id: "2026-11-05-a", startsAtMs: at("2026-11-06T01:00:00Z") }), // Nov 5, 6pm MST
    cls({ id: "2026-12-03-b", startsAtMs: at("2026-12-04T01:00:00Z"), series: "Winter Light" }),
    cls({ id: "2026-12-01-c", startsAtMs: at("2026-12-02T01:00:00Z") }),
    cls({ id: "2026-12-07-d", startsAtMs: at("2026-12-08T01:00:00Z"), series: "Winter Light" }),
    cls({ id: "2026-11-30-e", startsAtMs: at("2026-12-01T05:30:00Z") }), // Nov 30, 10:30pm Denver = Dec 1 UTC
    cls({ id: "2026-12-02-f", startsAtMs: at("2026-12-03T01:00:00Z"), series: "Animal Guides" }),
  ];

  it("groups by month in Love's zone, newest month first", () => {
    const months = groupClassesByMonth(list, DENVER);
    expect(months.map((m) => [m.key, m.label, m.count])).toEqual([
      ["2026-12", "December 2026", 4],
      ["2026-11", "November 2026", 2],
    ]);
    // the late-evening class stays in November for Denver, though UTC says December
    expect(months[1].groups.flatMap((g) => g.classes.map((c) => c.id))).toContain("2026-11-30-e");
  });

  it("series sit together (A to Z) before the loose classes, newest first inside", () => {
    const dec = groupClassesByMonth(list, DENVER)[0];
    expect(dec.groups.map((g) => [g.series, g.classes.map((c) => c.id)])).toEqual([
      ["Animal Guides", ["2026-12-02-f"]],
      ["Winter Light", ["2026-12-07-d", "2026-12-03-b"]],
      [null, ["2026-12-01-c"]],
    ]);
  });

  it("the room page split: newest past class with a replay leads; Coming up is the next three, soonest first", () => {
    const now = at("2026-12-08T19:00:00Z");
    const all = [
      ...list.map((c, i) => (i === 1 ? { ...c, video: { kind: "youtube" as const, id: "dQw4w9WgXcQ" } } : c)),
      cls({ id: "2026-12-17-g", startsAtMs: at("2026-12-18T01:00:00Z") }),
      cls({ id: "2026-12-10-h", startsAtMs: at("2026-12-11T01:00:00Z") }),
      cls({ id: "2026-12-12-i", startsAtMs: at("2026-12-13T01:00:00Z") }),
      cls({ id: "2026-12-30-j", startsAtMs: at("2026-12-31T01:00:00Z") }),
    ];
    const s = splitRoomClasses(all, now);
    expect(s.newest?.id).toBe("2026-12-03-b");
    expect(s.comingUp.map((c) => c.id)).toEqual(["2026-12-10-h", "2026-12-12-i", "2026-12-17-g"]);
    expect(s.past).toHaveLength(6);
  });

  it("before/after: after = it ended, or a replay is up", () => {
    const c = cls({ id: "x", startsAtMs: at("2026-12-10T01:00:00Z"), durationMin: 60 });
    expect(classPhase(c, at("2026-12-10T01:30:00Z"))).toBe("before");
    expect(classPhase(c, at("2026-12-10T02:00:00Z"))).toBe("after");
    expect(classPhase({ ...c, video: { kind: "youtube", id: "dQw4w9WgXcQ" } }, at("2026-12-09T00:00:00Z"))).toBe("after");
  });

  it("material icons: 🎥 📄 🎵 🔗, each once, in that order", () => {
    const icons = materialIcons({
      video: { kind: "youtube", id: "dQw4w9WgXcQ" },
      attachments: [
        { id: "1", kind: "link", name: "a", url: "https://a.example" },
        { id: "2", kind: "file", name: "b.mp3", url: "/classroom-uploads/b.mp3", fileKind: "audio" },
        { id: "3", kind: "file", name: "c.pdf", url: "/classroom-uploads/c.pdf", fileKind: "pdf" },
        { id: "4", kind: "file", name: "d.pdf", url: "/classroom-uploads/d.pdf", fileKind: "pdf" },
      ],
    });
    expect(icons.map((i) => i.icon).join("")).toBe("🎥📄🎵🔗");
  });

  it("class ids are dated, url-safe and unique in the room", () => {
    expect(classIdFor("2026-12-10", "Opening the Heart — Part 1!", [])).toBe("2026-12-10-opening-the-heart-part-1");
    expect(classIdFor("2026-12-10", "Heart", ["2026-12-10-heart"])).toBe("2026-12-10-heart-2");
    expect(classIdFor("2026-12-10", "!!!", [])).toBe("2026-12-10");
  });
});

describe("the replay letter's audience: the room's tier and every tier above", () => {
  it("names the paid groups by tier, upward", () => {
    expect(replayLetterGroups("A")).toEqual({ list: false, paidGroups: ["paid:A", "paid:B", "paid:C"] });
    expect(replayLetterGroups("B")).toEqual({ list: false, paidGroups: ["paid:B", "paid:C"] });
    expect(replayLetterGroups("C")).toEqual({ list: false, paidGroups: ["paid:C"] });
    expect(replayLetterGroups("all")).toEqual({ list: true, paidGroups: [] });
  });

  const sources = {
    list: ["free@example.com", "wi@example.com", "Obs@Example.com", "es@example.com"],
    paid: {
      "paid:all": ["wi@example.com", "obs@example.com", "es@example.com"],
      "paid:A": ["wi@example.com"],
      "paid:B": ["obs@example.com"],
      "paid:C": ["es@example.com"],
    },
  };

  it("an Observer room's letter reaches Observer and Evening Star, never Weekly Intuitive or free", () => {
    expect(replayLetterRecipients("B", sources)).toEqual(["es@example.com", "obs@example.com"]);
  });
  it("a Weekly Intuitive room's letter reaches all three paid tiers", () => {
    expect(replayLetterRecipients("A", sources)).toEqual(["es@example.com", "obs@example.com", "wi@example.com"]);
  });
  it("an Evening Star room's letter reaches Evening Star only", () => {
    expect(replayLetterRecipients("C", sources)).toEqual(["es@example.com"]);
  });
  it("the Heart Field's letter reaches the whole active list, lowercased and deduped", () => {
    expect(replayLetterRecipients("all", { ...sources, list: [...sources.list, "es@example.com"] })).toEqual([
      "es@example.com",
      "free@example.com",
      "obs@example.com",
      "wi@example.com",
    ]);
  });
  it("a paid room never falls back to the list when its groups are empty", () => {
    expect(replayLetterRecipients("C", { list: sources.list, paid: {} })).toEqual([]);
  });
});

describe("the replay letter's draft words (Love's to edit)", () => {
  const words = replayLetterWords({
    title: "Opening | the !Heart",
    roomTitle: "The Heart Field",
    roomSlug: "heart-field",
    classId: "2026-12-10-opening-the-heart",
    startsAtMs: at("2026-12-11T01:00:00Z"),
    tz: DENVER,
    description: "A gentle hour.",
    heroUrl: "/images/reading-love-cover.jpg",
    signOff: "Smiles\n Love",
  });
  it("subject: Missed it? Watch the replay: <title>, with no bar that could split a directive", () => {
    expect(words.subject).toBe("Missed it? Watch the replay: Opening the !Heart");
  });
  it("one pink pill to the class page, the date in Love's zone, her sign-off last", () => {
    expect(words.body).toContain("!pill: Watch the replay | /rooms/heart-field/classes/2026-12-10-opening-the-heart");
    expect(words.body).toContain("Thursday, December 10");
    expect(words.body.trim().endsWith("Smiles\n Love")).toBe(true);
    expect(words.body.split("\n").filter((l) => l.startsWith("!pill:"))).toHaveLength(1);
  });
  it("renders the pill with #213's pink cta paint", async () => {
    const { letterHtml } = await import("@/lib/letters");
    const html = letterHtml(words.body, { unsubscribeUrl: "https://site.example.invalid/api/unsubscribe" });
    expect(html).toContain("Watch the replay");
    expect(html).toMatch(/#C56E8B|E7B2C3/i);
    // the hero is a picture, never the literal directive line
    expect(html).not.toContain("!hero:");
    expect(html).toMatch(/<img src="[^"]*\/images\/reading-love-cover\.jpg"/);
  });
  it("with no hero (the draft's default) the pink pill still renders in the plain shell", async () => {
    const { letterHtml } = await import("@/lib/letters");
    const plain = replayLetterWords({ title: "Heart", roomTitle: "The Heart Field", roomSlug: "heart-field", classId: "2026-12-10-heart", startsAtMs: at("2026-12-11T01:00:00Z"), tz: DENVER, signOff: "Smiles" });
    expect(plain.body).not.toContain("!hero:");
    const html = letterHtml(plain.body, { unsubscribeUrl: "https://site.example.invalid/api/unsubscribe" });
    expect(html).toContain("Watch the replay");
    expect(html).toMatch(/#C56E8B/i);
    expect(html).not.toContain("!pill:");
  });

  it("one letter key per class, a valid slug", () => {
    expect(replayLetterKey("heart-field", "2026-12-10-opening-the-heart")).toMatch(/^[a-z0-9-]+$/);
  });
});

describe("the calendar's class dots", () => {
  it("a past class becomes a dot linking to its page, on its own day", async () => {
    const { buildClassDots } = await import("@/components/me/MemberCalendar");
    const lookup = buildClassDots(
      [{ id: "2026-12-03-b", roomSlug: "heart-field", title: "Heart", startsAtMs: at("2026-12-04T01:00:00Z"), href: "/rooms/heart-field/classes/2026-12-03-b" }],
      () => "2026-12-03",
    );
    const cell = { civilKey: "2026-12-03" } as Parameters<typeof lookup>[0];
    expect(lookup(cell)?.dots).toEqual([{ id: "heart-field/2026-12-03-b", label: "Heart", href: "/rooms/heart-field/classes/2026-12-03-b" }]);
    expect(lookup({ ...cell, civilKey: "2026-12-04" })).toBeUndefined();
  });

  it("mergeDayMarks carries the dots beside the pills, and DayCell draws them as links", async () => {
    const { mergeDayMarks } = await import("@/components/calendar/reading-marks");
    const merged = mergeDayMarks(
      () => ({ pills: [{ id: "p", label: "Reading" }] }),
      () => ({ dots: [{ id: "d", label: "Heart", href: "/rooms/heart-field/classes/2026-12-03-b" }] }),
    );
    const cell = { civilKey: "2026-12-03" } as Parameters<typeof merged>[0];
    const marks = merged(cell);
    expect(marks?.pills).toHaveLength(1);
    expect(marks?.dots).toHaveLength(1);
    const { default: DayCell } = await import("@/components/calendar/DayCell");
    const html = renderToStaticMarkup(
      createElement(DayCell, {
        cell: { bftKey: "x", civilKey: "2026-12-03", civilMonthAbbr: "Dec", civilDayNum: 3, bftDay: 1, dayOfYear: 1, weekOfYear: 1, isCivilMonthBoundary: false } as never,
        primary: "civil",
        counts: false,
        marks,
      }),
    );
    expect(html).toContain('class="cal-dot"');
    expect(html).toContain('href="/rooms/heart-field/classes/2026-12-03-b"');
  });
});

describe("round 2 (pac's marks): Love's month calendar", () => {
  it("lays a month out in whole Monday-first weeks, the spill-over days flagged", async () => {
    const { classMonthGrid } = await import("@/lib/class-archive-model");
    const dec = classMonthGrid(2026, 12); // Dec 1 2026 is a Tuesday
    expect(dec).toHaveLength(35);
    expect(dec[0]).toEqual({ ymd: "2026-11-30", day: 30, inMonth: false });
    expect(dec[1]).toEqual({ ymd: "2026-12-01", day: 1, inMonth: true });
    expect(dec.filter((d) => d.inMonth)).toHaveLength(31);
    expect(dec[34]).toEqual({ ymd: "2027-01-03", day: 3, inMonth: false });
    const feb = classMonthGrid(2027, 2); // Feb 1 2027 is a Monday, 28 days
    expect(feb).toHaveLength(28);
    expect(feb[0].ymd).toBe("2027-02-01");
    expect(classMonthGrid(2026, 8)).toHaveLength(42); // Aug 1 2026 is a Saturday
  });

  it("steps months across the year and names them", async () => {
    const { stepMonth, monthLabel, monthIn } = await import("@/lib/class-archive-model");
    expect(stepMonth({ y: 2026, m: 12 }, 1)).toEqual({ y: 2027, m: 1 });
    expect(stepMonth({ y: 2026, m: 1 }, -1)).toEqual({ y: 2025, m: 12 });
    expect(stepMonth({ y: 2026, m: 5 }, -17)).toEqual({ y: 2024, m: 12 });
    expect(monthLabel({ y: 2026, m: 12 })).toBe("December 2026");
    // 01:00Z on Jan 1 is still December 31 in Denver
    expect(monthIn(Date.UTC(2027, 0, 1, 1), "America/Denver")).toEqual({ y: 2026, m: 12 });
  });

  it("puts each class on the day it happens in its own zone, soonest first", async () => {
    const { classesByDay, ymdIn } = await import("@/lib/class-archive-model");
    const late = { id: "b", startsAtMs: Date.UTC(2026, 11, 8, 1), tz: "America/Denver" }; // Dec 7, 6 pm MST
    const early = { id: "a", startsAtMs: Date.UTC(2026, 11, 7, 16), tz: "America/Denver" }; // Dec 7, 9 am MST
    expect(ymdIn(late.startsAtMs, late.tz)).toBe("2026-12-07");
    const by = classesByDay([late, early]);
    expect([...by.keys()]).toEqual(["2026-12-07"]);
    expect(by.get("2026-12-07")?.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("the desk opens on the calendar, keeps the list a press away, and a day starts a new class", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/components/console/ClassesDesk.tsx", "utf8");
    expect(src).toContain('useState<"calendar" | "list">("calendar")');
    expect(src).toContain("onAdd={(ymd) => { setDraft({ ...blankDraft(), date: ymd });");
    expect(src).toContain("aria-label={`Add a class on ${dayWords(d.ymd)}`}");
  });
});

describe("round 2 (pac's marks): the classes live in the Lesson Path tab", () => {
  it("the room page hands the archive to ClassroomView, not under the stage", async () => {
    const { readFileSync } = await import("node:fs");
    const page = readFileSync("src/app/rooms/[slug]/page.tsx", "utf8");
    expect(page).toContain("lessonPathClasses={<RoomClassArchiveView");
    expect(page.split("<RoomClassArchiveView").length).toBe(2);
    const view = readFileSync("src/components/rooms/ClassroomView.tsx", "utf8");
    expect(view).toContain('{vantage === "lesson" && lessonPathClasses}');
  });
});

describe("round 2 (pac's marks): the /me calendar fits the window", () => {
  it("both member mounts opt into .cal-fit, and .cal-fit drops the 588px floor below it", async () => {
    const { readFileSync } = await import("node:fs");
    const me = readFileSync("src/components/me/MemberCalendar.tsx", "utf8");
    expect(me.match(/className="cal-fit"/g)).toHaveLength(2);
    const css = readFileSync("src/components/calendar/calendar-view.css", "utf8");
    expect(css).toContain("@container (max-width:587px)");
    expect(css).toMatch(/\.cal-fit \.cal-week-ribbon\{grid-template-columns:minmax\(0,1fr\);min-width:0/);
    expect(css).toMatch(/\.cal-fit \.cal-month-grid\{grid-template-columns:repeat\(7,minmax\(0,1fr\)\);min-width:0/);
  });
});

describe("round 3: a finished site recording as a class's replay", () => {
  const base = { title: "Opening the Heart", date: "2026-12-07", time: "18:00", tz: DENVER, durationMin: 60 };

  it("saves only the file name (url stored empty), and refuses a bad name or two replays at once", () => {
    const ok = checkClassInput({ ...base, recording: "/2026/heart-field-20261208-0102.mp4" }, () => true);
    expect(ok.ok && ok.value.video).toEqual({ kind: "file", url: "", recording: "2026/heart-field-20261208-0102.mp4" });
    expect(checkClassInput({ ...base, recording: "2026/../etc/passwd.mp4" }, () => true).ok).toBe(false);
    expect(checkClassInput({ ...base, recording: "https://evil.example/2026/x.mp4" }, () => true).ok).toBe(false);
    expect(checkClassInput({ ...base, video: "https://youtu.be/aqz-KE-bpKQ", recording: "2026/x.mp4" }, () => true).ok).toBe(false);
    expect(siteRecordingFile("2026/a_b-c.1.mp4")).toBe("2026/a_b-c.1.mp4");
    expect(siteRecordingFile("2026/a.webm")).toBeNull();
  });

  it("lists the recordings made during the class first, newest first in each group", () => {
    const start = at("2026-12-08T01:00:00Z");
    const list = [
      { file: "2026/old.mp4", recordedAt: "2026-11-30T01:05:00Z", duration: 3000 },
      { file: "2026/during.mp4", recordedAt: "2026-12-08T01:02:00Z", duration: 3500 },
      { file: "2026/newer.mp4", recordedAt: "2026-12-09T01:00:00Z", duration: 600 },
    ];
    const ranked = recordingsForClass(list, { startsAtMs: start, durationMin: 60 });
    expect(ranked.map((r) => [r.file, r.during])).toEqual([
      ["2026/during.mp4", true],
      ["2026/newer.mp4", false],
      ["2026/old.mp4", false],
    ]);
    expect(recordingsForClass(list, null).every((r) => !r.during)).toBe(true);
  });

  it("signs a fresh playback link at view time (flag on), and never touches the stored record", async () => {
    const { forView } = await import("@/lib/class-archive");
    const stored = cls({ id: "c1", startsAtMs: at("2026-12-08T01:00:00Z"), video: { kind: "file", url: "", recording: "2026/c1.mp4" } });
    const keep = { ...process.env };
    try {
      delete process.env.RECORDINGS_INGEST_SECRET;
      delete process.env.RECORDINGS_LINK_SECRET;
      delete process.env.RECORDINGS_BASE_URL;
      expect(forView(stored).video).toEqual({ kind: "file", url: "", recording: "2026/c1.mp4" });
      process.env.RECORDINGS_INGEST_SECRET = "i";
      process.env.RECORDINGS_LINK_SECRET = "s";
      process.env.RECORDINGS_BASE_URL = "https://recordings.example";
      const v = forView(stored, 1_800_000_000).video;
      expect(v?.kind === "file" && v.url).toMatch(/^https:\/\/recordings\.example\/2026\/c1\.mp4\?md5=[A-Za-z0-9_-]+&expires=1800021600$/);
      expect(stored.video).toEqual({ kind: "file", url: "", recording: "2026/c1.mp4" });
      const yt = cls({ id: "c2", startsAtMs: 0, video: { kind: "youtube", id: "aqz-KE-bpKQ" } });
      expect(forView(yt)).toBe(yt);
    } finally {
      process.env = keep;
    }
  });

  it("the replay player rests (Love's cover + words) when a recording's link could not be made", async () => {
    const { default: ClassReplay } = await import("@/components/rooms/ClassReplay");
    const html = renderToStaticMarkup(createElement(ClassReplay, { video: { kind: "file", url: "", recording: "2026/c1.mp4" }, title: "x" }));
    expect(html).not.toContain("<video");
    expect(html).toContain("resting");
  });

  it("the desk's calendar never breaks a class name mid-word (pac's mark at 390)", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("src/app/kit.css", "utf8");
    const rule = css.match(/\.kitx-desk-cal-class\{[^}]*\}/)?.[0] ?? "";
    expect(rule).not.toContain("anywhere");
    expect(rule).toContain("word-break:normal");
    expect(css).toMatch(/\.kitx-desk-cal-title\{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);
  });
});

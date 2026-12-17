import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { brandCased, exactClass, keepCaseToSave, navKeepsCase } from "@/lib/nav-case";
import { moveRowTo, nestUnder } from "@/lib/nav-edit";
import type { NavItem } from "@/lib/site-config";

/**
 * Block 979,629: Love's "doTERRA" tab showed as "DOTERRA" (the menu's CSS
 * capitals). A row may keep its exact capitals: the keepCase flag, set on
 * the menu board, or (never set) the brand-spelling rule. Love's live menu
 * was saved before the flag existed, so the rule alone must fix it.
 */

let getSiteConfig: (typeof import("@/lib/site-config"))["getSiteConfig"];
let saveSiteConfig: (typeof import("@/lib/site-config"))["saveSiteConfig"];
let defaultSiteConfig: (typeof import("@/lib/site-config"))["defaultSiteConfig"];
let buildMenu: (typeof import("@/components/NavMenu"))["buildMenu"];
let NavMenu: (typeof import("@/components/NavMenu"))["default"];

const kvStore = new Map<string, string>();
async function fakeFetch(_url: string, init?: { body?: unknown }) {
  const [op, key, value] = JSON.parse(String(init?.body)) as [string, string, string?];
  let result: string | null = null;
  if (op === "GET") result = kvStore.get(key) ?? null;
  else if (op === "SET") {
    kvStore.set(key, value ?? "");
    result = "OK";
  }
  return { ok: true, json: async () => ({ result }) } as Response;
}

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SPACE_NAME = "onecocreation";
  process.env.KV_REST_API_URL = "http://fake-kv.invalid";
  process.env.KV_REST_API_TOKEN = "fake-token-nav-keep-case";
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.REGISTRY_DRIVER;
  vi.stubGlobal("fetch", fakeFetch);
  ({ getSiteConfig, saveSiteConfig, defaultSiteConfig } = await import("@/lib/site-config"));
  ({ buildMenu, default: NavMenu } = await import("@/components/NavMenu"));
});
beforeEach(async () => {
  kvStore.clear();
  await getSiteConfig();
});
afterAll(() => vi.unstubAllGlobals());

describe("the brand-spelling rule (no brand name in it)", () => {
  it("a word that starts small and holds a capital keeps its case", () => {
    for (const l of ["doTERRA", "iPad", "eBay shop", "Love's doTERRA"]) expect(brandCased(l)).toBe(true);
  });
  it("Title Case, all small and ALL CAPS are not brand spellings", () => {
    for (const l of ["About", "Read with Love", "11:11 Live with Love", "news", "FAQ", "Me…", "ConsciousCuts & Waxing"]) {
      expect(brandCased(l)).toBe(false);
    }
  });
  it("the saved flag wins over the rule, either way", () => {
    expect(navKeepsCase({ label: "doTERRA" })).toBe(true);
    expect(navKeepsCase({ label: "doTERRA", keepCase: false })).toBe(false);
    expect(navKeepsCase({ label: "Store", keepCase: true })).toBe(true);
    expect(exactClass({ label: "doTERRA" })).toBe(" nav-exact");
    expect(exactClass({ label: "Store" })).toBe("");
  });
  it("the board saves the flag only when it differs from the rule", () => {
    expect(keepCaseToSave("doTERRA", true)).toEqual({});
    expect(keepCaseToSave("doTERRA", false)).toEqual({ keepCase: false });
    expect(keepCaseToSave("Store", false)).toEqual({});
    expect(keepCaseToSave("Store", true)).toEqual({ keepCase: true });
  });
});

describe("the saved menu keeps the flag", () => {
  it("sanitize keeps a boolean keepCase on tabs and children and drops junk", async () => {
    const saved = await saveSiteConfig({
      nav: {
        items: [
          { id: "/about", label: "Store words", href: "/about", keepCase: true },
          { id: "/support", label: "Support", href: "/support", keepCase: "yes" },
          { id: "h", label: "Community", children: [{ id: "/contact", label: "Contact", href: "/contact", keepCase: false }] },
        ],
      } as unknown as NavItem[] & { items: NavItem[] },
    } as never);
    const items = saved.nav!.items;
    expect(items[0].keepCase).toBe(true);
    expect("keepCase" in items[1]).toBe(false);
    expect(items[2].children![0].keepCase).toBe(false);
  });

  it("Love's live shape (saved before the flag): doTERRA shows exact, the rest keep menu capitals", () => {
    const c = defaultSiteConfig();
    c.nav = {
      items: [
        { id: "/about", label: "About", href: "/about" },
        { id: "https://example.com/doterra", label: "doTERRA", href: "https://example.com/doterra" },
        { id: "/support", label: "Support", href: "/support" },
      ],
    };
    const menu = buildMenu(c);
    const exact = menu.filter((m) => navKeepsCase(m)).map((m) => m.label);
    expect(menu.map((m) => m.label)).toEqual(["About", "doTERRA", "Support"]);
    expect(exact).toEqual(["doTERRA"]);
    // and with no saved menu at all, the built-in doTERRA tab (if any) keeps its case too
    for (const m of buildMenu(defaultSiteConfig())) expect(navKeepsCase(m)).toBe(m.label === "doTERRA");
  });

  it("a sub-menu row carries its flag into the public menu", () => {
    const c = defaultSiteConfig();
    c.nav = {
      items: [
        { id: "h", label: "Community", href: "/contact", children: [
          { id: "/contact", label: "Contact", href: "/contact", keepCase: true },
          { id: "/support", label: "Support", href: "/support" },
        ] },
      ],
    };
    const subs = buildMenu(c)[0].subs!;
    expect(subs.map((s) => navKeepsCase(s))).toEqual([true, false]);
  });
});

describe("moves on the board never drop the flag", () => {
  const rows: NavItem[] = [
    { id: "/about", label: "About", href: "/about", children: [{ id: "/contact", label: "contact Us", href: "/contact", keepCase: false }] },
    { id: "/support", label: "Support", href: "/support", keepCase: true },
  ];
  it("a child that becomes a tab keeps it", () => {
    const next = moveRowTo(rows, { parent: 0, index: 0 }, { parent: null, index: 2 });
    expect(next.find((r) => r.href === "/contact")?.keepCase).toBe(false);
  });
  it("a tab that goes under another keeps it", () => {
    const next = moveRowTo(rows, { parent: null, index: 1 }, { parent: 0, index: 1 });
    expect(next[0].children!.find((c) => c.href === "/support")?.keepCase).toBe(true);
    const nested = nestUnder(rows, 1, 0);
    expect(nested[0].children!.find((c) => c.href === "/support")?.keepCase).toBe(true);
  });
});

describe("what the visitor sees", () => {
  it("the CSS drops the capitals for .nav-exact in the bar, the phone sheet, sub-menus and footer", () => {
    const css = readFileSync(path.join(process.cwd(), "src/app/house.css"), "utf8");
    const rule = css.split("\n").find((l) => l.includes(".nav-exact") && l.includes("text-transform:none"));
    expect(rule).toBeTruthy();
    for (const sel of [".site-nav a.nav-exact", ".site-nav .nav-link.nav-exact", ".nav-sub a.nav-exact", ".site-footer .fnav a.nav-exact"]) {
      expect(rule).toContain(sel);
    }
    const kit = readFileSync(path.join(process.cwd(), "src/app/kit.css"), "utf8");
    expect(kit).toMatch(/\.menued-preview \.kit-btn\.menued-preview-tab\.nav-exact,\.menued-preview-subs span\.nav-exact\{text-transform:none\}/);
  });

  it("NavMenu puts nav-exact on every link it draws for a kept label (tab and sub)", () => {
    const src = readFileSync(path.join(process.cwd(), "src/components/NavMenu.tsx"), "utf8");
    // the doTERRA pop-up button, an outside tab, a site tab, an outside sub, a site sub
    expect(src.match(/exactClass\((m|s)\)/g)?.length).toBe(5);
    // smoke: the server render of the bar is fine (it renders empty until the menu lands)
    expect(() => renderToStaticMarkup(createElement(NavMenu))).not.toThrow();
  });
});

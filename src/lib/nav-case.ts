/**
 * MENU CAPITALS (block 979,629). The bar, its sub-menus and the phone sheet
 * draw labels in capitals with CSS (house.css `.site-nav a`, `.nav-link`,
 * `.nav-sub a`), which turned Love's "doTERRA" tab into "DOTERRA".
 *
 * Each saved menu row may carry `keepCase`: true shows the label exactly as
 * typed, false always uses menu capitals. Love sets it with "Keep my exact
 * capitals" on the menu board (/a/site/menu). A row that has never had the
 * flag set (every row saved before this change) falls back to the BRAND
 * SPELLING rule: a word that starts with a small letter and still holds a
 * capital (doTERRA, iPad, eBay) keeps its case. Ordinary Title Case
 * ("About", "Read with Love") is not a brand spelling, so it keeps the
 * capitals look. No brand name lives here.
 *
 * Client-safe on purpose: NavMenu and the menu board import this, and
 * neither may pull site-config.ts (fs/path) into the browser bundle.
 */

/** A word that starts small and holds a capital: the shape of a brand spelling. */
export function brandCased(label: string): boolean {
  return label.split(/\s+/).some((word) => /^\p{Ll}/u.test(word) && /\p{Lu}/u.test(word));
}

/** Does this menu row show its label exactly as typed? */
export function navKeepsCase(row: { label: string; keepCase?: boolean }): boolean {
  return typeof row.keepCase === "boolean" ? row.keepCase : brandCased(row.label);
}

/** The saved flag only when it was ever set (absent = the brand-spelling rule). */
export function caseFlag(row: { keepCase?: unknown }): { keepCase?: boolean } {
  return typeof row.keepCase === "boolean" ? { keepCase: row.keepCase } : {};
}

/** " nav-exact" when the label shows exactly as typed (the CSS drops the
    menu capitals for that class), "" otherwise. */
export function exactClass(row: { label: string; keepCase?: boolean }): string {
  return navKeepsCase(row) ? " nav-exact" : "";
}

/** What the board saves for a row: the flag only when it differs from the
    brand-spelling rule for that label, so a plain label stays a plain row. */
export function keepCaseToSave(label: string, keep: boolean): { keepCase?: boolean } {
  return keep === brandCased(label) ? {} : { keepCase: keep };
}

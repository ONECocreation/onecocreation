/**
 * COLLABORATIONS + doTERRA (TASK-637, build ruled at block 973,977 — K185
 * item 1, the Admiral's "ok to build" on the approved mockup; Love's text
 * 972653, uid 98): "add a Collaborations tab - sub tab 'Universally Local',
 * with a drop menu of: Local artist, Local practitioners, Stay Locally, map
 * link here for these - next to Collaborations, a doTERRA tab - a link to
 * her personal doTERRA set up - maybe a pop-up with a scan code when they
 * click the link."
 *
 * LOVE'S SEAM — the placeholders she replaces live HERE, in this one file,
 * no code dive:
 *
 *  · DOTERRA_URL — her personal doTERRA link (given: her referral link,
 *    enroller ID 18891759). The pop-up's "Open the doTERRA site" button
 *    sails here, and the pop-up's scan code is DRAWN FROM this same link
 *    (src/lib/doterra-qr.ts), so changing the link changes the code too.
 *    Set it to null and the doTERRA tab leaves the built-in menu — there
 *    is no stand-in fallback to the doterra.com home page.
 *  · COLLABORATIONS_SUBS — the drop menu's rows, in her list's order. The
 *    /collaborations/* paths are placeholders until those pages exist; the
 *    map row's URL is a stand-in for the map link she gives.
 *  · COLLABORATIONS_HREF — the tab's own door (the header row is a
 *    click-through, same idiom as Community→/classes); a placeholder until
 *    the landing page exists.
 *
 * The one-level nesting law (site-config.ts, nav-edit.ts) stands:
 * "Universally Local" rides as the drop's FIRST ROW (its own future page),
 * never a nested fly-out. isOpenNavHref (nav-edit.ts) already admits the
 * /collaborations/* paths and the https rows, so Love can re-shape these
 * tabs on /a/site/menu with no code change.
 */

/** The tab's own label. NavMenu keys the click pop-up on this label
    (case-insensitive), so renaming the tab HERE keeps the pop-up; a tab
    renamed on the board to something else becomes a plain link again. */
export const DOTERRA_TAB_LABEL = "doTERRA";

/** Love's personal doTERRA link (her referral link; it redirects to
    doterra.com's customer-referral page with OwnerID=18891759). null =
    no link given, so no doTERRA tab and no pop-up. */
export const DOTERRA_URL: string | null = "https://referral.doterra.me/18891759";

/** True only for a link that is really Love's: an https URL that is NOT
    the bare doterra.com home page the tab used to ride as a stand-in. */
export function isRealDoterraLink(href: string | null | undefined): href is string {
  if (!href) return false;
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  const standIn = (host === "doterra.com" || host === "www.doterra.com") && (u.pathname === "/" || u.pathname === "") && !u.search;
  return !standIn;
}

/** The link the doTERRA pop-up opens and draws its scan code from: the
    tab's own href when that is a real link (so a link Love sets on
    /a/site/menu wins), else DOTERRA_URL when that is real, else null —
    and null means no pop-up at all, never a stand-in. */
export function doterraLink(tabHref?: string | null): string | null {
  if (isRealDoterraLink(tabHref)) return tabHref;
  return isRealDoterraLink(DOTERRA_URL) ? DOTERRA_URL : null;
}

export interface CollabSub {
  label: string;
  href: string;
}

/** PLACEHOLDER hrefs — Love's pages and her map link replace these. */
export const COLLABORATIONS_SUBS: CollabSub[] = [
  { label: "Universally Local", href: "/collaborations/universally-local" },
  { label: "Local artist", href: "/collaborations/local-artist" },
  { label: "Local practitioners", href: "/collaborations/local-practitioners" },
  { label: "Stay Locally", href: "/collaborations/stay-locally" },
  { label: "Find them on the map", href: "https://maps.example.com/universally-local" },
];

/** PLACEHOLDER — the Collaborations tab's own landing page. */
export const COLLABORATIONS_HREF = "/collaborations";

/** The placeholder hrefs (pages not yet built). The nav never prefetches
    them: a prefetch of a route that doesn't exist yet is wasted traffic,
    and in headless capture the pending prefetch never settles (measured:
    the server 404s in 6ms, yet the browser-side prefetch promise hangs,
    so networkidle waits forever). Drop a row from this set when its page
    lands. */
export const PLACEHOLDER_NAV_HREFS: ReadonlySet<string> = new Set([
  COLLABORATIONS_HREF,
  ...COLLABORATIONS_SUBS.map((s) => s.href).filter((h) => h.startsWith("/")),
]);

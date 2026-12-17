/**
 * The per-room switches (TASK-387's chat switch, Heart Field phase 1's
 * member screen share), split out of site-config.ts so client components
 * (ClassroomView) can read them without pulling in the vault/fs half.
 * site-config.ts re-exports everything here.
 */
/** TASK-387: one room's own chat switch. `chat` optional so a future
    per-room field could ride alongside it without disturbing this one;
    today only `chat` exists. Absent `chat` reads as chat ON, same as an
    absent room entry entirely (Named decision D). */
export interface RoomChatConfig {
  chat?: "on" | "hidden";
  /** Heart Field phase 1 (pac's ruling 5, 2026-12-08): may members share
      their screen (and its audio) in this room's call? "on" adds the
      screen-share button to members' toolbars; "off" keeps it host-only.
      ABSENT = the room's own default (`memberShareDefault` below): OFF for
      every room today; a paid room can be saved ON. Love flips it live
      from the room page's host controls; the 20s poll carries it. */
  memberShare?: "on" | "off";
}

/** The per-room default when nothing is saved: OFF everywhere for now (the
    free Heart Field by ruling; paid rooms "may default ON" later — save
    `memberShare: "on"` for that room, or change this one line). */
export function memberShareDefault(slug: string): boolean {
  void slug; // one rule for every room today; the slug is the seam for paid rooms
  return false;
}

/** Whether members may share in this room right now: the saved switch,
    else the room's default. */
export function memberShareFor(rooms: Record<string, RoomChatConfig> | undefined, slug: string): boolean {
  const v = rooms?.[slug]?.memberShare;
  return v === "on" ? true : v === "off" ? false : memberShareDefault(slug);
}

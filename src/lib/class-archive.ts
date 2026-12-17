import { promises as fs } from "fs";
import path from "path";
import { vaultCommand as kv, vaultConfigured } from "@/lib/entitlement";
import { TENANT } from "@/lib/tenant";
import { ROOMS, type MatrixRoom } from "@/lib/matrix-rooms";
import { wallClockToUtc, zonedDateParts, isValidTz } from "@/lib/booking-time";
import {
  checkClassInput,
  classIdFor,
  classGate,
  classPhase,
  type ClassInput,
  type ClassLetterState,
  type ClassRecord,
} from "@/lib/class-archive-model";
import type { Tier } from "@/lib/entitlement";
import { playbackUrl } from "@/lib/recordings";

/**
 * THE CLASS ARCHIVE, the stored half. One doc per room, tenant-scoped:
 * `classes:room:<slug>:<TENANT>` (the replays-source.ts / stage1.ts key
 * idiom), a JSON list of ClassRecord. The materials shelf's rule rides
 * along (class-materials.ts's storage header): the vault in production,
 * files under data/class-archive/ in dev and tests, and production with no
 * vault REFUSES instead of ever writing to an ephemeral disk.
 *
 * Reads fail closed to an empty list; writes throw (a failed save never
 * reads as success).
 */

const docKey = (slug: string) => `classes:room:${slug}:${TENANT}`;
const dir = () => path.join(process.cwd(), "data", "class-archive");
const file = (slug: string) => path.join(dir(), `${TENANT}-${slug}.json`);

export const slugOf = (r: MatrixRoom) => r.id.slice(1, r.id.indexOf(":"));

/** Rooms members can reach (hidden ones stay out of every member view). */
export function memberRooms(): MatrixRoom[] {
  return ROOMS.filter((r) => !r.hidden);
}

export function roomBySlug(slug: string): MatrixRoom | null {
  return ROOMS.find((r) => slugOf(r) === slug) ?? null;
}

export function classArchiveConfigured(): boolean {
  if (process.env.VERCEL === "1") return vaultConfigured();
  return true;
}

function parseDoc(raw: unknown): ClassRecord[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v.filter((c) => c && typeof c.id === "string" && typeof c.startsAtMs === "number") as ClassRecord[]) : [];
  } catch {
    return [];
  }
}

async function readRoom(slug: string): Promise<ClassRecord[]> {
  if (!roomBySlug(slug)) return [];
  try {
    if (vaultConfigured()) return parseDoc((await kv(["GET", docKey(slug)]))?.result);
    if (!classArchiveConfigured()) return [];
    return parseDoc(await fs.readFile(file(slug), "utf8"));
  } catch {
    return [];
  }
}

async function writeRoom(slug: string, list: ClassRecord[]): Promise<void> {
  if (!roomBySlug(slug)) throw new Error("unknown room");
  const json = JSON.stringify(list);
  if (vaultConfigured()) {
    await kv(["SET", docKey(slug), json]);
    return;
  }
  if (!classArchiveConfigured()) throw new Error("class archive: vault not configured");
  await fs.mkdir(dir(), { recursive: true });
  const tmp = `${file(slug)}.${process.pid}.tmp`;
  await fs.writeFile(tmp, json, "utf8");
  await fs.rename(tmp, file(slug));
}

/** One room's classes, newest first. */
export async function listClasses(slug: string): Promise<ClassRecord[]> {
  return (await readRoom(slug)).sort((a, b) => b.startsAtMs - a.startsAtMs);
}

export async function getClass(slug: string, id: string): Promise<ClassRecord | null> {
  return (await readRoom(slug)).find((c) => c.id === id) ?? null;
}

export type SaveResult = { ok: true; cls: ClassRecord } | { ok: false; reason: string };

/** New (no id) or edit (id). The letter bookkeeping is never touched by a
 *  save; it moves only through setLetterState. */
export async function saveClass(slug: string, input: ClassInput, nowMs = Date.now()): Promise<SaveResult> {
  if (!roomBySlug(slug)) return { ok: false, reason: "Unknown room." };
  const checked = checkClassInput(input, isValidTz);
  if (!checked.ok) return checked;
  const v = checked.value;
  const [y, mo, d] = v.date.split("-").map(Number);
  const [hh, mm] = v.time.split(":").map(Number);
  const startsAtMs = wallClockToUtc(y, mo, d, hh, mm, v.tz).getTime();
  const list = await readRoom(slug);
  const at = input.id ? list.findIndex((c) => c.id === input.id) : -1;
  if (input.id && at < 0) return { ok: false, reason: "That class is gone. Reload the page." };
  const prev = at >= 0 ? list[at] : null;
  const cls: ClassRecord = {
    id: prev?.id ?? classIdFor(v.date, v.title, list.map((c) => c.id)),
    roomSlug: slug,
    title: v.title,
    description: v.description,
    ...(v.series ? { series: v.series } : {}),
    startsAtMs,
    tz: v.tz,
    durationMin: v.durationMin,
    ...(v.video ? { video: v.video } : {}),
    attachments: v.attachments,
    ...(v.notes ? { notes: v.notes } : {}),
    ...(prev?.letter ? { letter: prev.letter } : {}),
    createdAtMs: prev?.createdAtMs ?? nowMs,
    updatedAtMs: nowMs,
  };
  if (at >= 0) list[at] = cls;
  else list.push(cls);
  await writeRoom(slug, list);
  return { ok: true, cls };
}

export async function deleteClass(slug: string, id: string): Promise<boolean> {
  const list = await readRoom(slug);
  const next = list.filter((c) => c.id !== id);
  if (next.length === list.length) return false;
  await writeRoom(slug, next);
  return true;
}

export async function setLetterState(slug: string, id: string, patch: Partial<ClassLetterState> & { key: string }): Promise<ClassRecord | null> {
  const list = await readRoom(slug);
  const at = list.findIndex((c) => c.id === id);
  if (at < 0) return null;
  list[at] = { ...list[at], letter: { ...(list[at].letter ?? {}), ...patch } };
  await writeRoom(slug, list);
  return list[at];
}

/** A class as it is DRAWN (round 3): a site recording gets a fresh signed
 *  playback link (recordings.ts playbackUrl, PLAYBACK_TTL_SEC), made here at
 *  view time and never stored. With the recordings flag off, or a bad file,
 *  the url stays empty and the player says the replay is resting. Every
 *  other class passes through untouched. */
export function forView(c: ClassRecord, nowSec = Math.floor(Date.now() / 1000)): ClassRecord {
  if (c.video?.kind !== "file" || !c.video.recording) return c;
  return { ...c, video: { kind: "file", recording: c.video.recording, url: playbackUrl(c.video.recording, nowSec) ?? "" } };
}

/** The admin form's date/time fields for a stored class, in its own zone. */
export function formFieldsFor(c: ClassRecord): { date: string; time: string } {
  const { date } = zonedDateParts(new Date(c.startsAtMs), c.tz);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: c.tz, hour12: false, hour: "2-digit", minute: "2-digit" }).formatToParts(
    new Date(c.startsAtMs),
  );
  const at: Record<string, string> = {};
  for (const p of parts) at[p.type] = p.value;
  return { date, time: `${String(Number(at.hour) % 24).padStart(2, "0")}:${at.minute}` };
}

export interface MemberClassDot {
  roomSlug: string;
  roomTitle: string;
  id: string;
  title: string;
  startsAtMs: number;
  href: string;
}

/** The calendar's dots: PAST classes in every room this member can open
 *  (the cascade, fail closed: a room the gate does not open contributes
 *  nothing, not even a title). */
export async function pastClassesForMember(visitor: { signedIn: boolean; tier: Tier | null }, nowMs = Date.now()): Promise<MemberClassDot[]> {
  if (!visitor.signedIn) return [];
  const rooms = memberRooms().filter((r) => classGate(r.minTier, visitor) === "open");
  const lists = await Promise.all(rooms.map(async (r) => ({ r, list: await listClasses(slugOf(r)) })));
  return lists
    .flatMap(({ r, list }) =>
      list
        .filter((c) => classPhase(c, nowMs) === "after")
        .map((c) => ({
          roomSlug: slugOf(r),
          roomTitle: r.title,
          id: c.id,
          title: c.title,
          startsAtMs: c.startsAtMs,
          href: `/rooms/${slugOf(r)}/classes/${c.id}`,
        })),
    )
    .sort((a, b) => b.startsAtMs - a.startsAtMs);
}

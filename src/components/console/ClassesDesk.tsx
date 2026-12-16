"use client";

/* eslint-disable @next/next/no-img-element -- the replay preview is
   YouTube's own public poster frame; plain img, the /replays idiom. */
import { useCallback, useEffect, useState } from "react";
import { upload as blobDirectUpload } from "@vercel/blob/client";
import { Button } from "@/components/kit";
import { Chip } from "@/components/console/glass";
import {
  classPosterUrl,
  classesByDay,
  classMonthGrid,
  fileKindFor,
  materialIcons,
  monthIn,
  monthLabel,
  normaliseClassVideo,
  normaliseLink,
  recordingShelf,
  shelfRowWords,
  recordingsForClass,
  stepMonth,
  ymdIn,
  DEFAULT_CLASS_DURATION_MIN,
  DEFAULT_CLASS_TZ,
  type ClassAttachment,
  type ClassRecord,
  type ShelfRecording,
  type SiteRecordingChoice,
} from "@/lib/class-archive-model";

/**
 * CLASSES & REPLAYS — Love's card for the class archive (pac, 2026-12-08).
 * It sits in /a/studio right under the live controls ("Read live on the
 * site → room → Open"), because that is where she already is when a class
 * starts and ends: close the room, scroll once, paste the replay link.
 * (Love's Desk's materials shelf on /a is the other candidate; it is a
 * planning view away from the live switch.)
 *
 * One room at a time. A list of its classes (newest first), "New class",
 * and for the class picked: the when/what, "Add replay video" (paste the
 * YouTube link, unlisted is fine; a thumbnail shows the moment it parses),
 * files (the SAME upload as the materials shelf) and links, notes, and the
 * replay letter (Preview → test copy → send; never automatic).
 *
 * Round 2 (pac's marks): the classes show on a month CALENDAR by default
 * (press a day to add a class on it, press a class to open it), with the
 * list one press away.
 *
 * Round 3: when the room has finished SITE recordings (lane oc-jibri-record;
 * the flag on), "Or attach a site recording" picks one as the replay; the
 * ones made during this class come first. Only the file name is saved; the
 * class page signs a fresh playback link each time it is opened.
 */

interface RoomChoice {
  slug: string;
  title: string;
  minTier: string;
}

type DeskClass = ClassRecord & { form: { date: string; time: string }; letterBlocker: string | null };

interface Draft {
  id?: string;
  title: string;
  description: string;
  series: string;
  date: string;
  time: string;
  tz: string;
  durationMin: number;
  video: string;
  /** round 3: a site recording's file, "" = none */
  recording: string;
  notes: string;
  attachments: ClassAttachment[];
}

function videoText(c: ClassRecord): string {
  if (!c.video) return "";
  return c.video.kind === "youtube" ? `https://youtu.be/${c.video.id}` : c.video.url;
}

function draftFrom(c: DeskClass): Draft {
  return {
    id: c.id,
    title: c.title,
    description: c.description,
    series: c.series ?? "",
    date: c.form.date,
    time: c.form.time,
    tz: c.tz,
    durationMin: c.durationMin,
    video: videoText(c),
    recording: c.video?.kind === "file" ? c.video.recording ?? "" : "",
    notes: c.notes ?? "",
    attachments: c.attachments ?? [],
  };
}

function blankDraft(): Draft {
  return {
    title: "",
    description: "",
    series: "",
    date: "",
    time: "18:00",
    tz: DEFAULT_CLASS_TZ,
    durationMin: DEFAULT_CLASS_DURATION_MIN,
    video: "",
    recording: "",
    notes: "",
    attachments: [],
  };
}

function whenWords(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(
    new Date(ms),
  );
}

/** A recording in Love's words: "Mon, Dec 7, 6:02 PM MST · 58 min". */
function recordingWords(r: SiteRecordingChoice, tz: string): string {
  const at = Date.parse(r.recordedAt);
  const when = Number.isFinite(at) ? whenWords(at, tz) : r.file;
  return r.duration ? `${when} · ${Math.max(1, Math.round(r.duration / 60))} min` : when;
}

/** "18:02": the clock time `ms` shows in `tz`, for a class form's time box. */
function hmIn(ms: number, tz: string): string {
  const at: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat("en-US", { timeZone: tz, hour12: false, hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms))) at[p.type] = p.value;
  return `${String(Number(at.hour) % 24).padStart(2, "0")}:${at.minute}`;
}

function safeName(name: string): string {
  const ext = (name.match(/\.[a-z0-9]{1,8}$/i)?.[0] ?? "").toLowerCase();
  const base = name.toLowerCase().replace(/\.[a-z0-9]{1,8}$/i, "").replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return `${base || "material"}${ext}`;
}

interface LetterPreview {
  key: string;
  edited: boolean;
  subject: string;
  html: string;
  audience: { available: boolean; reason?: string; label: string; count: number };
  blocker: string | null;
  letter: ClassRecord["letter"] | null;
}

export default function ClassesDesk({ rooms }: { rooms: RoomChoice[] }) {
  const [room, setRoom] = useState(rooms[0]?.slug ?? "");
  const [classes, setClasses] = useState<DeskClass[] | null>(null);
  const [blobDirect, setBlobDirect] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const [linkName, setLinkName] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [view, setView] = useState<"calendar" | "list">("calendar");
  const [monthShift, setMonthShift] = useState(0);
  const [recordings, setRecordings] = useState<SiteRecordingChoice[]>([]);
  const [recordingsOn, setRecordingsOn] = useState(false);

  const load = useCallback((pick?: string) => {
    if (!room) return;
    fetch(`/api/admin/classes?room=${encodeURIComponent(room)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!d?.ok) {
          setClasses([]);
          setNote({ ok: false, text: d?.reason ?? "The classes could not be read." });
          return;
        }
        setClasses(d.classes);
        setRecordings(Array.isArray(d.recordings) ? d.recordings : []);
        setRecordingsOn(!!d.recordingsOn);
        setBlobDirect(!!d.blobDirect);
        setNow(d.now ?? 0);
        if (pick) {
          const c = (d.classes as DeskClass[]).find((x) => x.id === pick);
          if (c) setDraft(draftFrom(c));
        }
      })
      .catch(() => setClasses([]));
  }, [room]);
  useEffect(() => load(), [load]);

  const draftId = draft?.id;
  const current = draftId ? classes?.find((c) => c.id === draftId) ?? null : null;
  const videoParse = draft?.video.trim() ? normaliseClassVideo(draft.video) : null;
  const roomTitle = rooms.find((r) => r.slug === room)?.title ?? room;

  function set<K extends keyof Draft>(k: K, v: Draft[K]) {
    setDraft((d) => (d ? { ...d, [k]: v } : d));
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/admin/classes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room, cls: draft }),
      });
      const d = await res.json();
      if (!d?.ok) {
        setNote({ ok: false, text: d?.reason ?? "Not saved." });
        return;
      }
      setNote({ ok: true, text: "Saved." });
      load(d.cls.id);
    } catch {
      setNote({ ok: false, text: "Not saved. Check the connection." });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!draft?.id) return;
    if (!window.confirm(`Remove "${draft.title}" from ${roomTitle}? Its page goes away.`)) return;
    const res = await fetch(`/api/admin/classes?room=${encodeURIComponent(room)}&id=${encodeURIComponent(draft.id)}`, { method: "DELETE" }).catch(() => null);
    const d = await res?.json().catch(() => null);
    if (d?.ok) {
      setDraft(null);
      load();
    } else setNote({ ok: false, text: d?.reason ?? "Not removed." });
  }

  async function uploadFile(file: File) {
    setBusy(true);
    setNote(null);
    try {
      let url: string;
      if (blobDirect) {
        const result = await blobDirectUpload(`classroom/materials/${safeName(file.name)}`, file, {
          access: "public",
          handleUploadUrl: "/api/admin/classroom/upload",
          multipart: true,
        });
        url = result.url;
      } else {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/admin/classroom/upload", { method: "POST", body: fd });
        const data = await res.json();
        if (!data.ok) {
          setNote({ ok: false, text: data.reason ?? "Upload failed." });
          return;
        }
        url = data.url;
      }
      const a: ClassAttachment = { id: crypto.randomUUID().slice(0, 8), kind: "file", name: file.name, url, fileKind: fileKindFor(file.name, file.type) };
      setDraft((d) => (d ? { ...d, attachments: [...d.attachments, a] } : d));
      setNote({ ok: true, text: `${file.name} is attached. Press Save.` });
    } catch (err) {
      setNote({ ok: false, text: err instanceof Error ? err.message : "Upload failed." });
    } finally {
      setBusy(false);
    }
  }

  function addLink() {
    const url = normaliseLink(linkUrl);
    if (!url) {
      setNote({ ok: false, text: "A link starts with https://" });
      return;
    }
    const a: ClassAttachment = { id: crypto.randomUUID().slice(0, 8), kind: "link", name: linkName.trim() || url, url };
    setDraft((d) => (d ? { ...d, attachments: [...d.attachments, a] } : d));
    setLinkName("");
    setLinkUrl("");
  }

  return (
    <div className="kitx-desk-classes" id="studio-classes">
      <div className="kitx-desk-row">
        <label className="kit-field-label" htmlFor="classes-room">
          Room
        </label>
        <select
          id="classes-room"
          className="kit-field-input kitx-desk-select"
          value={room}
          onChange={(e) => {
            setRoom(e.target.value);
            setDraft(null);
            setClasses(null);
            setRecordings([]);
            setNote(null);
          }}
        >
          {rooms.map((r) => (
            <option key={r.slug} value={r.slug}>
              {r.title}
            </option>
          ))}
        </select>
        <Button sm onClick={() => { setDraft(blankDraft()); setNote(null); }}>
          New class
        </Button>
        <span className="kitx-desk-views" role="group" aria-label="Show the classes as">
          <button type="button" className="kitx-desk-view" aria-pressed={view === "calendar"} onClick={() => setView("calendar")}>
            Calendar
          </button>
          <button type="button" className="kitx-desk-view" aria-pressed={view === "list"} onClick={() => setView("list")}>
            List
          </button>
        </span>
      </div>

      {draft && (
        <div className="kitx-desk-form" ref={(el) => { if (el && el.dataset.opened !== String(draft.id ?? "new")) { el.dataset.opened = String(draft.id ?? "new"); el.scrollIntoView({ block: "nearest" }); } }} aria-label={draft.id ? `Edit ${draft.title}` : "New class"}>
          <h3 className="kit-h2">{draft.id ? draft.title || "This class" : `New class in ${roomTitle}`}</h3>

          <div className="kitx-desk-grid">
            <label className="kit-field">
              <span className="kit-field-label">Title</span>
              <input className="kit-field-input" value={draft.title} onChange={(e) => set("title", e.target.value)} placeholder="Opening the heart" />
            </label>
            <label className="kit-field">
              <span className="kit-field-label">Series (optional)</span>
              <input className="kit-field-input" value={draft.series} onChange={(e) => set("series", e.target.value)} placeholder="Winter Light" />
            </label>
            <label className="kit-field">
              <span className="kit-field-label">Day</span>
              <input className="kit-field-input" type="date" value={draft.date} onChange={(e) => set("date", e.target.value)} />
            </label>
            <label className="kit-field">
              <span className="kit-field-label">Time</span>
              <input className="kit-field-input" type="time" value={draft.time} onChange={(e) => set("time", e.target.value)} />
            </label>
            <label className="kit-field">
              <span className="kit-field-label">Time zone</span>
              <select className="kit-field-input" value={draft.tz} onChange={(e) => set("tz", e.target.value)}>
                {[DEFAULT_CLASS_TZ, "America/Los_Angeles", "America/Phoenix", "America/Chicago", "America/New_York", "Europe/London", "UTC"].map((z) => (
                  <option key={z} value={z}>
                    {z === DEFAULT_CLASS_TZ ? "Mountain (Love's time)" : z}
                  </option>
                ))}
              </select>
            </label>
            <label className="kit-field">
              <span className="kit-field-label">Minutes long</span>
              <input className="kit-field-input" type="number" min={5} max={720} value={draft.durationMin} onChange={(e) => set("durationMin", Number(e.target.value))} />
            </label>
          </div>
          <label className="kit-field kitx-desk-wide">
            <span className="kit-field-label">A line or two about it</span>
            <textarea className="kit-field-input" rows={2} value={draft.description} onChange={(e) => set("description", e.target.value)} />
          </label>

          <div className="kitx-desk-replay">
            <label className="kit-field kitx-desk-wide">
              <span className="kit-field-label">Add replay video</span>
              <input
                className="kit-field-input"
                value={draft.video}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraft((d) => (d ? { ...d, video: v, recording: v.trim() ? "" : d.recording } : d));
                }}
                placeholder="Paste the YouTube link (unlisted is fine)"
                aria-invalid={videoParse && !videoParse.ok ? "true" : undefined}
              />
            </label>
            {videoParse?.ok && videoParse.video.kind === "youtube" && (
              <div className="kitx-desk-preview">
                <span className="kitx-thumb-pic">
                  <img src={classPosterUrl(videoParse.video.id)} alt="The replay's own picture" width={480} height={270} />
                  <span className="kitx-thumb-play keep-dark" aria-hidden="true"></span>
                </span>
                <p className="kit-note kit-note-ok">YouTube video found. Members watch it on the class page (privacy-enhanced player).</p>
              </div>
            )}
            {videoParse?.ok && videoParse.video.kind === "file" && <p className="kit-note kit-note-ok">A video file. It plays on the class page.</p>}
            {videoParse && !videoParse.ok && <p className="kit-field-error">{videoParse.reason}</p>}
            {(recordings.length > 0 || draft.recording) && (
              <label className="kit-field kitx-desk-wide">
                <span className="kit-field-label">Or attach a site recording</span>
                <select
                  className="kit-field-input"
                  value={draft.recording}
                  onChange={(e) => {
                    const f = e.target.value;
                    setDraft((d) => (d ? { ...d, recording: f, video: f ? "" : d.video } : d));
                  }}
                >
                  <option value="">None</option>
                  {recordingsForClass(recordings, current).map((r) => (
                    <option key={r.file} value={r.file}>
                      {recordingWords(r, draft.tz)}
                      {r.tied ? " · recorded from this class" : r.during ? " · during this class" : ""}
                    </option>
                  ))}
                  {draft.recording && !recordings.some((r) => r.file === draft.recording) && <option value={draft.recording}>{draft.recording}</option>}
                </select>
              </label>
            )}
            {draft.recording && (
              <p className="kit-note kit-note-ok">A site recording. It plays on the class page; a fresh private link is made each time someone opens it.</p>
            )}
          </div>

          <div className="kitx-desk-files">
            <p className="kit-field-label">Files and links</p>
            {draft.attachments.length > 0 && (
              <ul className="kitx-class-file-list">
                {draft.attachments.map((a) => (
                  <li key={a.id}>
                    <Chip tone="grey">{a.kind === "link" ? "link" : a.fileKind === "pdf" ? "PDF" : a.fileKind}</Chip> {a.name}{" "}
                    <Button variant="quiet" sm onClick={() => setDraft((d) => (d ? { ...d, attachments: d.attachments.filter((x) => x.id !== a.id) } : d))}>
                      remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="kitx-desk-row">
              <label className="kit-btn kit-btn-second kit-btn-sm">
                {busy ? "Uploading…" : "Attach a file"}
                <input
                  type="file"
                  className="kit-sr-only"
                  accept="audio/*,video/*,application/pdf,application/zip"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadFile(f);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <div className="kitx-desk-row">
              <input className="kit-field-input" value={linkName} onChange={(e) => setLinkName(e.target.value)} placeholder="Link name" aria-label="Link name" />
              <input className="kit-field-input" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://" aria-label="Link address" />
              <Button variant="second" sm onClick={addLink} disabled={!linkUrl.trim()}>
                Add link
              </Button>
            </div>
          </div>

          <label className="kit-field kitx-desk-wide">
            <span className="kit-field-label">Notes after the class (optional)</span>
            <textarea className="kit-field-input" rows={3} value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
          </label>

          <div className="kit-btn-row kitx-actions">
            <Button sm onClick={save} disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
            {draft.id && (
              <a className="kit-btn kit-btn-second kit-btn-sm" href={`/rooms/${room}/classes/${draft.id}`} target="_blank" rel="noreferrer">
                Open the class page
              </a>
            )}
            {draft.id && (
              <Button variant="quiet" sm onClick={remove}>
                Remove class
              </Button>
            )}
          </div>
          {note && <p className={note.ok ? "kit-note kit-note-ok" : "kit-field-error"}>{note.text}</p>}

          {current && <ReplayLetter room={room} cls={current} />}
        </div>
      )}

      {classes === null ? (
        <p className="kit-note">Reading the classes…</p>
      ) : view === "calendar" ? (
        <ClassCalendar
          classes={classes}
          now={now}
          shift={monthShift}
          onShift={setMonthShift}
          roomTitle={roomTitle}
          pickedId={draft?.id}
          onPick={(c) => { setDraft(draftFrom(c)); setNote(null); }}
          onAdd={(ymd) => { setDraft({ ...blankDraft(), date: ymd }); setNote(null); }}
        />
      ) : classes.length === 0 ? (
        <p className="kit-note">No classes in {roomTitle} yet. Press New class to add the first one.</p>
      ) : (
        <ul className="kitx-desk-list" aria-label={`Classes in ${roomTitle}`}>
          {classes.map((c) => {
            const past = now >= c.startsAtMs;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  className="kitx-desk-item"
                  aria-current={draft?.id === c.id ? "true" : undefined}
                  onClick={() => { setDraft(draftFrom(c)); setNote(null); }}
                >
                  <span className="kitx-desk-item-title">{c.title}</span>
                  <span className="kit-note">{whenWords(c.startsAtMs, c.tz)}</span>
                  <span className="kitx-desk-tags">
                    <Chip tone={past ? "grey" : "lavender"}>{past ? "Past" : "Coming up"}</Chip>
                    {c.video ? <Chip tone="green">replay up</Chip> : past ? <Chip tone="rose">needs a replay</Chip> : null}
                    {c.letter?.sentAtMs ? <Chip tone="teal">letter sent</Chip> : null}
                    {materialIcons({ video: undefined, attachments: c.attachments }).map((i) => (
                      <Chip key={i.label} tone="grey">
                        {i.label}
                      </Chip>
                    ))}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {recordingsOn && classes !== null && (
        <RecordingShelf
          key={room}
          room={room}
          roomTitle={roomTitle}
          rows={recordingShelf(recordings, classes)}
          onOpen={(id) => {
            const c = classes.find((x) => x.id === id);
            if (c) { setDraft(draftFrom(c)); setNote(null); }
          }}
          onPutOn={(r) => {
            const c = r.fromClass ? classes.find((x) => x.id === r.fromClass!.id) : null;
            if (c) {
              setDraft({ ...draftFrom(c), recording: r.file, video: "" });
            } else {
              const at = Date.parse(r.recordedAt);
              const blank = blankDraft();
              setDraft({ ...blank, date: Number.isFinite(at) ? ymdIn(at, blank.tz) : "", time: Number.isFinite(at) ? hmIn(at, blank.tz) : blank.time, recording: r.file });
            }
            setNote({ ok: true, text: "The recording is picked. Press Save to put it on the class page." });
          }}
        />
      )}

    </div>
  );
}

/**
 * RECORDINGS — every finished site recording in the room (block 980,3xx).
 * Love asked where her recordings are: until now one could only be reached
 * through a class's "Or attach a site recording" picker, with no way to
 * watch it first. Here each one has Watch (a private link made for her on
 * the press, /api/admin/classes/recording; nothing reaches members) and one
 * step to put it on its class. Putting it on a class only fills the form
 * above: nothing is on the class page until she presses Save.
 */
function RecordingShelf({
  room,
  roomTitle,
  rows,
  onOpen,
  onPutOn,
}: {
  room: string;
  roomTitle: string;
  rows: ShelfRecording[];
  onOpen: (classId: string) => void;
  onPutOn: (r: ShelfRecording) => void;
}) {
  const [watching, setWatching] = useState<{ file: string; url: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState<{ file: string; text: string } | null>(null);

  async function watch(file: string) {
    if (watching?.file === file) { setWatching(null); return; }
    setBusy(file);
    setProblem(null);
    const res = await fetch(`/api/admin/classes/recording?room=${encodeURIComponent(room)}&file=${encodeURIComponent(file)}`, { cache: "no-store" }).catch(() => null);
    const d = (await res?.json().catch(() => null)) as { ok?: boolean; url?: string; reason?: string } | null;
    setBusy("");
    if (d?.ok && d.url) setWatching({ file, url: d.url });
    else setProblem({ file, text: d?.reason ?? "The recording could not be opened just now. Try again." });
  }

  return (
    <section className="kitx-desk-shelf" aria-labelledby="studio-recordings">
      <h3 className="kit-h2" id="studio-recordings">Recordings in {roomTitle}</h3>
      {rows.length === 0 ? (
        <p className="kit-note">
          No recordings in {roomTitle} yet. After you press Stop on a recording, it shows up here once it has finished saving. That can take a few minutes.
        </p>
      ) : (
        <>
          <p className="kit-note">Watch is private to you. Members only see a recording once it is on a class and you have saved that class.</p>
          <ul className="kitx-desk-recs">
            {rows.map((r) => {
              const w = shelfRowWords(r);
              const open = watching?.file === r.file;
              return (
                <li key={r.file} className="kitx-desk-rec">
                  <div className="kitx-desk-rec-words">
                    <span className="kitx-desk-rec-when">
                      <span className="kitx-desk-item-title">{recordingWords(r, DEFAULT_CLASS_TZ)}</span>
                      <Chip tone={w.state === "on" ? "green" : "rose"}>{w.chip}</Chip>
                    </span>
                    {w.classLine && <span className="kitx-desk-rec-class">{w.classLine}</span>}
                  </div>
                  <span className="kitx-desk-rec-acts">
                    <Button sm onClick={() => watch(r.file)} disabled={busy === r.file} aria-expanded={open}>
                      {open ? "Close" : busy === r.file ? "Opening…" : "Watch"}
                    </Button>
                    {w.action === "open" ? (
                      <Button sm variant="second" title={w.actionHint} onClick={() => onOpen(r.onClass!.id)}>{w.actionWords}</Button>
                    ) : (
                      <Button sm title={w.actionHint} onClick={() => onPutOn(r)}>{w.actionWords}</Button>
                    )}
                  </span>
                  {problem?.file === r.file && <p className="kit-field-error">{problem.text}</p>}
                  {open && (
                    <video className="kitx-desk-rec-video" controls playsInline preload="metadata" src={watching.url} aria-label={`Recording from ${recordingWords(r, DEFAULT_CLASS_TZ)}`} />
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

const WEEKDAYS = [
  ["Mon", "Monday"],
  ["Tue", "Tuesday"],
  ["Wed", "Wednesday"],
  ["Thu", "Thursday"],
  ["Fri", "Friday"],
  ["Sat", "Saturday"],
  ["Sun", "Sunday"],
] as const;

function timeWords(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(ms));
}

function dayWords(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Love's month calendar (round 2, pac: "maybe this could be a calendar with
 * the events on there"). A civil month in Love's zone, Monday first like the
 * booking calendar's month view; each class sits on the day it happens in
 * its own zone. A day's number is a button that starts a new class on that
 * day; each class is a button that opens it. Past classes are grey, coming
 * ones lavender, and a past class still waiting for its replay is rose.
 */
function ClassCalendar({
  classes,
  now,
  shift,
  onShift,
  roomTitle,
  pickedId,
  onPick,
  onAdd,
}: {
  classes: DeskClass[];
  now: number;
  shift: number;
  onShift: (n: number) => void;
  roomTitle: string;
  pickedId?: string;
  onPick: (c: DeskClass) => void;
  onAdd: (ymd: string) => void;
}) {
  const base = monthIn(now || 0, DEFAULT_CLASS_TZ);
  const at = stepMonth(base, shift);
  const days = classMonthGrid(at.y, at.m);
  const byDay = classesByDay(classes);
  const today = now ? ymdIn(now, DEFAULT_CLASS_TZ) : "";
  const label = monthLabel(at);
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));

  return (
    <div className="kitx-desk-cal">
      <div className="kitx-desk-cal-head">
        <button type="button" className="kitx-desk-cal-nav" aria-label="Previous month" onClick={() => onShift(shift - 1)}>
          ‹
        </button>
        <h3 className="kitx-desk-cal-month" aria-live="polite">
          {label}
        </h3>
        <button type="button" className="kitx-desk-cal-nav" aria-label="Next month" onClick={() => onShift(shift + 1)}>
          ›
        </button>
        {shift !== 0 && (
          <Button variant="quiet" sm onClick={() => onShift(0)}>
            This month
          </Button>
        )}
      </div>
      <table className="kitx-desk-cal-grid" aria-label={`Classes in ${roomTitle}, ${label}`}>
        <thead>
          <tr>
            {WEEKDAYS.map(([short, long]) => (
              <th key={short} scope="col">
                <abbr title={long}>{short}</abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0].ymd}>
              {week.map((d) => {
                const here = byDay.get(d.ymd) ?? [];
                const cls = [
                  "kitx-desk-cal-day",
                  !d.inMonth && "kitx-desk-cal-day--out",
                  d.ymd === today && "kitx-desk-cal-day--today",
                  d.ymd < today && "kitx-desk-cal-day--past",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <td key={d.ymd} className={cls}>
                    <button
                      type="button"
                      className="kitx-desk-cal-add"
                      aria-label={`Add a class on ${dayWords(d.ymd)}`}
                      title="Add a class on this day"
                      aria-current={d.ymd === today ? "date" : undefined}
                      onClick={() => onAdd(d.ymd)}
                    >
                      <span className="kitx-desk-cal-num">{d.day}</span>
                      <span className="kitx-desk-cal-plus" aria-hidden="true">
                        +
                      </span>
                    </button>
                    {here.map((c) => {
                      const past = now >= c.startsAtMs;
                      const tone = !past ? "coming" : c.video ? "replay" : "needs";
                      const state = !past ? "coming up" : c.video ? "replay up" : "needs a replay";
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className={`kitx-desk-cal-class kitx-desk-cal-class--${tone}`}
                          aria-current={pickedId === c.id ? "true" : undefined}
                          aria-label={`${c.title}, ${timeWords(c.startsAtMs, c.tz)}, ${state}. Open it.`}
                          title={`${c.title} · ${timeWords(c.startsAtMs, c.tz)} · ${state}`}
                          onClick={() => onPick(c)}
                        >
                          <span className="kitx-desk-cal-time">{timeWords(c.startsAtMs, c.tz)}</span>
                          <span className="kitx-desk-cal-title">{c.title}</span>
                        </button>
                      );
                    })}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="kitx-desk-cal-key kit-note">
        <span className="kitx-desk-cal-swatch kitx-desk-cal-class--coming" aria-hidden="true"></span> coming up
        <span className="kitx-desk-cal-swatch kitx-desk-cal-class--replay" aria-hidden="true"></span> replay up
        <span className="kitx-desk-cal-swatch kitx-desk-cal-class--needs" aria-hidden="true"></span> needs a replay
        <span className="kitx-desk-cal-hint">Press a day to add a class on it.</span>
      </p>
    </div>
  );
}

function ReplayLetter({ room, cls }: { room: string; cls: DeskClass }) {
  const [preview, setPreview] = useState<LetterPreview | null>(null);
  const [to, setTo] = useState("");
  const [tick, setTick] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const post = useCallback(
    async (action: string, extra: Record<string, unknown> = {}) => {
      const res = await fetch("/api/admin/classes/letter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room, id: cls.id, action, ...extra }),
      }).catch(() => null);
      return (await res?.json().catch(() => null)) as Record<string, unknown> | null;
    },
    [room, cls.id],
  );

  const refresh = useCallback(async () => {
    const d = await post("preview");
    if (d?.ok) setPreview(d as unknown as LetterPreview);
  }, [post]);

  if (!cls.video) {
    return (
      <div className="kitx-desk-letter">
        <h4 className="kit-field-label">Missed it? The replay letter</h4>
        <p className="kit-note">Add the replay video and save. Then you can send members a letter with the link.</p>
      </div>
    );
  }

  const sent = cls.letter?.sentAtMs;
  const blocker = preview?.blocker ?? cls.letterBlocker;
  const count = preview?.audience.count ?? 0;

  return (
    <div className="kitx-desk-letter">
      <h4 className="kit-field-label">Missed it? The replay letter</h4>
      {sent ? (
        <p className="kit-note kit-note-ok">
          Sent to {cls.letter?.sentCount ?? 0} members on {new Date(sent).toLocaleString()}.
        </p>
      ) : (
        <p className="kit-note">Nothing goes out on its own. Look at it, send yourself a test copy, then send it to the members.</p>
      )}
      {!preview ? (
        <Button variant="second" sm onClick={refresh}>
          Preview the replay letter
        </Button>
      ) : (
        <>
          <p className="kit-note">
            <b>Subject:</b> {preview.subject} {preview.edited ? "(your edited words)" : "(draft words, yours to change)"}
          </p>
          <iframe
            className="kitx-desk-letter-frame"
            title="The replay letter, as it will look"
            sandbox="allow-same-origin"
            srcDoc={preview.html}
            onLoad={(e) => {
              const f = e.currentTarget;
              const h = f.contentDocument?.documentElement.scrollHeight;
              if (h) f.height = String(h + 8);
            }}
          />
          <p className="kit-note">
            Goes to: {preview.audience.label}
            {preview.audience.available ? ` (${count} now)` : `. ${preview.audience.reason ?? ""}`}
          </p>
          <p className="kit-note">
            <a href={`/a/letters/${preview.key}/edit`} onClick={async (e) => { e.preventDefault(); const d = await post("draft"); if (d?.ok) window.location.href = `/a/letters/${preview.key}/edit`; else setMsg({ ok: false, text: String(d?.reason ?? "The Letters room isn't connected here.") }); }}>
              Change the words in Letters
            </a>
          </p>
          {!sent && (
            <>
              <div className="kitx-desk-row">
                <input className="kit-field-input" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="you@example.com" aria-label="Test copy address" />
                <Button
                  variant="second"
                  sm
                  disabled={busy || !to.includes("@")}
                  onClick={async () => {
                    setBusy(true);
                    const d = await post("test", { to });
                    setBusy(false);
                    setMsg(d?.ok ? { ok: true, text: `A test copy is on its way to ${to}.` } : { ok: false, text: String(d?.reason ?? "The test copy didn't go.") });
                    if (d?.ok) await refresh();
                  }}
                >
                  Send me a test copy
                </Button>
              </div>
              {cls.letter?.testedAtMs || (preview.letter?.testedAtMs) ? (
                <p className="kit-note kit-note-ok">Test copy sent to {preview.letter?.testedTo ?? cls.letter?.testedTo}.</p>
              ) : null}
              <label className="kitx-desk-confirm">
                <input type="checkbox" checked={tick} onChange={(e) => setTick(e.target.checked)} disabled={!!blocker || count === 0} /> I read the test copy. Send it to {count}{" "}
                {count === 1 ? "member" : "members"}.
              </label>
              <div className="kit-btn-row kitx-actions">
                <Button
                  sm
                  disabled={busy || !tick || !!blocker || count === 0}
                  onClick={async () => {
                    setBusy(true);
                    const d = await post("send", { confirm: count });
                    setBusy(false);
                    setTick(false);
                    setMsg(d?.ok ? { ok: true, text: `Queued for ${d.queued} members. It drips out under the hourly cap.` } : { ok: false, text: String(d?.reason ?? "Not sent.") });
                    await refresh();
                  }}
                >
                  Send the replay letter
                </Button>
              </div>
              {blocker && <p className="kit-note">{blocker}</p>}
            </>
          )}
        </>
      )}
      {msg && <p className={msg.ok ? "kit-note kit-note-ok" : "kit-field-error"}>{msg.text}</p>}
    </div>
  );
}

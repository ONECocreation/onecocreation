"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Field } from "@/components/kit";
import { altFromFileName, buttonLine, pictureLine, LINK_REFUSAL, admitsLinkAddress } from "@/lib/letter-model";
import { LETTER_PICTURE_MAX_BYTES, LETTER_PICTURE_MAX_WIDTH, fitWidth, letterPictureType, type LetterPicture } from "@/lib/letter-pictures";

/**
 * LOVE'S INSERT BUTTONS (2026-12-10): one small panel for the three things
 * she asked to put in a letter without typing a code.
 *   picture: upload one (shrunk to 1200px wide in the browser first) or pick
 *            one she uploaded before; "In the text" or "Banner across";
 *            the words for the picture (prefilled from the file name); an
 *            optional link.
 *   link / button: the words and the address; a plain link in the words,
 *            or the pink button. The address follows the house rule:
 *            https:// or a page on this site (/...).
 * It never writes the letter itself: it hands back either a directive line
 * (`!img:` / `!banner:` / `!pill:`) or a link's words and address, and the
 * editor puts that at the cursor.
 */

export type InsertMode = "picture" | "link" | "button";
export type InsertResult = { kind: "line"; line: string } | { kind: "link"; words: string; href: string };

export interface InsertDialogProps {
  id: string;
  mode: InsertMode;
  /** prefill (the chip's Change, or the selected words for a link) */
  initial?: { url?: string; alt?: string; link?: string; layout?: "img" | "banner"; words?: string; href?: string };
  /** a chip's Change keeps its own kind: a picture never turns into a link */
  lockKind?: boolean;
  onDone: (r: InsertResult) => void;
  onCancel: () => void;
}

/** a big photo is redrawn at 1200px wide before it is sent (a gif is kept: it may move) */
async function shrinkInBrowser(file: File): Promise<Blob> {
  if (file.type === "image/gif") return file;
  try {
    const bmp = await createImageBitmap(file);
    const { width, height } = fitWidth(bmp.width, bmp.height, LETTER_PICTURE_MAX_WIDTH);
    if (width === bmp.width) return file;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, width, height);
    const type = file.type === "image/png" ? "image/png" : file.type === "image/webp" ? "image/webp" : "image/jpeg";
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, 0.86));
    return blob ?? file;
  } catch {
    return file;
  }
}

export default function InsertDialog({ id, mode: startMode, initial, lockKind, onDone, onCancel }: InsertDialogProps) {
  const [mode, setMode] = useState<InsertMode>(startMode);
  const [url, setUrl] = useState(initial?.url ?? "");
  const [layout, setLayout] = useState<"img" | "banner">(initial?.layout ?? "img");
  const [alt, setAlt] = useState(initial?.alt ?? "");
  const altTouched = useRef(!!initial?.alt);
  const [link, setLink] = useState(initial?.link ?? "");
  const [words, setWords] = useState(initial?.words ?? "");
  const [href, setHref] = useState(initial?.href ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [shelf, setShelf] = useState<LetterPicture[] | null>(null);
  const [shelfNote, setShelfNote] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (mode !== "picture" || shelf !== null) return;
    fetch("/api/admin/letters/pictures")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok) setShelf(d.pictures ?? []);
        else {
          setShelf([]);
          setShelfNote("Your pictures could not be read just now. You can still upload one.");
        }
      })
      .catch(() => {
        setShelf([]);
        setShelfNote("Your pictures could not be read just now. You can still upload one.");
      });
  }, [mode, shelf]);

  function choose(p: { url: string; name: string }) {
    setUrl(p.url);
    if (!altTouched.current) setAlt(altFromFileName(p.name));
    setError("");
  }

  async function upload(file: File) {
    setError("");
    if (!letterPictureType(file.type)) {
      setError("Pictures only: png, jpg, webp or gif.");
      return;
    }
    setBusy(true);
    try {
      const blob = await shrinkInBrowser(file);
      if (blob.size > LETTER_PICTURE_MAX_BYTES) {
        setError("That picture is too big (over 4 MB). Try a smaller one.");
        return;
      }
      const fd = new FormData();
      fd.append("file", new File([blob], file.name, { type: blob.type || file.type }));
      const d = await fetch("/api/admin/letters/pictures", { method: "POST", body: fd }).then((r) => r.json()).catch(() => null);
      if (!d?.ok) {
        setError(d?.reason ?? "The upload did not finish. Try again.");
        return;
      }
      const pic: LetterPicture = { url: d.url, name: d.name ?? file.name, atMs: d.atMs ?? Date.now(), width: d.width, height: d.height };
      setShelf((s) => [pic, ...(s ?? []).filter((x) => x.url !== pic.url)]);
      choose(pic);
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    if (mode === "picture") {
      const r = pictureLine({ layout, url, alt, link });
      if (!r.ok) return setError(r.reason);
      return onDone({ kind: "line", line: r.line });
    }
    if (mode === "button") {
      const r = buttonLine(words, href);
      if (!r.ok) return setError(r.reason);
      return onDone({ kind: "line", line: r.line });
    }
    const h = href.trim();
    if (!admitsLinkAddress(h)) return setError(LINK_REFUSAL);
    onDone({ kind: "link", words: words.trim() || h, href: h });
  }

  const title = mode === "picture" ? "Insert picture" : mode === "button" ? "Insert button" : "Insert link";

  return (
    <div className="kitx-insert" role="group" aria-label={title} data-insert={mode}>
      <p className="kitx-insert-title"><b>{title}</b></p>

      {mode === "picture" ? (
        <>
          <div className="kitx-insert-row">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
            <Button sm onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? "Uploading..." : "Upload a picture"}</Button>
            <span className="kit-note">png, jpg, webp or gif, up to 4 MB. A big photo is made 1200px wide first.</span>
          </div>
          {shelf && shelf.length > 0 && (
            <>
              <p className="kit-note">Or pick one you uploaded before:</p>
              <ul className="kitx-insert-shelf">
                {shelf.slice(0, 12).map((p) => (
                  <li key={p.url}>
                    <button type="button" className="kitx-insert-thumb" aria-pressed={url === p.url} title={p.name} onClick={() => choose(p)}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt={p.name} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {shelfNote && <p className="kit-note">{shelfNote}</p>}

          <fieldset className="kitx-insert-layouts">
            <legend className="kit-note">Where it sits</legend>
            <label className="kitx-insert-layout" data-on={layout === "img" ? "" : undefined}>
              <input type="radio" name={`${id}-layout`} checked={layout === "img"} onChange={() => setLayout("img")} />
              <span className="kitx-insert-sketch" aria-hidden="true"><i /><b /><i /></span>
              <span><b>In the text</b><br /><small>as wide as the words</small></span>
            </label>
            <label className="kitx-insert-layout" data-on={layout === "banner" ? "" : undefined}>
              <input type="radio" name={`${id}-layout`} checked={layout === "banner"} onChange={() => setLayout("banner")} />
              <span className="kitx-insert-sketch kitx-insert-sketch--banner" aria-hidden="true"><i /><b /><i /></span>
              <span><b>Banner across</b><br /><small>edge to edge, between sections</small></span>
            </label>
          </fieldset>

          {url && (
            <div className={layout === "banner" ? "kitx-insert-preview kitx-insert-preview--banner" : "kitx-insert-preview"}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={alt} />
            </div>
          )}
          <Field id={`${id}-alt`} label="Words for the picture (read aloud when pictures are off)" value={alt}
            onChange={(e) => { altTouched.current = true; setAlt(e.target.value); }} placeholder="e.g. Love by the lake at sunrise" />
          <Field id={`${id}-plink`} label="Link when tapped (optional)" value={link} placeholder="https://... or /page"
            onChange={(e) => { setLink(e.target.value); setError(""); }} />
        </>
      ) : (
        <>
          {!lockKind && (
            <fieldset className="kitx-insert-layouts">
              <legend className="kit-note">How it looks</legend>
              <label className="kitx-insert-layout" data-on={mode === "link" ? "" : undefined}>
                <input type="radio" name={`${id}-style`} checked={mode === "link"} onChange={() => setMode("link")} />
                <span><b>Plain link</b><br /><small className="kitx-insert-linkdemo">words you can tap</small></span>
              </label>
              <label className="kitx-insert-layout" data-on={mode === "button" ? "" : undefined}>
                <input type="radio" name={`${id}-style`} checked={mode === "button"} onChange={() => setMode("button")} />
                <span><b>Pink button</b><br /><small><span className="kitx-insert-pilldemo">BUTTON</span></small></span>
              </label>
            </fieldset>
          )}
          <Field id={`${id}-words`} label={mode === "button" ? "Words on the button" : "Words to show"} value={words}
            onChange={(e) => { setWords(e.target.value); setError(""); }} placeholder={mode === "button" ? "e.g. Join the class" : "e.g. the replay"} />
          <Field id={`${id}-href`} label="Address" value={href} placeholder="https://... or /page"
            onChange={(e) => { setHref(e.target.value); setError(""); }} />
        </>
      )}

      {error && <p className="kit-note kit-note-err" role="alert">{error}</p>}
      <div className="kit-btn-row kit-bset">
        <Button sm onClick={submit} disabled={busy || (mode === "picture" && !url)}>{lockKind ? "Save" : "Insert"}</Button>
        <Button sm variant="second" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import InsertDialog from "./InsertDialog";
import { Button } from "@/components/kit";
import { cartridge } from "@/brand/cartridge";
import { directiveLabel, directivesOf, editableIndexes, isPositional, textToDoc, type Directive, type LetterDoc, type LetterModel } from "@/lib/letter-model";

/* the editor loads on this page only, in the browser only */
const TextBlock = dynamic(() => import("./TextBlock"), {
  ssr: false,
  loading: () => <p className="kit-note">Loading the editor...</p>,
});

/**
 * T-604 (letters 553a): the letter drawn as the mail draws it, in the legacy
 * order the mail uses today: header, hero, ALL the words, ALL the cards, the
 * one button, footer. It is a CSS mimic (mail.ts richShell is the truth; the
 * page offers the server's own render beside it). Only the words are
 * editable; the header, footer, picture, cards and button are fixed parts in
 * this part of the work and are labelled so.
 */
const FIXED_MIDDLE = "Picture, cards and button: changed in the next part, kept exactly as written";

export interface LetterCanvasProps {
  model: LetterModel;
  /** a seeded letter's footer also carries "View on the site" */
  seeded: boolean;
  /** a text block (segment index) was edited */
  onEdit: (segmentIndex: number, doc: LetterDoc) => void;
  /** plain reasons per segment index */
  problems: Record<number, string>;
  /** a letter of directive lines only has no words block yet */
  onAddWords: () => void;
  /** Love's insert buttons (2026-12-10): a picture or button line at a block's cursor */
  onInsertLine?: (segmentIndex: number, before: LetterDoc, line: string, after: LetterDoc) => void;
  /** a chip's Change: the new line for that segment */
  onChangeLine?: (segmentIndex: number, line: string) => void;
  /** a chip's Remove */
  onRemoveLine?: (segmentIndex: number) => void;
  /** remount key for the word blocks (bumped when the blocks around them change) */
  generation?: number;
}

/**
 * One picture or button line, shown as what it is (never as its code): the
 * picture itself, or the pink button, with plain words and Change / Remove.
 */
function DirectiveChip({ index, d, onChange, onRemove }: { index: number; d: Directive; onChange?: (line: string) => void; onRemove?: () => void }) {
  const [editing, setEditing] = useState(false);
  const picture = d.kind === "img" || d.kind === "banner";
  return (
    <div className={d.kind === "banner" ? "kitx-chipcard kitx-chipcard--banner" : "kitx-chipcard"} data-directive={d.kind}>
      {picture ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img className="kitx-chipcard-img" src={d.url} alt={d.alt ?? ""} />
      ) : (
        <div className="kitx-letter-cta"><span className="kit-btn kit-btn-main kit-btn-sm" aria-hidden="true">{d.label}</span></div>
      )}
      <div className="kitx-chipcard-bar">
        <span className="kitx-chipcard-words">
          <b>{directiveLabel(d)}</b>
          {picture && <span className="kit-note">{d.alt ? `"${d.alt}"` : "no words for the picture yet"}</span>}
          {(d.link || d.href) && <span className="kit-note">goes to {d.link ?? d.href}</span>}
        </span>
        {onChange && <button type="button" className="kit-btn kit-btn-second kit-btn-sm" onClick={() => setEditing((e) => !e)} aria-expanded={editing}>Change</button>}
        {onRemove && <button type="button" className="kit-btn kit-btn-second kit-btn-sm" onClick={onRemove}>Remove</button>}
      </div>
      {editing && onChange && (
        <InsertDialog id={`chip-${index}`} lockKind mode={picture ? "picture" : "button"}
          initial={picture ? { url: d.url, alt: d.alt, link: d.link, layout: d.kind as "img" | "banner" } : { words: d.label, href: d.href }}
          onDone={(r) => { if (r.kind === "line") onChange(r.line); setEditing(false); }} onCancel={() => setEditing(false)} />
      )}
    </div>
  );
}

export default function LetterCanvas({ model, seeded, onEdit, problems, onAddWords, onInsertLine, onChangeLine, onRemoveLine, generation = 0 }: LetterCanvasProps) {
  const { hero, cards, cta } = directivesOf(model);
  /* the word blocks: every one with words, plus the one right after a picture
     or button, so there is always a place to keep writing below it */
  const blocks = [...editableIndexes(model)];
  model.segments.forEach((seg, i) => {
    const prev = model.segments[i - 1];
    if (seg.kind === "text" && prev?.kind === "directive" && isPositional(prev.directive) && !blocks.includes(i)) blocks.push(i);
  });
  return (
    <div className="kitx-ground oc-pv-dark">
      <div className="kitx-letter">
        <div className="kitx-letter-head">
          <div>
            <p className="kicker">Fixed part: the header</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="brandmark-lockup" src={cartridge.logo.lockup} alt={cartridge.name} width={174} height={72} />
          </div>
          <b>MEMBERSHIPS</b>
        </div>
        {hero && (
          <div className="kitx-letter-fixed">
            <p className="kicker">{FIXED_MIDDLE}</p>
            {/* the Heaven and Earth script wears the same white stroke it wears on /about (.about-script, house.css) so it stands off the dark canvas */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className={hero === cartridge.hero.heavenEarth ? "about-script" : undefined} src={hero} alt="" />
          </div>
        )}
        <div className="kitx-letter-text">
          {/* the words and, exactly where they sit, the pictures and pink buttons (as chips, never as code) */}
          {model.segments.map((seg, i) => {
            if (seg.kind === "directive") {
              if (!isPositional(seg.directive)) return null;
              return (
                <DirectiveChip key={`${generation}-${i}`} index={i} d={seg.directive}
                  onChange={onChangeLine ? (line) => onChangeLine(i, line) : undefined}
                  onRemove={onRemoveLine ? () => onRemoveLine(i) : undefined} />
              );
            }
            if (!blocks.includes(i)) return null;
            return (
              <TextBlock key={`${generation}-${i}`} id={`letter-block-${i}`} doc={textToDoc(seg.lines)} problem={problems[i]} onChange={(d) => onEdit(i, d)}
                onInsertLine={onInsertLine ? (before, line, after) => onInsertLine(i, before, line, after) : undefined} />
            );
          })}
          {blocks.length === 0 && (
            <Button sm variant="second" onClick={onAddWords}>Add words</Button>
          )}
        </div>
        {cards.length > 0 && (
          <div className="kitx-letter-cards">
            <p className="kicker">{FIXED_MIDDLE}</p>
            {cards.map((c, n) => (
              <div className="kitx-letter-card" key={n}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {c.image ? <img src={c.image} alt="" /> : null}
                <div>
                  <p>{c.title}</p>
                  <p className="kit-note">{c.blurb}</p>
                  <span className="kit-btn kit-btn-main kit-btn-sm" aria-hidden="true">Open</span>
                </div>
              </div>
            ))}
          </div>
        )}
        {cta && (
          <div className="kitx-letter-fixed">
            <p className="kicker">{FIXED_MIDDLE}</p>
            <div className="kitx-letter-cta">
              <span className="kit-btn kit-btn-main kit-btn-sm" aria-hidden="true">{cta.label}</span>
            </div>
          </div>
        )}
        <div className="kitx-letter-foot">
          <p className="kicker">Fixed part: the footer</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/onecocreation-mark-email.png" alt="" />
          <p><b>One Cocreation</b> · Where Heaven and Earth Meet</p>
          <p>
            <small>OneCocreation{seeded ? " | View on the site" : ""}</small>
          </p>
          <p className="kitx-letter-unsub"><span>Unsubscribe</span></p>
        </div>
      </div>
    </div>
  );
}

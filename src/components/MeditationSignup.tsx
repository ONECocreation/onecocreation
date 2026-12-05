"use client";

import { useSyncExternalStore } from "react";
import SubscribeForm from "./SubscribeForm";
import { hasSubscribedMarker } from "@/lib/meditation-member";

/**
 * The free-meditation section's ask (lane/oc-meditation-member, block
 * 978,929). A guest gets today's email box, unchanged and server-rendered,
 * so nothing moves for a guest. A signed-in member (read on the server by
 * the page, so no jump either) gets Love's short line and the download
 * instead. A browser that joined through the form (the `oc-subscribed`
 * marker) swaps to the same line after it loads.
 *
 * Love's words — hers to change, both here:
 */
export const MEMBER_LINE = "You're on the list 💞";
export const MEMBER_DOWNLOAD = "Download the meditation";
/** The public download door (src/app/meditation/download/route.ts): no sign-in needed. */
export const MEDITATION_DOWNLOAD_PATH = "/meditation/download";

export function MemberMeditationLine() {
  return (
    <div
      className="oc-meditation-member"
      style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "center" }}
    >
      <p style={{ color: "var(--rose)", fontWeight: 600, margin: 0 }}>{MEMBER_LINE}</p>
      <a className="btn btn-rose" href={MEDITATION_DOWNLOAD_PATH} download>
        {MEMBER_DOWNLOAD}
      </a>
    </div>
  );
}

/* the marker as an external store: the server (and hydration) reads "not
   marked", so a guest's first paint is today's box; the browser then reads
   localStorage. Read once per render, not watched: a join in THIS form keeps
   its own "Sent, with love" note until the next page. */
const noWatch = () => () => {};
const readMarker = () => hasSubscribedMarker();
const serverMarker = () => false;

export default function MeditationSignup({ member = false }: { member?: boolean }) {
  const marked = useSyncExternalStore(noWatch, readMarker, serverMarker);
  if (member || marked) return <MemberMeditationLine />;
  return <SubscribeForm source="meditation" />;
}

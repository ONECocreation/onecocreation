"use client";

import { useSyncExternalStore } from "react";

/**
 * A class's date and time in the VIEWER's own zone. The server paints it in
 * Love's zone (named, so it is never a silent wrong time); the browser's
 * first client render swaps in the viewer's zone. useSyncExternalStore's
 * server snapshot keeps hydration honest: no effect, no mismatch.
 */

const noop = () => () => {};
const viewerZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

export function classWhenWords(ms: number, tz: string, style: "long" | "short" = "long"): string {
  const d = new Date(ms);
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: style === "long" ? "long" : "short",
    month: style === "long" ? "long" : "short",
    day: "numeric",
    ...(style === "long" ? { year: "numeric" as const } : {}),
  }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(d);
  return `${day} · ${time}`;
}

export default function ClassWhen({ ms, tz, style = "long", className }: { ms: number; tz: string; style?: "long" | "short"; className?: string }) {
  const zone = useSyncExternalStore(noop, viewerZone, () => null);
  let words: string;
  try {
    words = classWhenWords(ms, zone ?? tz, style);
  } catch {
    words = classWhenWords(ms, tz, style);
  }
  return (
    <time className={className} dateTime={new Date(ms).toISOString()}>
      {words}
    </time>
  );
}

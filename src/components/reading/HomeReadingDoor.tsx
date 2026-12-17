"use client";

import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";
import useMemberSession, { useSessionStatus } from "@/hooks/useMemberSession";
import { openHomeReadingSheet, sheetIsMounted, shouldOpenHomeSheet } from "@/components/reading/SignMeUpSheet";

/**
 * lane/oc-reading-popup-home (block 978,214). Love: "when I go to the home
 * screen and I'm not logged in yet ... clicking on the weekly reading button
 * / Have a pop up". The two home buttons stay real links to /reading. A
 * signed-out click opens the sign-in box over the home page instead; signed
 * in, unknown, no JavaScript, or no box mounted, the link just goes.
 */
export function useHomeReadingDoorClick() {
  const { member, checked } = useMemberSession();
  const { status } = useSessionStatus();
  return (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (!shouldOpenHomeSheet({ checked, member, status, mounted: sheetIsMounted() })) return;
    e.preventDefault();
    openHomeReadingSheet();
  };
}

/** The hero's "Join the Weekly Reading" door. */
export default function HomeReadingDoor({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const onClick = useHomeReadingDoorClick();
  return (
    <Link className={className} href={href} onClick={onClick}>
      {children}
    </Link>
  );
}

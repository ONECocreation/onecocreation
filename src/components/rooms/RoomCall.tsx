"use client";

import JitsiRoom from "@/components/booking/JitsiRoom";
import CallToolbarToggle, { useToolbarPref } from "./CallToolbarToggle";

/**
 * A room's live call outside the room page (Heart Field phase 1, item 8:
 * the /live page, both its hand-built and its designer branch). The SAME
 * member/host views and the same show/hide switch the room stage uses —
 * /live used to mount the bare embed (full toolbar, cameras on) for anyone.
 * The server decides `room` (the secret call name) and hands it over only
 * to a signed-in visitor the room admits.
 */
export default function RoomCall({
  domain,
  room,
  displayName,
  callView,
  allowShare,
  frameClass = "kit-call-frame kit-call-tall kit-call-room",
}: {
  domain: string;
  room: string;
  displayName?: string;
  callView: "member" | "host";
  allowShare: boolean;
  frameClass?: string;
}) {
  const [toolbarShown, setToolbarShown] = useToolbarPref();
  return (
    <>
      <div className={frameClass}>
        <JitsiRoom
          domain={domain}
          room={room}
          displayName={displayName}
          height="100%"
          callView={callView}
          allowShare={allowShare}
          toolbarAlwaysVisible={toolbarShown}
        />
      </div>
      <CallToolbarToggle shown={toolbarShown} onChange={setToolbarShown} />
    </>
  );
}

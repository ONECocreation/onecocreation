"use client";

/**
 * THE ROOM CALL, AFTER A HANG-UP ON THE ROOM PAGE (block 979,634, lane
 * oc-call-pip). The call lives in the layout-owned dock now; the stage
 * seat (RoomVideoSlot) holds this note once the member (or Love) hung up
 * while the room page is open, so the seat never boots the call again on
 * its own. Joining again is their own tap: a fresh call, the same room.
 */
export default function CallLeftNote({ roomTitle, onJoinAgain }: { roomTitle: string; onJoinAgain: () => void }) {
  return (
    <div className="cl-video-stage" role="status">
      <div>
        <p className="kit-text-quiet">You&rsquo;ve left the call in {roomTitle}.</p>
        <button type="button" className="btn btn-sm" onClick={onJoinAgain}>
          Join the call again
        </button>
      </div>
    </div>
  );
}

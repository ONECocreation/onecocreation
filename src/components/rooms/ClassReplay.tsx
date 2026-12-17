/* eslint-disable @next/next/no-img-element -- Love's cover is an existing
   house asset; plain img, the replays page's own idiom. */
import { classEmbedUrl, type ClassVideo } from "@/lib/class-archive-model";

const LOVE_COVER = "/images/reading-love-cover.jpg";

/**
 * The replay player, one place for both shapes: a YouTube video plays from
 * the privacy-enhanced youtube-nocookie host (the /replays idiom, the same
 * .kit-stage-media frame); a plain video file plays in a <video>. No video
 * yet = Love's cover with the quiet words. Only ever rendered behind the
 * room's own door (the caller checks it first).
 */
export default function ClassReplay({ video, title }: { video?: ClassVideo; title: string }) {
  if (video?.kind === "youtube") {
    return (
      <div className="kit-stage-media">
        <iframe
          className="kit-stage-viewer-frame"
          loading="lazy"
          src={classEmbedUrl(video.id)}
          title={`Replay: ${title}`}
          frameBorder="0"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      </div>
    );
  }
  if (video?.kind === "file" && !video.url) {
    /* a site recording whose signed link could not be made just now
       (round 3: the recordings flag is off on this deploy) */
    return (
      <>
        <div className="kit-stage-media">
          <img src={LOVE_COVER} alt="Love, with her open book" />
        </div>
        <p className="kit-note">The replay is resting for now. Please come back soon.</p>
      </>
    );
  }
  if (video?.kind === "file") {
    return (
      <div className="kit-stage-media">
        <video className="kit-stage-viewer-frame" controls playsInline preload="metadata" src={video.url} aria-label={`Replay: ${title}`} />
      </div>
    );
  }
  return (
    <div className="kit-stage-media">
      <img src={LOVE_COVER} alt="Love, with her open book" />
    </div>
  );
}

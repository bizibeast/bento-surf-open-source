import { ArrowUpRight, AudioLines, Play, Sparkles } from "lucide-react";
import type { StudioTool } from "@/lib/creative-studio-ui";

/** Illustrations of the editable tools, never fabricated account activity. */
export function StudioArtwork({ tool }: { tool: StudioTool }) {
  return (
    <div className={`studio-art studio-art-${tool}`} aria-hidden="true">
      {tool === "carousel" ? (
        <>
          <div className="studio-paper studio-paper-back">
            <span>03 / THE TAKEAWAY</span>
            <b>
              Make it
              <br />
              memorable.
            </b>
            <i>One idea at a time.</i>
          </div>
          <div className="studio-paper studio-paper-middle">
            <span>02 / THE STORY</span>
            <b>
              A fresh
              <br />
              perspective.
            </b>
            <div className="studio-paper-orbit" />
          </div>
          <div className="studio-paper studio-paper-front">
            <span>THE CREATOR’S NOTEBOOK</span>
            <b>
              Good ideas
              <br />
              deserve
              <br />
              <em>great stories.</em>
            </b>
            <div>
              <span>01 / 05</span>
              <ArrowUpRight size={20} />
            </div>
          </div>
          <span className="studio-art-sticker">
            <Sparkles size={13} /> Make it yours
          </span>
        </>
      ) : tool === "thumbnail" ? (
        <>
          <div className="studio-thumbnail-art">
            <span>A FRESH PERSPECTIVE</span>
            <b>
              Small changes.
              <br />
              <em>Big difference.</em>
            </b>
            <span className="studio-art-play">
              <Play size={18} fill="currentColor" />
            </span>
            <div className="studio-thumbnail-orb" />
          </div>
          <span className="studio-art-label">YOUR NEXT COVER ↗</span>
        </>
      ) : (
        <>
          <div className="studio-video-art">
            <div className="studio-video-frame">
              <Play fill="currentColor" size={22} />
              <span>Your story, in motion.</span>
            </div>
            <div className="studio-mini-timeline">
              <span>00:00</span>
              <span>00:15</span>
              <span>00:30</span>
              <div className="studio-mini-clips">
                <i />
                <i />
                <i />
              </div>
              <div className="studio-mini-audio">
                <AudioLines />
                <AudioLines />
                <AudioLines />
                <AudioLines />
                <AudioLines />
              </div>
              <div className="studio-playhead" />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

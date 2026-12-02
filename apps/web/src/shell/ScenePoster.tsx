import type { RouteDef } from "../router";
import { mediaUrl } from "../scene/media";

/** The pages that have a poster still: [media folder, file]. The others show their scene colour. */
const POSTERS: Record<string, [string, string]> = {
  "/app": ["control-room", "grid-poster.webp"],
  "/about": ["about", "hero-poster.webp"],
  "/agents": ["agents", "poster.webp"],
  "/agents/:id": ["agents", "poster.webp"],
  "/approvals": ["approvals", "poster.webp"],
  "/compliance": ["compliance", "poster.webp"],
  "/institutions": ["institutions", "poster-1.webp"],
  "/legal": ["legal", "poster.webp"],
  "/regulation": ["regulation", "poster.webp"],
};

/**
 * What shows while a page is still loading (a deep link, or a chunk that was not prefetched yet): the page's poster, or its
 * scene colour. Never a blank screen.
 */
export function ScenePoster({ def }: { def: RouteDef }) {
  const poster = POSTERS[def.path];
  return (
    <div className="tp-scene-wait" data-tone={def.scene ?? "none"} aria-hidden="true">
      {poster ? <img src={mediaUrl(poster[0], poster[1])} alt="" decoding="async" /> : null}
    </div>
  );
}

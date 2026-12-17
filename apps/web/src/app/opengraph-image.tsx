import { ImageResponse } from "next/og";
import { SITE_CARD } from "@/lib/meta";
import { CARD, DISPLAY, RING, SHARE_SIZE, ShareFrame, shareFonts } from "@/lib/share";

/**
 * The site's share card (#83), as a link to any page without a card of its own unfurls: the slogan with its emphasised
 * half in the heat, the lede with the creator's cut in words (the Fees page is the one place a fee figure is shown,
 * owner 2026-10-30), and the ring. A coin's page draws its own.
 */
export const alt = SITE_CARD.alt;
export const size = SHARE_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return new ImageResponse(
    (
      <ShareFrame>
        <img src={RING} width={560} height={560} alt="" style={{ position: "absolute", right: -150, top: 36 }} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", width: 780 }}>
          {/* The slogan on three lines, its emphasised half in the heat, as the hero sets it (owner, 2026-10-09). */}
          <div style={{ display: "flex", flexDirection: "column", fontFamily: DISPLAY, fontWeight: 700, fontSize: 90, lineHeight: 0.98, letterSpacing: -2.7 }}>
            <span>No one picks</span>
            <span>your pair.</span>
            <span style={{ backgroundImage: `linear-gradient(90deg, ${CARD.heatLow}, ${CARD.heatHigh})`, backgroundClip: "text", color: "transparent" }}>You do.</span>
          </div>
          <div style={{ display: "flex", marginTop: 28, fontSize: 28, lineHeight: 1.35, color: CARD.ink2 }}>
            Launch a coin on Solana priced in SOL, a stablecoin, a tokenized stock or any other listed asset. Creators earn half of what the platform collects on their coin.
          </div>
        </div>
      </ShareFrame>
    ),
    { ...size, fonts: shareFonts(), headers: { "cache-control": "public, max-age=3600" } },
  );
}

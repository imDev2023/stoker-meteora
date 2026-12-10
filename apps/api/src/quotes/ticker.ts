/** How a Quote Asset is named where it has no symbol: the two ends of its mint. */
export const quoteTicker = (r: { symbol: string | null; mint: string }) => r.symbol ?? `${r.mint.slice(0, 4)}...${r.mint.slice(-4)}`;

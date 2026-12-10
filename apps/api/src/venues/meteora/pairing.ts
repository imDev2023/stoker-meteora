// Whether the Dynamic Bonding Curve takes a mint as a Quote Asset (stoker-meteora #11, ADR 0031): an SPL Token mint
// always, a Token-2022 mint when its extensions need nobody's leave or Meteora has badged it. The rule itself is
// `quoteMintStanding` in `@launchpad/chain/meteora`; this file reads the chain for it and writes the Creator's words.
import type { Connection, PublicKey } from "@solana/web3.js";
import { isTokenBadge, meteoraPdas, quoteMintStanding } from "@launchpad/chain/meteora";
import { loadAccounts } from "./chain";

/** How a mint can be paired here: whether its config and its launches name Meteora's token badge, and why no coin can be paired with it at all. */
export type QuotePairing = {
  /** The mint is paired by Meteora's token badge, which `create_config2` and a launch then name. */
  quoteBadged: boolean;
  /** Why no coin can be paired with it, in words for the Creator; null when one can. */
  blocked: string | null;
};

const FREE: QuotePairing = { quoteBadged: false, blocked: null };

/**
 * How each mint stands as a Quote Asset right now, by mint. A badge can be closed and a mint can gain a fee, so a
 * launch asks again rather than trust what a refresh stored.
 *
 * A mint that charges a fee on transfers, or whose issuer still can, is not paired even with a badge: DBC takes it only
 * on a config whose graduated pool is Compounding, which a standard coin's config is not (the same rule that shapes a
 * taxed coin's config). The slice that brings those configs can open it.
 */
export async function quotePairings(connection: Connection, assets: { mint: PublicKey; ticker: string }[]): Promise<Map<string, QuotePairing>> {
  const [accounts, { epoch }] = await Promise.all([loadAccounts(connection, assets.map((a) => a.mint)), connection.getEpochInfo("confirmed")]);
  const out = new Map<string, QuotePairing>();
  const badgeNeeded: { mint: PublicKey; ticker: string; transferFee: boolean }[] = [];
  assets.forEach(({ mint, ticker }, i) => {
    const account = accounts[i];
    const standing = account ? quoteMintStanding(mint, account, epoch) : ({ pairs: "never" } as const);
    if (standing.pairs === "free") out.set(mint.toBase58(), FREE);
    else if (standing.pairs === "never") out.set(mint.toBase58(), { quoteBadged: false, blocked: `${ticker} can't be paired with a coin: its mint is not one Meteora's curve takes.` });
    else badgeNeeded.push({ mint, ticker, transferFee: standing.transferFee });
  });
  const badges = await loadAccounts(connection, badgeNeeded.map((b) => meteoraPdas.dbc.tokenBadge(b.mint)));
  badgeNeeded.forEach(({ mint, ticker, transferFee }, i) => {
    const blocked = !isTokenBadge(badges[i] ?? null, mint)
      ? `${ticker} is a Token-2022 asset whose features Meteora has to approve before a coin can be paired with it, and it hasn't yet.`
      : transferFee
        ? `${ticker} charges a fee on transfers, or its issuer still can, and coins can't be paired with such an asset yet.`
        : null;
    out.set(mint.toBase58(), { quoteBadged: true, blocked });
  });
  return out;
}

/** One mint's pairing. */
export async function quotePairing(connection: Connection, mint: PublicKey, ticker: string): Promise<QuotePairing> {
  return (await quotePairings(connection, [{ mint, ticker }])).get(mint.toBase58())!;
}

// The platform's own LaunchLab account, the PlatformConfig: the fees it sets on every curve, the transaction that
// changes them, and the check that the deployment names the right one.
import { PublicKey, Transaction, type Connection } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import BN from "bn.js";
import { cpmmCoder, launchlabCoder, launchlabPdas, listGlobalConfigs, updatePlatformConfigIx, WSOL_MINT, type PlatformConfigInfo } from "@launchpad/chain";
import { quoteAssets } from "@launchpad/db";
import type { Config } from "../../env";
import type { PlatformFees, VenueContext } from "../venue";
import { rateOf, toBps } from "./rates";

/** The PlatformConfig's address derives from its admin, so a deployment that names the two apart is refused at once. */
export function checkConfig(cfg: Config) {
  if (!launchlabPdas(cfg.launchlab).platformConfig(cfg.platformAdmin).equals(cfg.platformConfig))
    throw new Error("PLATFORM_ADMIN is not the admin PLATFORM_CONFIG was created by: the PlatformConfig address derives from its admin");
}

/** LaunchLab for the curve and Raydium's CPMM for the pool, as the deployment names them for its cluster. */
export const programs = (cfg: Config) => ({ curve: cfg.launchlab, pool: cfg.cpmm });

type PlatformConfigData = {
  platform_fee_wallet: PublicKey; platform_nft_wallet: PublicKey; platform_scale: BN; creator_scale: BN; burn_scale: BN; fee_rate: BN;
  name: number[]; web: number[]; img: number[]; cpswap_config: PublicKey; transfer_fee_extension_auth: PublicKey; creator_fee_rate: BN;
  platform_vesting_scale: BN; platform_vesting_wallet: PublicKey;
};

/** The PlatformConfig as it is, and its admin (the address it is derived from, found among its own fields). */
async function currentPlatformInfo(connection: Connection, cfg: Config) {
  const account = await connection.getAccountInfo(cfg.platformConfig, "confirmed");
  if (!account) throw new Error("PlatformConfig not found");
  const p = launchlabCoder.accounts.decode("PlatformConfig", account.data) as PlatformConfigData;
  const text = (bytes: number[]) => Buffer.from(bytes).toString("utf8").replace(/\0+$/, "");
  const info: PlatformConfigInfo = {
    feeWallet: p.platform_fee_wallet,
    nftWallet: p.platform_nft_wallet,
    migrateNftInfo: { platformScale: p.platform_scale, creatorScale: p.creator_scale, burnScale: p.burn_scale },
    feeRate: p.fee_rate,
    name: text(p.name),
    web: text(p.web),
    img: text(p.img),
    transferFeeExtensionAuth: p.transfer_fee_extension_auth,
    creatorFeeRate: p.creator_fee_rate,
    platformVestingScale: p.platform_vesting_scale,
    vestingWallet: p.platform_vesting_wallet,
  };
  return { admin: cfg.platformAdmin, info, cpswapConfig: p.cpswap_config };
}

/**
 * The fees as the chain has them now: the curve's Platform Fee and Creator Fee from the PlatformConfig, the creator fee
 * of the CPMM config its graduated pools use, which the platform collects after Graduation, and Raydium's own fee on
 * either venue, which a trader pays on top. SOL's GlobalConfig stands for every Quote Asset's: the registry has its
 * address, or the chain is listed for it on a stack whose registry has not run yet.
 */
export async function platformFees({ db, cfg, connection }: VenueContext): Promise<PlatformFees> {
  const { info, cpswapConfig } = await currentPlatformInfo(connection, cfg);
  const [sol] = await db.select({ globalConfig: quoteAssets.globalConfig }).from(quoteAssets).where(eq(quoteAssets.mint, WSOL_MINT.toBase58())).limit(1);
  const solConfig = sol?.globalConfig ? new PublicKey(sol.globalConfig) : (await listGlobalConfigs(connection, cfg.launchlab)).find((g) => g.quoteMint.equals(WSOL_MINT))?.address;
  if (!solConfig) throw new Error("no LaunchLab GlobalConfig quotes SOL on this chain");
  const [cpmm, global] = await connection.getMultipleAccountsInfo([cpswapConfig, solConfig], "confirmed");
  if (!cpmm) throw new Error(`the PlatformConfig's CPMM config ${cpswapConfig.toBase58()} was not found`);
  if (!global) throw new Error(`SOL's GlobalConfig ${solConfig.toBase58()} was not found`);
  const { creator_fee_rate, trade_fee_rate, creator_fee_share_rate, protocol_fee_rate, fund_fee_rate } = cpmmCoder.accounts.decode("AmmConfig", cpmm.data) as {
    creator_fee_rate: BN; trade_fee_rate: BN; creator_fee_share_rate: BN; protocol_fee_rate: BN; fund_fee_rate: BN;
  };
  const g = launchlabCoder.accounts.decode("GlobalConfig", global.data) as { trade_fee_rate: BN };
  return {
    platformFeeBps: toBps(info.feeRate), creatorFeeBps: toBps(info.creatorFeeRate), poolCreatorFeeBps: toBps(creator_fee_rate),
    poolCreatorFeeShareBps: toBps(creator_fee_share_rate), raydiumCurveFeeBps: toBps(g.trade_fee_rate), raydiumPoolFeeBps: toBps(trade_fee_rate),
    raydiumPoolLpShareBps: 10_000 - toBps(protocol_fee_rate) - toBps(fund_fee_rate),
    // Raydium's fee is its own rate beside the platform's, and it takes nothing of a Graduation's liquidity or raise.
    venueFeeShareBps: null, graduationLiquidityFeeBps: 0, graduationSurplusShareBps: 0, taxedRaiseShare: false,
    // The share fee a referred trade pays on top, our own rate (`REFERRAL_SHARE_BPS`), capped per Quote Asset by its GlobalConfig.
    referralBps: cfg.referralShareBps, referralPaidBy: "trader",
  };
}

/**
 * The `update_platform_config` transaction that sets the Platform Fee and the Creator Fee, for the cold admin key to
 * sign (ADR 0004). Rates are in basis points; LaunchLab stores them in its 1e6 denominator.
 */
export async function prepareFeeChange({ cfg, connection }: VenueContext, fees: { platformFeeBps: number; creatorFeeBps: number }) {
  const { admin, info, cpswapConfig } = await currentPlatformInfo(connection, cfg);
  const toRate = (basisPoints: number) => new BN(rateOf(basisPoints));
  const next: PlatformConfigInfo = { ...info, feeRate: toRate(fees.platformFeeBps), creatorFeeRate: toRate(fees.creatorFeeBps) };
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  // `AllInfo` checks the platform's CPMM config against the account passed alongside, so the current one goes with it.
  const tx = new Transaction({ feePayer: admin, blockhash, lastValidBlockHeight }).add(updatePlatformConfigIx(cfg.launchlab, admin, { AllInfo: [next] }, [cpswapConfig]));
  return { transaction: Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64"), lastValidBlockHeight };
}

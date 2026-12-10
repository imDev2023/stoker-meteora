/**
 * The Graduation Targets devnet's DBC was asked about for every launch option (`simulate-configs.ts`): the spike's
 * 0.2 SOL, mainnet's 85 SOL, and 15,000 units of a 6-decimal Quote Asset, as a dollar stablecoin's target would be.
 */
export const SIMULATED_TARGETS = [200_000_000n, 85_000_000_000n, 15_000_000_000n] as const;

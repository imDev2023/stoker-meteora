# One hot operations wallet, one cold admin key

Our LaunchLab PlatformConfig's address is derived from its admin key (seeds `["platform_config", platform_admin]`) and LaunchLab has no instruction to change the admin, so that key is our platform's permanent identity.
We keep that admin key offline (hardware wallet or Squads multisig) and use it only to change PlatformConfig settings.
Every day-to-day role (platform fee wallet, Fee Key NFT wallet, `platform_cp_creator`, Reward Tax withdraw authority, Reward Round payer, Burn and Flywheel buyer) shares one hot operations wallet, as StonkFun does, because the owner chose operational simplicity over splitting roles across a signing service.

Note (2026-12-10): how the cold keys are kept was decided afterwards.
The owner chose offline file keypairs on 2026-10-06, a software key and not a hardware wallet, for the admin and for the Treasury (`docs/runbooks/mainnet.md`, section 1; `docs/agents/settled.md`, "The platform's keys"); a hardware wallet or a multisig stays possible and is not what is used.
The decision here, one cold admin key and one hot operations wallet, is unchanged.
The EVM chains' Admin is a hardware wallet by its own decision (ADR 0030).
Note (2026-12-18, issue #19 of `imDev2023/stoker-meteora`): on Meteora (ADR 0031) the platform has no account of its own at the venue, so there is no Solana admin key to keep cold.
The one hot operations wallet stands, and is the fee claimer and the leftover receiver of every launch config, the keeper of every Graduation, the holder of every locked position, the withdrawer of the Reward Tax and the owner of the Platform Lookup Table.
No key can change a config or a coin's tax once it is made; a fee changes by releasing the API with new figures, for the coins launched after it.
So the recovery under Consequences, re-pointing the operations wallet's roles with the admin key after a leak, is gone: a config's fee claimer is that wallet for good.
After a change of the key new launches get new configs, and the Fee Collector refuses to claim from a curve whose config names another wallet (`apps/api/src/venues/meteora/fees.ts`), so coins on the old configs still need the old key and no code handles that (`docs/runbooks/mainnet.md`, section 1).

## Considered Options

- Separate hot keys per role behind a policy-limited signing service (for example Turnkey) with automatic sweeps to a multisig treasury: rejected for v1 as extra build and operations work.
- One hot wallet including the admin: rejected because a leak would permanently hand over our fee settings, and the only fix would be a new PlatformConfig that orphans every existing Launch.

## Consequences

- A leaked operations key exposes whatever revenue sits in that wallet until it is moved, plus the Reward Tax withdraw authority on every Reward Launch; the fee, NFT and tax-authority roles can all be re-pointed with the admin key, so recovery is possible.
- Revenue should be swept out of the operations wallet regularly so its balance stays small.

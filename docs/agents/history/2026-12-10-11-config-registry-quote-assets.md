# 2026-12-10: #11, the config registry and the Quote Registry on Meteora

On a deployment whose new launches go to Meteora, a coin pairs with SOL or with any mint the price source's own list offers and prices, on a launch config made the first time its key is asked for.
The Dynamic Bonding Curve's rule decides which mints: an SPL Token mint always, a Token-2022 mint when its extensions need nobody's leave or Meteora's token badge for it exists.
Each asset has one offered Graduation Target, which moves only when the target at the latest price has left a 5% band; the next launch then makes a new config, and the old one's coins are untouched.
A buy paid with SOL works on a Meteora coin's curve and in its pool, through a new SOL route source, `meteora-damm-v2`.
The operator lists the configs at `GET /v1/operator/configs`, and each config's cost is a `launch_config` entry on the Ledger.
A Quote Registry refresh that gets no SOL price changes nothing and fails with the job's alert, and a stored price older than `QUOTE_PRICE_MAX_AGE_SECONDS` stops new launches against its asset.
Migration `0042`.
The records are `docs/features/config-registry.md` and `docs/features/quote-assets.md`; the agent's calls are in them and on the ticket.

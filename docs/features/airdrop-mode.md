# Airdrop Mode (parked)

- In one line: Airdrop Mode, a launch that gives part of its supply to its Quote Asset's top holders, is parked and not built; the Airdrop of a First Buy to a list of wallets is built and switched off.
- Venue: Not built on any venue; the wallet-list Airdrop is paid from a LaunchLab First Buy

Two things carry the word, and only one of them exists.
Airdrop Mode, stoker#49, is a launch that sends up to half of its supply to the top holders of its Quote Asset with no purchase needed: it is not built, and it is parked.
The Airdrop of `CONTEXT.md` is built: part of a Creator's First Buy given to a list of wallets right after launch, and it is switched off for every wallet until the operator allows one.

## What it does

What is switched off or missing:

- Airdrop Mode itself: nothing of it is in the code.
  No launch sets supply aside for an airdrop, nothing snapshots a Quote Asset's holders, and no endpoint, table or page names it.
- The wallet-list Airdrop, for everyone by default: the list of Creator wallets allowed one starts empty.
  The launch form shows no airdrop option to a wallet that is not on it, and prepare refuses an airdrop from one with 403 ("Airdrops at launch aren't open to this wallet. Launch without one.").
- There is no Airdrop on an EVM chain's launch form.
- The operator view on the site has no control for the list; it is changed through the API alone.

What exists, for a wallet the operator has allowed:

- The launch form takes a list of wallets and the coins each gets, one per line, up to 200 wallets.
- The airdrop is paid from the First Buy's coins, out of the Creator's own wallet: it needs a First Buy, may not include the Creator's wallet, pays only wallets (never a program's account), and gives away no more coins than the First Buy gets.
- The launch summary says how many wallets, how many coins, how many transactions it takes, and what it costs the Creator in SOL: the rent of each wallet's new coin account and the network fees.
- Once the coin has launched, `POST /v1/launches/:mint/airdrop/prepare` builds the transactions that pay every unpaid wallet, each paying whole wallets, for the Creator's wallet to sign.
- A wallet is paid by at most one transaction, however often the Creator asks again: a new transaction for a wallet is handed out only once every earlier one can no longer land, and until then the request is refused with 409 and the seconds to wait.
- It is refused with 409 before the coin has launched, once every wallet is paid, and when the Creator's wallet no longer holds enough of the coin.
- The Indexer marks a payment as paid when it sees a checked transfer of exactly the wallet's amount from the Creator's coin account to that wallet's.
- `GET /v1/launches/:mint/airdrop` is public: every wallet, its amount, and whether it is unpaid, sending or paid with its transaction.
- The coin's page shows the Airdrop card: the Creator sends it from there, and a finished airdrop joins the page's other cards.
- A draft prepared while its Creator was allowed can still be retried after the wallet is taken off the list.

## The rule it follows

- stoker#31 (2026-09-28): the launch modes, First Buy and Airdrop.
- The owner, 2026-10-02 (stoker#46): the airdrop is taken off the form for everyone and comes back later for projects the owner names; built as the operator's list.
- stoker#49, "Later: Airdrop Mode, up to 50% of supply to the paired asset's top holders": open, blocked by the owner's go-ahead, and by its own words in need of a decision on who may use it and how holders are snapshotted.
- The owner, 2026-11-09 (recorded on stoker#187): Airdrop Mode stays parked while tokenized-stock holders on Solana are few.
- `docs/runbooks/mainnet.md`, section 10: the Platform Token launches with no First Buy and no Airdrop.

## Settings

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| Whether Airdrop Mode is offered | Nowhere: it is not built | Off | The owner's go-ahead on stoker#49, then a build |
| The Creator wallets allowed an Airdrop at launch | The `platform_settings` row `airdrop_creators`, a JSON list (`AIRDROP_CREATORS_SETTING` in `apps/api/src/airdropAccess.ts`) | Empty on a new database, so nobody | The operator, through `POST` and `DELETE /v1/operator/airdrop-creators` |
| Wallets one airdrop may pay | `AIRDROP_MAX_RECIPIENTS` in `packages/contract/src/launchModes.ts` | 200 | A deploy |
| The network fee counted per transaction in the cost | `LAMPORTS_PER_SIGNATURE` in `apps/api/src/launch.ts` | 5,000 lamports | A deploy |
| The block time behind "try again in about N seconds" | `SECONDS_PER_BLOCK` in `apps/api/src/routes/launchModes.ts` | 0.4 seconds | A deploy |
| One coin's airdrop list | `airdrop_recipients`, written with the launch draft | Per coin | Nobody, once prepared |

## Where the code lives

The gate is `apps/api/src/airdropAccess.ts`: `mayAirdrop`, `airdropCreators`, `allowAirdropCreator` and `disallowAirdropCreator`.
Paying safely is `apps/api/src/airdrop.ts`: `indexAirdropPayments`, `claimForSending`, `paymentStatus`, `needsScan` and `airdropSource`.

- `packages/chain/src/airdrop.ts`: `planAirdrop` and `prepareAirdrop` split the list into transactions, and `decodeTokenTransfers` is how the Indexer sees a payment.
- `apps/api/src/index.ts`: prepare's 403 for a wallet that is not allowed.
- `apps/api/src/launch.ts`: `resolveLaunchModes` checks the list and prices it; `saveDraft` writes it.
- `apps/api/src/routes/launchModes.ts`: `GET /v1/launches/:mint/airdrop`, `POST /v1/launches/:mint/airdrop/prepare`, `GET /v1/creators/:wallet/launch-permissions`, and the operator's three `airdrop-creators` routes.
- `apps/api/src/indexer.ts`: every indexed transaction is searched for airdrop payments.
- `packages/contract/src/launchModes.ts`: `AirdropRecipients`, the `airdrop` form field, `AirdropStatus`, `PreparedAirdrop`, `LaunchPermissions`, `AllowAirdropCreator` and `AirdropCreators`.
- `packages/db/src/schema.ts`: `airdrop_recipients`, `launch_drafts.airdrop_scanned_until` and `platform_settings`; migrations `packages/db/migrations/0006_launch_modes.sql` and `packages/db/migrations/0010_platform_settings.sql`.
- `apps/web/src/components/LaunchOptions.tsx`: asks the launch permissions and shows the option only when they allow it.
- `apps/web/src/lib/airdrop.ts`: `parseAirdropList`, the list as a Creator pastes it.
- `apps/web/src/components/AirdropCard.tsx`: the coin page's card and the sending.
- `apps/web/src/app/(terminal)/api/reference.tsx`: the endpoints in the public reference.

## What guards it

- `tests/backend/src/launchModes.test.ts`:
  - "is nobody until the operator allows the Creator's wallet, and nobody again once it is removed": the permissions read, prepare's 403 with its words, a launch without an airdrop still prepared, and a draft's retry still built after the removal;
  - "only the operator changes the list, and only with real wallets";
  - "pays every listed wallet exactly its amount, over as many transactions as it takes": 25 wallets, each transaction within a packet, the Creator's SOL spent equal to the cost the summary named, and every payment indexed;
  - "never pays a wallet twice, however often the Creator asks again";
  - "waits for its coin to launch";
  - "refuses lists it could not pay": no First Buy, more coins than it gets, a wallet twice, the Creator's own wallet, a program's account, no wallets, 201 wallets, a zero amount, text that is no JSON.
- `tests/ui/src/launchModes.spec.ts`: the form offers an airdrop only to a wallet the operator has allowed; a Creator launches with a First Buy and an airdrop and sends it from the coin page; declining sends nothing, and the Creator can send it once the declined transactions expire.
- `tests/ui/src/visual.spec.ts`: the form with an airdrop, a mistake in the list, and the coin page with an airdrop to send and with a paid one.
- An airdrop on a taxed coin, where each payment withholds the coin's tax like any transfer: not tested.
- The refusal when the Creator's wallet no longer holds enough of the coin: not tested.
- Airdrop Mode: not built, so nothing guards it.

## How to change it

- Allow one Creator an Airdrop at launch: `POST /v1/operator/airdrop-creators` with the wallet, as the operator; `DELETE /v1/operator/airdrop-creators/:wallet` takes it off again.
  Nothing is deployed, and the form follows on the wallet's next visit.
- Open the Airdrop to every wallet: the gate is read in two places, prepare in `apps/api/src/index.ts` and the permissions route in `apps/api/src/routes/launchModes.ts`, both through `mayAirdrop`.
  The owner took it off the form for everyone on purpose (2026-10-02), so this is the owner's word first.
- Raise the 200 wallets: `AIRDROP_MAX_RECIPIENTS`; the form's hint and the list's parser read it.
- Build Airdrop Mode (stoker#49): it starts with the owner's go-ahead and the two decisions the issue names.
  The launch shape leaves no coins for it: the curve's sale and the pool's share are the whole supply (`LAUNCH_SHAPE` in `packages/chain/src/shape.ts`), so a share for an airdrop is a new shape, as the Creator Lock's was (ADR 0023).
  The wallet-list Airdrop's parts that would carry over are the split into transactions, the pay-once bookkeeping and the status read; the allowlist could carry "projects the owner names", which is this record's reading and no decision.
- What depends on it: nothing reads the Airdrop but its own card; it depends on the First Buy (the coins come from it) and on the launch draft.
- What cannot change: a prepared airdrop's list, and a payment that has landed.
- When the Meteora slices move the launch (ADR 0031): the Airdrop is plain transfers from the Creator's wallet and is the venue's only through the First Buy it is paid from.

## History

- 2026-09-28, PR stoker#31: First Buy and Airdrop as launch modes, with the coin page's card.
- 2026-10-02, PR stoker#52: an airdrop only for wallets the operator has allowed (stoker#46); stoker#49 filed for Airdrop Mode, later.
- 2026-11-09: the owner parks Airdrop Mode (recorded on stoker#187).
- 2026-12-10, #24: this record; nothing of Airdrop Mode is built on any venue.

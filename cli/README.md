# lean-launch

Launch a Solana token **straight into a DEX pool** with no bonding curve and no migration.

The full supply goes into a Meteora DAMM v2 `TOKEN/SOL` pool as a **single-sided** position. Its price range starts at your launch price and runs to the max price. So:

- you put in **0 SOL**, only your token
- price can only go up from launch as people buy (there's no SOL in the pool for anyone to dump into below the launch price)
- trading is live on a real AMM from the first block, and aggregators like Jupiter can route to it right away
- the LP is **permanently locked**, but its trading fees are still claimable (paid in SOL by default)
- an anti-snipe fee starts high (50% by default) and decays to the normal fee (1%) over the first few minutes

```
 bonding curve launchpad                      lean-launch
 ───────────────────────                      ───────────
 mint -> curve -> fill -> migrate -> DEX       mint -> single-sided DEX pool. done.
```

## Setup

```bash
npm install
cp .env.example .env                              # set RPC_URL and KEYPAIR_PATH
cp launch.config.example.json launch.config.json  # edit name, symbol, supply, start mcap
```

`token.uri` should point to a standard metadata JSON (`name`, `symbol`, `description`, `image`) hosted on IPFS, Arweave, or any URL.

## Use

```bash
npm run plan           # dry run: prints price, FDV, depth, fees. Sends nothing
npm run launch         # asks you to type LAUNCH, then sends 2 steps
npm run claim -- -r launches/LEAN-<mint>.json   # claim LP fees
npm test               # launch-math tests
```

**Run it on devnet first** (`RPC_URL=https://api.devnet.solana.com`, then `solana airdrop 2`). DAMM v2 uses the same program ID on devnet.

## What it does

1. **Token** (`src/token.ts`): one transaction creates a Token-2022 mint with on-chain metadata, mints the full supply to you, and **revokes the mint authority**. No freeze authority is ever set.
2. **Pool** (`src/pool.ts`): `preparePoolCreationSingleSide` + `createCustomPool` with `tokenBAmount = 0`, `sqrtMinPrice = initSqrtPrice = launch price`, `sqrtMaxPrice = MAX`, `isLockLiquidity = true`. It then reads the position back and calls `permanentLockPosition` if anything is still unlocked. It fails loudly if the position isn't fully locked.
3. Writes a record to `launches/` after each step, so a failed pool step can be retried by hand without losing the mint address.

## Config knobs

| key | meaning |
| --- | --- |
| `launch.startingMarketCapSol` | FDV at launch. Sets the starting price (`mcap / supply`). |
| `launch.percentOfSupplyToPool` | Default 100. Anything less stays in your wallet. |
| `launch.activateAtUnixSeconds` | `null` = trade now; or a timestamp for a scheduled open. |
| `fees.antiSnipeStartBps` / `endFeeBps` | Fee at launch and the fee it decays to. |
| `fees.decayPeriods` / `decaySeconds` | Number of decay steps and total decay time. |
| `fees.collectFeesIn` | `SOL` (fees paid in SOL only) or `BOTH`. |

## Before mainnet, check these

I couldn't install packages or reach Solana from where this was written, so the launch math is tested but **the on-chain calls have not been run yet**. Do one full devnet launch first and look for:

- **SDK version drift.** Code targets `@meteora-ag/cp-amm-sdk` ^1.5. The fee-builder shapes (`getBaseFeeParams`, `poolFees`) changed between versions. If `createCustomPool` complains about fees, check the SDK's `docs.md` for your installed version. All of that is in one block in `src/pool.ts`.
- **Custom price range.** Meteora's docs note that some concentrated-range options are limited to permissioned pools. If `createCustomPool` rejects the custom `sqrtMinPrice`, switch to `cpAmm.createPool` with a public Meteora config whose min price fits your launch.
- **Token-2022.** Metadata-pointer tokens work with DAMM v2. Some older tools only read Metaplex metadata. If that matters to you, swap `token.ts` for a classic SPL mint plus Metaplex metadata.

This is software, not financial or legal advice. Token launches can have legal implications depending on where you and your buyers are.

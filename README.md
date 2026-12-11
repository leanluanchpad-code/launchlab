<p align="center"><img src="web/assets/icon.svg" width="96" alt="leanlaunch"></p>

<h1 align="center">leanlaunch</h1>
<p align="center"><b>Launch straight to the DEX.</b><br>No bonding curve · No migration · Meteora or PumpSwap</p>
<p align="center"><a href="https://leanlaunch-sol.netlify.app">leanlaunch-sol.netlify.app</a> · <a href="https://x.com/leanlaunchsol">@leanlaunchsol</a></p>

---

Bonding curves made sense when DEX pools needed both sides of a pair on day one. Modern AMMs don't. Meteora DAMM v2 can take a **single-sided** deposit, so leanlaunch puts a coin's entire supply straight into a real pool, and that pool *is* the market from the first block.

```
 bonding-curve launchpad              leanlaunch
 ───────────────────────              ──────────
 mint → curve → fill → migrate → DEX   mint → DEX
```

## Two launch modes

| | **Meteora** (default) | **PumpSwap** |
|---|---|---|
| Where it trades | Meteora DAMM v2 | PumpSwap, pump.fun's own AMM |
| SOL from the creator | 0 | 1, 5, 10 or 30 SOL (sets the starting market cap) |
| Price floor | Yes: one-sided range starts at the launch price | No: constant-product pool, price can go below launch |
| Anti-snipe | 10% fee fading to 1% in 30 s (or off) | No |
| LP | Locked forever, fees claimable by the creator in SOL | LP tokens burned; fees stay in the pool |
| Token program | Token-2022 + metadata extension | Classic SPL + Metaplex metadata |
| Code | `server/chain.js` | `server/pumpswap.js` |

## How a Meteora launch works

| | What happens | Who signs |
|---|---|---|
| **Tx 1** | Token-2022 mint with on-chain metadata · 1B supply minted to the creator · **mint authority revoked** · no freeze authority · optional platform fee | creator wallet + new mint key (made in the browser) |
| **Tx 2** | Meteora DAMM v2 `TOKEN/SOL` pool, one-sided range `[launch price, max)`, 100% of supply, **LP locked at creation**, anti-snipe fee 10% → 1% over 30 s (optional), fees paid in SOL | creator wallet + position-NFT key (made in the browser) |
| check | Server reads the pool and position back from the chain and only lists the coin if the LP is fully locked. If not, it hands the creator a `permanentLockPosition` tx first. | n/a (read only) |

Because the pool starts with zero SOL and a range that begins at the launch price, **the launch price is a hard floor**. Sellers can only sell into SOL that buyers put in.

The server never holds keys or funds. It builds **unsigned** transactions; the user's wallet signs first, then the browser adds the throwaway mint and NFT keys.

## Repo layout

```
web/        static frontend (no framework, no build): index.html, app.js, styles.css, assets/
server/     node:http server + JSON API
  index.js    routes, validation, static files, token metadata (/meta/<mint>.json)
  chain.js    Meteora tx builders: token, pool, lock check, fee claim (cp-amm-sdk)
  pumpswap.js PumpSwap tx builders: SPL token, pool, LP burn (pump-swap-sdk)
  market.js   price/volume from DexScreener, SOL/USD from Jupiter (background refresh)
  store.js    JSON-file store (swap for a DB when you outgrow it)
cli/        stand-alone launcher: same launch from the command line
scripts/    build-demo.mjs: the whole site as one HTML file, demo mode
docs/       ARCHITECTURE.md, DEPLOY.md
brand/      logo, icons, favicons, social card
marketing/  launch tweets
```

## Run it

```bash
# 1. Demo: simulated coins + fake wallet, no Solana packages needed
npm run demo                  # http://localhost:3000

# 2. Live on devnet
npm install
cp .env.example .env          # RPC_URL=https://api.devnet.solana.com, PUBLIC_URL=http://localhost:3000
npm start
```

Open the site with Phantom (or Solflare/Backpack) set to **devnet**, grab devnet SOL from a faucet, and launch a coin. Trading on the coin page goes through Jupiter; brand-new pools can take a minute to be routable. On devnet, use the Meteora devnet UI to trade.

## API

| Method | Path | |
|---|---|---|
| GET | `/api/config` | mode, cluster, public RPC, SOL/USD, platform fee |
| GET | `/api/coins` | listed coins + market data |
| GET | `/api/coins/:mint` | one coin |
| POST | `/api/launch/prepare` | `{name, symbol, description, image, twitter, telegram, website, startMcapSol, fees, creator, mint}` → `{launchId, tokenTx}` |
| POST | `/api/launch/pool` | `{launchId, positionNft}` → `{poolTx, pool, position}` |
| POST | `/api/launch/confirm` | `{launchId}` → `{coin}` or `{lockTx}` |
| POST | `/api/coins/:mint/claim` | `{owner}` → `{tx}` (creator only) |
| GET | `/meta/:mint.json` | token metadata JSON (what the mint's `uri` points at) |

## Before mainnet

The frontend, demo mode and server routing are tested. **The on-chain path has not yet been run end to end.** Do a full devnet launch first and check:

1. **SDK drift.** `server/chain.js` targets `@meteora-ag/cp-amm-sdk` ^1.5. Fee-builder shapes (`getBaseFeeParams`, `poolFees`) have changed between versions. If pool creation rejects the fees, compare with the SDK's `docs.md`.
2. **Custom price range.** If `createCustomPool` refuses a custom `sqrtMinPrice` for permissionless pools, switch `buildPoolTx` to `createPool` with a public Meteora config.
3. **Metadata host.** `PUBLIC_URL` must be reachable by wallets and explorers, or tokens show without name/image. For permanence, pin metadata to IPFS/Arweave instead.
4. **PumpSwap SDK drift.** `server/pumpswap.js` uses `OnlinePumpAmmSdk.createPoolSolanaState` + `PUMP_AMM_SDK.createPoolInstructions` (pump-swap-sdk ^1.19). Older versions take the arguments directly. The pool PDA seeds and LP-burn step should be checked against pump.fun's published IDL on the first devnet run.
5. **RPC.** Public RPCs rate-limit hard. Use a paid RPC for `RPC_URL` and a restricted key for `PUBLIC_RPC_URL`.

## Disclaimer

Software, not financial or legal advice. Running a token launchpad may have legal and regulatory implications where you or your users are. Memecoins are extremely risky.

MIT licensed.

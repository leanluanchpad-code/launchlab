# Architecture

## Why no bonding curve

A bonding curve is a temporary market that exists only because the old constant-product pools needed both tokens deposited up front. Once a curve "completes", its SOL and remaining tokens are migrated into a real pool. That migration is a separate step that can be front-run, it fragments liquidity history across two venues, and it delays aggregator routing.

Concentrated-liquidity AMMs remove the reason for it. A position whose price range sits entirely **above** the current price holds only the base token. Deposit the whole supply in a range `[P0, ∞)` and you get:

- a live pool with **zero quote liquidity** at launch
- price discovery that only moves up from `P0` as buyers add SOL
- one venue from the first trade onward, routable by Jupiter

## Pool math

For the token-only range `[P0, Pmax)` with `Pmax → ∞`:

```
x  = L / √P0            tokens in the position
L  = x · √P0
Δy = L · (√P1 − √P0)    SOL in to move price P0 → P1
```

With 1B tokens and a 30 SOL starting market cap, `P0 = 3e-8` SOL and moving price 10× takes `30 · (√10 − 1) ≈ 64.9` SOL of net buys. `cli/src/math.ts` has this, with tests.

## Trust model

| Component | Holds keys? | Holds funds? |
|---|---|---|
| Browser | Throwaway mint + position-NFT keypairs, used once to co-sign | No |
| User wallet | Yes (pays, signs first) | Yes |
| Server | No | No |
| Pool | n/a | Liquidity, permanently locked |

The server could build a malicious transaction. The wallet's simulation shows the user what each tx does before they approve. Keeping the server's tx builders small (`server/chain.js`) makes that auditable.

## Anti-snipe

DAMM v2's fee scheduler starts the swap fee high and decays it exponentially. Defaults: 10% → 1% over 30 s in 1-second steps (creator can pick Off, 5%, 10% or 25%, fading over 15, 30 or 60 s). First-block snipers pay extra, which go to the locked position (the creator) rather than to the sniper.

## Data

`server/store.js` keeps coins and in-flight launches in `data/db.json`, written atomically. Market data is refreshed in the background (DexScreener every 30 s, SOL/USD every 60 s) so requests never wait on third parties. Swap in Postgres when you need multiple server instances.

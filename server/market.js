// Market data for listed coins: DexScreener for pools, Jupiter for SOL/USD.
// Refreshed in the background so page loads never wait on third parties.

const SOL = 'So11111111111111111111111111111111111111112';

export function makeMarket(store) {
  let solUsd = 180;

  async function refreshSol() {
    try {
      const j = await (await fetch(`https://lite-api.jup.ag/price/v3?ids=${SOL}`)).json();
      const p = j?.[SOL]?.usdPrice; if (p > 0) solUsd = p;
    } catch {}
  }

  async function refreshCoins() {
    const coins = store.coins();
    for (let i = 0; i < coins.length; i += 30) {
      const batch = coins.slice(i, i + 30);
      try {
        const j = await (await fetch(`https://api.dexscreener.com/latest/dex/tokens/${batch.map((c) => c.mint).join(',')}`)).json();
        for (const c of batch) {
          // Prefer our own pool; fall back to the deepest SOL pair.
          const pairs = (j.pairs || []).filter((p) => p.baseToken?.address === c.mint && p.quoteToken?.address === SOL);
          const p = pairs.find((x) => x.pairAddress === c.pool) || pairs.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
          if (!p) continue;
          c.market = {
            priceSol: Number(p.priceNative), change24: p.priceChange?.h24 ?? 0,
            vol24Sol: (p.volume?.h24 || 0) / solUsd, liquiditySol: p.liquidity?.quote ?? 0, updatedAt: Date.now(),
          };
          store.putCoin(c);
        }
      } catch {}
    }
  }

  refreshSol(); refreshCoins();
  setInterval(refreshSol, 60_000);
  setInterval(refreshCoins, 30_000);
  return { solUsd: () => solUsd, refreshCoins };
}

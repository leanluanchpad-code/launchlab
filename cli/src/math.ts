// Pure launch math. No Solana deps so it can be unit-tested anywhere.

export interface LaunchPlan {
  rawTotalSupply: bigint;     // supply in base units (with decimals)
  rawPoolAmount: bigint;      // base units seeded into the pool
  startPriceSol: string;      // SOL per 1 whole token at launch
  startFdvSol: number;        // fully diluted value at launch, in SOL
  solToReach10x: string;      // SOL buyers must put in to push price 10x above launch
}

/** Parse a whole-token amount like "1000000000" or "1_000_000_000" into base units. */
export function toRaw(whole: string, decimals: number): bigint {
  const clean = whole.replace(/[_,\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(clean)) throw new Error(`Bad token amount: ${whole}`);
  const [int, frac = ""] = clean.split(".");
  if (frac.length > decimals) throw new Error(`Too many decimals in ${whole} (max ${decimals})`);
  return BigInt(int) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Format a number as a plain decimal string (no exponent) so the SDK's Decimal parser is happy. */
export function plain(n: number, maxDecimals = 18): string {
  if (!Number.isFinite(n) || n <= 0) throw new Error(`Price must be positive, got ${n}`);
  return n.toFixed(maxDecimals).replace(/\.?0+$/, "");
}

export function planLaunch(opts: {
  totalSupply: string;
  decimals: number;
  startingMarketCapSol: number;
  percentOfSupplyToPool: number;
}): LaunchPlan {
  const { totalSupply, decimals, startingMarketCapSol, percentOfSupplyToPool } = opts;
  if (percentOfSupplyToPool <= 0 || percentOfSupplyToPool > 100) {
    throw new Error("percentOfSupplyToPool must be in (0, 100]");
  }
  if (decimals < 0 || decimals > 9) throw new Error("decimals must be 0-9");

  const rawTotalSupply = toRaw(totalSupply, decimals);
  // Basis-point precision on the percentage avoids float drift on huge supplies.
  const pctBps = BigInt(Math.round(percentOfSupplyToPool * 100));
  const rawPoolAmount = (rawTotalSupply * pctBps) / 10_000n;

  const wholeSupply = Number(rawTotalSupply) / 10 ** decimals;
  const startPrice = startingMarketCapSol / wholeSupply;

  // Concentrated liquidity, token-only range [P0, ~infinity):
  //   tokens x = L / sqrt(P0)  ->  L = x * sqrt(P0)
  //   SOL in to move P0 -> P1:  y = L * (sqrt(P1) - sqrt(P0))
  // Reported as a sanity check on how deep the launch is.
  const poolWhole = Number(rawPoolAmount) / 10 ** decimals;
  const liquidity = poolWhole * Math.sqrt(startPrice); // L for x-side at sqrtP0 with sqrtPmax ~ inf
  const solFor10x = liquidity * (Math.sqrt(startPrice * 10) - Math.sqrt(startPrice));

  return {
    rawTotalSupply,
    rawPoolAmount,
    startPriceSol: plain(startPrice),
    startFdvSol: startingMarketCapSol,
    solToReach10x: solFor10x.toFixed(4),
  };
}

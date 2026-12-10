import assert from "node:assert/strict";
import { planLaunch, toRaw, plain } from "./math.ts";

assert.equal(toRaw("1", 6), 1_000_000n);
assert.equal(toRaw("1_000_000_000", 6), 1_000_000_000_000_000n);
assert.equal(toRaw("1.5", 6), 1_500_000n);
assert.throws(() => toRaw("1.1234567", 6));
assert.throws(() => toRaw("abc", 6));

assert.equal(plain(0.00000003), "0.00000003");
assert.throws(() => plain(0));

const p = planLaunch({ totalSupply: "1000000000", decimals: 6, startingMarketCapSol: 30, percentOfSupplyToPool: 100 });
assert.equal(p.rawPoolAmount, p.rawTotalSupply);
assert.equal(p.startPriceSol, "0.00000003");
// L = 1e9 * sqrt(3e-8); SOL for 10x = L*sqrt(3e-8)*(sqrt(10)-1) = 30*(sqrt(10)-1) ≈ 64.868
assert.ok(Math.abs(Number(p.solToReach10x) - 30 * (Math.sqrt(10) - 1)) < 1e-3);

const half = planLaunch({ totalSupply: "1000000000", decimals: 6, startingMarketCapSol: 30, percentOfSupplyToPool: 50 });
assert.equal(half.rawPoolAmount * 2n, half.rawTotalSupply);
assert.throws(() => planLaunch({ totalSupply: "1", decimals: 6, startingMarketCapSol: 1, percentOfSupplyToPool: 0 }));

console.log("math tests passed");

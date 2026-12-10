#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { Command } from "commander";
import { planLaunch } from "./math.ts";

interface LaunchConfig {
  token: { name: string; symbol: string; uri: string; decimals: number; totalSupply: string };
  launch: { startingMarketCapSol: number; percentOfSupplyToPool: number; activateAtUnixSeconds: number | null };
  fees: {
    antiSnipeStartBps: number; endFeeBps: number; decayPeriods: number; decaySeconds: number;
    dynamicFee: boolean; collectFeesIn: "SOL" | "BOTH";
  };
  lockLiquidityForever: boolean;
}

function readConfig(file: string): LaunchConfig {
  const c = JSON.parse(fs.readFileSync(file, "utf8")) as LaunchConfig;
  if (c.token.name.length > 32) throw new Error("token.name max 32 chars");
  if (c.token.symbol.length > 10) throw new Error("token.symbol max 10 chars");
  if (c.fees.endFeeBps > c.fees.antiSnipeStartBps) throw new Error("endFeeBps must be <= antiSnipeStartBps");
  if (c.fees.antiSnipeStartBps > 9900) throw new Error("antiSnipeStartBps max 9900");
  return c;
}

const program = new Command().name("lean-launch")
  .description("Launch a Solana token directly into a single-sided Meteora DAMM v2 pool. No bonding curve.");

program.command("launch")
  .option("-c, --config <file>", "launch config JSON", "launch.config.json")
  .option("--dry-run", "print the plan and exit without sending anything")
  .option("-y, --yes", "skip the confirmation prompt")
  .action(async (opts) => {
    const cfg = readConfig(opts.config);
    const plan = planLaunch({
      totalSupply: cfg.token.totalSupply,
      decimals: cfg.token.decimals,
      startingMarketCapSol: cfg.launch.startingMarketCapSol,
      percentOfSupplyToPool: cfg.launch.percentOfSupplyToPool,
    });

    console.log(`
  Token            ${cfg.token.name} ($${cfg.token.symbol}), ${cfg.token.decimals} decimals
  Supply           ${cfg.token.totalSupply} (mint authority revoked, no freeze authority)
  Into pool        ${cfg.launch.percentOfSupplyToPool}% single-sided, 0 SOL needed
  Launch price     ${plan.startPriceSol} SOL per token  (FDV ${plan.startFdvSol} SOL)
  SOL to 10x       ~${plan.solToReach10x} SOL of buys
  Fees             ${cfg.fees.antiSnipeStartBps / 100}% -> ${cfg.fees.endFeeBps / 100}% over ${cfg.fees.decaySeconds}s, paid in ${cfg.fees.collectFeesIn}
  LP               ${cfg.lockLiquidityForever ? "PERMANENTLY LOCKED (fees still claimable)" : "unlocked"}
  Trading opens    ${cfg.launch.activateAtUnixSeconds ? new Date(cfg.launch.activateAtUnixSeconds * 1000).toISOString() : "immediately"}
`);
    if (opts.dryRun) return;

    const { loadConnection, loadKeypair, clusterOf } = await import("./env.ts");
    const { createFixedSupplyToken } = await import("./token.ts");
    const { seedSingleSidedPool } = await import("./pool.ts");

    const conn = loadConnection();
    const payer = loadKeypair();
    const cluster = clusterOf(conn);
    const bal = (await conn.getBalance(payer.publicKey)) / 1e9;
    console.log(`  Cluster          ${cluster} (${conn.rpcEndpoint})\n  Wallet           ${payer.publicKey.toBase58()} (${bal} SOL)\n`);
    if (bal < 0.1) throw new Error("Wallet needs at least ~0.1 SOL for rent and fees.");

    if (!opts.yes) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      const ans = await rl.question(`Type LAUNCH to send on ${cluster}: `);
      rl.close();
      if (ans.trim() !== "LAUNCH") { console.log("Aborted."); return; }
    }

    console.log("1/2 Creating token...");
    const token = await createFixedSupplyToken(conn, payer, {
      name: cfg.token.name, symbol: cfg.token.symbol, uri: cfg.token.uri,
      decimals: cfg.token.decimals, rawSupply: plan.rawTotalSupply,
    });
    console.log(`    mint ${token.mint.toBase58()}`);

    // Save progress before the pool step so a failure there is recoverable.
    fs.mkdirSync("launches", { recursive: true });
    const recordPath = path.join("launches", `${cfg.token.symbol}-${token.mint.toBase58()}.json`);
    const record: any = { cluster, createdAt: new Date().toISOString(), config: cfg, plan: {
      ...plan, rawTotalSupply: plan.rawTotalSupply.toString(), rawPoolAmount: plan.rawPoolAmount.toString(),
    }, token: { mint: token.mint.toBase58(), creatorAta: token.creatorAta.toBase58(), signature: token.signature } };
    fs.writeFileSync(recordPath, JSON.stringify(record, null, 2));

    console.log("2/2 Seeding single-sided pool...");
    const pool = await seedSingleSidedPool(conn, payer, {
      mint: token.mint, decimals: cfg.token.decimals, rawPoolAmount: plan.rawPoolAmount,
      startPriceSol: plan.startPriceSol, fees: cfg.fees,
      activateAtUnixSeconds: cfg.launch.activateAtUnixSeconds, lockForever: cfg.lockLiquidityForever,
    });
    record.pool = Object.fromEntries(Object.entries(pool).map(([k, v]) => [k, (v as any)?.toBase58?.() ?? v]));
    fs.writeFileSync(recordPath, JSON.stringify(record, null, 2));

    const q = cluster === "devnet" ? "?cluster=devnet" : "";
    console.log(`
  Done.
  Mint      ${token.mint.toBase58()}
  Pool      ${pool.pool.toBase58()}
  Position  ${pool.position.toBase58()}  ${pool.lockedForever ? "(locked forever)" : ""}
  Pool page https://app.meteora.ag/dammv2/${pool.pool.toBase58()}
  Explorer  https://solscan.io/token/${token.mint.toBase58()}${q}
  Record    ${recordPath}
`);
  });

program.command("claim")
  .description("Claim trading fees from a launch's (locked) LP position")
  .requiredOption("-r, --record <file>", "launch record JSON in ./launches")
  .action(async (opts) => {
    const { PublicKey } = await import("@solana/web3.js");
    const { loadConnection, loadKeypair } = await import("./env.ts");
    const { claimFees } = await import("./claim.ts");
    const rec = JSON.parse(fs.readFileSync(opts.record, "utf8"));
    if (!rec.pool) throw new Error("Record has no pool; the launch didn't finish.");
    const sig = await claimFees(loadConnection(), loadKeypair(), new PublicKey(rec.pool.pool), new PublicKey(rec.pool.position));
    console.log(`Fees claimed: ${sig}`);
  });

program.parseAsync().catch((e) => { console.error(`\nError: ${e.message ?? e}`); process.exit(1); });

import "dotenv/config";
import fs from "node:fs";
import os from "node:os";
import { Connection, Keypair } from "@solana/web3.js";

export function loadConnection(): Connection {
  const url = process.env.RPC_URL ?? "https://api.devnet.solana.com";
  return new Connection(url, "confirmed");
}

export function loadKeypair(): Keypair {
  const p = (process.env.KEYPAIR_PATH ?? "~/.config/solana/id.json").replace(/^~/, os.homedir());
  const secret = JSON.parse(fs.readFileSync(p, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(secret));
}

export function clusterOf(conn: Connection): "mainnet" | "devnet" | "other" {
  const u = conn.rpcEndpoint;
  if (u.includes("devnet")) return "devnet";
  if (u.includes("mainnet") || u.includes("helius") || u.includes("triton")) return "mainnet";
  return "other";
}

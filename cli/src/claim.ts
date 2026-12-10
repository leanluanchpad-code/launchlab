// Locked liquidity can never be withdrawn, but the position still earns
// trading fees. This claims them to the creator wallet.

import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from "@solana/web3.js";
import { CpAmm, derivePositionNftAccount } from "@meteora-ag/cp-amm-sdk";

async function programOf(conn: Connection, mint: PublicKey): Promise<PublicKey> {
  const info = await conn.getAccountInfo(mint);
  if (!info) throw new Error(`Mint ${mint.toBase58()} not found`);
  return info.owner;
}

export async function claimFees(conn: Connection, owner: Keypair, poolAddr: PublicKey, positionAddr: PublicKey) {
  const cpAmm = new CpAmm(conn);
  const pool: any = await cpAmm.fetchPoolState(poolAddr);
  const pos: any = await cpAmm.fetchPositionState(positionAddr);

  const tx = await cpAmm.claimPositionFee2({
    receiver: owner.publicKey,
    feePayer: owner.publicKey,
    owner: owner.publicKey,
    pool: poolAddr,
    position: positionAddr,
    positionNftAccount: derivePositionNftAccount(pos.nftMint),
    tokenAMint: pool.tokenAMint,
    tokenBMint: pool.tokenBMint,
    tokenAVault: pool.tokenAVault,
    tokenBVault: pool.tokenBVault,
    tokenAProgram: await programOf(conn, pool.tokenAMint),
    tokenBProgram: await programOf(conn, pool.tokenBMint),
  } as any);

  return sendAndConfirmTransaction(conn, tx as any, [owner]);
}

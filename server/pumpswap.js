// PumpSwap mode: mint a classic SPL token, then open a pool on pump.fun's AMM
// (PumpSwap) with the creator's whole supply + the SOL they chose, then burn
// the LP tokens so the liquidity can never be withdrawn.
//
// Same rules as chain.js: only UNSIGNED transactions. The user's wallet signs.

import { PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import {
  AuthorityType, MINT_SIZE, NATIVE_MINT, TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction, createBurnInstruction, createInitializeMint2Instruction,
  createMintToInstruction, createSetAuthorityInstruction, getAssociatedTokenAddressSync, getMinimumBalanceForRentExemptMint, getMint,
} from '@solana/spl-token';
import { createCreateMetadataAccountV3Instruction, PROGRAM_ID as METADATA_PROGRAM_ID } from '@metaplex-foundation/mpl-token-metadata';
import BN from 'bn.js';
import { OnlinePumpAmmSdk, PUMP_AMM_SDK } from '@pump-fun/pump-swap-sdk';

export const PUMP_AMM_PROGRAM_ID = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA');
const DECIMALS = 6;
const RAW_SUPPLY = 1_000_000_000n * 10n ** BigInt(DECIMALS);
const POOL_INDEX = 0;

// PumpSwap pool PDA: ["pool", index u16 LE, creator, base mint, quote mint]
export function poolPda(creator, baseMint, quoteMint = NATIVE_MINT, index = POOL_INDEX) {
  const idx = Buffer.alloc(2); idx.writeUInt16LE(index);
  return PublicKey.findProgramAddressSync(
    [Buffer.from('pool'), idx, creator.toBuffer(), baseMint.toBuffer(), quoteMint.toBuffer()], PUMP_AMM_PROGRAM_ID)[0];
}
export const lpMintPda = (pool) => PublicKey.findProgramAddressSync([Buffer.from('pool_lp_mint'), pool.toBuffer()], PUMP_AMM_PROGRAM_ID)[0];

export function makePumpSwap({ conn, finalize, platform, platformFeeSol }) {
  const online = new OnlinePumpAmmSdk(conn);

  /** Tx 1: classic SPL mint + Metaplex metadata, full supply to creator, mint authority revoked, no freeze authority. */
  async function buildTokenTx({ creator, mint, name, symbol, uri }) {
    const payer = new PublicKey(creator); const mintPk = new PublicKey(mint);
    const ata = getAssociatedTokenAddressSync(mintPk, payer, false, TOKEN_PROGRAM_ID);
    const [metadata] = PublicKey.findProgramAddressSync(
      [Buffer.from('metadata'), METADATA_PROGRAM_ID.toBuffer(), mintPk.toBuffer()], METADATA_PROGRAM_ID);
    const tx = new Transaction().add(
      SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mintPk, space: MINT_SIZE,
        lamports: await getMinimumBalanceForRentExemptMint(conn), programId: TOKEN_PROGRAM_ID }),
      createInitializeMint2Instruction(mintPk, DECIMALS, payer, null, TOKEN_PROGRAM_ID),
      createCreateMetadataAccountV3Instruction(
        { metadata, mint: mintPk, mintAuthority: payer, payer, updateAuthority: payer },
        { createMetadataAccountArgsV3: { data: { name, symbol, uri, sellerFeeBasisPoints: 0, creators: null, collection: null, uses: null }, isMutable: true, collectionDetails: null } },
      ),
      createAssociatedTokenAccountIdempotentInstruction(payer, ata, payer, mintPk, TOKEN_PROGRAM_ID),
      createMintToInstruction(mintPk, ata, payer, RAW_SUPPLY, [], TOKEN_PROGRAM_ID),
      createSetAuthorityInstruction(mintPk, payer, AuthorityType.MintTokens, null, [], TOKEN_PROGRAM_ID),
    );
    if (platform && platformFeeSol > 0) {
      tx.add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: platform, lamports: Math.round(platformFeeSol * LAMPORTS_PER_SOL) }));
    }
    return finalize(tx, payer);
  }

  async function verifyMint({ creator, mint }) {
    const mintPk = new PublicKey(mint);
    const info = await getMint(conn, mintPk, 'confirmed', TOKEN_PROGRAM_ID).catch(() => null);
    if (!info) throw new Error('Token not found on-chain yet. Wait a few seconds and retry.');
    if (info.mintAuthority) throw new Error('Mint authority was not revoked.');
    if (info.supply !== RAW_SUPPLY) throw new Error('Unexpected supply.');
    const bal = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mintPk, new PublicKey(creator))).catch(() => null);
    if (!bal || BigInt(bal.value.amount) !== RAW_SUPPLY) throw new Error('Creator does not hold the full supply.');
  }

  /** Tx 2: PumpSwap pool, base = whole supply, quote = creator's SOL (wrapped by the SDK). */
  async function buildPoolTx({ creator, mint, seedSol }) {
    const payer = new PublicKey(creator); const mintPk = new PublicKey(mint);
    const state = await online.createPoolSolanaState(POOL_INDEX, payer, mintPk, NATIVE_MINT);
    const ixs = await PUMP_AMM_SDK.createPoolInstructions(state, new BN(RAW_SUPPLY.toString()), new BN(Math.round(seedSol * LAMPORTS_PER_SOL)));
    const pool = poolPda(payer, mintPk);
    return { poolTx: await finalize(new Transaction().add(...ixs), payer), pool: pool.toBase58(), position: lpMintPda(pool).toBase58() };
  }

  /** After tx 2: confirm the pool exists, then burn every LP token the creator holds. */
  async function checkPool({ creator, mint, pool }) {
    const poolPk = new PublicKey(pool);
    const acct = await conn.getAccountInfo(poolPk);
    if (!acct || !acct.owner.equals(PUMP_AMM_PROGRAM_ID)) throw new Error('Pool not found on-chain yet. Wait a few seconds and retry.');
    if (!poolPk.equals(poolPda(new PublicKey(creator), new PublicKey(mint)))) throw new Error('Pool does not match this token.');
    const lpMint = lpMintPda(poolPk);
    const lpProgram = (await conn.getAccountInfo(lpMint)).owner;      // works whether LP is classic SPL or Token-2022
    const owner = new PublicKey(creator);
    const lpAta = getAssociatedTokenAddressSync(lpMint, owner, false, lpProgram);
    const bal = await conn.getTokenAccountBalance(lpAta).catch(() => null);
    const amount = bal ? BigInt(bal.value.amount) : 0n;
    if (amount === 0n) return { locked: true };
    const burn = new Transaction().add(createBurnInstruction(lpAta, lpMint, owner, amount, [], lpProgram));
    return { locked: false, lockTx: await finalize(burn, owner) };
  }

  return { buildTokenTx, verifyMint, buildPoolTx, checkPool };
}

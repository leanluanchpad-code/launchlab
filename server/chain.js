// Builds UNSIGNED transactions for the user's wallet to sign.
// The server never holds user keys or funds. The new mint and position-NFT
// keypairs are generated in the user's browser; only their public keys come here.

import {
  Connection, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import {
  AuthorityType, ExtensionType, LENGTH_SIZE, NATIVE_MINT, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, TYPE_SIZE,
  createAssociatedTokenAccountIdempotentInstruction, createInitializeMetadataPointerInstruction,
  createInitializeMintInstruction, createMintToInstruction, createSetAuthorityInstruction,
  getAssociatedTokenAddressSync, getMintLen, getMint,
} from '@solana/spl-token';
import { createInitializeInstruction, pack } from '@solana/spl-token-metadata';
import BN from 'bn.js';
import {
  ActivationType, BaseFeeMode, CollectFeeMode, CpAmm, MAX_SQRT_PRICE,
  derivePositionAddress, derivePositionNftAccount, getBaseFeeParams, getDynamicFeeParams, getSqrtPriceFromPrice,
} from '@meteora-ag/cp-amm-sdk';
import { makePumpSwap } from './pumpswap.js';

export const SUPPLY_WHOLE = 1_000_000_000n;
export const DECIMALS = 6;
const RAW_SUPPLY = SUPPLY_WHOLE * 10n ** BigInt(DECIMALS);
const SOL_DECIMALS = 9;

export function makeChain({ rpcUrl, platformWallet, platformFeeSol }) {
  const conn = new Connection(rpcUrl, 'confirmed');
  const cpAmm = new CpAmm(conn);
  const platform = platformWallet ? new PublicKey(platformWallet) : null;

  async function finalize(tx, feePayer) {
    tx.feePayer = feePayer;
    tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  }

  /** Tx 1: Token-2022 mint + metadata, full supply to creator, mint authority revoked, platform fee. */
  async function buildTokenTx({ creator, mint, name, symbol, uri }) {
    const payer = new PublicKey(creator); const mintPk = new PublicKey(mint);
    const metadata = { mint: mintPk, updateAuthority: payer, name, symbol, uri, additionalMetadata: [] };
    const mintLen = getMintLen([ExtensionType.MetadataPointer]);
    const metadataLen = TYPE_SIZE + LENGTH_SIZE + pack(metadata).length;
    const lamports = await conn.getMinimumBalanceForRentExemption(mintLen + metadataLen);
    const ata = getAssociatedTokenAddressSync(mintPk, payer, false, TOKEN_2022_PROGRAM_ID);

    const tx = new Transaction().add(
      SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mintPk, space: mintLen, lamports, programId: TOKEN_2022_PROGRAM_ID }),
      createInitializeMetadataPointerInstruction(mintPk, payer, mintPk, TOKEN_2022_PROGRAM_ID),
      createInitializeMintInstruction(mintPk, DECIMALS, payer, null, TOKEN_2022_PROGRAM_ID),
      createInitializeInstruction({ programId: TOKEN_2022_PROGRAM_ID, metadata: mintPk, updateAuthority: payer, mint: mintPk, mintAuthority: payer, name, symbol, uri }),
      createAssociatedTokenAccountIdempotentInstruction(payer, ata, payer, mintPk, TOKEN_2022_PROGRAM_ID),
      createMintToInstruction(mintPk, ata, payer, RAW_SUPPLY, [], TOKEN_2022_PROGRAM_ID),
      createSetAuthorityInstruction(mintPk, payer, AuthorityType.MintTokens, null, [], TOKEN_2022_PROGRAM_ID),
    );
    if (platform && platformFeeSol > 0) {
      tx.add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: platform, lamports: Math.round(platformFeeSol * LAMPORTS_PER_SOL) }));
    }
    return finalize(tx, payer);
  }

  /** Checks that the mint exists, supply is fixed and the creator holds all of it. */
  async function verifyMint({ creator, mint }) {
    const mintPk = new PublicKey(mint);
    const info = await getMint(conn, mintPk, 'confirmed', TOKEN_2022_PROGRAM_ID).catch(() => null);
    if (!info) throw new Error('Token not found on-chain yet. Wait a few seconds and retry.');
    if (info.mintAuthority) throw new Error('Mint authority was not revoked.');
    if (info.supply !== RAW_SUPPLY) throw new Error('Unexpected supply.');
    const ata = getAssociatedTokenAddressSync(mintPk, new PublicKey(creator), false, TOKEN_2022_PROGRAM_ID);
    const bal = await conn.getTokenAccountBalance(ata).catch(() => null);
    if (!bal || BigInt(bal.value.amount) !== RAW_SUPPLY) throw new Error('Creator does not hold the full supply.');
  }

  /** Tx 2: one-sided DAMM v2 pool with the full supply, LP locked at creation. */
  async function buildPoolTx({ creator, mint, positionNft, startMcapSol, fees }) {
    const payer = new PublicKey(creator); const mintPk = new PublicKey(mint); const nft = new PublicKey(positionNft);
    const priceSol = (startMcapSol / Number(SUPPLY_WHOLE)).toFixed(18).replace(/\.?0+$/, '');
    const initSqrtPrice = getSqrtPriceFromPrice(priceSol, DECIMALS, SOL_DECIMALS);
    const tokenAAmount = new BN(RAW_SUPPLY.toString());
    const collectFeeMode = CollectFeeMode.OnlyB; // fees paid in SOL

    const liquidityDelta = cpAmm.preparePoolCreationSingleSide({
      tokenAAmount, minSqrtPrice: initSqrtPrice, maxSqrtPrice: MAX_SQRT_PRICE, initSqrtPrice, collectFeeMode,
    });
    // Extra args are accepted by newer SDKs and ignored by older ones.
    const baseFee = getBaseFeeParams(
      { baseFeeMode: BaseFeeMode.FeeTimeSchedulerExponential,
        feeTimeSchedulerParam: { startingFeeBps: fees.startBps, endingFeeBps: fees.endBps, numberOfPeriod: fees.periods, totalDuration: fees.seconds } },
      SOL_DECIMALS, ActivationType.Timestamp,
    );
    const { tx, pool, position } = await cpAmm.createCustomPool({
      payer, creator: payer, positionNft: nft, tokenAMint: mintPk, tokenBMint: NATIVE_MINT,
      tokenAAmount, tokenBAmount: new BN(0),
      sqrtMinPrice: initSqrtPrice, sqrtMaxPrice: MAX_SQRT_PRICE, initSqrtPrice, liquidityDelta,
      poolFees: { baseFee, compoundingFeeBps: 0, padding: 0, dynamicFee: getDynamicFeeParams(fees.endBps) },
      hasAlphaVault: false, collectFeeMode, activationPoint: null, activationType: ActivationType.Timestamp,
      tokenAProgram: TOKEN_2022_PROGRAM_ID, tokenBProgram: TOKEN_PROGRAM_ID, isLockLiquidity: true,
    });
    return { poolTx: await finalize(tx, payer), pool: pool.toBase58(), position: position.toBase58() };
  }

  /** After tx 2: confirm the pool is ours and the LP is fully locked. Returns a lock tx if not. */
  async function checkPool({ creator, mint, pool, position, positionNft }) {
    const ps = await cpAmm.fetchPoolState(new PublicKey(pool)).catch(() => null);
    if (!ps) throw new Error('Pool not found on-chain yet. Wait a few seconds and retry.');
    if (!ps.tokenAMint.equals(new PublicKey(mint)) || !ps.tokenBMint.equals(NATIVE_MINT)) throw new Error('Pool does not match this token.');
    const pos = await cpAmm.fetchPositionState(new PublicKey(position));
    const unlocked = new BN(pos.unlockedLiquidity.toString());
    if (unlocked.isZero()) return { locked: true };
    const lockTx = await cpAmm.permanentLockPosition({
      owner: new PublicKey(creator), pool: new PublicKey(pool), position: new PublicKey(position),
      positionNftAccount: derivePositionNftAccount(new PublicKey(positionNft)), unlockedLiquidity: unlocked,
    });
    return { locked: false, lockTx: await finalize(lockTx, new PublicKey(creator)) };
  }

  /** Claim LP trading fees to the position owner. */
  async function buildClaimTx({ owner, pool, position }) {
    const ownerPk = new PublicKey(owner);
    const ps = await cpAmm.fetchPoolState(new PublicKey(pool));
    const pos = await cpAmm.fetchPositionState(new PublicKey(position));
    const progOf = async (m) => (await conn.getAccountInfo(m)).owner;
    const tx = await cpAmm.claimPositionFee2({
      receiver: ownerPk, feePayer: ownerPk, owner: ownerPk, pool: new PublicKey(pool), position: new PublicKey(position),
      positionNftAccount: derivePositionNftAccount(pos.nftMint),
      tokenAMint: ps.tokenAMint, tokenBMint: ps.tokenBMint, tokenAVault: ps.tokenAVault, tokenBVault: ps.tokenBVault,
      tokenAProgram: await progOf(ps.tokenAMint), tokenBProgram: await progOf(ps.tokenBMint),
    });
    return finalize(tx, ownerPk);
  }

  const pumpswap = makePumpSwap({ conn, finalize, platform, platformFeeSol });
  const meteora = { buildTokenTx, verifyMint, buildPoolTx, checkPool };
  // venue -> builders with the same shape
  const venue = (v) => (v === 'pumpswap' ? pumpswap : meteora);
  return { conn, venue, buildClaimTx, derivePositionAddress };
}

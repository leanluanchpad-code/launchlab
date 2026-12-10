// Step 2: open a Meteora DAMM v2 pool (TOKEN / SOL) seeded with ONLY the token.
// The position's range starts at the launch price and runs to max price, so
// the pool holds zero SOL at launch and the price can only go up from there
// as people buy. There is no bonding curve and nothing to migrate later.

import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from "@solana/web3.js";
import { NATIVE_MINT, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getMint } from "@solana/spl-token";
import BN from "bn.js";
import {
  ActivationType, BaseFeeMode, CollectFeeMode, CpAmm, MAX_SQRT_PRICE,
  derivePositionNftAccount, getBaseFeeParams, getDynamicFeeParams, getSqrtPriceFromPrice,
} from "@meteora-ag/cp-amm-sdk";

const SOL_DECIMALS = 9;

export interface FeeConfig {
  antiSnipeStartBps: number; // fee right at launch (5000 = 50%)
  endFeeBps: number;         // fee after the decay finishes (100 = 1%)
  decayPeriods: number;
  decaySeconds: number;
  dynamicFee: boolean;
  collectFeesIn: "SOL" | "BOTH";
}

export interface SeededPool {
  pool: PublicKey;
  position: PublicKey;
  positionNft: PublicKey;
  positionNftAccount: PublicKey;
  liquidityDelta: string;
  lockedForever: boolean;
  signatures: string[];
}

export async function seedSingleSidedPool(
  conn: Connection,
  payer: Keypair,
  p: {
    mint: PublicKey;
    decimals: number;
    rawPoolAmount: bigint;
    startPriceSol: string;
    fees: FeeConfig;
    activateAtUnixSeconds: number | null;
    lockForever: boolean;
  },
): Promise<SeededPool> {
  const cpAmm = new CpAmm(conn);
  const positionNftKp = Keypair.generate();
  const collectFeeMode = p.fees.collectFeesIn === "SOL" ? CollectFeeMode.OnlyB : CollectFeeMode.BothToken;

  // Price is quoted as SOL per token (token = A, SOL = B).
  // For a one-sided token-A position the initial price MUST equal the range minimum.
  const initSqrtPrice = getSqrtPriceFromPrice(p.startPriceSol, p.decimals, SOL_DECIMALS);
  const tokenAAmount = new BN(p.rawPoolAmount.toString());

  const mintInfo = await getMint(conn, p.mint, "confirmed", TOKEN_2022_PROGRAM_ID);
  const { epoch } = await conn.getEpochInfo();

  const liquidityDelta = cpAmm.preparePoolCreationSingleSide({
    tokenAAmount,
    minSqrtPrice: initSqrtPrice,
    maxSqrtPrice: MAX_SQRT_PRICE,
    initSqrtPrice,
    tokenAInfo: { mint: mintInfo, currentEpoch: epoch },
    collectFeeMode,
  });

  // Anti-snipe: fee starts high and decays exponentially to the end fee.
  // Extra args (quote decimals, activation type) are accepted by newer SDK
  // versions and ignored by versions that take only the config object.
  const baseFee = (getBaseFeeParams as any)(
    {
      baseFeeMode: BaseFeeMode.FeeTimeSchedulerExponential,
      feeTimeSchedulerParam: {
        startingFeeBps: p.fees.antiSnipeStartBps,
        endingFeeBps: p.fees.endFeeBps,
        numberOfPeriod: p.fees.decayPeriods,
        totalDuration: p.fees.decaySeconds,
      },
    },
    SOL_DECIMALS,
    ActivationType.Timestamp,
  );
  const dynamicFee = p.fees.dynamicFee ? getDynamicFeeParams(p.fees.endFeeBps) : null;

  const { tx, pool, position } = await cpAmm.createCustomPool({
    payer: payer.publicKey,
    creator: payer.publicKey,
    positionNft: positionNftKp.publicKey,
    tokenAMint: p.mint,
    tokenBMint: NATIVE_MINT,
    tokenAAmount,
    tokenBAmount: new BN(0),
    sqrtMinPrice: initSqrtPrice,
    sqrtMaxPrice: MAX_SQRT_PRICE,
    initSqrtPrice,
    liquidityDelta,
    poolFees: { baseFee, compoundingFeeBps: 0, padding: 0, dynamicFee } as any,
    hasAlphaVault: false,
    collectFeeMode,
    activationPoint: p.activateAtUnixSeconds ? new BN(p.activateAtUnixSeconds) : null,
    activationType: ActivationType.Timestamp,
    tokenAProgram: TOKEN_2022_PROGRAM_ID,
    tokenBProgram: TOKEN_PROGRAM_ID,
    isLockLiquidity: p.lockForever,
  } as any);

  const signatures = [await sendAndConfirmTransaction(conn, tx, [payer, positionNftKp])];
  const positionNftAccount = derivePositionNftAccount(positionNftKp.publicKey);

  // Belt and braces: confirm the liquidity really is permanently locked.
  // If the create-time flag didn't lock it, lock whatever is still unlocked.
  let lockedForever = false;
  if (p.lockForever) {
    const pos: any = await cpAmm.fetchPositionState(position);
    const unlocked = new BN(pos.unlockedLiquidity.toString());
    if (!unlocked.isZero()) {
      const lockTx = await cpAmm.permanentLockPosition({
        owner: payer.publicKey,
        pool,
        position,
        positionNftAccount,
        unlockedLiquidity: unlocked,
      } as any);
      signatures.push(await sendAndConfirmTransaction(conn, lockTx as any, [payer]));
    }
    const after: any = await cpAmm.fetchPositionState(position);
    lockedForever = new BN(after.unlockedLiquidity.toString()).isZero()
      && !new BN(after.permanentLockedLiquidity.toString()).isZero();
    if (!lockedForever) throw new Error(`Position ${position.toBase58()} is not fully locked. Check it on-chain.`);
  }

  return {
    pool,
    position,
    positionNft: positionNftKp.publicKey,
    positionNftAccount,
    liquidityDelta: liquidityDelta.toString(),
    lockedForever,
    signatures,
  };
}

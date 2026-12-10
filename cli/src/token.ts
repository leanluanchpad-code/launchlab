// Step 1: create a Token-2022 mint with on-chain metadata, mint the full supply
// to the creator, and revoke the mint authority so supply is fixed forever.
// No freeze authority is ever set.

import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  AuthorityType, ExtensionType, LENGTH_SIZE, TOKEN_2022_PROGRAM_ID, TYPE_SIZE,
  createAssociatedTokenAccountIdempotentInstruction, createInitializeMetadataPointerInstruction,
  createInitializeMintInstruction, createMintToInstruction, createSetAuthorityInstruction,
  getAssociatedTokenAddressSync, getMintLen,
} from "@solana/spl-token";
import { createInitializeInstruction, pack, type TokenMetadata } from "@solana/spl-token-metadata";

export interface CreatedToken {
  mint: PublicKey;
  creatorAta: PublicKey;
  signature: string;
}

export async function createFixedSupplyToken(
  conn: Connection,
  payer: Keypair,
  t: { name: string; symbol: string; uri: string; decimals: number; rawSupply: bigint },
): Promise<CreatedToken> {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;

  const metadata: TokenMetadata = {
    mint,
    updateAuthority: payer.publicKey,
    name: t.name,
    symbol: t.symbol,
    uri: t.uri,
    additionalMetadata: [],
  };

  // The mint account is created at the base size; the metadata init reallocs,
  // so we pre-fund rent for the final size.
  const mintLen = getMintLen([ExtensionType.MetadataPointer]);
  const metadataLen = TYPE_SIZE + LENGTH_SIZE + pack(metadata).length;
  const lamports = await conn.getMinimumBalanceForRentExemption(mintLen + metadataLen);

  const creatorAta = getAssociatedTokenAddressSync(mint, payer.publicKey, false, TOKEN_2022_PROGRAM_ID);

  const tx = new Transaction().add(
    SystemProgram.createAccount({
      fromPubkey: payer.publicKey,
      newAccountPubkey: mint,
      space: mintLen,
      lamports,
      programId: TOKEN_2022_PROGRAM_ID,
    }),
    createInitializeMetadataPointerInstruction(mint, payer.publicKey, mint, TOKEN_2022_PROGRAM_ID),
    createInitializeMintInstruction(mint, t.decimals, payer.publicKey, null, TOKEN_2022_PROGRAM_ID),
    createInitializeInstruction({
      programId: TOKEN_2022_PROGRAM_ID,
      metadata: mint,
      updateAuthority: payer.publicKey,
      mint,
      mintAuthority: payer.publicKey,
      name: t.name,
      symbol: t.symbol,
      uri: t.uri,
    }),
    createAssociatedTokenAccountIdempotentInstruction(
      payer.publicKey, creatorAta, payer.publicKey, mint, TOKEN_2022_PROGRAM_ID,
    ),
    createMintToInstruction(mint, creatorAta, payer.publicKey, t.rawSupply, [], TOKEN_2022_PROGRAM_ID),
    // Fixed supply: nobody can ever mint more.
    createSetAuthorityInstruction(mint, payer.publicKey, AuthorityType.MintTokens, null, [], TOKEN_2022_PROGRAM_ID),
  );

  const signature = await sendAndConfirmTransaction(conn, tx, [payer, mintKp]);
  return { mint, creatorAta, signature };
}

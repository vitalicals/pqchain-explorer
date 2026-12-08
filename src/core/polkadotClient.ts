import { ApiPromise, WsProvider } from "@polkadot/api";
import { u8aToHex } from "@polkadot/util";
import { pqchainSignedExtensions, pqchainTypes } from "./chaintypes";
import type { BlockSummary, ChainOverview } from "./types";

const POW_ENGINE_ID = "pow_";

function decodePreDigest(bytes: Uint8Array): { authorId: string; declaredLock?: string } | undefined {
  if (bytes.length < 33) return undefined;
  const authorId = u8aToHex(bytes.slice(0, 32));
  let declaredLock: string | undefined;
  if (bytes[32] === 1 && bytes.length >= 69) {
    const txid = u8aToHex(bytes.slice(33, 65));
    const vout = new DataView(bytes.buffer, bytes.byteOffset + 65, 4).getUint32(0, true);
    declaredLock = `${txid}:${vout}`;
  }
  return { authorId, declaredLock };
}

function decodeSealDigest(bytes: Uint8Array): { nonce: string; sealPubkeyPrefix: string } | undefined {
  if (bytes.length < 72) return undefined;
  const nonce = new DataView(bytes.buffer, bytes.byteOffset + 32, 8).getBigUint64(0, true).toString();
  const sealPubkeyPrefix = u8aToHex(bytes.slice(40, 72));
  return { nonce, sealPubkeyPrefix };
}

/**
 * Direct `@polkadot/api` client for live devnet / node inspection.
 */
export class PolkadotLiveClient {
  private api: ApiPromise | null = null;

  async connect(wsUrl: string): Promise<ApiPromise> {
    if (this.api && this.api.isConnected) return this.api;
    const provider = new WsProvider(wsUrl);
    this.api = await ApiPromise.create({
      provider,
      types: pqchainTypes,
      signedExtensions: pqchainSignedExtensions,
    });
    return this.api;
  }

  async disconnect(): Promise<void> {
    if (this.api) {
      await this.api.disconnect();
      this.api = null;
    }
  }

  async fetchOverview(wsUrl: string): Promise<ChainOverview> {
    const api = await this.connect(wsUrl);
    const [header, issuance, props, genesis] = await Promise.all([
      api.rpc.chain.getHeader(),
      api.query.balances.totalIssuance(),
      api.rpc.system.properties(),
      api.rpc.chain.getBlockHash(0),
    ]);

    let target: string | undefined;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      target = await (api.rpc as any).pqpow?.currentTarget?.();
    } catch {
      target = undefined;
    }

    const symbols = props.tokenSymbol.unwrapOrDefault();
    const decimals = props.tokenDecimals.unwrapOrDefault();

    return {
      latestBlockHeight: header.number.toNumber(),
      totalExtrinsics: 0,
      totalTransfers: 0,
      totalAccounts: 0,
      totalIssuance: issuance.toString(),
      activeBtcStakeCount: 0,
      activeBtcStakeSat: "0",
      latestPowTarget: target?.toString(),
      genesisHash: genesis.toHex(),
      tokenSymbol: symbols[0]?.toString() ?? "MINI",
      tokenDecimals: decimals[0]?.toNumber() ?? 0,
      source: "live-rpc",
    };
  }

  async subscribeBlocks(
    wsUrl: string,
    onBlock: (block: BlockSummary) => void
  ): Promise<() => void> {
    const api = await this.connect(wsUrl);
    const unsub = await api.rpc.chain.subscribeNewHeads(async (header) => {
      const hash = header.hash.toHex();
      const signedBlock = await api.rpc.chain.getBlock(hash);
      let authorId: string | undefined;
      let declaredLock: string | undefined;
      let powNonce: string | undefined;
      let sealPubkeyPrefix: string | undefined;

      for (const log of header.digest.logs) {
        if (log.isPreRuntime && log.asPreRuntime[0].toUtf8() === POW_ENGINE_ID) {
          const pre = decodePreDigest(log.asPreRuntime[1].toU8a(true));
          if (pre) {
            authorId = pre.authorId;
            declaredLock = pre.declaredLock;
          }
        } else if (log.isSeal && log.asSeal[0].toUtf8() === POW_ENGINE_ID) {
          const seal = decodeSealDigest(log.asSeal[1].toU8a(true));
          if (seal) {
            powNonce = seal.nonce;
            sealPubkeyPrefix = seal.sealPubkeyPrefix;
          }
        }
      }

      onBlock({
        height: header.number.toNumber(),
        hash,
        parentHash: header.parentHash.toHex(),
        extrinsicCount: signedBlock.block.extrinsics.length,
        authorId,
        declaredLock,
        powNonce,
        sealPubkeyPrefix,
      });
    });
    return unsub;
  }
}

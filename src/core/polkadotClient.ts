import { ApiPromise, WsProvider } from "@polkadot/api";
import { u8aToHex } from "@polkadot/util";
import { xxhashAsU8a } from "@polkadot/util-crypto";
import { pqchainSignedExtensions, pqchainTypes } from "./chaintypes";
import type {
  AccountSummary,
  BlockSummary,
  BtcStakeItem,
  ChainOverview,
  ExtrinsicSummary,
} from "./types";

const POW_ENGINE_ID = "pow_";

/**
 * Default number of recent blocks backfilled from RPC on startup
 * (SubQuery remains the source for full history).
 */
const RECENT_BLOCK_COUNT = 200;

/** Wire sizes of the on-chain `PqSignature` (`primitives/pq-accounts`). */
const PQ_PUBLIC_KEY_LEN = 1952;
const PQ_SIGNATURE_LEN = 3309;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

/** Read a SCALE compact integer, returning the value and the next offset. */
function readCompact(bytes: Uint8Array, offset: number): { value: number; offset: number } {
  const b0 = bytes[offset];
  const mode = b0 & 0b11;
  if (mode === 0b00) return { value: b0 >>> 2, offset: offset + 1 };
  if (mode === 0b01) return { value: ((bytes[offset + 1] << 8) | b0) >>> 2, offset: offset + 2 };
  if (mode === 0b10) {
    let v = 0;
    for (let i = 3; i >= 0; i -= 1) v = v * 256 + bytes[offset + i];
    return { value: Math.floor(v / 4), offset: offset + 4 };
  }
  throw new Error("unsupported compact encoding (big-integer mode)");
}

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex.replace(/^0x/, ""), "hex"));
}

/** Bitcoin display order (bitcoind RPC / block explorers show hashes
 *  byte-reversed relative to the SCALE/internal order stored on-chain). */
function btcDisplayHex(internalHex: string): string {
  return u8aToHex(hexToBytes(internalHex).slice().reverse());
}

function readU32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true);
}

function readU64(bytes: Uint8Array, offset: number): bigint {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 8).getBigUint64(0, true);
}

/**
 * PQC-PoW `PreDigest` (SCALE, `pq-pow` pallet):
 *   author_id(32) ++ Option<(txid(32), vout(u32))> ++ extra_root(32)
 */
function decodePreDigest(bytes: Uint8Array): { authorId?: string; declaredLock?: string } {
  if (bytes.length < 33) return {};
  const authorId = u8aToHex(bytes.slice(0, 32));
  let declaredLock: string | undefined;
  // Option::Some((txid, vout)): variant byte 1, txid(32) + vout(u32 LE) at 33..69.
  if (bytes[32] === 1 && bytes.length >= 69) {
    const txid = btcDisplayHex(u8aToHex(bytes.slice(33, 65)));
    const vout = new DataView(bytes.buffer, bytes.byteOffset + 65, 4).getUint32(0, true);
    declaredLock = `${txid}:${vout}`;
  }
  return { authorId, declaredLock };
}

/**
 * PQC-PoW `SealDigest` (SCALE, `pq-pow` pallet):
 *   pre_hash(32) ++ nonce(u64 LE) ++ seal_pubkey(1952) ++ seal(3309)
 */
function decodeSealDigest(bytes: Uint8Array): { powNonce?: string; sealPubkeyPrefix?: string } {
  if (bytes.length < 40) return {};
  const powNonce = new DataView(bytes.buffer, bytes.byteOffset + 32, 8)
    .getBigUint64(0, true)
    .toString();
  // Display only the ML-DSA-65 pubkey prefix (first 32 bytes of 1952).
  const sealPubkeyPrefix = bytes.length >= 72 ? u8aToHex(bytes.slice(40, 72)) : undefined;
  return { powNonce, sealPubkeyPrefix };
}

export interface PowDigestInfo {
  authorId?: string;
  declaredLock?: string;
  powNonce?: string;
  sealPubkeyPrefix?: string;
}

/**
 * Parse a RAW (undecoded) `chain_getHeader` JSON result. Avoids the
 * decorated `api.rpc.chain.getHeader(hash)`, which internally runs
 * `state_getRuntimeVersion` at the queried block and fails for blocks whose
 * state has been pruned. Digest item wire format:
 *   variant(u8) ++ engine(4) ++ compactLen ++ payload
 */
function parseRawHeader(
  raw: any,
  blockHash: string
): { height: number; parentHash: string; digestInfo: PowDigestInfo } {
  const info: PowDigestInfo = {};
  for (const logHex of raw?.digest?.logs ?? []) {
    try {
      const b = hexToBytes(logHex);
      if (b.length < 6) continue;
      const variant = b[0];
      const engine = Buffer.from(b.slice(1, 5)).toString("latin1");
      if (engine !== POW_ENGINE_ID) continue;
      const rest = b.slice(5);
      const { value: len, offset } = readCompact(rest, 0);
      const payload = rest.slice(offset, offset + len);
      if (variant === 6) Object.assign(info, decodePreDigest(payload));
      else if (variant === 5) Object.assign(info, decodeSealDigest(payload));
    } catch {
      // Ignore malformed digest items.
    }
  }
  return {
    height: parseInt(String(raw?.number ?? "0x0"), 16),
    parentHash: String(raw?.parentHash ?? ""),
    digestInfo: info,
  };
}

/** Extract PQC-PoW PreDigest/SealDigest info from a Substrate header. */
export function decodePowDigests(header: any): PowDigestInfo {
  const info: PowDigestInfo = {};
  for (const log of header.digest.logs) {
    if (log.isPreRuntime && log.asPreRuntime[0].toUtf8() === POW_ENGINE_ID) {
      Object.assign(info, decodePreDigest(log.asPreRuntime[1].toU8a(true)));
    } else if (log.isSeal && log.asSeal[0].toUtf8() === POW_ENGINE_ID) {
      Object.assign(info, decodeSealDigest(log.asSeal[1].toU8a(true)));
    }
  }
  return info;
}

/**
 * Manually decode one raw extrinsic. The runtime's `Signature` enum embeds
 * `[u8; 3309]` / `[u8; 1952]` arrays, which @polkadot/api cannot extract
 * from metadata (its fixed-array limit is 2048) — so the signature block is
 * skipped by wire size and only the call is decoded through the metadata
 * registry.
 *
 * Layout: compactLen ++ versionByte ++ [account(32) ++ Signature ++ era ++
 * nonce] ++ call, where Signature is the runtime enum
 *   0 = Explicit(PqSignature): publicKey(1952) ++ signature(3309)
 *   1 = OnChain(sig): signature(3309)
 */
function decodeRawExtrinsic(
  api: ApiPromise,
  hex: string,
  height: number,
  index: number,
  success: boolean
): ExtrinsicSummary {
  const raw = Uint8Array.from(Buffer.from(hex.replace(/^0x/, ""), "hex"));
  const len = readCompact(raw, 0);
  const total = len.offset + len.value;
  let o = len.offset;
  const version = raw[o];
  o += 1;
  const isSigned = (version & 0b1000_0000) !== 0;
  let signer: string | undefined;
  if (isSigned) {
    o += 1; // MultiAddress variant byte (Id = 0x00)
    signer = u8aToHex(raw.slice(o, o + 32)); // AccountId32 sender
    o += 32;
    const sigVariant = raw[o];
    if (sigVariant === 0) {
      // Explicit(PqSignature): publicKey(1952) ++ signature(3309)
      o += 1 + PQ_PUBLIC_KEY_LEN + PQ_SIGNATURE_LEN;
    } else if (sigVariant === 1) {
      // OnChain(signature)
      o += 1 + PQ_SIGNATURE_LEN;
    } else {
      throw new Error(`unknown Signature variant ${sigVariant}`);
    }
    // Era: one byte when immortal (0x00), two bytes when mortal.
    o += raw[o] === 0 ? 1 : 2;
    o = readCompact(raw, o).offset; // nonce
  }
  let section = "unknown";
  let method = "unknown";
  try {
    const call = api.createType("Call", raw.slice(o, total));
    section = call.section?.toString() ?? section;
    method = call.method?.toString() ?? method;
  } catch {
    // Leave unknown on decode failure.
  }
  return {
    id: `${height}-${index}`,
    blockHeight: height,
    index,
    hash: u8aToHex(raw.slice(0, total)),
    signer,
    section,
    method,
    byteLength: raw.length,
    success,
  };
}

/**
 * Direct `@polkadot/api` client for live devnet / node inspection.
 * Powers the full Explorer UI when the SubQuery indexer is not running.
 */
export class PolkadotLiveClient {
  private api: ApiPromise | null = null;
  private provider: WsProvider | null = null;
  private connectPromise: Promise<ApiPromise> | null = null;

  async connect(wsUrl: string, timeoutMs = 20000): Promise<ApiPromise> {
    if (this.api && this.api.isConnected) return this.api;
    // Guard against concurrent first connects creating multiple providers.
    if (!this.connectPromise) {
      this.provider = new WsProvider(wsUrl);
      this.connectPromise = withTimeout(
        ApiPromise.create({
          provider: this.provider,
          types: pqchainTypes,
          signedExtensions: pqchainSignedExtensions,
        }),
        timeoutMs,
        `Connecting to ${wsUrl}`
      ).then(async (api) => {
        // Align SS58 rendering with the chain default (devnet = prefix 42,
        // matching pqchain-wallet) unless the node reports its own format.
        try {
          const props: any = await api.rpc.system.properties();
          const reported = props.ss58Format?.unwrapOrDefault?.();
          const fmt = Number(reported) || 42;
          api.registry.setChainProperties(
            api.createType(
              "ChainProperties",
              { ss58Format: fmt } as any
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ) as any
          );
        } catch {
          // Keep the registry default.
        }
        this.api = api;
        return api;
      });
    }
    return this.connectPromise;
  }

  /** Raw RPC call via the held provider (bypasses metadata decoding). */
  private async rawSend<T = any>(method: string, params: unknown[]): Promise<T> {
    if (!this.provider) throw new Error("provider not connected");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (await (this.provider as any).send(method, params)) as T;
  }

  /** Raw `chain_getBlock` (bypasses metadata extrinsic decoding). */
  private async fetchRawBlock(_api: ApiPromise, hash: string): Promise<string[]> {
    const res = await this.rawSend<any>("chain_getBlock", [hash]);
    return res?.block?.extrinsics ?? [];
  }

  async disconnect(): Promise<void> {
    this.connectPromise = null;
    if (this.api) {
      await this.api.disconnect();
      this.api = null;
    }
  }

  /** Fetch chain overview straight from node RPC (no indexer required). */
  async fetchOverview(wsUrl: string): Promise<ChainOverview> {
    const api = await this.connect(wsUrl);
    const [header, issuance, props, genesis] = await Promise.all([
      api.rpc.chain.getHeader(),
      api.query.balances.totalIssuance(),
      api.rpc.system.properties(),
      api.rpc.chain.getBlockHash(0),
    ]);

    // `pqpow_*` custom RPC (exposed by the node since issue #30). Called
    // via raw provider send — polkadot-js does not decorate custom methods.
    let target: string | undefined;
    try {
      target = await this.rawSend<string>("pqpow_currentTarget", []);
    } catch {
      target = undefined;
    }

    // BTC light client tip: `([u8; 32], u32, u128)` best tip storage.
    let latestBtcTipHeight: number | undefined;
    let latestBtcTipHash: string | undefined;
    try {
      const tip = await api.query.lightClient.bestTip();
      const [hash, height] = tip as any;
      if (height && !height.isEmpty) {
        latestBtcTipHeight = Number(height);
        latestBtcTipHash = btcDisplayHex(
          u8aToHex(hash?.toU8a?.(true) ?? new Uint8Array())
        );
      }
    } catch {
      // pallet not reachable — leave undefined
    }

    // Total accounts (dev-scale chains only).
    let totalAccounts = 0;
    try {
      totalAccounts = (await api.query.system.account.entries()).length;
    } catch {
      totalAccounts = 0;
    }

    const symbols = props.tokenSymbol.unwrapOrDefault();
    const decimals = props.tokenDecimals.unwrapOrDefault();

    return {
      latestBlockHeight: header.number.toNumber(),
      totalExtrinsics: null,
      totalTransfers: null,
      totalAccounts,
      totalIssuance: issuance.toString(),
      activeBtcStakeCount: 0,
      activeBtcStakeSat: "0",
      latestBtcTipHeight,
      latestBtcTipHash,
      latestPowTarget: target?.toString(),
      genesisHash: genesis.toHex(),
      tokenSymbol: symbols[0]?.toString() ?? "MINI",
      tokenDecimals: decimals[0]?.toNumber() ?? 0,
      source: "live-rpc",
    };
  }

  /**
   * Enumerate the active BTC `stake-lock-v1` registry from runtime storage.
   *
   * Uses raw storage reads (`state_getPairs` on `Registry::StakeByOutpoint`)
   * with manual SCALE decoding — the metadata-driven path chokes on the
   * tuple map value.
   * `StakeLock` wire layout (all fixed size):
   *   txid(32) ++ vout(u32) ++ account(32) ++ amount_sat(u64) ++
   *   lock_until(u32) ++ inclusion_block(32) ++ registered_height(u32) ++
   *   scheme_tag(u8)
   */
  async fetchBtcStakes(wsUrl: string): Promise<BtcStakeItem[]> {
    await this.connect(wsUrl);
    const prefix = new Uint8Array([
      ...xxhashAsU8a("Registry", 128),
      ...xxhashAsU8a("StakeByOutpoint", 128),
    ]);
    const pairs = await this.rawSend<[string, string][]>("state_getPairs", [
      u8aToHex(prefix),
    ]);
    const stakes: BtcStakeItem[] = [];
    for (const [, valueHex] of pairs ?? []) {
      try {
        const v = hexToBytes(valueHex);
        if (v.length < 117) continue;
        const txid = u8aToHex(v.slice(0, 32));
        const vout = readU32(v, 32);
        const account = u8aToHex(v.slice(36, 68));
        const amountSat = readU64(v, 68).toString();
        const lockUntil = readU32(v, 76);
        const registeredHeight = readU32(v, 112);
        stakes.push({
          id: `${txid}:${vout}`,
          txid: btcDisplayHex(txid),
          vout,
          accountId: account,
          amountSat,
          lockUntil,
          registeredAtBlock: registeredHeight,
          status: "Active",
        });
      } catch {
        // Skip malformed entries.
      }
    }
    return stakes;
  }

  /** Decode one block (digests + extrinsics) at the given height. */
  async fetchBlockAt(
    api: ApiPromise,
    height: number
  ): Promise<{ block: BlockSummary; extrinsics: ExtrinsicSummary[] } | null> {
    const hash = await api.rpc.chain.getBlockHash(height);
    if (hash.isEmpty) return null;
    const blockHash = hash.toHex();
    const [rawHeader, extrinsicsHex, allEvents] = (await Promise.all([
      // Raw header: the decorated getHeader(hash) fails on pruned blocks.
      this.rawSend<any>("chain_getHeader", [blockHash]),
      this.fetchRawBlock(api, blockHash),
      // Ancient blocks have pruned state — events (and therefore success
      // flags) are unavailable there; the body itself is always kept.
      api.query.system.events
        .at(hash)
        .catch(() => [] as any[]),
    ])) as unknown as [any, string[], any[]];

    const { height: parsedHeight, parentHash, digestInfo } = parseRawHeader(rawHeader, blockHash);
    const eventsKnown = allEvents.length > 0;

    const extrinsics: ExtrinsicSummary[] = extrinsicsHex.map((hex, index) => {
      const success = eventsKnown
        ? allEvents.some((rec: any) => {
            if (!rec.phase.isApplyExtrinsic || Number(rec.phase.asApplyExtrinsic) !== index) {
              return false;
            }
            return rec.event.section === "system" && rec.event.method === "ExtrinsicSuccess";
          })
        : true;
      return decodeRawExtrinsic(api, hex, height, index, success);
    });

    return {
      block: {
        height: parsedHeight || height,
        hash: blockHash,
        parentHash,
        extrinsicCount: extrinsicsHex.length,
        ...digestInfo,
      },
      extrinsics,
    };
  }

  /**
   * Backfill the most recent `count` blocks via RPC so the UI shows
   * history immediately (instead of waiting for new head events).
   */
  async fetchRecentBlocks(
    wsUrl: string,
    count = RECENT_BLOCK_COUNT
  ): Promise<{ blocks: BlockSummary[]; extrinsics: ExtrinsicSummary[] }> {
    const api = await this.connect(wsUrl);
    const head = (await api.rpc.chain.getHeader()).number.toNumber();
    const start = Math.max(1, head - count + 1);
    const blocks: BlockSummary[] = [];
    const extrinsics: ExtrinsicSummary[] = [];
    for (let h = head; h >= start; h -= 1) {
      try {
        const result = await this.fetchBlockAt(api, h);
        if (result) {
          blocks.push(result.block);
          extrinsics.push(...result.extrinsics);
        }
      } catch {
        // Skip transient failures for individual blocks.
      }
    }
    blocks.sort((a, b) => b.height - a.height);
    extrinsics.sort(
      (a, b) => b.blockHeight - a.blockHeight || a.index - b.index
    );
    return { blocks, extrinsics };
  }

  /** Look up an account by SS58 address or `0x` hex (32 bytes). */
  async fetchAccount(wsUrl: string, query: string): Promise<AccountSummary | null> {
    const api = await this.connect(wsUrl);
    const trimmed = query.trim();
    let idCodec;
    try {
      idCodec = api.createType("AccountId32", trimmed);
    } catch {
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const info: any = await api.query.system.account(idCodec);
    const id = u8aToHex(idCodec.toU8a(true));
    return {
      id,
      source: "live-rpc",
      ss58: idCodec.toString(),
      freeBalance: info.data?.free?.toString() ?? "0",
      reservedBalance: info.data?.reserved?.toString() ?? "0",
      nonce: Number(info.nonce),
      consumers: Number(info.consumers),
    };
  }

  /** Fetch a block (by height or hash) and its extrinsics for the detail modal. */
  async fetchBlockDetail(
    wsUrl: string,
    by: { height: number } | { hash: string }
  ): Promise<{ block: BlockSummary; extrinsics: ExtrinsicSummary[] } | null> {
    const api = await this.connect(wsUrl);
    if ("height" in by) return this.fetchBlockAt(api, by.height);
    try {
      const header = await api.rpc.chain.getHeader(by.hash);
      return this.fetchBlockAt(api, header.number.toNumber());
    } catch {
      return null;
    }
  }

  async subscribeBlocks(
    wsUrl: string,
    onBlock: (block: BlockSummary, extrinsics: ExtrinsicSummary[]) => void
  ): Promise<() => void> {
    const api = await this.connect(wsUrl);
    const unsub = await api.rpc.chain.subscribeNewHeads(async (header) => {
      const hash = header.hash.toHex();
      try {
        const [extrinsicsHex, allEvents] = (await Promise.all([
          this.fetchRawBlock(api, hash),
          api.query.system.events.at(hash),
        ])) as unknown as [string[], any[]];
        const height = header.number.toNumber();
        const extrinsics: ExtrinsicSummary[] = extrinsicsHex.map((hex, index) => {
          const success = allEvents.some((rec: any) => {
            if (!rec.phase.isApplyExtrinsic || Number(rec.phase.asApplyExtrinsic) !== index) {
              return false;
            }
            return rec.event.section === "system" && rec.event.method === "ExtrinsicSuccess";
          });
          return decodeRawExtrinsic(api, hex, height, index, success);
        });

        onBlock(
          {
            height,
            hash,
            parentHash: header.parentHash.toHex(),
            extrinsicCount: extrinsicsHex.length,
            ...decodePowDigests(header),
          },
          extrinsics
        );
      } catch {
        // Transient decode/RPC failure for one block — keep streaming.
      }
    });
    return unsub;
  }
}

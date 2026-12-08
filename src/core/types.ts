export interface ChainOverview {
  latestBlockHeight: number;
  /** Indexer-only aggregates; `null` when running in live RPC mode. */
  totalExtrinsics: number | null;
  /** Indexer-only aggregates; `null` when running in live RPC mode. */
  totalTransfers: number | null;
  totalAccounts: number;
  totalIssuance: string;
  activeBtcStakeCount: number;
  activeBtcStakeSat: string;
  latestBtcTipHeight?: number;
  latestBtcTipHash?: string;
  latestPowTarget?: string;
  genesisHash?: string;
  tokenSymbol: string;
  tokenDecimals: number;
  source: "indexer" | "live-rpc";
}

export interface BlockSummary {
  height: number;
  hash: string;
  parentHash: string;
  timestamp?: string;
  extrinsicCount: number;
  authorId?: string;
  declaredLock?: string;
  powNonce?: string;
  sealPubkeyPrefix?: string;
  rewardAmount?: string;
}

export interface ExtrinsicSummary {
  id: string;
  blockHeight: number;
  index: number;
  hash: string;
  signer?: string;
  section: string;
  method: string;
  byteLength: number;
  success: boolean;
  /** False for ancient blocks whose event state is pruned (status unknown). */
  successKnown?: boolean;
  timestamp?: string;
}

export interface BtcStakeItem {
  id: string;
  txid: string;
  vout: number;
  accountId: string;
  amountSat: string;
  lockUntil?: number;
  registeredAtBlock?: number;
  status: string;
  /** Indexer-only; live RPC mode cannot enumerate removed stakes. */
  removedAtBlock?: number;
}

/**
 * Account lookup result. In live RPC mode only the on-chain state
 * (balance / nonce / consumers) is available; indexer statistics are
 * populated when SubQuery is running.
 */
export interface AccountSummary {
  /** Canonical `0x` hex of the AccountId32. */
  id: string;
  source: "indexer" | "live-rpc";
  /** SS58 rendering (live RPC mode only). */
  ss58?: string;
  freeBalance?: string;
  reservedBalance?: string;
  nonce?: number;
  consumers?: number;
  /** Indexer-only statistics. */
  txCount?: number;
  minedBlockCount?: number;
  totalReward?: string;
  lastActiveBlock?: number;
}

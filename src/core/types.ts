export interface ChainOverview {
  latestBlockHeight: number;
  totalExtrinsics: number;
  totalTransfers: number;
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
  timestamp?: string;
}

export interface BtcStakeItem {
  id: string;
  txid: string;
  vout: number;
  accountId: string;
  amountSat: string;
  status: string;
  registeredAtBlock: number;
  removedAtBlock?: number;
}

export interface AccountSummary {
  id: string;
  freeBalance?: string;
  nonce?: number;
  txCount: number;
  minedBlockCount: number;
  totalReward: string;
  lastActiveBlock: number;
}

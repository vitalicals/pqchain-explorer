import type {
  AccountSummary,
  BlockSummary,
  BtcStakeItem,
  ChainOverview,
  ExtrinsicSummary,
} from "./types";

async function gqlFetch<T>(endpoint: string, query: string, variables?: Record<string, unknown>): Promise<T> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`GraphQL HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(json.errors[0].message);
  }
  return json.data as T;
}

export async function fetchIndexerDashboard(endpoint: string): Promise<{
  overview: ChainOverview;
  blocks: BlockSummary[];
  extrinsics: ExtrinsicSummary[];
  stakes: BtcStakeItem[];
}> {
  const query = `
    query Dashboard {
      chainMetric(id: "global") {
        latestBlockHeight
        totalExtrinsics
        totalTransfers
        totalAccounts
        totalRewardsIssued
        activeBtcStakeCount
        activeBtcStakeSat
        latestBtcTipHeight
        latestBtcTipHash
        latestPowTarget
      }
      blocks(first: 20, orderBy: HEIGHT_DESC) {
        nodes {
          height
          hash
          parentHash
          timestamp
          extrinsicCount
          authorId
          declaredLock
          powNonce
          sealPubkeyPrefix
          rewardAmount
        }
      }
      extrinsics(first: 20, orderBy: BLOCK_HEIGHT_DESC) {
        nodes {
          id
          blockHeight
          index
          hash
          signer
          section
          method
          byteLength
          success
          timestamp
        }
      }
      btcStakes(first: 25, orderBy: REGISTERED_AT_BLOCK_DESC) {
        nodes {
          id
          txid
          vout
          accountId
          amountSat
          status
          registeredAtBlock
          removedAtBlock
        }
      }
    }
  `;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = await gqlFetch<any>(endpoint, query);
  const m = data.chainMetric;

  const overview: ChainOverview = {
    latestBlockHeight: m?.latestBlockHeight ?? 0,
    totalExtrinsics: m?.totalExtrinsics ?? 0,
    totalTransfers: m?.totalTransfers ?? 0,
    totalAccounts: m?.totalAccounts ?? 0,
    // NOTE: ChainMetrics tracks *reward issuance* (PoW minted), not the full
    // `balances.totalIssuance` (which includes genesis endowments). Live RPC
    // mode reads the authoritative totalIssuance instead.
    totalIssuance: String(m?.totalRewardsIssued ?? "0"),
    activeBtcStakeCount: m?.activeBtcStakeCount ?? 0,
    activeBtcStakeSat: String(m?.activeBtcStakeSat ?? "0"),
    latestBtcTipHeight: m?.latestBtcTipHeight ?? undefined,
    latestBtcTipHash: m?.latestBtcTipHash ?? undefined,
    latestPowTarget: m?.latestPowTarget ?? undefined,
    tokenSymbol: "MINI",
    tokenDecimals: 0,
    source: "indexer",
  };

  return {
    overview,
    blocks: data.blocks?.nodes ?? [],
    extrinsics: data.extrinsics?.nodes ?? [],
    stakes: (data.btcStakes?.nodes ?? []).map(
      (s: BtcStakeItem) => ({ ...s, status: s.status ?? "Active" }) satisfies BtcStakeItem
    ),
  };
}

export async function fetchIndexerAccount(
  endpoint: string,
  accountId: string
): Promise<AccountSummary | null> {
  const query = `
    query AccountById($id: String!) {
      account(id: $id) {
        id
        txCount
        minedBlockCount
        totalReward
        lastActiveBlock
      }
    }
  `;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = await gqlFetch<any>(endpoint, query, { id: accountId });
  if (!data.account) return null;
  return { ...data.account, source: "indexer" } satisfies AccountSummary;
}

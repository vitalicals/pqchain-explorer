/**
 * Core data-layer end-to-end check for the Explorer, executed under Node
 * against a real devnet node. Bundled with esbuild (see scripts/e2e-devnet-web.sh).
 *
 * Usage: node core-bundle.mjs <ws-url>
 */
import { PolkadotLiveClient } from "../src/core/polkadotClient";

interface Assert {
  (cond: unknown, label: string): void;
}

function makeAssert(prefix: string): Assert {
  let n = 0;
  return (cond: unknown, label: string) => {
    n += 1;
    if (!cond) {
      console.error(`FAIL: [${prefix}] ${label}`);
      throw new Error(`assertion failed: ${label}`);
    }
    console.log(`PASS: [${prefix}] ${label}`);
  };
}

async function main(): Promise<void> {
  const wsUrl = process.argv[2] ?? "ws://127.0.0.1:19944";
  const client = new PolkadotLiveClient();

  // --- [1] Overview -------------------------------------------------------
  const A = makeAssert("overview");
  const overview = await client.fetchOverview(wsUrl);
  A(overview.source === "live-rpc", "source is live-rpc");
  A(overview.latestBlockHeight >= 1, `chain produced blocks (height=${overview.latestBlockHeight})`);
  A(BigInt(overview.totalIssuance) > 0n, `total issuance > 0 (${overview.totalIssuance})`);
  A(overview.tokenSymbol === "MINI", `token symbol is MINI (${overview.tokenSymbol})`);
  A(overview.tokenDecimals === 0, `token decimals is 0 (${overview.tokenDecimals})`);
  A(
    typeof overview.latestPowTarget === "string" &&
      /^0x[0-9a-f]{64}$/.test(overview.latestPowTarget),
    `pqpow_currentTarget returns 32-byte hex (${overview.latestPowTarget})`
  );
  A(
    typeof overview.genesisHash === "string" &&
      /^0x[0-9a-f]{64}$/.test(overview.genesisHash) &&
      !overview.genesisHash.startsWith("0x454545"),
    `genesis hash is real (no placeholder) (${overview.genesisHash})`
  );

  // --- [2] Recent blocks backfill ------------------------------------------
  const B = makeAssert("recent-blocks");
  const recent = await client.fetchRecentBlocks(wsUrl, 10);
  B(recent.blocks.length >= 5, `backfilled >= 5 blocks (${recent.blocks.length})`);
  const withAuthor = recent.blocks.filter((b) => b.authorId);
  B(
    withAuthor.length === recent.blocks.length,
    `every block decoded a PreDigest.author_id (${withAuthor.length}/${recent.blocks.length})`
  );
  const withSeal = recent.blocks.filter((b) => b.powNonce && b.sealPubkeyPrefix);
  B(
    withSeal.length === recent.blocks.length,
    `every block decoded a SealDigest nonce + pubkey prefix (${withSeal.length}/${recent.blocks.length})`
  );
  // Parent-hash chain integrity between consecutive backfilled blocks.
  let parentLinksOk = true;
  for (let i = 0; i < recent.blocks.length - 1; i += 1) {
    const higher = recent.blocks[i];
    const lower = recent.blocks[i + 1];
    if (higher.height === lower.height + 1 && higher.parentHash !== lower.hash) {
      parentLinksOk = false;
      break;
    }
  }
  B(parentLinksOk, "consecutive blocks form a parent-hash chain");
  B(
    recent.extrinsics.length > 0,
    `extrinsics decoded from recent blocks (${recent.extrinsics.length})`
  );
  const timestampEx = recent.extrinsics.find(
    (e) => e.section === "timestamp" && e.method === "set"
  );
  B(!!timestampEx, "timestamp.set inherent decoded");
  B(timestampEx?.success === true, "timestamp.set marked success");

  // --- [3] Account lookup --------------------------------------------------
  const C = makeAssert("account");
  const minerHex = withAuthor[0]?.authorId!;
  const account = await client.fetchAccount(wsUrl, minerHex);
  C(!!account, `miner account resolved from hex (${minerHex})`);
  C(
    BigInt(account?.freeBalance ?? "0") > 0n,
    `miner has free balance (${account?.freeBalance})`
  );
  C(/^5[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(account?.ss58 ?? ""), `SS58 rendering (${account?.ss58})`);
  const sameBySs58 = await client.fetchAccount(wsUrl, account?.ss58 ?? "");
  C(sameBySs58?.id === account?.id, "SS58 and 0x-hex lookups resolve to the same account");

  // --- [4] BTC registry -----------------------------------------------------
  const D = makeAssert("btc");
  const stakes = await client.fetchBtcStakes(wsUrl);
  D(Array.isArray(stakes), `stake registry enumerated (${stakes.length} active)`);
  for (const s of stakes) {
    D(/^0x[0-9a-f]{64}:[0-9]+$/.test(s.id), `stake id format (${s.id})`);
    D(BigInt(s.amountSat) > 0n, `stake amount > 0 (${s.id})`);
  }

  await client.disconnect();
  console.log("PASS: explorer core data layer end-to-end checks succeeded");
  process.exit(0);
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});

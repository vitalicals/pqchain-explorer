# pqchain-explorer

Post-quantum block explorer for [pqchain](https://github.com/vitalicals/pqchain).

## Architecture

- **Polkadot Core Layer**:
  - **SubQuery GraphQL client** (`src/core/graphql.ts`) for indexed history (`ChainMetrics`, `Block`, `Extrinsic`, `Event`, `Account`, `Transfer`, `BtcHeader`, `BtcStake`, `DifficultyAdjustment`).
  - **`@polkadot/api` live client** (`src/core/polkadotClient.ts` + `src/core/chaintypes.ts`) registering `PqTxContext`, `PqPublicKey`, `PqSignature`, and `PreDigest` for direct devnet/live-node subscriptions and `pqpow_*` RPC queries.
- **Custom UI Layer**:
  - React 18 + TypeScript + Vite + TailwindCSS with a custom post-quantum visual theme.
  - Views: Dashboard, Blocks & PQC-PoW Seal Details, Extrinsics (~5.3KB ML-DSA-65), Account Explorer (SS58 & `0x` hex), BTC Light Client & `stake-lock-v1` Staking Registry.

## Data sources

The Explorer runs in one of two modes (selected automatically at startup):

1. **SubQuery indexer** (production): if `VITE_GRAPHQL_URL` responds, the dashboard
   uses indexed full history (blocks, extrinsics, accounts, BTC headers/stakes).
2. **Live RPC** (devnet/no-indexer): otherwise the `@polkadot/api` client connects
   directly to `VITE_RPC_WS_URL` and provides
   - chain overview (issuance, token metadata, `pqpow_currentTarget`, genesis hash),
   - a recent-block window backfilled from `chain_getBlock*` with PQC-PoW
     PreDigest/Seal decoding plus live subscription of new heads,
   - per-block extrinsic decoding (call, signer, byte size, success from
     `system.events`),
   - the BTC light-client tip and the active `stake-lock-v1` registry read from
     runtime storage (`lightClient.bestTip`, `registry.stakeByAccount`),
   - account search for SS58 and `0x`-hex addresses via `system.account`.

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

With a devnet node running on `ws://127.0.0.1:9944` (e.g.
`pqchain-node --dev --tmp --consensus pow --miner dev-miner --rpc-methods unsafe`),
open http://localhost:5173 — the badge in the navbar shows **Live RPC**.

## End-to-end test against a real devnet

```bash
# Requires node on PATH and a pqchain-node binary
CHAIN_BIN=../pqchain/target/debug/pqchain-node bash scripts/e2e-devnet-web.sh
```

The script starts a temporary PoW devnet, builds the app, then runs:

1. **Core data-layer checks** under Node (`scripts/e2e-core-entry.ts`, bundled
   with esbuild) — the exact client code the browser runs: overview KPIs,
   `pqpow_*` RPC, recent-block backfill with PreDigest/Seal decoding,
   SS58/0x account lookup, BTC stake registry.
2. **Browser-environment checks** (`scripts/e2e-browser-dom.mjs`, happy-dom) —
   renders the production bundle with a live WebSocket to the devnet and
   verifies the dashboard, block-detail modal, account search, and
   ancient-block height search.
3. Serves the production build (`vite preview`) and asserts it responds.

Note on compatibility: `@polkadot/api` cannot decode fixed arrays larger than
2048 bytes from runtime metadata (the pqchain `PqSignature` embeds
`[u8; 3309]`), so the Explorer decodes block bodies and stake storage through
raw RPC + manual SCALE parsing (`src/core/polkadotClient.ts`).

# pqchain-explorer

Post-quantum block explorer for [pqchain](https://github.com/vitalicals/pqchain).

## Architecture

- **Polkadot Core Layer**:
  - **SubQuery GraphQL client** (`src/core/graphql.ts`) for indexed history (`ChainMetrics`, `Block`, `Extrinsic`, `Event`, `Account`, `Transfer`, `BtcHeader`, `BtcStake`, `DifficultyAdjustment`).
  - **`@polkadot/api` live client** (`src/core/polkadotClient.ts` + `src/core/chaintypes.ts`) registering `PqTxContext`, `PqPublicKey`, `PqSignature`, and `PreDigest` for direct devnet/live-node subscriptions and `pqpow_*` RPC queries.
- **Custom UI Layer**:
  - React 18 + TypeScript + Vite + TailwindCSS with a custom post-quantum visual theme.
  - Views: Dashboard, Blocks & PQC-PoW Seal Details, Extrinsics (~5.3KB ML-DSA-65), Account Explorer (SS58 & `0x` hex), BTC Light Client & `stake-lock-v1` Staking Registry.

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

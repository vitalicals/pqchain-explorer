#!/usr/bin/env bash
# End-to-end test: pqchain-explorer data layer + built web app against a real
# PQC-PoW devnet node.
#
#   1. Starts a temporary devnet node (`pqchain-node --dev --consensus pow`).
#   2. Typechecks and builds the Explorer (catches all TypeScript errors).
#   3. Runs the core data-layer checks under Node (same code the UI runs in
#      the browser): overview, recent-block backfill, digest decoding,
#      account lookup, BTC stake registry.
#   4. Renders the production bundle in happy-dom (DOM + WebSocket) against
#      the devnet and asserts dashboard, block modal and search interactions.
#   5. Serves the production build (`vite preview`) and asserts it responds.
#
# Requirements:
#   - `node` on PATH (or NODE_BIN), plus a built pqchain-node binary via
#     CHAIN_BIN (default: ../pqchain/target/debug/pqchain-node).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

NODE_BIN="${NODE_BIN:-node}"
CHAIN_BIN="${CHAIN_BIN:-}"
RPC_PORT="${RPC_PORT:-19944}"
TMP_DIR="$(mktemp -d /tmp/pq-explorer-e2e.XXXXXX)"

cleanup() {
  [ -n "${NODE_PID:-}" ] && kill "${NODE_PID}" 2>/dev/null || true
  [ -n "${PREVIEW_PID:-}" ] && kill "${PREVIEW_PID}" 2>/dev/null || true
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

# --- Resolve toolchain -----------------------------------------------------
command -v "${NODE_BIN}" >/dev/null 2>&1 || fail "node not found (set NODE_BIN)"
if [ -z "${CHAIN_BIN}" ]; then
  for CAND in "${REPO_ROOT}/../pqchain/target/debug/pqchain-node" \
              "${REPO_ROOT}/../pqchain/target/release/pqchain-node" \
              "$(command -v pqchain-node || true)"; do
    [ -n "${CAND}" ] && [ -x "${CAND}" ] && CHAIN_BIN="${CAND}" && break
  done
fi
[ -n "${CHAIN_BIN}" ] && [ -x "${CHAIN_BIN}" ] || fail "pqchain-node binary not found (set CHAIN_BIN)"
echo "[1/6] Using node=$(command -v "${NODE_BIN}") chain=${CHAIN_BIN}"

# --- Start devnet ----------------------------------------------------------
"${CHAIN_BIN}" --dev --tmp --consensus pow --miner dev-miner \
  --rpc-port "${RPC_PORT}" --rpc-methods unsafe \
  >"${TMP_DIR}/node.log" 2>&1 &
NODE_PID=$!

wait_rpc() {
  for _ in $(seq 1 60); do
    if curl -s -X POST -H 'Content-Type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"chain_getHeader","params":[]}' \
      "http://127.0.0.1:${RPC_PORT}" 2>/dev/null | grep -q '"result"'; then
      return 0
    fi
    sleep 1
  done
  return 1
}
wait_rpc || { tail -5 "${TMP_DIR}/node.log"; fail "devnet node did not start"; }
sleep 2
echo "[2/7] Devnet node mining on ws://127.0.0.1:${RPC_PORT}"

# --- Install deps + build ---------------------------------------------------
cd "${REPO_ROOT}"
if [ ! -d node_modules ]; then
  echo "[3/7] Installing dependencies (npm install)..."
  npm install --no-audit --no-fund >"${TMP_DIR}/npm.log" 2>&1 \
    || { tail -20 "${TMP_DIR}/npm.log"; fail "npm install failed"; }
else
  echo "[3/7] node_modules present, skipping install"
fi
npm run build >"${TMP_DIR}/build.log" 2>&1 \
  || { tail -30 "${TMP_DIR}/build.log"; fail "npm run build failed"; }
echo "[4/7] Typecheck + production build succeeded"

# --- Core data-layer checks -------------------------------------------------
E2E_OUT="${TMP_DIR}/bundle"
mkdir -p "${E2E_OUT}"
# esbuild's .bin entry is the native binary — execute it directly (its
# shebang needs node on PATH, which the NODE_BIN resolution below provides).
command -v "${NODE_BIN}" >/dev/null 2>&1 && \
  export PATH="$(dirname "$(command -v "${NODE_BIN}")"):${PATH}"
"${REPO_ROOT}/node_modules/.bin/esbuild" \
  "${REPO_ROOT}/scripts/e2e-core-entry.ts" \
  --bundle --format=esm --platform=node \
  --outfile="${E2E_OUT}/core-bundle.mjs" \
  --banner:js="import { createRequire } from 'module'; const require = createRequire(import.meta.url);" \
  >/dev/null \
  || fail "esbuild bundle failed"
"${NODE_BIN}" "${E2E_OUT}/core-bundle.mjs" "ws://127.0.0.1:${RPC_PORT}" \
  || fail "core data-layer checks failed"
echo "[5/7] Core data-layer checks passed"

# --- Browser-environment test (real bundle + DOM + WebSocket) ----------------
"${NODE_BIN}" "${REPO_ROOT}/scripts/e2e-browser-dom.mjs" "ws://127.0.0.1:${RPC_PORT}" \
  || fail "browser DOM checks failed"
echo "[6/7] Browser-environment (happy-dom) render + interaction checks passed"

# --- Serve production build --------------------------------------------------
npm run preview -- --port 4173 --strictPort \
  >"${TMP_DIR}/preview.log" 2>&1 &
PREVIEW_PID=$!
for _ in $(seq 1 15); do
  curl -s -o /dev/null "http://127.0.0.1:4173/" && break
  sleep 1
done
PAGE="$(curl -s http://127.0.0.1:4173/)"
echo "${PAGE}" | grep -q '<div id="root">' || fail "preview page missing root div"
echo "${PAGE}" | grep -q 'PQ Chain Explorer' || fail "preview page missing title"
echo "[7/7] Production build served at http://127.0.0.1:4173"

echo "PASS: pqchain-explorer end-to-end devnet checks succeeded."

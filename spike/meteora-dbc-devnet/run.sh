#!/usr/bin/env bash
# Run the spike's steps in order. CLUSTER=localnet (default; start ./localnet.sh first) or CLUSTER=devnet.
# Each step reads and writes out/$CLUSTER/state.json, so a rerun resumes where the last run stopped, and appends what
# it did to out/$CLUSTER/evidence.md. The mainnet scan (src/q4_mainnet_keeper.ts) is read-only and run on its own.
set -euo pipefail
cd "$(dirname "$0")"
export CLUSTER="${CLUSTER:-localnet}"
bun src/q1_shape.ts
bun src/q3_tax_scheduler.ts
bun src/q4_graduate.ts
bun src/q2_locked_position.ts
bun src/q5_config.ts

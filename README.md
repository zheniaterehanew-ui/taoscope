# TaoScope — Zero-Dependency Bittensor dTAO Telemetry, On-Chain Swap Lab & Yuma Consensus Workbench

**Track:** 2026 Bittensor Global Hackathon — Track 2: Developer Tools & Infrastructure  
**Live Web Workbench:** https://zheniaterehanew-ui.github.io/taoscope/  
**Demo Video (HD Walkthrough):** https://youtu.be/R_-6f5Pd6xo  
**License:** MIT (`LICENSE`)

![TaoScope Live dTAO Subnets Explorer](demo/taoscope_explorer.png)

| Live On-Chain Swap & Slippage Lab | Yuma Consensus & Weight-Copier Debugger |
| :---: | :---: |
| ![On-Chain Swap Lab](demo/taoscope_swap.png) | ![Yuma Consensus Debugger](demo/taoscope_yuma.png) |

---

## The Problem

Bittensor subnet developers, validators, and infrastructure engineers face three recurring friction points under **Dynamic TAO (dTAO)**:

1. **Heavy SDK & Indexer Dependencies:** Inspecting live dTAO pool reserves, tempo progress, or `SimSwapResult` quotes normally requires either Python `btcli`, a centralized paid API key, or a 15+ MB `@polkadot/api` bundle in browser tools.
2. **Opaque On-Chain Swap Slippage:** Simulating exact TAO $\leftrightarrow$ Alpha swap execution and protocol fees across 140+ heterogeneous subnet pools requires decoding raw 48-byte Substrate SCALE payloads from Subtensor's `SwapRuntimeApi`.
3. **Blind Hyperparameter Tuning:** Subnet owners burn hundreds of TAO to register a subnet, yet rarely stress-test `kappa`, `liquid_alpha_enabled`, and `commit_reveal_weights_enabled` against weight-copiers, minority cabals, or Sybil farms before going live.

---

## The Solution: TaoScope

**TaoScope** ships a **10.3 kB gzipped** browser workbench AND a **zero-dependency Node.js CLI** powered by the same pure-TypeScript Substrate SCALE binary codec. It connects directly to official Opentensor Foundation WebSocket endpoints (`wss://entrypoint-finney.opentensor.ai:443` and `wss://test.finney.opentensor.ai:443`) with **zero backend servers and zero API keys**.

### Core Capabilities

1. **Zero-Dependency Subtensor SCALE Decoder (`src/core/scale.ts`):**
   - Decodes Bittensor's frozen runtime structs directly from raw WebSocket byte arrays:
     - `subnetInfo_getAllDynamicInfo` (`Vec<Option<DynamicInfo>>`, `#[freeze_struct("cf677afa654c96a6")]`) — decodes all **140+ live dTAO subnets** in milliseconds, including `SubnetIdentityV3` metadata (GitHub repos, websites, Discord, descriptions) and `I96F32` fixed-point `moving_price`.
     - `swap_simSwapTaoForAlpha` & `swap_simSwapAlphaForTao` (`SimSwapResult`, `#[freeze_struct("8e70f7cc0b118c6")]`) — exact 48-byte six-`u64` runtime swap output, protocol fees, and on-chain slippage.
     - `subnetInfo_getLockCost` & `subnetInfo_getSubnetToPrune` — real-time subnet registration burn cost and next pruning target.
2. **Live dTAO Subnets Explorer & Inspector:**
   - Instant Finney Mainnet $\leftrightarrow$ Bittensor Testnet switching, live block height, runtime `specVersion`, search/sort across all active subnets, tempo epoch progress bars, and full `SubnetIdentityV3` inspection.
3. **Live On-Chain dTAO Swap & Slippage Lab:**
   - Executes real `swap_simSwapTaoForAlpha` / `swap_simSwapAlphaForTao` runtime RPC queries on any NetUID and renders a constant-product AMM price-impact curve from `1 τ` to `500 τ`.
4. **Yuma Consensus & Anti-Weight-Copying Debugger (`src/core/yuma.ts`):**
   - Mathematical simulation of stake-weighted `kappa` median clipping, pre-clip vs post-clip miner incentives, validator trust, Liquid Alpha adaptive EMA bonds, and Commit-Reveal defense.
   - Includes 4 adversarial presets (*Colluding Cabal 42%*, *Weight-Copier Attack*, *Sybil Flood*, *Honest Baseline*), interactive validator stake sliders, JSON audit export, and ready-to-run `btcli sudo set` hardening commands.
5. **CI/CD Developer CLI (`bin/taoscope.mjs`):**
   - JSON-ready CLI for validator monitors, subnet ops scripts, and GitHub Actions checks.

---

## Quickstart

### Prerequisites
- Node.js 22+ (uses built-in global `WebSocket` — zero external runtime dependencies!)

### Install, Test & Build
```bash
npm install
npm test
npm run build
```

### Run the Web Workbench Locally
```bash
npm run dev
```

### Run the Live Developer CLI
```bash
# 1. Check live Subtensor Finney / Testnet health, lock cost & next prune SN
node bin/taoscope.mjs health --network finney
node bin/taoscope.mjs health --network testnet

# 2. Decode top 10 live dTAO subnets sorted by TAO pool reserve
node bin/taoscope.mjs subnets --network finney --top 10 --sort tao

# 3. Query live on-chain swap_simSwapTaoForAlpha for SN1
node bin/taoscope.mjs swap --netuid 1 --amount 10 --network finney

# 4. Run a Yuma Consensus adversarial security audit (supports --json for CI)
node bin/taoscope.mjs yuma --scenario cabal --kappa 0.50
node bin/taoscope.mjs yuma --scenario weight-copier --kappa 0.50 --json
```

---

## Project Structure

```text
taoscope/
├── bin/
│   └── taoscope.mjs          # Zero-dependency developer CLI
├── src/
│   ├── core/
│   │   ├── scale.ts          # Pure TypeScript Substrate SCALE binary codec
│   │   ├── subtensorRpc.ts   # Direct WebSocket JSON-RPC 2.0 client (Finney & Testnet)
│   │   └── yuma.ts           # Yuma Consensus, Liquid Alpha & adversarial stress engine
│   ├── main.ts               # Interactive workbench UI & Canvas visualizations
│   └── styles.css            # Engineering terminal theme
├── tests/
│   └── taoscope.test.ts      # Vitest suite (SCALE codec, Yuma clipping, AMM math)
├── PITCH.md                  # Go-to-market & ecosystem adoption strategy
└── .github/workflows/ci.yml  # Automated CI tests & GitHub Pages deployment
```

---

## Verification & Benchmarks

- **Runtime Dependencies:** `0` (pure TypeScript + native WebSocket)
- **Production Frontend Bundle:** `29.5 kB` JS (`10.3 kB` gzipped) vs `15+ MB` for full Polkadot.js stacks
- **Live Mainnet Decode Speed:** Decodes all `143` Finney subnets (`~62 kB` SCALE payload) in `<15 ms` after RPC receipt
- **Unit Tests:** `8 / 8` passing via Vitest (`npm test`)

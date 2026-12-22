# TaoScope — Short Pitch & Go-To-Market Strategy

## 1. One-Line Pitch
**TaoScope** is the zero-dependency Bittensor developer workbench and CLI that decodes live Finney & Testnet dTAO SCALE payloads directly over WebSockets—letting subnet builders inspect all 140+ pools, quote real on-chain swaps, and stress-test Yuma Consensus against weight-copiers and cabals in seconds.

## 2. Target Users
- **Subnet Owners & Founders:** Before burning ~250 TAO on subnet registration, they need to validate `kappa`, `liquid_alpha`, and `commit_reveal_weights` hyperparameters against cartel and copier attacks.
- **Validator & Staking Tool Builders:** Need lightweight browser/edge TypeScript access to `DynamicInfo` and `SimSwapResult` without shipping a 15 MB `@polkadot/api` bundle or relying on rate-limited third-party APIs.
- **DevOps / CI Engineers:** Need a fast, scriptable `--json` CLI (`taoscope health`, `taoscope swap`, `taoscope yuma`) for automated monitoring and pre-deployment checks.

## 3. Competitive Advantage
| Dimension | Centralized Explorers | Python `btcli` | Full `@polkadot/api` | **TaoScope** |
| :--- | :--- | :--- | :--- | :--- |
| Zero API Keys / Direct RPC | No | Yes | Yes | **Yes** |
| Browser Bundle Size | N/A | N/A | ~15+ MB | **10.3 kB gzipped** |
| Live `SimSwapResult` Quotes | Rare | CLI only | Manual types | **Web + CLI** |
| Adversarial Yuma Simulator | No | No | No | **Interactive + CI CLI** |

## 4. Go-To-Market Roadmap
1. **Phase 1 — Open-Source Developer Adoption (Weeks 1–4):**
   - Publish `@taoscope/core` and `taoscope` CLI to npm as a zero-dependency package for Bittensor dApp teams.
   - Share Yuma Consensus audit reports and hyperparameter templates in Bittensor subnet developer channels and Discord.
2. **Phase 2 — Subnet Pre-Launch Audit Workflow (Months 2–3):**
   - Add GitHub Action (`taoscope-audit`) so subnet repositories automatically run Yuma adversarial stress tests on hyperparameter PRs.
   - Add live Metagraph (`neuronInfo_getNeuronsLite`) SCALE decoding so validators can inspect real on-chain weight matrices from any subnet directly inside the Yuma Debugger.
3. **Phase 3 — Sustainable Revenue Model (Months 4+):**
   - Core CLI, SCALE codec, and workbench remain **100% open-source (MIT)**.
   - Monetize via hosted archive-node historical analytics, Slack/Telegram alert webhooks (prune alerts, sudden dTAO pool drawdown, weight-copier detection), and custom incentive mechanism audits for institutional subnet teams.

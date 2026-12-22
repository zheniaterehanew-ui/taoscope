import './styles.css';
import { shortHex, type DynamicSubnetInfo } from './core/scale.js';
import {
  NETWORK_ENDPOINTS,
  estimateAmmCurve,
  fetchChainAndSubnets,
  simulateOnChainSwap,
  type BittensorNetwork,
  type ChainSnapshot
} from './core/subtensorRpc.js';
import {
  YUMA_SCENARIOS,
  runYumaSimulation,
  type ValidatorInput,
  type YumaParams,
  type YumaScenarioId,
  type YumaSimulationResult
} from './core/yuma.js';

let currentNetwork: BittensorNetwork = 'finney';
let currentSnapshot: ChainSnapshot | null = null;
let liveSubnets: DynamicSubnetInfo[] = [];
let selectedNetuid = 1;
let swapDirection: 'tao-to-alpha' | 'alpha-to-tao' = 'tao-to-alpha';

// Yuma interactive state
let currentScenario: YumaScenarioId = 'cabal';
let currentValidators: ValidatorInput[] = structuredClone(YUMA_SCENARIOS.cabal.validators);
let currentYumaParams: YumaParams = { ...YUMA_SCENARIOS.cabal.defaultParams };
let lastYumaResult: YumaSimulationResult | null = null;

// DOM helpers
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeHref(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

// =========================================================================
// 1. Live Subtensor RPC Sync
// =========================================================================
async function syncNetwork(network: BittensorNetwork) {
  currentNetwork = network;
  const connDot = $('connDot');
  connDot.className = 'dot';
  $('rpcStatus').textContent = `Connecting (${NETWORK_ENDPOINTS[network].label})…`;

  try {
    const { snapshot, subnets } = await fetchChainAndSubnets(network);
    currentSnapshot = snapshot;
    liveSubnets = subnets;

    connDot.className = 'dot live';
    $('rpcStatus').textContent = `${NETWORK_ENDPOINTS[network].label} · ${snapshot.latencyMs}ms`;
    $('statBlock').textContent = `#${snapshot.blockNumber.toLocaleString('en-US')}`;
    $('statRuntime').textContent = `${snapshot.specName} v${snapshot.specVersion}`;
    $('statSubnets').textContent = `${subnets.length}`;
    $('statLockCost').textContent = `${snapshot.lockCostTao.toFixed(2)} τ`;
    $('statPrune').textContent =
      snapshot.subnetToPrune !== null ? `SN${snapshot.subnetToPrune}` : 'None';

    const nonRoot = subnets.filter((s) => s.netuid > 0);
    const totalTaoLocked = nonRoot.reduce((sum, s) => sum + s.taoIn, 0);
    $('statTaoLocked').textContent = `${totalTaoLocked.toLocaleString('en-US', {
      maximumFractionDigits: 0
    })} τ`;

    if (!subnets.some((s) => s.netuid === selectedNetuid)) {
      selectedNetuid = nonRoot[0]?.netuid ?? 1;
    }

    populateSwapSelect();
    renderSubnetsTable();
    renderInspector();
    renderSlippageCurve();
  } catch (err) {
    connDot.className = 'dot err';
    const msg = err instanceof Error ? err.message : String(err);
    $('rpcStatus').textContent = `RPC Offline (${msg.slice(0, 42)})`;
    $('subnetsTbody').innerHTML = `<tr><td colspan="8" class="empty-cell">Failed to reach ${escHtml(
      NETWORK_ENDPOINTS[network].wss
    )}: ${escHtml(msg)}</td></tr>`;
  }
}

// =========================================================================
// 2. Live dTAO Subnets Explorer
// =========================================================================
function renderSubnetsTable() {
  const query = ($('subnetSearch') as HTMLInputElement).value.trim().toLowerCase();
  const sortBy = ($('subnetSort') as HTMLSelectElement).value;

  let list = liveSubnets.filter((s) => s.netuid > 0);
  if (query) {
    list = list.filter(
      (s) =>
        `sn${s.netuid}`.includes(query) ||
        String(s.netuid) === query ||
        s.subnetName.toLowerCase().includes(query) ||
        s.tokenSymbol.toLowerCase().includes(query)
    );
  }

  list.sort((a, b) => {
    if (sortBy === 'price') return b.spotPriceTao - a.spotPriceTao;
    if (sortBy === 'moving') return b.movingPrice - a.movingPrice;
    if (sortBy === 'volume') return b.subnetVolumeTao - a.subnetVolumeTao;
    if (sortBy === 'netuid') return a.netuid - b.netuid;
    return b.taoIn - a.taoIn;
  });

  if (list.length === 0) {
    $('subnetsTbody').innerHTML = `<tr><td colspan="8" class="empty-cell">No subnets match "${escHtml(
      query
    )}".</td></tr>`;
    return;
  }

  $('subnetsTbody').innerHTML = list
    .map((s) => {
      const sel = s.netuid === selectedNetuid ? 'selected' : '';
      return `<tr class="${sel}" data-netuid="${s.netuid}">
        <td><span class="sn-pill">SN${s.netuid}</span></td>
        <td>
          <span class="sn-name">${escHtml(s.subnetName)}</span>
          <span class="sn-sym">${escHtml(s.tokenSymbol)}</span>
        </td>
        <td class="num">${s.spotPriceTao.toFixed(5)}</td>
        <td class="num">${s.movingPrice.toFixed(5)}</td>
        <td class="num">${s.taoIn.toLocaleString('en-US', { maximumFractionDigits: 1 })} τ</td>
        <td class="num">${s.alphaIn.toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
        <td class="num">
          <span class="tempo-bar"><span class="tempo-fill" style="width:${s.tempoProgressPct.toFixed(
            0
          )}%"></span></span>
          <span>${s.blocksSinceLastStep}/${s.tempo}</span>
        </td>
        <td><button type="button" class="mini-btn" data-swap-netuid="${s.netuid}">Swap</button></td>
      </tr>`;
    })
    .join('');

  $('subnetsTbody').querySelectorAll<HTMLTableRowElement>('tr[data-netuid]').forEach((row) => {
    row.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const swapBtn = target.closest<HTMLButtonElement>('[data-swap-netuid]');
      const netuid = Number(row.dataset.netuid);
      selectedNetuid = netuid;
      renderSubnetsTable();
      renderInspector();
      if (swapBtn) {
        ($('swapNetuid') as HTMLSelectElement).value = String(netuid);
        switchTab('swap');
        renderSlippageCurve();
        void runLiveSwap();
      }
    });
  });
}

function renderInspector() {
  const s = liveSubnets.find((item) => item.netuid === selectedNetuid);
  if (!s) return;

  $('inspNetuid').textContent = `SN${s.netuid} · ${s.tokenSymbol}`;
  $('inspName').textContent = s.subnetName;
  $('inspDesc').textContent =
    s.identity?.description ||
    `Active Bittensor dTAO subnet registered at block #${s.networkRegisteredAt.toLocaleString(
      'en-US'
    )}. Tempo interval: ${s.tempo} blocks.`;

  const metrics: Array<[string, string]> = [
    ['Spot Alpha Price', `${s.spotPriceTao.toFixed(6)} τ`],
    ['Moving Price (I96F32)', `${s.movingPrice.toFixed(6)} τ`],
    ['TAO Pool Reserve', `${s.taoIn.toLocaleString('en-US', { maximumFractionDigits: 2 })} τ`],
    ['Alpha Pool Reserve', `${s.alphaIn.toLocaleString('en-US', { maximumFractionDigits: 1 })} α`],
    ['Circulating Alpha Out', `${s.alphaOut.toLocaleString('en-US', { maximumFractionDigits: 0 })} α`],
    ['Epoch Progress', `${s.blocksSinceLastStep} / ${s.tempo} blks`],
    ['Owner Hotkey', shortHex(s.ownerHotkeyHex, 6, 6)],
    ['Owner Coldkey', shortHex(s.ownerColdkeyHex, 6, 6)]
  ];

  $('inspMetrics').innerHTML = metrics
    .map(([k, v]) => `<div class="kv-box"><small>${escHtml(k)}</small><strong>${escHtml(v)}</strong></div>`)
    .join('');

  const links: string[] = [];
  const gh = safeHref(s.identity?.githubRepo ?? '');
  const web = safeHref(s.identity?.subnetUrl ?? '');
  if (gh) links.push(`<a class="ext-link" href="${escHtml(gh)}" target="_blank" rel="noopener">GitHub Repo ↗</a>`);
  if (web) links.push(`<a class="ext-link" href="${escHtml(web)}" target="_blank" rel="noopener">Website ↗</a>`);
  if (s.identity?.discord) {
    const disc = safeHref(s.identity.discord);
    if (disc) links.push(`<a class="ext-link" href="${escHtml(disc)}" target="_blank" rel="noopener">Discord ↗</a>`);
  }
  $('inspLinks').innerHTML = links.join('');
}

// =========================================================================
// 3. On-Chain Swap & Slippage Lab
// =========================================================================
function populateSwapSelect() {
  const select = $('swapNetuid') as HTMLSelectElement;
  const nonRoot = [...liveSubnets.filter((s) => s.netuid > 0)].sort((a, b) => b.taoIn - a.taoIn);
  select.innerHTML = nonRoot
    .map(
      (s) =>
        `<option value="${s.netuid}" ${s.netuid === selectedNetuid ? 'selected' : ''}>SN${s.netuid} — ${escHtml(
          s.subnetName
        )} (${s.spotPriceTao.toFixed(4)} τ)</option>`
    )
    .join('');
}

async function runLiveSwap() {
  const netuid = Number(($('swapNetuid') as HTMLSelectElement).value || selectedNetuid);
  const amount = Math.max(0.01, Number(($('swapAmount') as HTMLInputElement).value || 10));
  const box = $('swapResultBox');
  box.innerHTML = `<div class="muted">Querying live Subtensor runtime API (<code>${
    swapDirection === 'tao-to-alpha' ? 'swap_simSwapTaoForAlpha' : 'swap_simSwapAlphaForTao'
  }</code>) on SN${netuid}…</div>`;

  try {
    const { quote, latencyMs } = await simulateOnChainSwap(currentNetwork, netuid, swapDirection, amount);
    const outMain =
      swapDirection === 'tao-to-alpha'
        ? `${quote.alphaAmount.toLocaleString('en-US', { maximumFractionDigits: 4 })} α`
        : `${quote.taoAmount.toLocaleString('en-US', { maximumFractionDigits: 6 })} τ`;

    const subnet = liveSubnets.find((s) => s.netuid === netuid);
    const spot = subnet?.spotPriceTao ?? quote.effectivePriceTaoPerAlpha;
    const slipPct =
      spot > 0 ? Math.abs(((quote.effectivePriceTaoPerAlpha - spot) / spot) * 100) : 0;

    box.innerHTML = `
      <span class="eyebrow">Live Subtensor Runtime Quote · ${latencyMs} ms</span>
      <div class="quote-big">${escHtml(outMain)}</div>
      <div class="kv-grid">
        <div class="kv-box"><small>Effective Price</small><strong>${quote.effectivePriceTaoPerAlpha.toFixed(6)} τ/α</strong></div>
        <div class="kv-box"><small>Price Impact vs Spot</small><strong>${slipPct.toFixed(3)}%</strong></div>
        <div class="kv-box"><small>Protocol Fee</small><strong>${quote.taoFee.toFixed(6)} τ / ${quote.alphaFee.toFixed(4)} α</strong></div>
        <div class="kv-box"><small>On-Chain Slippage</small><strong>${quote.taoSlippage.toFixed(6)} τ / ${quote.alphaSlippage.toFixed(4)} α</strong></div>
      </div>
    `;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    box.innerHTML = `<div style="color:var(--red)">Swap RPC Error: ${escHtml(msg)}</div>`;
  }
}

function renderSlippageCurve() {
  const netuid = Number(($('swapNetuid') as HTMLSelectElement).value || selectedNetuid);
  const subnet = liveSubnets.find((s) => s.netuid === netuid);
  const canvas = $('slippageCanvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d');
  if (!ctx || !subnet) return;

  $('swapChartTitle').textContent = `SN${subnet.netuid} (${subnet.subnetName}) — AMM Slippage Curve (1 – 500 τ)`;
  $('swapReserveBadge').textContent = `Pool: ${subnet.taoIn.toFixed(0)} τ / ${subnet.alphaIn.toFixed(0)} α`;

  const tiers = [1, 5, 10, 25, 50, 100, 250, 500];
  const points = estimateAmmCurve(subnet.taoIn, subnet.alphaIn, tiers);

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const padL = 62;
  const padR = 26;
  const padT = 26;
  const padB = 42;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxImpact = Math.max(2, ...points.map((p) => p.priceImpactPct)) * 1.15;

  // Grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  ctx.font = '11px JetBrains Mono, monospace';
  ctx.fillStyle = '#64748b';

  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    const val = maxImpact * (1 - i / 4);
    ctx.fillText(`${val.toFixed(1)}%`, 10, y + 4);
  }

  // Area & Line
  const coords = points.map((p, idx) => ({
    x: padL + (plotW * idx) / (points.length - 1),
    y: padT + plotH * (1 - p.priceImpactPct / maxImpact),
    p
  }));

  const grad = ctx.createLinearGradient(0, padT, 0, h - padB);
  grad.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0.02)');

  ctx.beginPath();
  ctx.moveTo(coords[0].x, h - padB);
  coords.forEach((c) => ctx.lineTo(c.x, c.y));
  ctx.lineTo(coords[coords.length - 1].x, h - padB);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  coords.forEach((c, idx) => (idx === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  coords.forEach((c) => {
    ctx.beginPath();
    ctx.arc(c.x, c.y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = c.p.priceImpactPct > 5 ? '#f59e0b' : '#2ce59b';
    ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`${c.p.taoIn}τ`, c.x - 12, h - 16);
  });

  $('slippageTiers').innerHTML = [10, 50, 100, 500]
    .map((tier) => {
      const pt = points.find((p) => p.taoIn === tier)!;
      return `<div class="tier-item">
        <div class="muted">${tier} TAO Stake</div>
        <div style="color:var(--emerald);font-weight:600">${pt.alphaOut.toFixed(1)} α</div>
        <div style="color:${pt.priceImpactPct > 5 ? 'var(--amber)' : 'var(--cyan)'}">Impact: ${pt.priceImpactPct.toFixed(
        2
      )}%</div>
      </div>`;
    })
    .join('');
}

// =========================================================================
// 4. Yuma Consensus & Weight-Copier Debugger
// =========================================================================
function loadYumaScenario(id: YumaScenarioId) {
  currentScenario = id;
  const preset = YUMA_SCENARIOS[id];
  currentValidators = structuredClone(preset.validators);
  currentYumaParams = { ...preset.defaultParams };

  $('scenarioDesc').textContent = preset.summary;
  ($('kappaRange') as HTMLInputElement).value = String(currentYumaParams.kappa);
  $('kappaVal').textContent = currentYumaParams.kappa.toFixed(2);
  ($('alphaHighRange') as HTMLInputElement).value = String(currentYumaParams.alphaHigh);
  $('alphaHighVal').textContent = currentYumaParams.alphaHigh.toFixed(2);
  ($('toggleLiquidAlpha') as HTMLInputElement).checked = currentYumaParams.liquidAlphaEnabled;
  ($('toggleCommitReveal') as HTMLInputElement).checked = currentYumaParams.commitRevealEnabled;

  renderValidatorSliders();
  recomputeYuma();
}

function renderValidatorSliders() {
  const container = $('validatorSliders');
  container.innerHTML = currentValidators
    .map(
      (v, i) => `<div class="val-slider-row">
        <span>${escHtml(v.label)}</span>
        <input type="range" min="2000" max="60000" step="1000" value="${v.stake}" data-vidx="${i}" />
        <span id="vstake-${i}">${(v.stake / 1000).toFixed(0)}k τ</span>
      </div>`
    )
    .join('');

  container.querySelectorAll<HTMLInputElement>('input[data-vidx]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.vidx);
      currentValidators[idx].stake = Number(inp.value);
      $(`vstake-${idx}`).textContent = `${(currentValidators[idx].stake / 1000).toFixed(0)}k τ`;
      recomputeYuma();
    });
  });
}

function recomputeYuma() {
  const preset = YUMA_SCENARIOS[currentScenario];
  const res = runYumaSimulation(currentValidators, preset.miners, currentYumaParams);
  lastYumaResult = res;

  $('kpiAlignment').textContent = `${res.alignmentScore.toFixed(1)}%`;
  $('kpiAlignment').style.color = res.alignmentScore >= 90 ? 'var(--emerald)' : 'var(--amber)';

  $('kpiLeakage').textContent = `${res.sybilLeakagePct.toFixed(1)}%`;
  $('kpiLeakage').style.color = res.sybilLeakagePct <= 8 ? 'var(--emerald)' : 'var(--red)';

  $('kpiCopier').textContent =
    currentValidators.some((v) => v.role === 'copier')
      ? `-${res.copierPenaltyPct.toFixed(1)}%`
      : 'N/A';

  $('btcliOutput').textContent = res.btcliCommands.join('\n');

  $('valTableBody').innerHTML = res.validators
    .map(
      (v) => `<tr>
        <td><strong>${escHtml(v.label)}</strong></td>
        <td><span class="role-badge role-${v.role}">${v.role}</span></td>
        <td class="num">${(v.stakeShare * 100).toFixed(1)}%</td>
        <td class="num">${(v.trust * 100).toFixed(1)}%</td>
        <td class="num">${(v.clippedWeightFraction * 100).toFixed(1)}%</td>
        <td class="num" style="color:var(--emerald)">${(v.dividendShare * 100).toFixed(1)}%</td>
      </tr>`
    )
    .join('');

  $('yumaRecs').innerHTML = res.recommendations.map((r) => `<li>${escHtml(r)}</li>`).join('');

  drawYumaChart(res);
}

function drawYumaChart(res: YumaSimulationResult) {
  const canvas = $('yumaCanvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const padL = 52;
  const padR = 24;
  const padT = 22;
  const padB = 46;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxPct = Math.max(
    45,
    ...res.miners.flatMap((m) => [m.preClipIncentive * 100, m.incentive * 100])
  );

  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.font = '11px JetBrains Mono, monospace';
  ctx.fillStyle = '#64748b';
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    ctx.fillText(`${(maxPct * (1 - i / 4)).toFixed(0)}%`, 8, y + 4);
  }

  const groupW = plotW / res.miners.length;
  const barW = Math.min(34, groupW * 0.28);

  res.miners.forEach((m, i) => {
    const cx = padL + groupW * i + groupW / 2;
    const preH = (m.preClipIncentive * 100 / maxPct) * plotH;
    const postH = (m.incentive * 100 / maxPct) * plotH;

    // Pre-clip bar
    ctx.fillStyle = '#475569';
    ctx.fillRect(cx - barW - 3, padT + plotH - preH, barW, preH);

    // Post-clip bar
    ctx.fillStyle = m.isSybil ? '#f43f5e' : '#2ce59b';
    ctx.fillRect(cx + 3, padT + plotH - postH, barW, postH);

    // Value label
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`${(m.incentive * 100).toFixed(1)}%`, cx + 2, padT + plotH - postH - 6);

    // X-axis miner label
    ctx.fillStyle = m.isSybil ? '#fda4af' : '#94a3b8';
    const shortLabel = m.label.length > 16 ? `${m.label.slice(0, 15)}…` : m.label;
    ctx.fillText(shortLabel, cx - 44, h - 16);
  });
}

// =========================================================================
// 5. Navigation & Events
// =========================================================================
function switchTab(tabId: string) {
  document.querySelectorAll('#mainTabs .tab-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-tab') === tabId);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabId}`);
  });
  if (tabId === 'swap') renderSlippageCurve();
  if (tabId === 'yuma') recomputeYuma();
}

function wireEvents() {
  document.querySelectorAll<HTMLButtonElement>('#mainTabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab!));
  });

  document.querySelectorAll<HTMLButtonElement>('#networkSwitch .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#networkSwitch .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      void syncNetwork(btn.dataset.network as BittensorNetwork);
    });
  });

  $('refreshBtn').addEventListener('click', () => void syncNetwork(currentNetwork));
  $('subnetSearch').addEventListener('input', renderSubnetsTable);
  $('subnetSort').addEventListener('change', renderSubnetsTable);

  $('inspSwapBtn').addEventListener('click', () => {
    ($('swapNetuid') as HTMLSelectElement).value = String(selectedNetuid);
    switchTab('swap');
    renderSlippageCurve();
    void runLiveSwap();
  });

  $('swapNetuid').addEventListener('change', () => {
    selectedNetuid = Number(($('swapNetuid') as HTMLSelectElement).value);
    renderSlippageCurve();
  });

  document.querySelectorAll<HTMLButtonElement>('#swapDirSwitch .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#swapDirSwitch .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      swapDirection = btn.dataset.dir as 'tao-to-alpha' | 'alpha-to-tao';
      $('swapUnitLabel').textContent = swapDirection === 'tao-to-alpha' ? 'TAO' : 'Alpha (α)';
    });
  });

  document.querySelectorAll<HTMLButtonElement>('#quickAmounts button').forEach((btn) => {
    btn.addEventListener('click', () => {
      ($('swapAmount') as HTMLInputElement).value = btn.dataset.amt!;
    });
  });

  $('runSwapBtn').addEventListener('click', () => void runLiveSwap());

  // Yuma controls
  document.querySelectorAll<HTMLButtonElement>('#scenarioBtns .chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#scenarioBtns .chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      loadYumaScenario(btn.dataset.scenario as YumaScenarioId);
    });
  });

  $('kappaRange').addEventListener('input', (e) => {
    currentYumaParams.kappa = Number((e.target as HTMLInputElement).value);
    $('kappaVal').textContent = currentYumaParams.kappa.toFixed(2);
    recomputeYuma();
  });

  $('alphaHighRange').addEventListener('input', (e) => {
    currentYumaParams.alphaHigh = Number((e.target as HTMLInputElement).value);
    $('alphaHighVal').textContent = currentYumaParams.alphaHigh.toFixed(2);
    recomputeYuma();
  });

  $('toggleLiquidAlpha').addEventListener('change', (e) => {
    currentYumaParams.liquidAlphaEnabled = (e.target as HTMLInputElement).checked;
    recomputeYuma();
  });

  $('toggleCommitReveal').addEventListener('change', (e) => {
    currentYumaParams.commitRevealEnabled = (e.target as HTMLInputElement).checked;
    recomputeYuma();
  });

  $('copyBtcliBtn').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('btcliOutput').textContent ?? '');
    $('copyBtcliBtn').textContent = 'Copied ✓';
    setTimeout(() => ($('copyBtcliBtn').textContent = 'Copy btcli Commands'), 1600);
  });

  $('exportAuditBtn').addEventListener('click', () => {
    if (!lastYumaResult) return;
    const blob = new Blob(
      [JSON.stringify({ generatedAt: new Date().toISOString(), snapshot: currentSnapshot, yuma: lastYumaResult }, null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taoscope-yuma-audit-${currentScenario}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  $('copyCliBtn').addEventListener('click', async () => {
    const code = document.querySelector('#tab-cli .code-box')?.textContent ?? '';
    await navigator.clipboard.writeText(code);
    $('copyCliBtn').textContent = 'Copied ✓';
    setTimeout(() => ($('copyCliBtn').textContent = 'Copy All CLI Examples'), 1600);
  });
}

wireEvents();
loadYumaScenario('cabal');
void syncNetwork('finney');

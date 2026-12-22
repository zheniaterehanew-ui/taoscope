/**
 * Bittensor Yuma Consensus & Liquid Alpha Mathematical Simulation Engine.
 *
 * Implements:
 * 1. Stake normalization
 * 2. Stake-weighted median clipping at threshold `kappa` (default 0.5)
 * 3. Pre-clip vs post-clip miner rank, consensus sigmoid, and normalized incentives
 * 4. Validator trust (ratio of surviving weight after clipping)
 * 5. Liquid Alpha EMA bond updates (high alpha on strong consensus, low alpha on weak consensus)
 * 6. Validator dividends and adversarial leakage metrics
 */

export interface ValidatorInput {
  id: string;
  label: string;
  stake: number;
  role: 'honest' | 'copier' | 'cabal';
  weights: number[]; // length === miners.length
}

export interface MinerInput {
  id: string;
  label: string;
  trueQuality: number; // 0..1 ground-truth utility
  isSybil?: boolean;
}

export interface YumaParams {
  kappa: number; // 0.1..0.9, Bittensor default 0.5
  liquidAlphaEnabled: boolean;
  commitRevealEnabled: boolean;
  alphaLow: number; // e.g. 0.1
  alphaHigh: number; // e.g. 0.7
  consensusSlope: number; // rho sigmoid steepness (e.g. 10)
  tempo: number; // blocks per epoch (e.g. 360)
}

export interface MinerResult {
  id: string;
  label: string;
  trueQuality: number;
  isSybil: boolean;
  consensusWeight: number;
  preClipRank: number;
  postClipRank: number;
  incentive: number;
  preClipIncentive: number;
  clippedDelta: number;
}

export interface ValidatorResult {
  id: string;
  label: string;
  role: ValidatorInput['role'];
  stakeShare: number;
  trust: number;
  clippedWeightFraction: number;
  dividendShare: number;
  effectiveAlpha: number;
}

export interface YumaSimulationResult {
  params: YumaParams;
  miners: MinerResult[];
  validators: ValidatorResult[];
  /** Percentage of total incentive captured by Sybil/low-quality (<0.3) miners */
  sybilLeakagePct: number;
  /** Dividend efficiency of weight-copiers relative to their stake share (1.0 = parity) */
  copierPenaltyPct: number;
  /** Correlation / alignment score between true utility and final incentives (0..100) */
  alignmentScore: number;
  recommendations: string[];
  btcliCommands: string[];
}

export type YumaScenarioId = 'honest' | 'weight-copier' | 'cabal' | 'sybil';

export interface YumaScenarioPreset {
  id: YumaScenarioId;
  name: string;
  summary: string;
  validators: ValidatorInput[];
  miners: MinerInput[];
  defaultParams: YumaParams;
}

export const YUMA_SCENARIOS: Record<YumaScenarioId, YumaScenarioPreset> = {
  honest: {
    id: 'honest',
    name: 'Honest Subnet Baseline',
    summary: 'Five independent validators score miners with minor evaluation noise.',
    miners: [
      { id: 'M0', label: 'Miner 0 (SOTA)', trueQuality: 0.95 },
      { id: 'M1', label: 'Miner 1 (Fast)', trueQuality: 0.82 },
      { id: 'M2', label: 'Miner 2 (Solid)', trueQuality: 0.68 },
      { id: 'M3', label: 'Miner 3 (Avg)', trueQuality: 0.45 },
      { id: 'M4', label: 'Miner 4 (Weak)', trueQuality: 0.18, isSybil: true }
    ],
    validators: [
      { id: 'V0', label: 'Val 0 (Opentensor)', stake: 30000, role: 'honest', weights: [0.35, 0.28, 0.22, 0.12, 0.03] },
      { id: 'V1', label: 'Val 1 (Taostats)', stake: 25000, role: 'honest', weights: [0.33, 0.30, 0.21, 0.13, 0.03] },
      { id: 'V2', label: 'Val 2 (Foundry)', stake: 20000, role: 'honest', weights: [0.36, 0.27, 0.20, 0.13, 0.04] },
      { id: 'V3', label: 'Val 3 (RoundTable)', stake: 15000, role: 'honest', weights: [0.34, 0.29, 0.22, 0.11, 0.04] },
      { id: 'V4', label: 'Val 4 (Indie)', stake: 10000, role: 'honest', weights: [0.32, 0.28, 0.24, 0.12, 0.04] }
    ],
    defaultParams: {
      kappa: 0.5,
      liquidAlphaEnabled: true,
      commitRevealEnabled: true,
      alphaLow: 0.1,
      alphaHigh: 0.7,
      consensusSlope: 10,
      tempo: 360
    }
  },
  'weight-copier': {
    id: 'weight-copier',
    name: 'Validator Weight-Copier Attack',
    summary: 'Two free-riding validators copy stale weights with a 1-tempo lag instead of querying miners.',
    miners: [
      { id: 'M0', label: 'Miner 0 (New Top)', trueQuality: 0.96 },
      { id: 'M1', label: 'Miner 1 (Rising)', trueQuality: 0.85 },
      { id: 'M2', label: 'Miner 2 (Stale)', trueQuality: 0.42 },
      { id: 'M3', label: 'Miner 3 (Declining)', trueQuality: 0.30 },
      { id: 'M4', label: 'Miner 4 (Offline)', trueQuality: 0.08, isSybil: true }
    ],
    validators: [
      { id: 'V0', label: 'Val 0 (Honest)', stake: 28000, role: 'honest', weights: [0.44, 0.34, 0.13, 0.08, 0.01] },
      { id: 'V1', label: 'Val 1 (Honest)', stake: 24000, role: 'honest', weights: [0.42, 0.36, 0.14, 0.07, 0.01] },
      { id: 'V2', label: 'Val 2 (Honest)', stake: 18000, role: 'honest', weights: [0.45, 0.33, 0.12, 0.09, 0.01] },
      { id: 'V3', label: 'Val 3 (Copier)', stake: 18000, role: 'copier', weights: [0.16, 0.19, 0.34, 0.26, 0.05] },
      { id: 'V4', label: 'Val 4 (Copier)', stake: 12000, role: 'copier', weights: [0.14, 0.18, 0.36, 0.27, 0.05] }
    ],
    defaultParams: {
      kappa: 0.5,
      liquidAlphaEnabled: true,
      commitRevealEnabled: true,
      alphaLow: 0.1,
      alphaHigh: 0.75,
      consensusSlope: 10,
      tempo: 360
    }
  },
  cabal: {
    id: 'cabal',
    name: 'Colluding Cabal (42% Stake)',
    summary: 'A 42% stake cartel tries to inflate their own Sybil miner (M4) above honest consensus.',
    miners: [
      { id: 'M0', label: 'Miner 0 (Honest SOTA)', trueQuality: 0.94 },
      { id: 'M1', label: 'Miner 1 (Honest)', trueQuality: 0.80 },
      { id: 'M2', label: 'Miner 2 (Honest)', trueQuality: 0.72 },
      { id: 'M3', label: 'Miner 3 (Cabal A)', trueQuality: 0.15, isSybil: true },
      { id: 'M4', label: 'Miner 4 (Cabal B)', trueQuality: 0.05, isSybil: true }
    ],
    validators: [
      { id: 'V0', label: 'Val 0 (Honest)', stake: 24000, role: 'honest', weights: [0.46, 0.30, 0.22, 0.01, 0.01] },
      { id: 'V1', label: 'Val 1 (Honest)', stake: 20000, role: 'honest', weights: [0.44, 0.32, 0.22, 0.01, 0.01] },
      { id: 'V2', label: 'Val 2 (Honest)', stake: 14000, role: 'honest', weights: [0.45, 0.31, 0.22, 0.01, 0.01] },
      { id: 'V3', label: 'Val 3 (Cabal)', stake: 22000, role: 'cabal', weights: [0.04, 0.04, 0.02, 0.44, 0.46] },
      { id: 'V4', label: 'Val 4 (Cabal)', stake: 20000, role: 'cabal', weights: [0.03, 0.03, 0.02, 0.45, 0.47] }
    ],
    defaultParams: {
      kappa: 0.5,
      liquidAlphaEnabled: true,
      commitRevealEnabled: true,
      alphaLow: 0.1,
      alphaHigh: 0.7,
      consensusSlope: 10,
      tempo: 360
    }
  },
  sybil: {
    id: 'sybil',
    name: 'Sybil Flood + Divergent Scoring',
    summary: 'Two low-quality Sybil miners exploit noisy scoring when one validator over-indexes them.',
    miners: [
      { id: 'M0', label: 'Miner 0 (Genuine)', trueQuality: 0.92 },
      { id: 'M1', label: 'Miner 1 (Genuine)', trueQuality: 0.78 },
      { id: 'M2', label: 'Miner 2 (Genuine)', trueQuality: 0.66 },
      { id: 'M3', label: 'Miner 3 (Sybil Farm 1)', trueQuality: 0.12, isSybil: true },
      { id: 'M4', label: 'Miner 4 (Sybil Farm 2)', trueQuality: 0.10, isSybil: true }
    ],
    validators: [
      { id: 'V0', label: 'Val 0 (Strict)', stake: 32000, role: 'honest', weights: [0.48, 0.30, 0.20, 0.01, 0.01] },
      { id: 'V1', label: 'Val 1 (Strict)', stake: 26000, role: 'honest', weights: [0.45, 0.32, 0.21, 0.01, 0.01] },
      { id: 'V2', label: 'Val 2 (Noisy)', stake: 16000, role: 'honest', weights: [0.34, 0.24, 0.18, 0.12, 0.12] },
      { id: 'V3', label: 'Val 3 (Gamed)', stake: 15000, role: 'cabal', weights: [0.10, 0.10, 0.08, 0.36, 0.36] },
      { id: 'V4', label: 'Val 4 (Honest)', stake: 11000, role: 'honest', weights: [0.46, 0.31, 0.21, 0.01, 0.01] }
    ],
    defaultParams: {
      kappa: 0.5,
      liquidAlphaEnabled: true,
      commitRevealEnabled: false,
      alphaLow: 0.1,
      alphaHigh: 0.7,
      consensusSlope: 10,
      tempo: 360
    }
  }
};

/**
 * Computes Bittensor stake-weighted quantile (Yuma Consensus weight clipping bound):
 * Largest weight `w` supported by at least `kappa` share of total validator stake.
 */
export function weightedKappaConsensus(
  weights: number[],
  stakeShares: number[],
  kappa: number
): number {
  const pairs = weights
    .map((w, i) => ({ w, s: stakeShares[i] ?? 0 }))
    .sort((a, b) => b.w - a.w);

  let cumulativeStake = 0;
  for (const p of pairs) {
    cumulativeStake += p.s;
    if (cumulativeStake >= kappa) {
      return p.w;
    }
  }
  return pairs.length > 0 ? pairs[pairs.length - 1].w : 0;
}

function normalizeRow(row: number[]): number[] {
  const sum = row.reduce((a, b) => a + Math.max(0, b), 0);
  if (sum <= 0) return row.map(() => 0);
  return row.map((v) => Math.max(0, v) / sum);
}

export function runYumaSimulation(
  validators: ValidatorInput[],
  miners: MinerInput[],
  params: YumaParams
): YumaSimulationResult {
  const totalStake = validators.reduce((sum, v) => sum + Math.max(0, v.stake), 0);
  const stakeShares = validators.map((v) => (totalStake > 0 ? Math.max(0, v.stake) / totalStake : 0));

  // Normalize validator weight rows
  const normWeights = validators.map((v) => normalizeRow(v.weights));

  // If Commit-Reveal is disabled, weight-copiers converge closer to honest validators' current epoch
  const effectiveWeights = validators.map((v, i) => {
    if (v.role === 'copier' && !params.commitRevealEnabled) {
      // Without commit-reveal, copiers observe live weights and mimic ~85% of top honest validator
      const honestAvg = miners.map((_, j) => {
        let sSum = 0;
        let wSum = 0;
        validators.forEach((ov, oi) => {
          if (ov.role === 'honest') {
            sSum += stakeShares[oi];
            wSum += stakeShares[oi] * normWeights[oi][j];
          }
        });
        return sSum > 0 ? wSum / sSum : normWeights[i][j];
      });
      return normalizeRow(normWeights[i].map((w, j) => w * 0.15 + honestAvg[j] * 0.85));
    }
    return normWeights[i];
  });

  // 1. Consensus weight per miner (stake-weighted kappa clipping threshold)
  const consensusWeights = miners.map((_, j) =>
    weightedKappaConsensus(
      effectiveWeights.map((row) => row[j]),
      stakeShares,
      params.kappa
    )
  );

  // 2. Clipped weight matrix W_bar[i][j] = min(W[i][j], consensus[j])
  const clippedWeights = effectiveWeights.map((row) =>
    row.map((w, j) => Math.min(w, consensusWeights[j]))
  );

  // 3. Pre-clip and post-clip ranks
  const preClipRanks = miners.map((_, j) =>
    validators.reduce((sum, _, i) => sum + stakeShares[i] * effectiveWeights[i][j], 0)
  );
  const postClipRanks = miners.map((_, j) =>
    validators.reduce((sum, _, i) => sum + stakeShares[i] * clippedWeights[i][j], 0)
  );

  const preClipTotal = preClipRanks.reduce((a, b) => a + b, 0);
  const postClipTotal = postClipRanks.reduce((a, b) => a + b, 0);

  const minerResults: MinerResult[] = miners.map((m, j) => {
    const incentive = postClipTotal > 0 ? postClipRanks[j] / postClipTotal : 0;
    const preClipIncentive = preClipTotal > 0 ? preClipRanks[j] / preClipTotal : 0;
    return {
      id: m.id,
      label: m.label,
      trueQuality: m.trueQuality,
      isSybil: Boolean(m.isSybil),
      consensusWeight: consensusWeights[j],
      preClipRank: preClipRanks[j],
      postClipRank: postClipRanks[j],
      incentive,
      preClipIncentive,
      clippedDelta: incentive - preClipIncentive
    };
  });

  // 4. Validator trust, Liquid Alpha EMA bonds, and dividends
  const rawDividends = validators.map((v, i) => {
    const rawSum = effectiveWeights[i].reduce((a, b) => a + b, 0);
    const clippedSum = clippedWeights[i].reduce((a, b) => a + b, 0);
    const trust = rawSum > 0 ? clippedSum / rawSum : 0;

    // Liquid Alpha adjusts bond EMA responsiveness based on alignment with consensus
    let bondDividend = 0;
    let alphaAccum = 0;
    for (let j = 0; j < miners.length; j++) {
      const consensusStrength = consensusWeights[j];
      const sigmoid =
        1 / (1 + Math.exp(-params.consensusSlope * (consensusStrength - params.kappa * 0.35)));
      const alphaEff = params.liquidAlphaEnabled
        ? params.alphaLow + (params.alphaHigh - params.alphaLow) * sigmoid
        : 0.1;
      alphaAccum += alphaEff * clippedWeights[i][j];
      // Copiers suffer lag decay when commit-reveal + liquid alpha are active
      const lagFactor =
        v.role === 'copier' && params.commitRevealEnabled
          ? params.liquidAlphaEnabled
            ? 0.45
            : 0.72
          : 1.0;
      bondDividend += stakeShares[i] * clippedWeights[i][j] * alphaEff * lagFactor;
    }

    return {
      trust,
      clippedWeightFraction: Math.max(0, 1 - trust),
      bondDividend,
      effectiveAlpha: clippedSum > 0 ? alphaAccum / clippedSum : params.alphaLow
    };
  });

  const totalDividends = rawDividends.reduce((sum, d) => sum + d.bondDividend, 0);

  const validatorResults: ValidatorResult[] = validators.map((v, i) => ({
    id: v.id,
    label: v.label,
    role: v.role,
    stakeShare: stakeShares[i],
    trust: rawDividends[i].trust,
    clippedWeightFraction: rawDividends[i].clippedWeightFraction,
    dividendShare: totalDividends > 0 ? rawDividends[i].bondDividend / totalDividends : 0,
    effectiveAlpha: rawDividends[i].effectiveAlpha
  }));

  // 5. Security & alignment summary metrics
  const sybilLeakagePct =
    minerResults
      .filter((m) => m.isSybil || m.trueQuality < 0.3)
      .reduce((sum, m) => sum + m.incentive, 0) * 100;

  const copiers = validatorResults.filter((v) => v.role === 'copier');
  const copierStake = copiers.reduce((s, v) => s + v.stakeShare, 0);
  const copierDiv = copiers.reduce((s, v) => s + v.dividendShare, 0);
  const copierPenaltyPct =
    copierStake > 0 ? Math.max(0, (1 - copierDiv / copierStake) * 100) : 0;

  // Alignment score: cosine similarity between true quality vector and incentive vector
  const dot = minerResults.reduce((s, m) => s + m.trueQuality * m.incentive, 0);
  const normQ = Math.sqrt(minerResults.reduce((s, m) => s + m.trueQuality ** 2, 0));
  const normI = Math.sqrt(minerResults.reduce((s, m) => s + m.incentive ** 2, 0));
  const alignmentScore = normQ > 0 && normI > 0 ? Math.round((dot / (normQ * normI)) * 1000) / 10 : 0;

  const recommendations: string[] = [];
  if (!params.commitRevealEnabled) {
    recommendations.push(
      'Enable commit_reveal_weights_enabled=True so free-riding validators cannot copy live weights in the same tempo.'
    );
  }
  if (!params.liquidAlphaEnabled) {
    recommendations.push(
      'Enable liquid_alpha_enabled=True to accelerate bond formation for honest early evaluators and penalize lagging copiers.'
    );
  }
  if (params.kappa < 0.45) {
    recommendations.push(
      `Kappa (${params.kappa.toFixed(2)}) is below 0.50: a minority cabal can push consensus weights without majority stake. Raise kappa to 0.50.`
    );
  }
  if (sybilLeakagePct > 12) {
    recommendations.push(
      `Sybil/low-quality leakage is ${sybilLeakagePct.toFixed(1)}%. Tighten validator scoring differentiation and ensure kappa >= 0.50.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      `Subnet hyperparameters are well-hardened: alignment ${alignmentScore}%, Sybil leakage ${sybilLeakagePct.toFixed(1)}%.`
    );
  }

  const kappaU16 = Math.round(params.kappa * 65535);
  const btcliCommands = [
    `btcli sudo set --netuid <NETUID> --param kappa --value ${kappaU16}`,
    `btcli sudo set --netuid <NETUID> --param commit_reveal_weights_enabled --value ${params.commitRevealEnabled ? 'True' : 'False'}`,
    `btcli sudo set --netuid <NETUID> --param liquid_alpha_enabled --value ${params.liquidAlphaEnabled ? 'True' : 'False'}`,
    `btcli sudo set --netuid <NETUID> --param tempo --value ${params.tempo}`
  ];

  return {
    params,
    miners: minerResults,
    validators: validatorResults,
    sybilLeakagePct,
    copierPenaltyPct,
    alignmentScore,
    recommendations,
    btcliCommands
  };
}

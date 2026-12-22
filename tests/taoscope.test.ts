import { describe, expect, it } from 'vitest';
import {
  ScaleReader,
  decodeAllDynamicInfo,
  decodeSimSwapResult,
  raoToTao,
  taoToRao
} from '../src/core/scale.js';
import { estimateAmmCurve } from '../src/core/subtensorRpc.js';
import { YUMA_SCENARIOS, runYumaSimulation, weightedKappaConsensus } from '../src/core/yuma.js';

function encodeU64LE(val: bigint): number[] {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setBigUint64(0, val, true);
  return Array.from(new Uint8Array(buf));
}

function encodeI128LE(val: bigint): number[] {
  const buf = new ArrayBuffer(16);
  const view = new DataView(buf);
  const lo = BigInt.asUintN(64, val);
  const hi = BigInt.asIntN(64, val >> 64n);
  view.setBigUint64(0, lo, true);
  view.setBigInt64(8, hi, true);
  return Array.from(new Uint8Array(buf));
}

function encodeCompactSmall(n: number): number[] {
  if (n < 64) return [n << 2];
  if (n < 16384) {
    const v = (n << 2) | 1;
    return [v & 0xff, (v >> 8) & 0xff];
  }
  throw new Error('Test helper only handles < 16384');
}

describe('SCALE Binary Codec', () => {
  it('decodes single-byte, two-byte, four-byte, and big-int compact integers', () => {
    // 0 -> [0], 1 -> [4], 63 -> [252], 64 -> [1, 1], 16384 -> [2, 0, 1, 0]
    const bytes = [0, 4, 252, 1, 1, 2, 0, 1, 0, 0x03, 0x00, 0xca, 0x9a, 0x3b];
    const r = new ScaleReader(bytes);
    expect(r.readCompact()).toBe(0n);
    expect(r.readCompact()).toBe(1n);
    expect(r.readCompact()).toBe(63n);
    expect(r.readCompact()).toBe(64n);
    expect(r.readCompact()).toBe(16384n);
    expect(r.readCompact()).toBe(1_000_000_000n);
  });

  it('decodes live 48-byte Subtensor SimSwapResult accurately', () => {
    const payload = [
      ...encodeU64LE(1_000_000_000n), // 1 TAO
      ...encodeU64LE(200_000_000_000n), // 200 Alpha
      ...encodeU64LE(500_000n), // 0.0005 TAO fee
      ...encodeU64LE(0n),
      ...encodeU64LE(1_200_000n),
      ...encodeU64LE(240_000_000n)
    ];
    const decoded = decodeSimSwapResult(payload);
    expect(decoded.taoAmount).toBeCloseTo(1, 6);
    expect(decoded.alphaAmount).toBeCloseTo(200, 6);
    expect(decoded.taoFee).toBeCloseTo(0.0005, 6);
    expect(decoded.effectivePriceTaoPerAlpha).toBeCloseTo(0.005, 6);
  });

  it('decodes Vec<Option<DynamicInfo>> including SubnetIdentityV3 and I96F32 moving_price', () => {
    const strBytes = (s: string) => {
      const enc = Array.from(new TextEncoder().encode(s));
      return [...encodeCompactSmall(enc.length), ...enc];
    };
    const compactU8Str = (s: string) => {
      const enc = Array.from(new TextEncoder().encode(s));
      return [...encodeCompactSmall(enc.length), ...enc.flatMap((b) => encodeCompactSmall(b))];
    };
    const bigCompact = (n: bigint) => {
      const b = encodeU64LE(n);
      // 8 bytes => header = ((8 - 4) << 2) | 3 = 19
      return [19, ...b];
    };

    const bytes: number[] = [
      ...encodeCompactSmall(1), // 1 subnet
      1, // Some(DynamicInfo)
      ...encodeCompactSmall(1), // netuid = 1
      ...new Array(32).fill(0xaa), // owner_hotkey
      ...new Array(32).fill(0xbb), // owner_coldkey
      ...compactU8Str('Apex'), // subnet_name
      ...compactU8Str('α1'), // token_symbol
      ...encodeCompactSmall(360), // tempo
      ...encodeCompactSmall(1000), // last_step
      ...encodeCompactSmall(180), // blocks_since_last_step
      ...encodeCompactSmall(0), // emission
      ...bigCompact(10_000_000_000_000n), // alpha_in = 10,000
      ...bigCompact(25_000_000_000_000n), // alpha_out = 25,000
      ...bigCompact(500_000_000_000n), // tao_in = 500 -> spot price = 0.05 TAO
      ...bigCompact(200_000_000n), // alpha_out_emission
      ...bigCompact(100_000_000n), // alpha_in_emission
      ...bigCompact(50_000_000n), // tao_in_emission
      ...encodeCompactSmall(0), // pending_alpha_emission
      ...encodeCompactSmall(0), // pending_root_emission
      ...bigCompact(5_000_000_000_000n), // subnet_volume
      ...encodeCompactSmall(50), // network_registered_at
      1, // Some(SubnetIdentityV3)
      ...strBytes('Apex Text'),
      ...strBytes('https://github.com/opentensor/apex'),
      ...strBytes('ops@apex.ai'),
      ...strBytes('https://apex.ai'),
      ...strBytes('discord.gg/apex'),
      ...strBytes('Decentralized reasoning subnet'),
      ...strBytes(''),
      ...strBytes(''),
      ...encodeI128LE(BigInt(Math.round(0.048 * 2 ** 32))) // moving_price
    ];

    const list = decodeAllDynamicInfo(bytes);
    expect(list).toHaveLength(1);
    expect(list[0].netuid).toBe(1);
    expect(list[0].subnetName).toBe('Apex Text');
    expect(list[0].spotPriceTao).toBeCloseTo(0.05, 6);
    expect(list[0].movingPrice).toBeCloseTo(0.048, 3);
    expect(list[0].tempoProgressPct).toBeCloseTo(50, 1);
    expect(list[0].identity?.githubRepo).toBe('https://github.com/opentensor/apex');
  });

  it('converts RAO and TAO symmetrically', () => {
    expect(taoToRao(2.5)).toBe(2_500_000_000n);
    expect(raoToTao(2_500_000_000n)).toBe(2.5);
  });
});

describe('Yuma Consensus & dTAO AMM Engine', () => {
  it('clips minority cabal weights at kappa = 0.50', () => {
    const consensus = weightedKappaConsensus([0.01, 0.01, 0.01, 0.46, 0.47], [0.24, 0.2, 0.14, 0.22, 0.2], 0.5);
    // Cabal controls 42% (< 50%), so consensus weight collapses to honest 0.01
    expect(consensus).toBe(0.01);
  });

  it('reduces Sybil leakage dramatically in the 42% cabal scenario under kappa = 0.50', () => {
    const preset = YUMA_SCENARIOS.cabal;
    const result = runYumaSimulation(preset.validators, preset.miners, preset.defaultParams);
    expect(result.sybilLeakagePct).toBeLessThan(5);
    expect(result.alignmentScore).toBeGreaterThan(95);
    // Cabal validators suffer severe trust penalty
    const cabalTrust = result.validators.find((v) => v.role === 'cabal')!.trust;
    const honestTrust = result.validators.find((v) => v.role === 'honest')!.trust;
    expect(cabalTrust).toBeLessThan(0.25);
    expect(honestTrust).toBeGreaterThan(0.9);
  });

  it('penalizes weight-copiers when commit-reveal and liquid alpha are enabled', () => {
    const preset = YUMA_SCENARIOS['weight-copier'];
    const defended = runYumaSimulation(preset.validators, preset.miners, {
      ...preset.defaultParams,
      commitRevealEnabled: true,
      liquidAlphaEnabled: true
    });
    const undefended = runYumaSimulation(preset.validators, preset.miners, {
      ...preset.defaultParams,
      commitRevealEnabled: false,
      liquidAlphaEnabled: false
    });
    expect(defended.copierPenaltyPct).toBeGreaterThan(undefended.copierPenaltyPct + 25);
  });

  it('computes monotonically increasing AMM price impact across swap tiers', () => {
    const curve = estimateAmmCurve(1000, 20000, [1, 10, 100, 500]);
    expect(curve[0].alphaOut).toBeGreaterThan(0);
    expect(curve[3].priceImpactPct).toBeGreaterThan(curve[2].priceImpactPct);
    expect(curve[2].priceImpactPct).toBeGreaterThan(curve[1].priceImpactPct);
  });
});

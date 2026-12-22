#!/usr/bin/env node
/**
 * TaoScope CLI — Zero-dependency Bittensor dTAO Telemetry, On-Chain Swap Simulator
 * and Yuma Consensus Audit CLI.
 *
 * Usage:
 *   node bin/taoscope.mjs health  [--network finney|testnet] [--json]
 *   node bin/taoscope.mjs subnets [--network finney|testnet] [--top 15] [--sort tao|price|emission|volume] [--json]
 *   node bin/taoscope.mjs swap    --netuid <N> --amount <X> [--direction tao-to-alpha|alpha-to-tao] [--network finney|testnet] [--json]
 *   node bin/taoscope.mjs yuma    [--scenario honest|weight-copier|cabal|sybil] [--kappa 0.5] [--no-liquid-alpha] [--no-commit-reveal] [--json]
 */

import {
  decodeAllDynamicInfo,
  decodeSimSwapResult,
  raoToTao,
  taoToRao
} from '../dist-cli/scale.js';
import {
  NETWORK_ENDPOINTS,
  fetchChainAndSubnets,
  simulateOnChainSwap
} from '../dist-cli/subtensorRpc.js';
import { YUMA_SCENARIOS, runYumaSimulation } from '../dist-cli/yuma.js';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function pad(str, width, right = false) {
  const s = String(str);
  if (s.length >= width) return s.slice(0, width);
  return right ? s.padStart(width) : s.padEnd(width);
}

function printHelp() {
  console.log(`
TaoScope CLI — Bittensor dTAO & Yuma Consensus Developer Tool

Commands:
  health   Inspect live Subtensor RPC health, block, runtime, lock cost & next prune SN
  subnets  Decode all live dTAO subnets directly from Subtensor SCALE RPC
  swap     Run live on-chain swap_simSwapTaoForAlpha / swap_simSwapAlphaForTao quotes
  yuma     Simulate Yuma Consensus clipping, Liquid Alpha bonds & adversarial scenarios

Examples:
  node bin/taoscope.mjs health --network finney
  node bin/taoscope.mjs subnets --network finney --top 12 --sort tao
  node bin/taoscope.mjs swap --netuid 1 --amount 10 --network finney
  node bin/taoscope.mjs yuma --scenario cabal --kappa 0.5 --json
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  const asJson = Boolean(args.json);
  const network = args.network === 'testnet' ? 'testnet' : 'finney';

  if (!cmd || cmd === 'help' || args.help) {
    printHelp();
    return;
  }

  if (cmd === 'health') {
    const { snapshot, subnets } = await fetchChainAndSubnets(network);
    const activeNonRoot = subnets.filter((s) => s.netuid > 0);
    const totalTaoLocked = activeNonRoot.reduce((sum, s) => sum + s.taoIn, 0);
    const payload = { ...snapshot, totalSubnets: subnets.length, totalTaoInPools: totalTaoLocked };

    if (asJson) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(`\nTaoScope Live RPC Health — ${NETWORK_ENDPOINTS[network].label}`);
    console.log(`Endpoint:       ${snapshot.endpoint}`);
    console.log(`Chain / Spec:   ${snapshot.chainName} (${snapshot.specName} v${snapshot.specVersion})`);
    console.log(`Node Version:   ${snapshot.nodeVersion}`);
    console.log(`Block Height:   #${snapshot.blockNumber.toLocaleString('en-US')} (${snapshot.latencyMs} ms)`);
    console.log(`Subnets Live:   ${subnets.length} decoded via zero-dep SCALE`);
    console.log(`Subnet Lock:    ${snapshot.lockCostTao.toFixed(3)} TAO`);
    console.log(`Next To Prune:  ${snapshot.subnetToPrune !== null ? 'SN' + snapshot.subnetToPrune : 'N/A'}`);
    console.log(`Pool TAO Total: ${totalTaoLocked.toLocaleString('en-US', { maximumFractionDigits: 1 })} TAO\n`);
    return;
  }

  if (cmd === 'subnets') {
    const top = Math.max(1, Number(args.top ?? 15));
    const sortBy = String(args.sort ?? 'tao');
    const { snapshot, subnets } = await fetchChainAndSubnets(network);
    const nonRoot = subnets.filter((s) => s.netuid > 0);

    const sorters = {
      tao: (a, b) => b.taoIn - a.taoIn,
      price: (a, b) => b.spotPriceTao - a.spotPriceTao,
      emission: (a, b) => b.taoInEmissionPerBlock - a.taoInEmissionPerBlock,
      volume: (a, b) => b.subnetVolumeTao - a.subnetVolumeTao
    };
    nonRoot.sort(sorters[sortBy] ?? sorters.tao);
    const slice = nonRoot.slice(0, top);

    if (asJson) {
      console.log(
        JSON.stringify(
          {
            network,
            blockNumber: snapshot.blockNumber,
            count: slice.length,
            subnets: slice.map((s) => ({
              netuid: s.netuid,
              name: s.subnetName,
              symbol: s.tokenSymbol,
              spotPriceTao: Number(s.spotPriceTao.toFixed(6)),
              movingPrice: Number(s.movingPrice.toFixed(6)),
              taoIn: Number(s.taoIn.toFixed(2)),
              alphaIn: Number(s.alphaIn.toFixed(2)),
              tempo: s.tempo,
              blocksSinceLastStep: s.blocksSinceLastStep
            }))
          },
          null,
          2
        )
      );
      return;
    }

    console.log(
      `\nTaoScope Live dTAO Subnets (${NETWORK_ENDPOINTS[network].label} · Block #${snapshot.blockNumber} · ${subnets.length} total)\n`
    );
    console.log(
      `${pad('SN', 5)} ${pad('NAME', 22)} ${pad('SPOT (τ)', 12, true)} ${pad('MOVING (τ)', 12, true)} ${pad('TAO POOL', 13, true)} ${pad('TEMPO', 10, true)}`
    );
    console.log('-'.repeat(79));
    for (const s of slice) {
      console.log(
        `${pad('SN' + s.netuid, 5)} ${pad(s.subnetName, 22)} ${pad(s.spotPriceTao.toFixed(5), 12, true)} ${pad(s.movingPrice.toFixed(5), 12, true)} ${pad(s.taoIn.toFixed(1) + ' τ', 13, true)} ${pad(`${s.blocksSinceLastStep}/${s.tempo}`, 10, true)}`
      );
    }
    console.log();
    return;
  }

  if (cmd === 'swap') {
    const netuid = Number(args.netuid ?? 1);
    const amount = Number(args.amount ?? 10);
    const direction = args.direction === 'alpha-to-tao' ? 'alpha-to-tao' : 'tao-to-alpha';
    const { quote, latencyMs } = await simulateOnChainSwap(network, netuid, direction, amount);

    if (asJson) {
      console.log(
        JSON.stringify(
          {
            network,
            netuid,
            direction,
            inputAmount: amount,
            latencyMs,
            taoAmount: quote.taoAmount,
            alphaAmount: quote.alphaAmount,
            taoFee: quote.taoFee,
            alphaFee: quote.alphaFee,
            taoSlippage: quote.taoSlippage,
            alphaSlippage: quote.alphaSlippage,
            effectivePriceTaoPerAlpha: quote.effectivePriceTaoPerAlpha
          },
          null,
          2
        )
      );
      return;
    }

    console.log(`\nTaoScope Live On-Chain Swap Quote — SN${netuid} (${NETWORK_ENDPOINTS[network].label}, ${latencyMs} ms)`);
    console.log(`Direction:       ${direction}`);
    console.log(`TAO Amount:      ${quote.taoAmount.toFixed(6)} TAO`);
    console.log(`Alpha Amount:    ${quote.alphaAmount.toFixed(6)} α`);
    console.log(`Effective Price: ${quote.effectivePriceTaoPerAlpha.toFixed(6)} TAO / α`);
    console.log(`Fee (TAO / α):   ${quote.taoFee.toFixed(6)} TAO / ${quote.alphaFee.toFixed(6)} α`);
    console.log(`Slippage:        ${quote.taoSlippage.toFixed(6)} TAO / ${quote.alphaSlippage.toFixed(6)} α\n`);
    return;
  }

  if (cmd === 'yuma') {
    const scenarioKey = args.scenario in YUMA_SCENARIOS ? args.scenario : 'cabal';
    const preset = YUMA_SCENARIOS[scenarioKey];
    const params = {
      ...preset.defaultParams,
      kappa: args.kappa !== undefined ? Number(args.kappa) : preset.defaultParams.kappa,
      liquidAlphaEnabled: args['no-liquid-alpha'] ? false : preset.defaultParams.liquidAlphaEnabled,
      commitRevealEnabled: args['no-commit-reveal'] ? false : preset.defaultParams.commitRevealEnabled
    };
    const result = runYumaSimulation(preset.validators, preset.miners, params);

    if (asJson) {
      console.log(JSON.stringify({ scenario: scenarioKey, ...result }, null, 2));
      return;
    }

    console.log(`\nTaoScope Yuma Consensus Audit — ${preset.name}`);
    console.log(`Params: kappa=${params.kappa.toFixed(2)} | liquid_alpha=${params.liquidAlphaEnabled} | commit_reveal=${params.commitRevealEnabled}`);
    console.log(`Alignment Score: ${result.alignmentScore}% | Sybil Leakage: ${result.sybilLeakagePct.toFixed(2)}% | Copier Penalty: ${result.copierPenaltyPct.toFixed(1)}%\n`);
    console.log(`${pad('MINER', 24)} ${pad('QUALITY', 9, true)} ${pad('PRE-CLIP', 10, true)} ${pad('POST-CLIP', 10, true)} ${pad('DELTA', 9, true)}`);
    console.log('-'.repeat(66));
    for (const m of result.miners) {
      const deltaStr = `${m.clippedDelta >= 0 ? '+' : ''}${(m.clippedDelta * 100).toFixed(1)}%`;
      console.log(
        `${pad(m.label, 24)} ${pad((m.trueQuality * 100).toFixed(0) + '%', 9, true)} ${pad((m.preClipIncentive * 100).toFixed(1) + '%', 10, true)} ${pad((m.incentive * 100).toFixed(1) + '%', 10, true)} ${pad(deltaStr, 9, true)}`
      );
    }
    console.log('\nRecommended btcli commands:');
    for (const c of result.btcliCommands) console.log(`  ${c}`);
    console.log();
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`TaoScope CLI error: ${err.message}`);
  process.exitCode = 1;
});

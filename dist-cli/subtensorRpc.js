import { decodeAllDynamicInfo, decodeOptionDynamicInfo, decodeSimSwapResult, raoToTao, taoToRao } from './scale.js';
export const NETWORK_ENDPOINTS = {
    finney: {
        label: 'Finney Mainnet',
        wss: 'wss://entrypoint-finney.opentensor.ai:443'
    },
    testnet: {
        label: 'Bittensor Testnet',
        wss: 'wss://test.finney.opentensor.ai:443'
    }
};
/**
 * Sends a batch of Substrate JSON-RPC 2.0 requests over a single short-lived
 * native WebSocket connection (works in both modern browsers and Node 22+).
 */
export async function rpcBatch(endpoint, calls, timeoutMs = 15000) {
    const started = Date.now();
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(endpoint);
        const results = new Array(calls.length);
        let settled = false;
        let received = 0;
        const cleanup = () => {
            try {
                if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
                    ws.close();
                }
            }
            catch {
                // Ignore close errors
            }
        };
        const timer = setTimeout(() => {
            if (settled)
                return;
            settled = true;
            cleanup();
            reject(new Error(`Subtensor RPC timed out after ${timeoutMs}ms (${endpoint})`));
        }, timeoutMs);
        ws.onopen = () => {
            for (let i = 0; i < calls.length; i++) {
                ws.send(JSON.stringify({
                    jsonrpc: '2.0',
                    id: i + 1,
                    method: calls[i].method,
                    params: calls[i].params ?? []
                }));
            }
        };
        ws.onmessage = (event) => {
            if (settled)
                return;
            try {
                const raw = typeof event.data === 'string' ? event.data : String(event.data);
                const msg = JSON.parse(raw);
                const idx = msg.id - 1;
                if (idx < 0 || idx >= calls.length)
                    return;
                if (msg.error) {
                    settled = true;
                    clearTimeout(timer);
                    cleanup();
                    reject(new Error(`RPC ${calls[idx].method} error (${msg.error.code}): ${msg.error.message}`));
                    return;
                }
                results[idx] = msg.result;
                received++;
                if (received === calls.length) {
                    settled = true;
                    clearTimeout(timer);
                    cleanup();
                    resolve({ results, latencyMs: Date.now() - started });
                }
            }
            catch (err) {
                settled = true;
                clearTimeout(timer);
                cleanup();
                reject(err instanceof Error ? err : new Error(String(err)));
            }
        };
        ws.onerror = () => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            cleanup();
            reject(new Error(`WebSocket connection failed for ${endpoint}`));
        };
    });
}
export async function fetchChainAndSubnets(network) {
    const endpoint = NETWORK_ENDPOINTS[network].wss;
    const { results, latencyMs } = await rpcBatch(endpoint, [
        { method: 'system_chain' },
        { method: 'system_version' },
        { method: 'state_getRuntimeVersion' },
        { method: 'chain_getHeader' },
        { method: 'subnetInfo_getLockCost' },
        { method: 'subnetInfo_getSubnetToPrune' },
        { method: 'subnetInfo_getAllDynamicInfo' }
    ]);
    const chainName = String(results[0] ?? 'Bittensor');
    const nodeVersion = String(results[1] ?? 'unknown');
    const runtime = (results[2] ?? {});
    const header = (results[3] ?? {});
    const lockCostRaw = Number(results[4] ?? 0);
    const subnetToPrune = typeof results[5] === 'number' ? results[5] : null;
    const dynamicBytes = results[6];
    const subnets = Array.isArray(dynamicBytes) ? decodeAllDynamicInfo(dynamicBytes) : [];
    const blockNumber = header.number ? parseInt(header.number, 16) : 0;
    return {
        snapshot: {
            network,
            endpoint,
            chainName,
            nodeVersion,
            specName: runtime.specName ?? 'node-subtensor',
            specVersion: runtime.specVersion ?? 0,
            blockNumber,
            parentHash: header.parentHash ?? '0x0',
            lockCostTao: raoToTao(lockCostRaw),
            subnetToPrune,
            latencyMs,
            fetchedAtIso: new Date().toISOString()
        },
        subnets
    };
}
export async function fetchSingleSubnet(network, netuid) {
    const endpoint = NETWORK_ENDPOINTS[network].wss;
    const { results } = await rpcBatch(endpoint, [
        { method: 'subnetInfo_getDynamicInfo', params: [netuid] }
    ]);
    const bytes = results[0];
    return Array.isArray(bytes) ? decodeOptionDynamicInfo(bytes) : null;
}
export async function simulateOnChainSwap(network, netuid, direction, amount) {
    const endpoint = NETWORK_ENDPOINTS[network].wss;
    const rao = Number(taoToRao(amount));
    const method = direction === 'tao-to-alpha' ? 'swap_simSwapTaoForAlpha' : 'swap_simSwapAlphaForTao';
    const { results, latencyMs } = await rpcBatch(endpoint, [
        { method, params: [netuid, rao] }
    ]);
    const bytes = results[0];
    if (!Array.isArray(bytes) || bytes.length < 48) {
        throw new Error(`Unexpected swap RPC payload for SN${netuid}`);
    }
    return { quote: decodeSimSwapResult(bytes), latencyMs };
}
/**
 * Local constant-product AMM estimator used to plot multi-tier slippage curves
 * against live on-chain `taoIn` and `alphaIn` reserves without rate-limiting RPCs.
 */
export function estimateAmmCurve(taoReserve, alphaReserve, tiersTao = [1, 5, 10, 25, 50, 100, 250, 500], feeRate = 0.0005) {
    if (taoReserve <= 0 || alphaReserve <= 0) {
        return tiersTao.map((taoIn) => ({
            taoIn,
            alphaOut: 0,
            effectivePrice: 0,
            priceImpactPct: 0
        }));
    }
    const spot = taoReserve / alphaReserve;
    const k = taoReserve * alphaReserve;
    return tiersTao.map((taoIn) => {
        const netTao = taoIn * (1 - feeRate);
        const alphaOut = alphaReserve - k / (taoReserve + netTao);
        const effectivePrice = alphaOut > 0 ? taoIn / alphaOut : 0;
        const priceImpactPct = spot > 0 ? Math.max(0, ((effectivePrice - spot) / spot) * 100) : 0;
        return { taoIn, alphaOut, effectivePrice, priceImpactPct };
    });
}

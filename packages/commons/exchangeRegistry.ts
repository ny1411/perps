export const SUPPORTED_EXCHANGES = ['binance', 'backpack'] as const;

export type ExchangeId = (typeof SUPPORTED_EXCHANGES)[number];

export type MarketFeedConfig = {
	exchange: ExchangeId;
	weight: number;
	httpsURL: string;
	wssURL: string;
};

export type ExchangeSpec = {
	id: ExchangeId;
	name: string;
	wsHosts: readonly string[];
	httpHosts: readonly string[];
	httpPathPrefixes: readonly string[];
	symbolPattern: RegExp;
	symbolHint: string;
};

export const EXCHANGE_REGISTRY: Record<ExchangeId, ExchangeSpec> = {
	binance: {
		id: 'binance',
		name: 'Binance',
		wsHosts: [
			'stream.binance.com',
			'stream.binance.us',
			'data-stream.binance.vision',
		],
		httpHosts: [
			'api.binance.com',
			'api.binance.us',
			'data-api.binance.vision',
		],
		httpPathPrefixes: ['/api/v3/trades', '/api/v3/ticker/price'],
		symbolPattern: /^[A-Z0-9]{2,20}$/,
		symbolHint: 'uppercase spot pair without separator (e.g. BTCUSDT)',
	},
	backpack: {
		id: 'backpack',
		name: 'Backpack',
		wsHosts: ['ws.backpack.exchange'],
		httpHosts: ['api.backpack.exchange'],
		httpPathPrefixes: ['/api/v1/trades', '/api/v1/ticker'],
		symbolPattern: /^[A-Z0-9]{1,12}_(?!PERP$)[A-Z0-9]{1,12}$/,
		symbolHint: 'spot pair with underscore (e.g. BTC_USDC)',
	},
};

export function isSupportedExchange(value: unknown): value is ExchangeId {
	return (
		typeof value === 'string' &&
		(SUPPORTED_EXCHANGES as readonly string[]).includes(value)
	);
}

/**
 * Sum decimal weights cleanly via integer scaling to avoid IEEE-754 rounding drift.
 */
function sumExactWeights(weights: number[]): { valid: boolean; equals100: boolean } {
	const parsed = weights.map((w) => {
		if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) return null;
		const str = w.toString();
		if (/[eE]/.test(str)) return null;
		const [intPart = '0', fracPart = ''] = str.split('.');
		if (!/^\d+$/.test(intPart) || (fracPart && !/^\d+$/.test(fracPart))) {
			return null;
		}
		return { intPart, fracPart };
	});

	if (parsed.some((p) => p === null)) {
		return { valid: false, equals100: false };
	}

	const items = parsed as Array<{ intPart: string; fracPart: string }>;
	const maxScale = items.reduce((max, item) => Math.max(max, item.fracPart.length), 0);
	let total = 0n;

	for (const item of items) {
		const padded = item.fracPart.padEnd(maxScale, '0');
		total += BigInt(`${item.intPart}${padded}`);
	}

	const target = 100n * 10n ** BigInt(maxScale);
	return { valid: true, equals100: total === target };
}

function extractWsSymbol(exchange: ExchangeId, wsUrl: URL): string | null {
	const querySymbol = wsUrl.searchParams.get('symbol');
	if (querySymbol) return querySymbol.trim().toUpperCase();

	if (exchange === 'binance') {
		const streamParam = wsUrl.searchParams.get('streams');
		if (streamParam) {
			const firstStream = streamParam.split('/')[0] ?? '';
			const [sym] = firstStream.split('@');
			return sym ? sym.trim().toUpperCase() : null;
		}
		const match = /^\/ws\/([A-Za-z0-9]+)@(trade|aggTrade)$/.exec(wsUrl.pathname);
		if (match?.[1]) return match[1].toUpperCase();
	}

	if (exchange === 'backpack') {
		const streams = wsUrl.searchParams.get('streams');
		if (streams) {
			const first = streams.split(',')[0] ?? '';
			const match = /^(?:trade|ticker)\.([A-Za-z0-9_]+)$/.exec(first);
			if (match?.[1]) return match[1].toUpperCase();
		}
	}

	return null;
}

export function extractSpotSymbolFromFeed(feed: Pick<MarketFeedConfig, 'exchange' | 'httpsURL'>): string | null {
	if (!URL.canParse(feed.httpsURL)) return null;
	const url = new URL(feed.httpsURL);
	const rawSymbol = url.searchParams.get('symbol')?.trim();
	if (!rawSymbol) return null;
	const normalized = rawSymbol.toUpperCase();
	return EXCHANGE_REGISTRY[feed.exchange].symbolPattern.test(normalized)
		? normalized
		: null;
}

export function validateSingleFeed(
	rawFeed: unknown,
	index: number,
): { ok: true; feed: MarketFeedConfig; symbol: string } | { ok: false; error: string } {
	if (!rawFeed || typeof rawFeed !== 'object' || Array.isArray(rawFeed)) {
		return { ok: false, error: `feeds[${index}] must be an object` };
	}

	const candidate = rawFeed as Record<string, unknown>;
	const rawExchange =
		typeof candidate.exchange === 'string'
			? candidate.exchange.trim().toLowerCase()
			: '';

	if (!isSupportedExchange(rawExchange)) {
		return {
			ok: false,
			error: `feeds[${index}].exchange must be one of: ${SUPPORTED_EXCHANGES.join(', ')}`,
		};
	}

	const spec = EXCHANGE_REGISTRY[rawExchange];

	if (
		typeof candidate.httpsURL !== 'string' ||
		!candidate.httpsURL.trim() ||
		!URL.canParse(candidate.httpsURL.trim())
	) {
		return {
			ok: false,
			error: `feeds[${index}].httpsURL must be a valid HTTP/HTTPS URL`,
		};
	}

	if (
		typeof candidate.wssURL !== 'string' ||
		!candidate.wssURL.trim() ||
		!URL.canParse(candidate.wssURL.trim())
	) {
		return {
			ok: false,
			error: `feeds[${index}].wssURL must be a valid WS/WSS URL`,
		};
	}

	const httpUrl = new URL(candidate.httpsURL.trim());
	const wsUrl = new URL(candidate.wssURL.trim());

	if (httpUrl.protocol !== 'https:' && httpUrl.protocol !== 'http:') {
		return {
			ok: false,
			error: `feeds[${index}].httpsURL must use HTTP or HTTPS`,
		};
	}
	if (wsUrl.protocol !== 'wss:' && wsUrl.protocol !== 'ws:') {
		return {
			ok: false,
			error: `feeds[${index}].wssURL must use WS or WSS`,
		};
	}

	const httpHost = httpUrl.hostname.toLowerCase();
	const wsHost = wsUrl.hostname.toLowerCase();

	if (!spec.httpHosts.includes(httpHost)) {
		return {
			ok: false,
			error: `feeds[${index}].httpsURL host (${httpHost}) does not belong to ${spec.name} spot API`,
		};
	}

	if (!spec.wsHosts.includes(wsHost)) {
		return {
			ok: false,
			error: `feeds[${index}].wssURL host (${wsHost}) does not belong to ${spec.name} spot WebSocket API`,
		};
	}

	const pathMatches = spec.httpPathPrefixes.some((prefix) =>
		httpUrl.pathname.startsWith(prefix),
	);
	if (!pathMatches) {
		return {
			ok: false,
			error: `feeds[${index}].httpsURL must target a ${spec.name} spot trade endpoint (${spec.httpPathPrefixes.join(' or ')})`,
		};
	}

	const rawSymbol = httpUrl.searchParams.get('symbol')?.trim();
	if (!rawSymbol) {
		return {
			ok: false,
			error: `feeds[${index}].httpsURL must include a symbol query parameter`,
		};
	}

	const normalizedHttpSymbol = rawSymbol.toUpperCase();
	if (!spec.symbolPattern.test(normalizedHttpSymbol)) {
		return {
			ok: false,
			error: `feeds[${index}].httpsURL symbol (${rawSymbol}) must be a ${spec.name} ${spec.symbolHint}`,
		};
	}

	const wsSymbol = extractWsSymbol(rawExchange, wsUrl);
	if (rawExchange === 'binance') {
		const validBinanceWsPath =
			wsUrl.pathname === '/ws' ||
			wsUrl.pathname === '/stream' ||
			/^\/ws\/[A-Za-z0-9]+@(trade|aggTrade)$/.test(wsUrl.pathname);
		if (!validBinanceWsPath) {
			return {
				ok: false,
				error: `feeds[${index}].wssURL path (${wsUrl.pathname}) is not a valid Binance spot trade WebSocket path`,
			};
		}
		if (wsUrl.pathname === '/stream') {
			const streams = wsUrl.searchParams.get('streams');
			if (!streams || !/^[A-Za-z0-9]+@(trade|aggTrade)$/.test(streams)) {
				return {
					ok: false,
					error: `feeds[${index}].wssURL /stream must specify a single @trade or @aggTrade stream`,
				};
			}
		}
	} else if (rawExchange === 'backpack') {
		const validBackpackWsPath =
			wsUrl.pathname === '/' || wsUrl.pathname === '/ws';
		if (!validBackpackWsPath) {
			return {
				ok: false,
				error: `feeds[${index}].wssURL path (${wsUrl.pathname}) is not a valid Backpack WebSocket path`,
			};
		}
	}

	if (wsSymbol && wsSymbol !== normalizedHttpSymbol) {
		return {
			ok: false,
			error: `feeds[${index}] symbol mismatch between httpsURL (${normalizedHttpSymbol}) and wssURL (${wsSymbol})`,
		};
	}

	if (typeof candidate.weight !== 'number') {
		return {
			ok: false,
			error: `feeds[${index}].weight must be a positive number <= 100`,
		};
	}
	const weight = candidate.weight;
	if (!Number.isFinite(weight) || weight <= 0 || weight > 100) {
		return {
			ok: false,
			error: `feeds[${index}].weight must be a positive number <= 100`,
		};
	}

	return {
		ok: true,
		feed: {
			exchange: rawExchange,
			weight,
			httpsURL: httpUrl.toString(),
			wssURL: wsUrl.toString(),
		},
		symbol: normalizedHttpSymbol,
	};
}

export function validateMarketFeeds(
	rawFeeds: unknown,
): { ok: true; feeds: MarketFeedConfig[] } | { ok: false; error: string } {
	if (!Array.isArray(rawFeeds) || rawFeeds.length === 0) {
		return {
			ok: false,
			error: 'feeds must be a non-empty array of exchange feed pairs',
		};
	}

	const validated: MarketFeedConfig[] = [];
	const seenExchanges = new Set<ExchangeId>();

	for (let i = 0; i < rawFeeds.length; i++) {
		const res = validateSingleFeed(rawFeeds[i], i);
		if (!res.ok) return res;

		if (seenExchanges.has(res.feed.exchange)) {
			return {
				ok: false,
				error: `Duplicate exchange feed "${res.feed.exchange}" is not allowed in the same market`,
			};
		}
		seenExchanges.add(res.feed.exchange);
		validated.push(res.feed);
	}

	const weightCheck = sumExactWeights(validated.map((f) => f.weight));
	if (!weightCheck.valid) {
		return {
			ok: false,
			error: 'All feed weights must be valid positive decimal numbers without scientific notation',
		};
	}
	if (!weightCheck.equals100) {
		return {
			ok: false,
			error: 'Sum of all exchange feed weights must strictly equal 100',
		};
	}

	return { ok: true, feeds: validated };
}

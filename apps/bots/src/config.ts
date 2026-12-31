export interface BotCredentials {
	username: string;
	email: string;
	password: string;
}

export interface BotConfig {
	enabled: boolean;
	backendUrl: string;
	clientWsUrl: string;
	buyBot: BotCredentials;
	sellBot: BotCredentials;
	initialBalance: number;
	minBalance: number;
	ordersPerSide: number;
	leverage: string;
	baseOrderNotionalUsd: number;
	tickIntervalMs: number;
	marketSyncIntervalMs: number;
	accountSyncIntervalMs: number;
	openOrdersSyncIntervalMs: number;
	takerMinIntervalMs: number;
	takerMaxIntervalMs: number;
	skewMinDurationMs: number;
	skewMaxDurationMs: number;
	repriceThresholdBps: number;
	maxRequotesPerTick: number;
	maxMarkDeviationPct: number;
	takerMaxDeviationPct: number;
	maxRequestsPerMinute: number;
	marketFilter: string[];
}

function parseBooleanEnv(raw: string | undefined, defaultValue: boolean): boolean {
	if (raw === undefined || raw.trim() === '') return defaultValue;
	const normalized = raw.trim().toLowerCase();
	if (normalized === 'false' || normalized === '0' || normalized === 'no') {
		return false;
	}
	if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
		return true;
	}
	return defaultValue;
}

function parsePositiveNumberEnv(
	raw: string | undefined,
	defaultValue: number,
): number {
	if (raw === undefined || raw.trim() === '') return defaultValue;
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
}

function parsePositiveIntEnv(
	raw: string | undefined,
	defaultValue: number,
): number {
	if (raw === undefined || raw.trim() === '') return defaultValue;
	const parsed = Number(raw);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : defaultValue;
}

function parseCsvEnv(raw: string | undefined): string[] {
	if (!raw || !raw.trim()) return [];
	return raw
		.split(',')
		.map((entry) => entry.trim().toLowerCase())
		.filter(Boolean);
}

/**
 * Loads bot service configuration from environment variables with safe defaults.
 */
export function loadBotConfig(
	env: Record<string, string | undefined> = process.env,
): BotConfig {
	const initialBalance = parsePositiveNumberEnv(
		env.BOT_INITIAL_BALANCE,
		100_000,
	);
	const rawMinBalance = parsePositiveNumberEnv(env.BOT_MIN_BALANCE, 50_000);
	const minBalance = Math.min(rawMinBalance, initialBalance);

	const takerMinIntervalMs = parsePositiveIntEnv(env.BOT_TAKER_MIN_MS, 4_000);
	const takerMaxIntervalMs = Math.max(
		takerMinIntervalMs,
		parsePositiveIntEnv(env.BOT_TAKER_MAX_MS, 10_000),
	);

	const skewMinDurationMs = parsePositiveIntEnv(env.BOT_SKEW_MIN_MS, 45_000);
	const skewMaxDurationMs = Math.max(
		skewMinDurationMs,
		parsePositiveIntEnv(env.BOT_SKEW_MAX_MS, 120_000),
	);

	const leverageNum = Math.max(
		1,
		Math.min(50, parsePositiveNumberEnv(env.BOT_LEVERAGE, 5)),
	);

	return {
		enabled: parseBooleanEnv(env.BOTS_ENABLED, true),
		backendUrl: (env.BACKEND_URL || 'http://localhost:3000').replace(/\/+$/, ''),
		clientWsUrl: env.CLIENT_WS_URL || 'ws://localhost:8080',
		buyBot: {
			username: env.BOT_BUY_USERNAME?.trim() || 'bot-buyer',
			email: env.BOT_BUY_EMAIL?.trim() || 'bot-buyer@perps.local',
			password: env.BOT_BUY_PASSWORD || 'perps-bot-buyer-password',
		},
		sellBot: {
			username: env.BOT_SELL_USERNAME?.trim() || 'bot-seller',
			email: env.BOT_SELL_EMAIL?.trim() || 'bot-seller@perps.local',
			password: env.BOT_SELL_PASSWORD || 'perps-bot-seller-password',
		},
		initialBalance,
		minBalance,
		ordersPerSide: parsePositiveIntEnv(env.BOT_ORDERS_PER_SIDE, 7),
		leverage: String(leverageNum),
		baseOrderNotionalUsd: parsePositiveNumberEnv(
			env.BOT_ORDER_NOTIONAL_USD,
			250,
		),
		tickIntervalMs: parsePositiveIntEnv(env.BOT_TICK_INTERVAL_MS, 1_500),
		marketSyncIntervalMs: parsePositiveIntEnv(
			env.BOT_MARKET_SYNC_INTERVAL_MS,
			10_000,
		),
		accountSyncIntervalMs: parsePositiveIntEnv(
			env.BOT_ACCOUNT_SYNC_INTERVAL_MS,
			10_000,
		),
		openOrdersSyncIntervalMs: parsePositiveIntEnv(
			env.BOT_OPEN_ORDERS_SYNC_INTERVAL_MS,
			15_000,
		),
		takerMinIntervalMs,
		takerMaxIntervalMs,
		skewMinDurationMs,
		skewMaxDurationMs,
		repriceThresholdBps: parsePositiveNumberEnv(
			env.BOT_REPRICE_THRESHOLD_BPS,
			15,
		),
		maxRequotesPerTick: parsePositiveIntEnv(env.BOT_MAX_REQUOTES_PER_TICK, 2),
		maxMarkDeviationPct: Math.min(
			0.024,
			parsePositiveNumberEnv(env.BOT_MAX_MARK_DEVIATION_PCT, 0.02),
		),
		takerMaxDeviationPct: Math.min(
			0.024,
			parsePositiveNumberEnv(env.BOT_TAKER_MAX_DEVIATION_PCT, 0.015),
		),
		maxRequestsPerMinute: parsePositiveIntEnv(
			env.BOT_MAX_REQUESTS_PER_MIN,
			220,
		),
		marketFilter: parseCsvEnv(env.BOT_MARKETS),
	};
}

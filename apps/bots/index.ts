import { loadBotConfig } from './src/config';
import { BotHttpClient } from './src/httpClient';
import { BotWsClient } from './src/wsClient';
import { BotCoordinator } from './src/botCoordinator';

const config = loadBotConfig();

if (!config.enabled) {
	console.log('[bots] BOTS_ENABLED=false; bot service staying idle');
	setInterval(() => {}, 60_000);
} else {
	const buyHttp = new BotHttpClient({
		baseUrl: config.backendUrl,
		credentials: config.buyBot,
		maxRequestsPerMinute: config.maxRequestsPerMinute,
	});
	const sellHttp = new BotHttpClient({
		baseUrl: config.backendUrl,
		credentials: config.sellBot,
		maxRequestsPerMinute: config.maxRequestsPerMinute,
	});

	let coordinator!: BotCoordinator;

	const marketWs = new BotWsClient({
		url: config.clientWsUrl,
		subscribeMarketFeeds: true,
		onOrderbookSnapshot: (snapshot) => coordinator.onOrderbookSnapshot(snapshot),
		onTrade: (trade) => coordinator.onTrade(trade),
	});
	const buyWs = new BotWsClient({
		url: config.clientWsUrl,
		subscribeMarketFeeds: false,
		getToken: () => buyHttp.getToken(),
		onUserSnapshot: (snapshot) => {
			void coordinator.onUserSnapshot('buy', snapshot);
		},
	});
	const sellWs = new BotWsClient({
		url: config.clientWsUrl,
		subscribeMarketFeeds: false,
		getToken: () => sellHttp.getToken(),
		onUserSnapshot: (snapshot) => {
			void coordinator.onUserSnapshot('sell', snapshot);
		},
	});

	coordinator = new BotCoordinator({
		config,
		buyHttp,
		sellHttp,
		marketWs,
		buyWs,
		sellWs,
	});

	const startWithRetry = async () => {
		let attempt = 0;
		while (true) {
			try {
				await coordinator.start();
				console.log(
					`[bots] Started market-maker service (${config.buyBot.username} / ${config.sellBot.username}, ${config.ordersPerSide} orders/side)`,
				);
				return;
			} catch (error) {
				attempt += 1;
				const delayMs = Math.min(1_000 * Math.pow(2, attempt), 15_000);
				console.error(
					`[bots] Startup attempt ${attempt} failed; retrying in ${delayMs}ms:`,
					error,
				);
				await new Promise((resolve) => setTimeout(resolve, delayMs));
			}
		}
	};

	const shutdown = () => {
		console.log('[bots] Shutting down bot service...');
		coordinator.stop();
		process.exit(0);
	};

	process.on('SIGINT', shutdown);
	process.on('SIGTERM', shutdown);

	void startWithRetry();
}

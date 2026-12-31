import type { AccountSnapshot, EngineOpenOrder } from 'commons';
import type { BotConfig } from './config';
import { BotHttpError, type BotHttpClient, type MarketCatalogItem } from './httpClient';
import {
	calculateRefillAmount,
	chooseNextSkewMode,
	diffOrderLadder,
	generateQuoteLadder,
	planTakerOrder,
	type SkewMode,
} from './strategy';
import type { BotWsClient, MarketSnapshot, TradeEvent } from './wsClient';

interface MarketBotState {
	market: MarketCatalogItem;
	skew: SkewMode;
	skewUntilMs: number;
	nextTakerAtMs: number;
	lastOpenOrderSyncMs: number;
	dirty: boolean;
}

/**
 * Coordinates two normal user accounts (buy bot and sell bot) across all active markets.
 */
export class BotCoordinator {
	private readonly config: BotConfig;
	private readonly buyHttp: BotHttpClient;
	private readonly sellHttp: BotHttpClient;
	private readonly marketWs: BotWsClient;
	private readonly buyWs: BotWsClient;
	private readonly sellWs: BotWsClient;
	private readonly rng: () => number;

	private markets = new Map<string, MarketBotState>();
	private snapshots = new Map<string, MarketSnapshot>();
	private buyOrders = new Map<string, EngineOpenOrder[]>();
	private sellOrders = new Map<string, EngineOpenOrder[]>();

	private running = false;
	private tickInFlight = false;
	private tickTimer: ReturnType<typeof setInterval> | null = null;
	private marketSyncTimer: ReturnType<typeof setInterval> | null = null;
	private accountSyncTimer: ReturnType<typeof setInterval> | null = null;
	private onrampInFlight = new Set<string>();
	private lastOnrampAtMs = new Map<string, number>();
	private lastPositionCount = new Map<string, number>();
	private engineFrozenUntilMs = 0;

	constructor(options: {
		config: BotConfig;
		buyHttp: BotHttpClient;
		sellHttp: BotHttpClient;
		marketWs: BotWsClient;
		buyWs: BotWsClient;
		sellWs: BotWsClient;
		rng?: () => number;
	}) {
		this.config = options.config;
		this.buyHttp = options.buyHttp;
		this.sellHttp = options.sellHttp;
		this.marketWs = options.marketWs;
		this.buyWs = options.buyWs;
		this.sellWs = options.sellWs;
		this.rng = options.rng ?? Math.random;
	}

	private randomInterval(minMs: number, maxMs: number): number {
		return Math.floor(minMs + (maxMs - minMs) * this.rng());
	}

	public onOrderbookSnapshot(snapshot: MarketSnapshot): void {
		this.snapshots.set(snapshot.marketId, snapshot);

		const state = this.markets.get(snapshot.marketId);
		if (!state) return;

		// Flag market for open-order sync if tracked resting prices disappeared from the live book.
		const bookBuyPrices = new Set(snapshot.bids.map((b) => Number(b.price)));
		const bookSellPrices = new Set(snapshot.asks.map((a) => Number(a.price)));
		const trackedBuys = this.buyOrders.get(snapshot.marketId) ?? [];
		const trackedSells = this.sellOrders.get(snapshot.marketId) ?? [];

		if (
			trackedBuys.some((o) => !bookBuyPrices.has(Number(o.price))) ||
			trackedSells.some((o) => !bookSellPrices.has(Number(o.price)))
		) {
			state.dirty = true;
		}
	}

	public onTrade(trade: TradeEvent): void {
		if (!trade.marketId) return;
		const state = this.markets.get(trade.marketId);
		if (state) {
			state.dirty = true;
		}
	}

	public async onUserSnapshot(
		side: 'buy' | 'sell',
		snapshot: AccountSnapshot,
		nowMs = Date.now(),
	): Promise<void> {
		const client = side === 'buy' ? this.buyHttp : this.sellHttp;
		await this.ensureBotBalanceFromSnapshot(client, snapshot, nowMs);

		const prevPosCount = this.lastPositionCount.get(side);
		const nextPosCount = snapshot.positions.length;
		this.lastPositionCount.set(side, nextPosCount);

		// Mark markets dirty when a position closes/liquidates so cancelled orders refill promptly.
		if (prevPosCount !== undefined && nextPosCount < prevPosCount) {
			for (const state of this.markets.values()) {
				state.dirty = true;
			}
		}
	}

	public async start(): Promise<void> {
		this.running = true;
		await this.bootstrapAccounts();
		await this.syncMarkets();
		await this.reconcileAllOpenOrders();

		this.marketWs.start();
		this.buyWs.start();
		this.sellWs.start();

		this.tickTimer = setInterval(() => {
			void this.runTick().catch((err) => {
				console.error('[bots] Tick error:', err);
			});
		}, this.config.tickIntervalMs);

		this.marketSyncTimer = setInterval(() => {
			void this.syncMarkets().catch((err) => {
				console.error('[bots] Market sync error:', err);
			});
		}, this.config.marketSyncIntervalMs);

		this.accountSyncTimer = setInterval(() => {
			void this.syncAccountBalances().catch((err) => {
				console.error('[bots] Balance sync error:', err);
			});
		}, this.config.accountSyncIntervalMs);
	}

	public stop(): void {
		this.running = false;
		if (this.tickTimer) {
			clearInterval(this.tickTimer);
			this.tickTimer = null;
		}
		if (this.marketSyncTimer) {
			clearInterval(this.marketSyncTimer);
			this.marketSyncTimer = null;
		}
		if (this.accountSyncTimer) {
			clearInterval(this.accountSyncTimer);
			this.accountSyncTimer = null;
		}
		this.marketWs.stop();
		this.buyWs.stop();
		this.sellWs.stop();
	}

	private async bootstrapAccounts(): Promise<void> {
		await Promise.all([
			this.buyHttp.ensureAuthenticated(),
			this.sellHttp.ensureAuthenticated(),
		]);
		this.buyWs.refreshAuth();
		this.sellWs.refreshAuth();
		await this.syncAccountBalances();
	}

	public async syncAccountBalances(): Promise<void> {
		await Promise.all([
			this.syncSingleBotBalance(this.buyHttp),
			this.syncSingleBotBalance(this.sellHttp),
		]);
		this.buyWs.refreshAuth();
		this.sellWs.refreshAuth();
	}

	private async syncSingleBotBalance(client: BotHttpClient): Promise<void> {
		try {
			const account = await client.getAccount();
			await this.ensureBotBalanceFromSnapshot(client, account);
		} catch (error) {
			if (error instanceof BotHttpError && error.status === 429) return;
			console.error(
				`[bots] Failed balance sync for ${client.getUsername()}:`,
				error,
			);
		}
	}

	private async ensureBotBalanceFromSnapshot(
		client: BotHttpClient,
		snapshot: AccountSnapshot,
		nowMs = Date.now(),
	): Promise<void> {
		const username = client.getUsername();
		if (this.onrampInFlight.has(username)) return;
		const lastOnramp = this.lastOnrampAtMs.get(username) ?? 0;
		if (nowMs - lastOnramp < 2_000) return;

		const available = Number(snapshot.availableBalance);
		const locked = Number(snapshot.lockedBalance);
		const depositAmount = calculateRefillAmount(
			available,
			locked,
			this.config.initialBalance,
			this.config.minBalance,
		);
		if (!depositAmount) return;

		this.onrampInFlight.add(username);
		try {
			await client.onramp(depositAmount);
			this.lastOnrampAtMs.set(username, nowMs);
			console.log(
				`[bots] Deposited ${depositAmount} via /onramp for ${username} (available=${snapshot.availableBalance}, locked=${snapshot.lockedBalance})`,
			);
		} catch (error) {
			if (error instanceof BotHttpError && error.status === 429) return;
			console.error(`[bots] Failed /onramp for ${username}:`, error);
		} finally {
			this.onrampInFlight.delete(username);
		}
	}

	public async syncMarkets(): Promise<void> {
		const catalog = await this.buyHttp.getMarkets();
		const filter = this.config.marketFilter;
		const activeMarkets =
			filter.length > 0
				? catalog.filter(
						(m) =>
							filter.includes(m.symbol.toLowerCase()) ||
							filter.includes(m.slug.toLowerCase()),
					)
				: catalog;

		const nextIds = new Set(activeMarkets.map((m) => m.id));
		for (const existingId of this.markets.keys()) {
			if (!nextIds.has(existingId)) {
				this.markets.delete(existingId);
				this.buyOrders.delete(existingId);
				this.sellOrders.delete(existingId);
			}
		}

		const now = Date.now();
		for (const market of activeMarkets) {
			if (this.markets.has(market.id)) continue;
			const skew = chooseNextSkewMode(null, this.rng);
			this.markets.set(market.id, {
				market,
				skew,
				skewUntilMs:
					now +
					this.randomInterval(
						this.config.skewMinDurationMs,
						this.config.skewMaxDurationMs,
					),
				nextTakerAtMs:
					now +
					this.randomInterval(
						this.config.takerMinIntervalMs,
						this.config.takerMaxIntervalMs,
					),
				lastOpenOrderSyncMs: 0,
				dirty: true,
			});
			console.log(
				`[bots] Tracking market ${market.slug} (${market.symbol}) with initial skew=${skew}`,
			);
		}

		this.marketWs.setWatchedSymbols(activeMarkets.map((m) => m.symbol));
	}

	public async reconcileAllOpenOrders(marketId?: string): Promise<void> {
		const [buyOpen, sellOpen] = await Promise.all([
			this.buyHttp.getOpenOrders(marketId),
			this.sellHttp.getOpenOrders(marketId),
		]);

		const groupOrders = (
			orders: EngineOpenOrder[],
			targetMap: Map<string, EngineOpenOrder[]>,
			scopedMarketId?: string,
		) => {
			if (scopedMarketId) {
				targetMap.set(scopedMarketId, []);
			} else {
				for (const id of this.markets.keys()) {
					targetMap.set(id, []);
				}
			}
			for (const order of orders) {
				const list = targetMap.get(order.marketId) ?? [];
				list.push(order);
				targetMap.set(order.marketId, list);
			}
		};

		groupOrders(buyOpen, this.buyOrders, marketId);
		groupOrders(sellOpen, this.sellOrders, marketId);

		const now = Date.now();
		if (marketId) {
			const state = this.markets.get(marketId);
			if (state) {
				state.dirty = false;
				state.lastOpenOrderSyncMs = now;
			}
		} else {
			for (const state of this.markets.values()) {
				state.dirty = false;
				state.lastOpenOrderSyncMs = now;
			}
		}
	}

	public async runTick(nowMs = Date.now()): Promise<void> {
		if (!this.running || this.tickInFlight) return;
		this.tickInFlight = true;

		try {
			for (const state of this.markets.values()) {
				await this.reconcileMarket(state, nowMs);
			}
		} finally {
			this.tickInFlight = false;
		}
	}

	private async reconcileMarket(
		state: MarketBotState,
		nowMs: number,
	): Promise<void> {
		const { market } = state;
		const snapshot = this.snapshots.get(market.id);
		if (!snapshot) return;

		if (!snapshot.isOracleHealthy || nowMs < this.engineFrozenUntilMs) {
			return;
		}

		const referencePrice = snapshot.markPrice ?? snapshot.indexPrice;
		if (!referencePrice || !Number.isFinite(referencePrice) || referencePrice <= 0) {
			return;
		}

		// Rotate skew regime on randomized timer.
		if (nowMs >= state.skewUntilMs) {
			state.skew = chooseNextSkewMode(state.skew, this.rng);
			state.skewUntilMs =
				nowMs +
				this.randomInterval(
					this.config.skewMinDurationMs,
					this.config.skewMaxDurationMs,
				);
			console.log(
				`[bots] Market ${market.slug} rotated skew to ${state.skew}`,
			);
		}

		// Sync resting orders from backend if marked dirty or refresh interval elapsed.
		const needsOpenSync =
			state.dirty ||
			nowMs - state.lastOpenOrderSyncMs >= this.config.openOrdersSyncIntervalMs;
		if (
			needsOpenSync &&
			!this.buyHttp.isRateLimited(nowMs) &&
			!this.sellHttp.isRateLimited(nowMs)
		) {
			try {
				await this.reconcileAllOpenOrders(market.id);
			} catch (error) {
				if (!(error instanceof BotHttpError && error.status === 429)) {
					console.error(
						`[bots] Failed open-order sync on ${market.slug}:`,
						error,
					);
				}
				return;
			}
		}

		const buyTarget = generateQuoteLadder({
			markPrice: referencePrice,
			side: 'buy',
			count: this.config.ordersPerSide,
			skew: state.skew,
			baseNotionalUsd: this.config.baseOrderNotionalUsd,
			maxDeviationPct: this.config.maxMarkDeviationPct,
			rng: this.rng,
		});
		const sellTarget = generateQuoteLadder({
			markPrice: referencePrice,
			side: 'sell',
			count: this.config.ordersPerSide,
			skew: state.skew,
			baseNotionalUsd: this.config.baseOrderNotionalUsd,
			maxDeviationPct: this.config.maxMarkDeviationPct,
			rng: this.rng,
		});

		const currentBuys = this.buyOrders.get(market.id) ?? [];
		const currentSells = this.sellOrders.get(market.id) ?? [];

		const buyDiff = diffOrderLadder({
			existingOrders: currentBuys,
			targetLadder: buyTarget,
			side: 'buy',
			markPrice: referencePrice,
			repriceThresholdBps: this.config.repriceThresholdBps,
			maxRequotes: this.config.maxRequotesPerTick,
		});
		const sellDiff = diffOrderLadder({
			existingOrders: currentSells,
			targetLadder: sellTarget,
			side: 'sell',
			markPrice: referencePrice,
			repriceThresholdBps: this.config.repriceThresholdBps,
			maxRequotes: this.config.maxRequotesPerTick,
		});

		// Phase 1: Cancel crossed or excess orders on BOTH sides before placing new orders.
		await this.cancelOrderBatch(
			this.buyHttp,
			this.buyOrders,
			market.id,
			buyDiff.immediateCancelOrderIds,
		);
		await this.cancelOrderBatch(
			this.sellHttp,
			this.sellOrders,
			market.id,
			sellDiff.immediateCancelOrderIds,
		);

		// Phase 2: Cancel drifted orders (capped per tick) only while request budget has headroom.
		if (this.buyHttp.getRemainingBudget(nowMs) >= 40) {
			await this.cancelOrderBatch(
				this.buyHttp,
				this.buyOrders,
				market.id,
				buyDiff.driftedCancelOrderIds,
			);
		}
		if (this.sellHttp.getRemainingBudget(nowMs) >= 40) {
			await this.cancelOrderBatch(
				this.sellHttp,
				this.sellOrders,
				market.id,
				sellDiff.driftedCancelOrderIds,
			);
		}

		// Phase 3: Replenish resting orders so 7 bids and 7 asks remain active.
		await this.fillMissingSideOrders({
			client: this.buyHttp,
			ordersMap: this.buyOrders,
			market,
			side: 'buy',
			targetLadder: buyTarget,
		});
		await this.fillMissingSideOrders({
			client: this.sellHttp,
			ordersMap: this.sellOrders,
			market,
			side: 'sell',
			targetLadder: sellTarget,
		});

		// Phase 4: Periodically execute a small taker order near top-of-book.
		if (nowMs >= state.nextTakerAtMs) {
			state.nextTakerAtMs =
				nowMs +
				this.randomInterval(
					this.config.takerMinIntervalMs,
					this.config.takerMaxIntervalMs,
				);
			await this.executeTakerStep(state, snapshot, referencePrice);
		}
	}

	private async cancelOrderBatch(
		client: BotHttpClient,
		ordersMap: Map<string, EngineOpenOrder[]>,
		marketId: string,
		orderIds: string[],
	): Promise<void> {
		if (orderIds.length === 0) return;
		const existing = ordersMap.get(marketId) ?? [];
		const removed = new Set<string>();

		for (const orderId of orderIds) {
			if (client.isRateLimited()) break;
			try {
				const res = await client.cancelOrder(marketId, orderId);
				if (res.cancelled || res.notFound) {
					removed.add(orderId);
				}
			} catch (error) {
				if (error instanceof BotHttpError && error.status === 429) break;
				console.error(
					`[bots] Cancel failed for ${client.getUsername()} order ${orderId}:`,
					error,
				);
			}
		}

		if (removed.size > 0) {
			ordersMap.set(
				marketId,
				existing.filter((o) => !removed.has(o.orderId)),
			);
		}
	}

	private async fillMissingSideOrders(params: {
		client: BotHttpClient;
		ordersMap: Map<string, EngineOpenOrder[]>;
		market: MarketCatalogItem;
		side: 'buy' | 'sell';
		targetLadder: ReturnType<typeof generateQuoteLadder>;
	}): Promise<void> {
		const { client, ordersMap, market, side, targetLadder } = params;
		const existing = [...(ordersMap.get(market.id) ?? [])];
		if (existing.length >= this.config.ordersPerSide) return;

		const existingPrices = new Set(existing.map((o) => o.price));
		const candidates = targetLadder.filter(
			(lvl) => !existingPrices.has(lvl.price),
		);
		let targetIdx = 0;

		while (existing.length < this.config.ordersPerSide) {
			if (client.isRateLimited()) break;
			const target = candidates[targetIdx] ?? targetLadder[existing.length];
			targetIdx += 1;
			if (!target) break;

			try {
				const placed = await client.placeOrder({
					marketId: market.id,
					orderType: 'limit',
					time_in_force: 'gtc',
					side,
					price: target.price,
					qty: target.qty,
					leverage: this.config.leverage,
				});

				if (
					placed.orderStatus === 'Open' ||
					placed.orderStatus === 'PartiallyFilled'
				) {
					existing.push({
						orderId: placed.orderId,
						marketId: market.id,
						symbol: market.symbol,
						side,
						price: target.price,
						qty: target.qty,
						filledQty: placed.filledQty,
						remainingQty: placed.remainingQty,
						leverage: this.config.leverage,
						status: placed.orderStatus,
					});
				} else if (placed.orderStatus === 'Filled') {
					// Matched against external resting order; continue loop if target count < 7
					const state = this.markets.get(market.id);
					if (state) state.dirty = true;
					if (targetIdx > targetLadder.length + 2) break;
				} else {
					break;
				}
			} catch (error) {
				if (error instanceof BotHttpError && error.status === 429) break;
				if (
					error instanceof BotHttpError &&
					error.status === 422 &&
					error.message.startsWith('Engine frozen')
				) {
					this.engineFrozenUntilMs = Date.now() + 5_000;
					console.warn(`[bots] Pausing quoting on ${market.slug}: ${error.message}`);
					break;
				}
				console.error(
					`[bots] Failed ${side} limit order on ${market.slug}:`,
					error,
				);
				break;
			}
		}

		ordersMap.set(market.id, existing);
	}

	private async executeTakerStep(
		state: MarketBotState,
		snapshot: MarketSnapshot,
		referencePrice: number,
	): Promise<void> {
		const { market } = state;
		const buys = this.buyOrders.get(market.id) ?? [];
		const sells = this.sellOrders.get(market.id) ?? [];
		if (buys.length === 0 || sells.length === 0) return;

		// Prefer live snapshot levels, falling back to tracked resting quotes if snapshot hasn't arrived.
		const bidLevels =
			snapshot.bids.length > 0
				? snapshot.bids
				: [...buys]
						.sort((a, b) => Number(b.price) - Number(a.price))
						.map((o) => ({
							price: Number(o.price),
							size: Number(o.remainingQty),
						}));

		const askLevels =
			snapshot.asks.length > 0
				? snapshot.asks
				: [...sells]
						.sort((a, b) => Number(a.price) - Number(b.price))
						.map((o) => ({
							price: Number(o.price),
							size: Number(o.remainingQty),
						}));

		const bestBid = bidLevels[0] ?? null;
		const bestAsk = askLevels[0] ?? null;

		const planned = planTakerOrder({
			markPrice: referencePrice,
			bestBid,
			bestAsk,
			bidLevels,
			askLevels,
			skew: state.skew,
			maxTakerDeviationPct: this.config.takerMaxDeviationPct,
			rng: this.rng,
		});
		if (!planned) return;

		const takerClient =
			planned.takerSide === 'buy' ? this.buyHttp : this.sellHttp;
		if (takerClient.isRateLimited()) return;

		try {
			const res = await takerClient.placeOrder({
				marketId: market.id,
				orderType: planned.orderType,
				time_in_force: planned.timeInForce,
				side: planned.takerSide,
				qty: planned.qty,
				leverage: this.config.leverage,
				...(planned.price ? { price: planned.price } : {}),
			});

			if (Number(res.filledQty) > 0) {
				// Immediately sync the maker side so 7 bids and 7 asks are restored cleanly.
				const makerClient =
					planned.takerSide === 'buy' ? this.sellHttp : this.buyHttp;
				const makerMap =
					planned.takerSide === 'buy' ? this.sellOrders : this.buyOrders;
				const makerSide = planned.takerSide === 'buy' ? 'sell' : 'buy';

				if (!makerClient.isRateLimited()) {
					const updatedMakerOpen = await makerClient.getOpenOrders(market.id);
					makerMap.set(market.id, updatedMakerOpen);
					const makerLadder = generateQuoteLadder({
						markPrice: referencePrice,
						side: makerSide,
						count: this.config.ordersPerSide,
						skew: state.skew,
						baseNotionalUsd: this.config.baseOrderNotionalUsd,
						maxDeviationPct: this.config.maxMarkDeviationPct,
						rng: this.rng,
					});
					await this.fillMissingSideOrders({
						client: makerClient,
						ordersMap: makerMap,
						market,
						side: makerSide,
						targetLadder: makerLadder,
					});
					state.dirty = false;
					state.lastOpenOrderSyncMs = Date.now();
				} else {
					state.dirty = true;
				}
			}
		} catch (error) {
			if (error instanceof BotHttpError && error.status === 429) return;
			console.error(
				`[bots] Taker order failed on ${market.slug} (${planned.takerSide} ${planned.orderType}):`,
				error,
			);
		}
	}
}

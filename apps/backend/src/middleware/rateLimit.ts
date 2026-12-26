import type { NextFunction, Request, Response } from 'express';
import { verifyJwtFromRequest } from './authMiddleware';

export interface RateLimitCounter {
	count: number;
	resetAtMs: number;
}

export interface RateLimitStore {
	increment(key: string, windowMs: number): Promise<RateLimitCounter>;
}

export interface RedisCounterClient {
	isReady?: boolean;
	incr?(key: string): Promise<number>;
	pExpire?(key: string, milliseconds: number): Promise<unknown>;
}

export interface RateLimiterOptions {
	name: string;
	windowMs: number;
	max: number;
	keyGenerator?: (req: Request) => string;
	store?: RateLimitStore;
}

/**
 * Simple in-memory fixed-window store used in unit tests and as a fallback
 * when Redis is unavailable.
 */
export function createMemoryRateLimitStore(): RateLimitStore {
	const buckets = new Map<string, RateLimitCounter>();

	return {
		async increment(key: string, windowMs: number): Promise<RateLimitCounter> {
			const now = Date.now();
			const bucket = Math.floor(now / windowMs);
			const bucketKey = `${key}:${bucket}`;
			const resetAtMs = (bucket + 1) * windowMs;

			const existing = buckets.get(bucketKey);
			if (existing && existing.resetAtMs > now) {
				existing.count += 1;
				return existing;
			}

			// Clear expired buckets so the map stays small over time.
			for (const [entryKey, entry] of buckets) {
				if (entry.resetAtMs <= now) {
					buckets.delete(entryKey);
				}
			}

			const created = { count: 1, resetAtMs };
			buckets.set(bucketKey, created);
			return created;
		},
	};
}

/**
 * Fixed-window store backed by Redis so limits share state across instances.
 * Falls back to an in-memory store if Redis is not ready or fails.
 */
export function createRedisRateLimitStore(
	redisClient: RedisCounterClient,
	fallbackStore: RateLimitStore = createMemoryRateLimitStore(),
): RateLimitStore {
	return {
		async increment(key: string, windowMs: number): Promise<RateLimitCounter> {
			if (
				!redisClient?.isReady ||
				typeof redisClient.incr !== 'function' ||
				typeof redisClient.pExpire !== 'function'
			) {
				return fallbackStore.increment(key, windowMs);
			}

			const bucket = Math.floor(Date.now() / windowMs);
			const redisKey = `ratelimit:${key}:${bucket}`;
			const resetAtMs = (bucket + 1) * windowMs;

			try {
				const count = await redisClient.incr(redisKey);
				if (count === 1) {
					await redisClient.pExpire(redisKey, windowMs);
				}
				return { count, resetAtMs };
			} catch {
				return fallbackStore.increment(key, windowMs);
			}
		},
	};
}

export function getIpRateLimitKey(req: Request): string {
	return `ip:${req.ip || 'unknown'}`;
}

/**
 * Keys authenticated callers by user ID so users behind a shared NAT IP
 * do not share a rate-limit bucket, while falling back to IP for public routes.
 */
export function getUserOrIpRateLimitKey(req: Request): string {
	if (typeof req.userId === 'string' && req.userId.trim()) {
		return `user:${req.userId.trim()}`;
	}

	const authResult = verifyJwtFromRequest(req);
	if (authResult.ok) {
		return `user:${authResult.userId}`;
	}

	return getIpRateLimitKey(req);
}

/**
 * Express middleware enforcing a fixed-window request limit per caller key.
 */
export function createRateLimiter(options: RateLimiterOptions) {
	const store = options.store ?? createMemoryRateLimitStore();
	const getKey = options.keyGenerator ?? getIpRateLimitKey;

	return async function rateLimitMiddleware(
		req: Request,
		res: Response,
		next: NextFunction,
	) {
		const callerKey = `${options.name}:${getKey(req)}`;
		const { count, resetAtMs } = await store.increment(
			callerKey,
			options.windowMs,
		);

		const remaining = Math.max(0, options.max - count);
		res.setHeader('X-RateLimit-Limit', String(options.max));
		res.setHeader('X-RateLimit-Remaining', String(remaining));

		if (count > options.max) {
			const retryAfterSeconds = Math.max(
				1,
				Math.ceil((resetAtMs - Date.now()) / 1000),
			);
			res.setHeader('Retry-After', String(retryAfterSeconds));
			return res.status(429).json({
				status: 'error',
				message: 'Too many requests, please try again later',
			});
		}

		return next();
	};
}

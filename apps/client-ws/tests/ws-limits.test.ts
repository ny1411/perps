import { describe, expect, test } from 'bun:test';
import {
	createConnectionTracker,
	createSocketMessageLimiter,
	getClientIp,
} from '../src/wsLimits';

describe('client-ws connection and message limits', () => {
	test('getClientIp prefers the first X-Forwarded-For address and falls back to remoteAddress', () => {
		expect(
			getClientIp(
				{ 'x-forwarded-for': '198.51.100.7, 172.18.0.5' },
				'172.18.0.5',
			),
		).toBe('198.51.100.7');

		expect(getClientIp({}, '127.0.0.1')).toBe('127.0.0.1');
	});

	test('createConnectionTracker caps concurrent sockets per IP and frees slots on close', () => {
		const tracker = createConnectionTracker(2);

		expect(tracker.tryAcquire('198.51.100.7')).toBe(true);
		expect(tracker.tryAcquire('198.51.100.7')).toBe(true);
		expect(tracker.tryAcquire('198.51.100.7')).toBe(false);
		expect(tracker.tryAcquire('198.51.100.8')).toBe(true);

		tracker.release('198.51.100.7');
		expect(tracker.getCount('198.51.100.7')).toBe(1);
		expect(tracker.tryAcquire('198.51.100.7')).toBe(true);
	});

	test('createSocketMessageLimiter blocks bursts and resets in the next window', () => {
		const limiter = createSocketMessageLimiter(2, 10_000);
		const socket = {};

		expect(limiter.allow(socket, 1_000)).toBe(true);
		expect(limiter.allow(socket, 1_500)).toBe(true);
		expect(limiter.allow(socket, 2_000)).toBe(false);

		// Next time window resets the counter.
		expect(limiter.allow(socket, 11_001)).toBe(true);
	});
});

import type { IncomingHttpHeaders } from 'node:http';

export const MAX_WS_PAYLOAD_BYTES = 16 * 1024;
export const MAX_CONNECTIONS_PER_IP = 10;
export const MAX_MESSAGES_PER_WINDOW = 30;
export const MESSAGE_WINDOW_MS = 10_000;
export const MAX_TOPICS_PER_SOCKET = 50;

/**
 * Extracts the client IP from X-Forwarded-For when running behind NGINX,
 * falling back to the raw TCP socket address.
 */
export function getClientIp(
	headers: IncomingHttpHeaders,
	remoteAddress?: string,
): string {
	const forwarded = headers['x-forwarded-for'];
	const firstForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;

	if (typeof firstForwarded === 'string' && firstForwarded.trim()) {
		const clientIp = firstForwarded.split(',')[0]?.trim();
		if (clientIp) return clientIp;
	}

	return remoteAddress?.trim() || 'unknown';
}

/**
 * Tracks active WebSocket connections per client IP so one host cannot
 * exhaust socket file descriptors.
 */
export function createConnectionTracker(
	maxConnectionsPerIp = MAX_CONNECTIONS_PER_IP,
) {
	const activeByIp = new Map<string, number>();

	return {
		tryAcquire(ip: string): boolean {
			const current = activeByIp.get(ip) ?? 0;
			if (current >= maxConnectionsPerIp) {
				return false;
			}
			activeByIp.set(ip, current + 1);
			return true;
		},

		release(ip: string): void {
			const current = activeByIp.get(ip) ?? 0;
			if (current <= 1) {
				activeByIp.delete(ip);
			} else {
				activeByIp.set(ip, current - 1);
			}
		},

		getCount(ip: string): number {
			return activeByIp.get(ip) ?? 0;
		},
	};
}

/**
 * Fixed-window per-socket message limiter to stop message flooding on an
 * already-open WebSocket connection.
 */
export function createSocketMessageLimiter(
	maxMessages = MAX_MESSAGES_PER_WINDOW,
	windowMs = MESSAGE_WINDOW_MS,
) {
	const windows = new WeakMap<object, { count: number; resetAtMs: number }>();

	return {
		allow(socket: object, now = Date.now()): boolean {
			const existing = windows.get(socket);
			if (!existing || existing.resetAtMs <= now) {
				windows.set(socket, { count: 1, resetAtMs: now + windowMs });
				return true;
			}

			existing.count += 1;
			return existing.count <= maxMessages;
		},
	};
}

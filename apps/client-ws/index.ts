import { createClient } from 'redis';
import WebSocket, { WebSocketServer } from 'ws';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import {
	createConnectionTracker,
	createSocketMessageLimiter,
	getClientIp,
	MAX_TOPICS_PER_SOCKET,
	MAX_WS_PAYLOAD_BYTES,
} from './src/wsLimits';

console.log('Web Socket Server started');

const subscriptions = new Map<string, Set<WebSocket>>();
const socketTopics = new WeakMap<WebSocket, Set<Topic>>();
const authenticatedUsers = new WeakMap<WebSocket, string>();
const connectionTracker = createConnectionTracker();
const messageLimiter = createSocketMessageLimiter();

type ClientMessage =
	| { method: 'AUTH'; token: string; id?: number }
	| { method: 'SUBSCRIBE' | 'UNSUBSCRIBE'; params: unknown[]; id?: number };

type Topic = `depth.${string}` | `trade.${string}` | 'balance';

const wss = new WebSocketServer({
	port: 8080,
	maxPayload: MAX_WS_PAYLOAD_BYTES,
});

const redisOptions = process.env.REDIS_URL
	? { url: process.env.REDIS_URL }
	: undefined;

const subscriber = await createClient(redisOptions)
	.on('error', (error) => console.error('Client WS Redis error:', error))
	.connect();

function parseTopic(value: unknown): Topic | null {
	if (typeof value !== 'string') return null;

	if (value === 'balance') return value;

	const match = /^(depth|trade)\.([A-Za-z0-9_-]+)$/.exec(value);
	if (!match) return null;

	return value as Topic;
}

function send(ws: WebSocket, message: unknown) {
	if (ws.readyState === WebSocket.OPEN) {
		ws.send(JSON.stringify(message));
	}
}

function subscribe(topic: Topic, ws: WebSocket): boolean {
	let subscribed = socketTopics.get(ws);
	if (!subscribed) {
		subscribed = new Set<Topic>();
		socketTopics.set(ws, subscribed);
	}

	if (!subscribed.has(topic) && subscribed.size >= MAX_TOPICS_PER_SOCKET) {
		return false;
	}

	subscribed.add(topic);

	let sockets = subscriptions.get(topic);
	if (!sockets) {
		sockets = new Set<WebSocket>();
		subscriptions.set(topic, sockets);
	}
	sockets.add(ws);
	return true;
}

function unsubscribe(topic: Topic, ws: WebSocket) {
	socketTopics.get(ws)?.delete(topic);

	const sockets = subscriptions.get(topic);
	if (!sockets) return;

	sockets.delete(ws);
	if (sockets.size === 0) subscriptions.delete(topic);
}

function removeSocket(ws: WebSocket) {
	for (const topic of socketTopics.get(ws) ?? []) {
		const sockets = subscriptions.get(topic);
		if (!sockets) continue;
		sockets.delete(ws);
		if (sockets.size === 0) subscriptions.delete(topic);
	}
	socketTopics.delete(ws);
}

function publishToSubscribers(
	topic: Topic,
	payload: unknown,
	eventUserId?: string,
) {
	for (const ws of subscriptions.get(topic) ?? []) {
		if (topic === 'balance') {
			const authenticatedUserId = authenticatedUsers.get(ws);

			// private account messages can only be subscribed by verified user
			if (!authenticatedUserId || authenticatedUserId !== eventUserId) {
				continue;
			}
		}

		send(ws, payload);
	}
}

async function readFromEngineQueue() {
	while (1) {
		// read from queue
		const response = await (
			await subscriber
		).xReadGroup(
			'client-ws',
			'client-ws',
			[
				{
					key: 'client-ws',
					id: '>',
				},
			],
			{
				BLOCK: 0,
				COUNT: 1,
			},
		);

		if (!response) {
			console.log('Nothing found');
			continue;
		}

		for (const stream of response) {
			for (const entry of stream.messages) {
				try {
					const eventType = entry.message.type;
					const payload = JSON.parse(entry.message.data);

					if (eventType === 'orderbook_snapshot') {
						publishToSubscribers(`depth.${payload.symbol}`, {
							type: eventType,
							data: payload,
						});
					} else if (eventType === 'trade') {
						publishToSubscribers(`trade.${payload.symbol}`, {
							type: eventType,
							data: payload,
						});
					} else if (eventType === 'user_snapshot') {
						publishToSubscribers(
							'balance',
							{ type: eventType, data: payload },
							payload.userId,
						);
					}

					await subscriber.xAck('client-ws', 'client-ws', entry.id);
				} catch (e) {
					console.error('Error while recieving data from engine', e);
				}
			}
		}
	}
}

readFromEngineQueue();
wss.on('connection', (ws, req) => {
	const clientIp = getClientIp(req.headers, req.socket.remoteAddress);
	if (!connectionTracker.tryAcquire(clientIp)) {
		send(ws, { type: 'error', message: 'Too many connections' });
		ws.close(1008, 'Too many connections');
		return;
	}

	send(ws, { type: 'connected' });

	ws.on('message', (rawMessage) => {
		if (!messageLimiter.allow(ws)) {
			send(ws, { type: 'error', message: 'Rate limit exceeded' });
			return;
		}

		let message: ClientMessage;

		try {
			message = JSON.parse(rawMessage.toString()) as ClientMessage;
		} catch {
			send(ws, { type: 'error', message: 'Message must be valid JSON' });
			return;
		}

		if (!message || typeof message !== 'object' || !('method' in message)) {
			send(ws, { type: 'error', message: 'Invalid message shape' });
			return;
		}

		// Authenticate the connection before it can subscribe to private balance data.
		if (message.method === 'AUTH') {
			if (typeof message.token !== 'string' || !process.env.PUBLIC_JWT_SECRET) {
				send(ws, { type: 'error', message: 'Invalid authentication request' });
				return;
			}

			try {
				const decoded = jwt.verify(
					message.token,
					process.env.PUBLIC_JWT_SECRET,
				) as JwtPayload;

				if (typeof decoded.userId !== 'string' || !decoded.userId) {
					send(ws, { type: 'error', message: 'Token has no user identity' });
					return;
				}

				authenticatedUsers.set(ws, decoded.userId);
				send(ws, { type: 'authenticated', id: message.id });
			} catch {
				send(ws, { type: 'error', message: 'Invalid or expired token' });
			}

			return;
		}

		if (
			(message.method !== 'SUBSCRIBE' && message.method !== 'UNSUBSCRIBE') ||
			!Array.isArray(message.params) ||
			message.params.length === 0
		) {
			send(ws, { type: 'error', message: 'Invalid subscription request' });
			return;
		}

		for (const requestedTopic of message.params) {
			const topic = parseTopic(requestedTopic);

			if (!topic) {
				send(ws, {
					type: 'error',
					id: message.id,
					message: `Unsupported topic: ${String(requestedTopic)}`,
				});
				continue;
			}

			if (topic === 'balance' && !authenticatedUsers.has(ws)) {
				send(ws, {
					type: 'error',
					id: message.id,
					message: 'Authenticate before subscribing to balance',
				});
				continue;
			}

			if (message.method === 'SUBSCRIBE') {
				if (!subscribe(topic, ws)) {
					send(ws, {
						type: 'error',
						id: message.id,
						message: 'Subscription limit exceeded',
					});
					continue;
				}
			} else {
				unsubscribe(topic, ws);
			}
		}

		send(ws, {
			type: 'subscription_ack',
			method: message.method,
			id: message.id,
		});
	});

	ws.on('close', () => {
		connectionTracker.release(clientIp);
		removeSocket(ws);
		authenticatedUsers.delete(ws);
	});
});

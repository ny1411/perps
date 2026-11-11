import { createClient } from 'redis';
import WebSocket, { WebSocketServer } from 'ws';

const wss = new WebSocketServer({ port: 8080 });

const subscriber = await createClient()
	.on('error', (error) => console.error('Client WS Redis error:', error))
	.connect();

const CLIENT_CONSUMER_GROUP_ID = `client-ws-${Math.random()}`;

async function readFromEngineQueue() {
	while (1) {
		// read from queue
		const response = await (
			await subscriber
		).xReadGroup(
			CLIENT_CONSUMER_GROUP_ID,
			CLIENT_CONSUMER_GROUP_ID,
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
					const { type, data } = entry.message;

					for (const sockets of Object.values(activeSubscriptions)) {
						for (const socket of sockets) {
							if (socket.readyState === WebSocket.OPEN) socket.send(data);
						}
					}

					await subscriber.xAck(
						'client-ws',
						CLIENT_CONSUMER_GROUP_ID,
						entry.id,
					);
				} catch (e) {
					console.error('Error while recieving data from engine', e);
				}
			}
		}
	}
}

readFromEngineQueue();

const activeSubscriptions: Record<string, WebSocket[]> = {};

wss.on('connection', (ws) => {
	console.log('Connected to client-side web socket server');
	ws.send('Welcome to the ws server running on Bun!');

	ws.on('message', (msg) => {
		try {
			// { "method": "SUBSCRIBE", "params": ["trade.SOL_USDC" ], "id": 1 }
			// { "method": "SUBSCRIBE", "params": ["depth.SOL_USDC" ], "id": 1 }
			const parsedMessage: {
				method: string;
				params: string[];
				id: number;
			} = JSON.parse(msg.toString());

			if (parsedMessage.method === 'SUBSCRIBE') {
				parsedMessage.params.forEach((param) => {
					activeSubscriptions[param] ??= []; // initialize

					if (!activeSubscriptions[param].includes(ws)) {
						activeSubscriptions[param].push(ws);
					}
				});
			} else if (parsedMessage.method === 'UNSUBSCRIBE') {
				parsedMessage.params.forEach((param) => {
					if (activeSubscriptions[param]) {
						activeSubscriptions[param] = activeSubscriptions[param].filter(
							(x) => x !== ws,
						);
						if (activeSubscriptions[param].length === 0) {
							delete activeSubscriptions[param];
						}
					}
				});
			}
		} catch (e) {
			console.error('Invalid message recieved');
		}
	});

	ws.on('close', () => {
		Object.keys(activeSubscriptions).forEach((param) => {
			if (activeSubscriptions[param]) {
				activeSubscriptions[param] = activeSubscriptions[param].filter(
					(x) => x !== ws,
				);
				if (activeSubscriptions[param].length === 0) {
					delete activeSubscriptions[param];
				}
			}
		});
	});
});

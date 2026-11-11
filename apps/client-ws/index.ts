import WebSocket, { WebSocketServer } from 'ws';

const wss = new WebSocketServer({ port: 8080 });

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

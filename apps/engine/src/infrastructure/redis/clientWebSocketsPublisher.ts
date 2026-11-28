import { processClientWebSocketBalanceMessage } from '../../application/processClientWebSocketBalanceMessage';
import { processClientWebSocketMarketMessage } from '../../application/processClientWebSocketMarketMessage';

export async function sendMarketDataToClientWebSocket() {
	setInterval(async () => {
		try {
			await processClientWebSocketMarketMessage();
		} catch (e) {
			console.error('Failed to process client-side web socket message');
		}
	}, 1000);
}

export async function sendBalanceDataToClientWebSocket() {
	setInterval(async () => {
		try {
			await processClientWebSocketBalanceMessage();
		} catch (e) {
			console.error('Failed to process client-side web socket message');
		}
	}, 1000);
}

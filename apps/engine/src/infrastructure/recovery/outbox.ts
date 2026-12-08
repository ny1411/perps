import { AsyncLocalStorage } from 'node:async_hooks';

export type OutboundMessage = {
	stream: string;
	payload: Record<string, string>;
};
const context = new AsyncLocalStorage<OutboundMessage[]>();

export function collectOutbound<T>(
	messages: OutboundMessage[],
	work: () => Promise<T>,
) {
	return context.run(messages, work);
}

export function bufferedXAdd(
	send: (
		stream: string,
		id: string,
		payload: Record<string, string>,
	) => Promise<string | null>,
	stream: string,
	id: string,
	payload: Record<string, string>,
): Promise<string | null> {
	const messages = context.getStore();
	if (!messages) return send(stream, id, payload);
	messages.push({ stream, payload: { ...payload } });
	return Promise.resolve('0-0');
}

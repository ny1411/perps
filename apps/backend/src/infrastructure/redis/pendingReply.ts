import type { EngineReply } from 'commons';

export type PendingReply = {
	timeout?: ReturnType<typeof setTimeout>;
	resolve: (reply: EngineReply) => void;
	reject: (error: Error) => void;
};

export const loopbackResolves = new Map<string, PendingReply>();

export function setPendingReply(
	loopbackId: string,
	pendingReply: PendingReply,
) {
	loopbackResolves.set(loopbackId, pendingReply);
}

export function getPendingReply(loopbackId: string): PendingReply | undefined {
	const pendingReply = loopbackResolves.get(loopbackId);
	return pendingReply;
}

export function deletePendingReply(loopbackId: string) {
	const pending = loopbackResolves.get(loopbackId);
	if (pending?.timeout) clearTimeout(pending.timeout);
	loopbackResolves.delete(loopbackId);
}

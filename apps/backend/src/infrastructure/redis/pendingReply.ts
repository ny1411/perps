import type { EngineReply } from 'commons';

export type PendingReply = {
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
	loopbackResolves.delete(loopbackId);
}

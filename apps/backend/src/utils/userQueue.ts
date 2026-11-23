const userQueues = new Map<string, Promise<void>>();

export async function runForUser<T>(
	userId: string,
	task: () => Promise<T>,
): Promise<T> {
	const previous = userQueues.get(userId) ?? Promise.resolve();

	let release!: () => void;
	const current = new Promise<void>((resolve) => {
		release = resolve;
	});

	userQueues.set(userId, current);

	await previous;

	try {
		return await task();
	} finally {
		release();

		if (userQueues.get(userId) === current) {
			userQueues.delete(userId);
		}
	}
}

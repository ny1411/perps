// Commands, snapshots, and periodic broadcasts must see complete committed state.
let tail: Promise<unknown> = Promise.resolve();
let fatalError: unknown;

export function failEngine(error: unknown) {
	fatalError = error;
}

export function withEngineLock<T>(work: () => Promise<T>): Promise<T> {
	const result = tail.then(() => {
		if (fatalError) throw fatalError;
		return work();
	});

	tail = result.catch(() => {});
	return result;
}

export const engineDetails = {
	ENGINE_STREAM_KEY: 'engine',
	ENGINE_CONSUMER_GROUP: 'engine',
	ENGINE_CONSUMER_NAME: 'engine',
};

let lastProcessedId: string | null = null;

export function setLastProcessedId(id: string | null) {
	lastProcessedId = id;
}

export function getLastProcessedId() {
	return lastProcessedId;
}

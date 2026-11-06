import { createApp } from './app';

const app = createApp();

export { app };

if (import.meta.main) {
	app.listen(3000, () => {
		console.log('Backend started at port 3000');
	});
}

import express from 'express';
import jwt from 'jsonwebtoken';
import { createClient } from 'redis';

const JWT_SECRET = 'random_jwt_secret';

const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

const app = express();
app.use(express.json());

// prev boilerplate codebase
// const users = [
// 	{
// 		userId: 1,
// 		username: 'harkirat',
// 		password: '123123',
// 		collateral: {
// 			availabe: 2000,
// 			locked: 1000,
// 		},
// 		positions: [
// 			{
// 				market: 'SOL',
// 				type: 'LONG',
// 				qty: 10,
// 				margin: 500,
// 				liquidationPrice: 80,
// 				averagePrice: 90,
// 			},
// 			{
// 				market: 'ETH',
// 				type: 'SHORT',
// 				qty: 1,
// 				margin: 500,
// 				liquidationPrice: 2000,
// 				averagePrice: 1900,
// 			},
// 		],
// 		orders: [
// 			{
// 				orderId: 1,
// 				market: 'SOL',
// 				type: 'LONG',
// 				qty: 10,
// 				margin: 500,
// 				orderType: 'limit',
// 				price: 90,
// 				status: 'filled',
// 			},
// 			{
// 				orderId: 2,
// 				market: 'ETH',
// 				type: 'SHORT',
// 				qty: 10,
// 				margin: 500,
// 				orderType: 'limit',
// 				price: 1900,
// 				status: 'filled',
// 			},
// 			{
// 				orderId: 3,
// 				market: 'BTC',
// 				type: 'LONG',
// 				qty: 10,
// 				margin: 500,
// 				orderType: 'limit',
// 				price: 1900,
// 				status: 'cancelled',
// 			},
// 		],
// 	},
// 	{
// 		userId: 2,
// 		username: 'raman',
// 		password: '123123',
// 		collateral: {
// 			availabe: 2000,
// 			locked: 2000,
// 		},
// 		positions: [
// 			{
// 				market: 'SOL',
// 				type: 'SHORT',
// 				qty: 10,
// 				margin: 1000,
// 				liquidationPrice: 80,
// 				pnL: 200,
// 				averagePrice: 90,
// 			},
// 			{
// 				market: 'ETH',
// 				type: 'LONG',
// 				qty: 1,
// 				margin: 1000,
// 				liquidationPrice: 2000,
// 				pnL: -100,
// 				averagePrice: 1900,
// 			},
// 		],
// 		orders: [
// 			{
// 				orderId: 10,
// 				market: 'SOL',
// 				type: 'SHORT',
// 				qty: 10,
// 				margin: 500,
// 				orderType: 'market',
// 				price: 90,
// 				status: 'filled',
// 			},
// 			{
// 				orderId: 11,
// 				market: 'ETH',
// 				type: 'LONG',
// 				qty: 10,
// 				margin: 500,
// 				orderType: 'market',
// 				price: 1900,
// 				status: 'filled',
// 			},
// 			{
// 				orderId: 12,
// 				market: 'ZEC',
// 				type: 'LONG',
// 				qty: 10,
// 				margin: 500,
// 				orderType: 'limit',
// 				price: 1900,
// 				status: 'open',
// 			},
// 		],
// 	},
// ];

// type Bid = {
// 	availableQty: number;
// 	openOrders: {
// 		userId: number;
// 		qty: number;
// 		filledQty: number;
// 		orderId: number;
// 		createdAt: Date;
// 	}[];
// };

// type Orderbook = {
// 	bids: Record<string, Bid>;
// 	asks: Record<string, Bid>;
// 	lastTradedPrice: number;
// 	indexPrice: number;
// };

// type Orderbooks = Record<string, Orderbook>;

// const orderbooks: Orderbooks = {
// 	SOL: { bids: {}, asks: {}, lastTradedPrice: 90, indexPrice: 90.01 },
// 	ETH: { bids: {}, asks: {}, lastTradedPrice: 1900, indexPrice: 1899.9 },
// };

// const fills = [
// 	{
// 		maker: 1,
// 		taker: 2,
// 		market: 'SOL',
// 		qty: 10,
// 		price: 90,
// 		long: 1,
// 		short: 2,
// 	},
// 	{
// 		maker: 1,
// 		taker: 2,
// 		market: 'ETH',
// 		qty: 1,
// 		price: 1900,
// 		long: 2,
// 		short: 1,
// 	},
// ];

// new codebase
app.post('/signup', (req, res) => {
	try {
		const { username, password } = req.body;

		if (
			typeof username !== 'string' ||
			typeof password !== 'string' ||
			!username.trim() ||
			!password.trim()
		) {
			return res
				.status(400)
				.json({ status: 'error', message: 'Invalid input' });
		}

		if (password.length < 8) {
			return res.status(400).json({
				status: 'error',
				message: 'Password must be greater than 8 characters',
			});
		}
		const newUserId: number = users.length + 1;
		const newUser = {
			userId: newUserId,
			username: username,
			password: password,
			collateral: {
				availabe: 0,
				locked: 0,
			},
			positions: [],
			orders: [],
		};

		if (Object.hasOwn(users, username)) {
			return res.status(401).json({
				status: 'error',
				message: 'User already exists',
			});
		}

		users.push(newUser);

		return res.status(201).json({
			status: 'success',
			message: 'New user added',
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
		});
	}
});

app.post('/signin', (req, res) => {
	try {
		const { username, password } = req.body;

		if (
			typeof username !== 'string' ||
			typeof password !== 'string' ||
			!username.trim() ||
			!password.trim()
		) {
			return res
				.status(400)
				.json({ status: 'error', message: 'Invalid input' });
		}

		const targetUser = users.find(
			(user) => user.username.toLowerCase() === username.toLowerCase(),
		);

		if (!targetUser) {
			return res.status(404).json({
				status: 'error',
				message: 'User not found',
			});
		}

		if (password !== targetUser.password) {
			return res.status(400).json({
				status: 'error',
				message: 'Invalid password',
			});
		}

		const token = jwt.sign({ userId: targetUser.userId }, JWT_SECRET, {
			expiresIn: '1h',
		});

		return res.status(201).json({
			status: 'success',
			message: 'Login successful',
			token: token,
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
		});
	}
});

app.post('/onramp', (req, res) => {});
app.post('/order', (req, res) => {});
app.delete('/order', (req, res) => {
	const userId = req.userId;
	const { type, price, qty, market_id, side } = req.body;
	await client.lPush("incoming-order", JSON.stringify({
		type, price, qty, market_id, side, userId
	}))
});

app.get('/equity/available', (req, res) => {});
app.get('/positions/open/:marketId', (req, res) => {});
app.get('/positions/closed/:marketId', (req, res) => {});
app.get('/orders/open/:marketId', (req, res) => {});
app.get('/orders/:marketId', (req, res) => {});
app.get('/fills', (req, res) => {});

async function liqudationChecks(asset: string, price: number) {}

async function onPriceUpdateFromBinance(asset: string, price: number) {
	liqudationChecks(asset, price);
}

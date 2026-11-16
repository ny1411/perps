import React, { useState, useEffect, useRef } from 'react';
import { MarketInfo, OrderbookSnapshot, Trade, Position, OpenOrder, UserBalance, UserSession, mergeMarketCatalog } from '../types/exchange';
import { MarketDataClient } from '../services/websocket';
import { Header } from './Header';
import { Chart } from './Chart';
import { OrderBook } from './OrderBook';
import { OrderForm } from './OrderForm';
import { PositionsTable } from './PositionsTable';
import { AuthModal } from './AuthModal';
import { OnrampModal } from './OnrampModal';
import { apiGetDashboard, isAuthenticated } from '../services/api';

const DEFAULT_MARKETS: MarketInfo[] = [
  {
    id: 'SOL-PERP',
    symbol: 'SOL-PERP',
    baseAsset: 'SOL',
    quoteAsset: 'USDC',
    markPrice: 182.45,
    indexPrice: 182.42,
    change24h: 4.82,
    high24h: 185.10,
    low24h: 173.80,
    volume24h: 412500000,
    fundingRate: 0.00012,
    fundingCountdown: '34:12',
    openInterest: 84200000,
    maxLeverage: 50,
    stepSize: 0.01,
    tickSize: 0.01,
  },
  {
    id: 'BTC-PERP',
    symbol: 'BTC-PERP',
    baseAsset: 'BTC',
    quoteAsset: 'USDC',
    markPrice: 92450.00,
    indexPrice: 92430.50,
    change24h: 2.15,
    high24h: 93800.00,
    low24h: 90200.00,
    volume24h: 1850000000,
    fundingRate: 0.00008,
    fundingCountdown: '34:12',
    openInterest: 320000000,
    maxLeverage: 50,
    stepSize: 0.001,
    tickSize: 0.1,
  },
  {
    id: 'ETH-PERP',
    symbol: 'ETH-PERP',
    baseAsset: 'ETH',
    quoteAsset: 'USDC',
    markPrice: 3320.50,
    indexPrice: 3319.80,
    change24h: -1.24,
    high24h: 3410.00,
    low24h: 3280.00,
    volume24h: 740000000,
    fundingRate: 0.00005,
    fundingCountdown: '34:12',
    openInterest: 145000000,
    maxLeverage: 50,
    stepSize: 0.01,
    tickSize: 0.05,
  },
  {
    id: 'SUI-PERP',
    symbol: 'SUI-PERP',
    baseAsset: 'SUI',
    quoteAsset: 'USDC',
    markPrice: 3.15,
    indexPrice: 3.14,
    change24h: 8.42,
    high24h: 3.28,
    low24h: 2.88,
    volume24h: 185000000,
    fundingRate: 0.00015,
    fundingCountdown: '34:12',
    openInterest: 42000000,
    maxLeverage: 20,
    stepSize: 0.1,
    tickSize: 0.001,
  },
];

interface TradingTerminalProps {
  onBackToLanding: () => void;
  marketSlug?: string;
  onNavigate?: (path: string) => void;
}

export const TradingTerminal: React.FC<TradingTerminalProps> = ({ onBackToLanding, marketSlug, onNavigate }) => {
  const [markets, setMarkets] = useState<MarketInfo[]>(DEFAULT_MARKETS);
  const [currentMarket, setCurrentMarket] = useState<MarketInfo>(DEFAULT_MARKETS[0]);
  const [orderbook, setOrderbook] = useState<OrderbookSnapshot | null>(null);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [selectedPrice, setSelectedPrice] = useState<number | null>(null);

  // User session state
  const [session, setSession] = useState<UserSession>({
    token: null,
    userId: null,
    username: null,
    balance: 5000.0,
    availableMargin: 5000.0,
    lockedMargin: 0.0,
  });

  const [positions, setPositions] = useState<Position[]>([
    {
      id: 'pos-1',
      marketId: 'SOL-PERP',
      symbol: 'SOL-PERP',
      side: 'long',
      size: 15.0,
      entryPrice: 178.20,
      markPrice: 182.45,
      liquidationPrice: 161.50,
      margin: 273.68,
      leverage: 10,
      pnl: 63.75,
      pnlPercent: 23.3,
    },
  ]);

  const [openOrders, setOpenOrders] = useState<OpenOrder[]>([
    {
      id: 'ord-101',
      marketId: 'SOL-PERP',
      symbol: 'SOL-PERP',
      type: 'limit',
      side: 'buy',
      price: 176.50,
      qty: 10.0,
      filledQty: 0.0,
      status: 'Open',
      timestamp: '14:22:05',
    },
  ]);

  const [balances, setBalances] = useState<UserBalance[]>([
    { currency: 'USDC', total: 5000.0, available: 4726.32, locked: 273.68 },
    { currency: 'SOL', total: 2.5, available: 2.5, locked: 0.0 },
    { currency: 'BTC', total: 0.05, available: 0.05, locked: 0.0 },
  ]);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [depositModalOpen, setDepositModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [isWsConnected, setIsWsConnected] = useState(false);

  const clientRef = useRef<MarketDataClient | null>(null);

  useEffect(() => {
    if (marketSlug) {
      const found = markets.find((m) => m.slug?.toLowerCase() === marketSlug.toLowerCase() || m.id.toLowerCase() === marketSlug.toLowerCase() || m.symbol.toLowerCase() === marketSlug.toLowerCase() || m.baseAsset.toLowerCase() === marketSlug.toLowerCase());
      if (found) setCurrentMarket(found);
    }
  }, [marketSlug, markets]);

  // Check saved token on load
  useEffect(() => {
    const savedToken = localStorage.getItem('perps_token');
    const savedUser = localStorage.getItem('perps_username');
    if (savedToken) {
      setSession((prev) => ({
        ...prev,
        token: savedToken,
        username: savedUser || 'Trader',
      }));
    }
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('perps_token');
    if (!token) return;
    apiGetDashboard(token).then((data) => {
      if (data.markets) setMarkets(mergeMarketCatalog(DEFAULT_MARKETS, data.markets));
    }).catch((error) => console.error('Unable to load market catalogue:', error));
  }, []);

  // Initialize market data WebSocket client
  useEffect(() => {
    const client = new MarketDataClient('ws://localhost:8080');
    clientRef.current = client;

    client.onOrderbook((data) => {
      setOrderbook(data);
      if (data.markPrice) {
        // Update current market mark price
        setCurrentMarket((prev) => {
          if (prev.id === data.marketId) {
            return { ...prev, markPrice: data.markPrice! };
          }
          return prev;
        });

        // Update active positions PnL
        setPositions((prev) =>
          prev.map((pos) => {
            if (pos.marketId === data.marketId && data.markPrice) {
              const pnl =
                pos.side === 'long'
                  ? (data.markPrice - pos.entryPrice) * pos.size
                  : (pos.entryPrice - data.markPrice) * pos.size;
              const pnlPercent = (pnl / pos.margin) * 100;
              return {
                ...pos,
                markPrice: data.markPrice,
                pnl,
                pnlPercent,
              };
            }
            return pos;
          })
        );
      }
    });

    client.onTrade((trade) => {
      setTrades((prev) => [trade, ...prev.slice(0, 40)]);
    });

    client.connect(currentMarket.symbol, currentMarket.markPrice);

    const checkInterval = setInterval(() => {
      setIsWsConnected(client.getConnectedStatus());
    }, 2000);

    return () => {
      clearInterval(checkInterval);
      client.disconnect();
    };
  }, []);

  useEffect(() => {
    if (clientRef.current) {
      clientRef.current.setMarket(currentMarket.symbol, currentMarket.markPrice);
    }
  }, [currentMarket.id, currentMarket.symbol]);

  // Handle market switch
  const handleSelectMarket = (m: MarketInfo) => {
    setCurrentMarket(m);
    setSelectedPrice(null);
    clientRef.current?.setMarket(m.symbol, m.markPrice);
  };

  const handleAuthSuccess = (token: string, username: string) => {
    localStorage.setItem('perps_token', token);
    localStorage.setItem('perps_username', username);
    setSession((prev) => ({
      ...prev,
      token,
      username,
    }));
  };

  useEffect(() => {
    if (!isAuthenticated()) {
      if (onNavigate) {
        onNavigate('/');
      } else {
        onBackToLanding();
      }
    }
  }, [session.token, onNavigate, onBackToLanding]);

  const handleLogout = () => {
    localStorage.removeItem('perps_token');
    localStorage.removeItem('perps_username');
    localStorage.removeItem('perps_userId');
    setSession((prev) => ({
      ...prev,
      token: null,
      username: null,
    }));
    if (onNavigate) {
      onNavigate('/');
    } else {
      onBackToLanding();
    }
  };

  const handleDepositSuccess = (amount: number) => {
    setSession((prev) => {
      const newBal = prev.balance + amount;
      return {
        ...prev,
        balance: newBal,
        availableMargin: prev.availableMargin + amount,
      };
    });
    setBalances((prev) =>
      prev.map((b) =>
        b.currency === 'USDC'
          ? {
              ...b,
              total: b.total + amount,
              available: b.available + amount,
            }
          : b
      )
    );
  };

  const handleOrderSuccess = (order: any) => {
    if (order.status === 'Open') {
      setOpenOrders((prev) => [order, ...prev]);
    } else {
      // Market order executed directly into position
      const margin = parseFloat(order.initialMargin) || 100;
      setPositions((prev) => [
        {
          id: 'pos-' + Math.random().toString(36).substring(2, 7),
          marketId: order.marketId,
          symbol: order.symbol,
          side: order.side === 'buy' ? 'long' : 'short',
          size: order.qty,
          entryPrice: order.price,
          markPrice: order.price,
          liquidationPrice:
            order.side === 'buy'
              ? order.price * (1 - 0.9 / order.leverage)
              : order.price * (1 + 0.9 / order.leverage),
          margin: margin,
          leverage: order.leverage,
          pnl: 0,
          pnlPercent: 0,
        },
        ...prev,
      ]);

      // Deduct margin from available balance
      setSession((prev) => ({
        ...prev,
        availableMargin: Math.max(0, prev.availableMargin - margin),
        lockedMargin: prev.lockedMargin + margin,
      }));
    }
  };

  const handleCancelOrder = (orderId: string) => {
    setOpenOrders((prev) => prev.filter((o) => o.id !== orderId));
  };

  const handleClosePosition = (positionId: string) => {
    setPositions((prev) => {
      const pos = prev.find((p) => p.id === positionId);
      if (pos) {
        // Return margin + realized pnl to available balance
        setSession((s) => ({
          ...s,
          balance: s.balance + pos.pnl,
          availableMargin: s.availableMargin + pos.margin + pos.pnl,
          lockedMargin: Math.max(0, s.lockedMargin - pos.margin),
        }));
      }
      return prev.filter((p) => p.id !== positionId);
    });
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-[#0a0b0e] text-white overflow-hidden font-sans">
      {/* 1. Header with Tickers & Actions */}
      <Header
        currentMarket={currentMarket}
        availableMarkets={markets}
        onSelectMarket={handleSelectMarket}
        userSession={session}
        onOpenAuth={() => setAuthModalOpen(true)}
        onOpenDeposit={() => setDepositModalOpen(true)}
        onOpenAdmin={() => onNavigate ? onNavigate('/admin') : setAdminModalOpen(true)}
        onLogout={handleLogout}
        onBackToLanding={onBackToLanding}
        onOpenDashboard={() => onNavigate ? onNavigate('/dashboard') : undefined}
        isWsConnected={isWsConnected}
      />

      {/* 2. Main Workspace Layout */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden min-h-0">
        {/* Left Side: Chart (top) & Positions (bottom) */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 min-h-[300px]">
            <Chart market={currentMarket} />
          </div>
          <div className="h-60 min-h-[180px]">
            <PositionsTable
              positions={positions}
              openOrders={openOrders}
              balances={balances}
              token={session.token}
              onCancelOrder={handleCancelOrder}
              onClosePosition={handleClosePosition}
              onOpenDeposit={() => setDepositModalOpen(true)}
            />
          </div>
        </div>

        {/* Center-Right: Order Book & Trades */}
        <div className="w-full md:w-64 lg:w-72 h-64 md:h-full flex-shrink-0">
          <OrderBook
            orderbook={orderbook}
            trades={trades}
            onSelectPrice={(p) => setSelectedPrice(p)}
          />
        </div>

        {/* Right: Order Entry Form */}
        <div className="w-full md:w-72 lg:w-80 h-auto md:h-full flex-shrink-0">
          <OrderForm
            market={currentMarket}
            userSession={session}
            selectedPrice={selectedPrice}
            onOpenAuth={() => setAuthModalOpen(true)}
            onOpenDeposit={() => setDepositModalOpen(true)}
            onOrderSuccess={handleOrderSuccess}
          />
        </div>
      </div>

      {/* Authentication Modal */}
      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />

      {/* Onramp / Deposit Modal */}
      <OnrampModal
        isOpen={depositModalOpen}
        token={session.token}
        onClose={() => setDepositModalOpen(false)}
        onDepositSuccess={handleDepositSuccess}
        onOpenAuth={() => setAuthModalOpen(true)}
      />
      {adminModalOpen && <div className="fixed inset-0 z-50 bg-black/80 p-6" onClick={() => setAdminModalOpen(false)}><div onClick={(e) => e.stopPropagation()}><button className="mb-3 text-white" onClick={() => setAdminModalOpen(false)}>Close</button><p className="text-white">Admin tools are available at <a className="underline" href="/admin">/admin</a>.</p></div></div>}
    </div>
  );
};

import React, { useState, useEffect } from 'react';
import { LandingPage } from './components/LandingPage';
import { TradingTerminal } from './components/TradingTerminal';
import { AuthModal } from './components/AuthModal';

export const App: React.FC = () => {
  const [view, setView] = useState<'landing' | 'trade'>('landing');
  const [authModalOpen, setAuthModalOpen] = useState(false);

  useEffect(() => {
    const handleHash = () => {
      const hash = window.location.hash;
      if (hash === '#trade' || hash === '#product') {
        setView('trade');
      } else if (hash === '#signin') {
        setView('trade');
        setAuthModalOpen(true);
      } else if (hash === '#home' || hash === '') {
        setView('landing');
      }
    };

    handleHash();
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, []);

  const navigateToTrade = () => {
    window.location.hash = '#trade';
    setView('trade');
  };

  const navigateToLanding = () => {
    window.location.hash = '#home';
    setView('landing');
  };

  const openSignIn = () => {
    setView('trade');
    setAuthModalOpen(true);
  };

  return (
    <div className="w-full h-full min-h-screen bg-black">
      {view === 'landing' ? (
        <LandingPage
          onNavigateToTrade={navigateToTrade}
          onOpenSignIn={openSignIn}
        />
      ) : (
        <TradingTerminal onBackToLanding={navigateToLanding} />
      )}

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={(token, username) => {
          localStorage.setItem('perps_token', token);
          localStorage.setItem('perps_username', username);
          setAuthModalOpen(false);
        }}
      />
    </div>
  );
};
export default App;

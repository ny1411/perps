import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// Global unhandled promise rejection safety net for API errors
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  if (reason && typeof reason === 'object' && 'code' in reason) {
    console.warn(`[Unhandled API Rejection]: ${(reason as any).message}`, reason);
  } else {
    console.error('[Unhandled Rejection]:', reason);
  }
});

// Hide static placeholder when React takes over
const staticLanding = document.getElementById('landing-page');
if (staticLanding) {
  staticLanding.style.display = 'none';
}
const mobileMenu = document.querySelector('.mobile-menu') as HTMLElement;
if (mobileMenu) {
  mobileMenu.style.display = 'none';
}
const mobileOverlay = document.querySelector('.mobile-overlay') as HTMLElement;
if (mobileOverlay) {
  mobileOverlay.style.display = 'none';
}

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

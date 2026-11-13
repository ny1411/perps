import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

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

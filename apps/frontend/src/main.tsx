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

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

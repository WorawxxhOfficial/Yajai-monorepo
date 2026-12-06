import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { required } from '@yajai/domain';
import '@fontsource-variable/inter';
import '@fontsource/anuphan/thai-400.css';
import '@fontsource/anuphan/thai-500.css';
import '@fontsource/anuphan/thai-600.css';
import '@fontsource/anuphan/thai-700.css';
import './styles.css';
import { App } from './App';
import { StoreProvider } from './store/store';

createRoot(required(document.getElementById('root'), '#root element')).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>,
);

// service worker only in production builds, so the dev server never serves stale files
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch((err: unknown) => {
    // the app still works without offline support; report it so it is visible in devtools
    console.warn('Service worker registration failed', err);
  }); });
}

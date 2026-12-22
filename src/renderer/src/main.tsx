import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/instrument-sans/wdth.css';
import './index.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isPhone } from './platform/bridge';

const root = document.getElementById('root');
if (!root) throw new Error('No se encontró #root');

if (isPhone) {
  document.documentElement.dataset.phone = '';
  // Es una app: sin zoom al escribir ni al pellizcar (el globo tiene el suyo).
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
  // Que el teléfono no borre la biblioteca cuando le falte espacio.
  void navigator.storage?.persist?.().catch(() => undefined);
}

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary label="root">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

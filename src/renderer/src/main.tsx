import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/instrument-sans/wdth.css';
import './index.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isPhone } from './platform/bridge';
import { isTouch } from './platform/device';
import './mobile.css';

const root = document.getElementById('root');
if (!root) throw new Error('No se encontró #root');

if (isTouch || isPhone) document.documentElement.dataset.phone = '';
if (isPhone) {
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

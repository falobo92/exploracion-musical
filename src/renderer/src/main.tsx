import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/archivo/wdth.css';
import './index.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initBridge, isPhone } from './platform/bridge';
import { isTouch } from './platform/device';
import './mobile.css';

const root = document.getElementById('root');
if (!root) throw new Error('No se encontró #root');

if (isTouch) document.documentElement.dataset.phone = '';

async function start(container: HTMLElement): Promise<void> {
  await initBridge();
  if (isPhone) {
    document.documentElement.dataset.phone = '';
    // Que el teléfono no borre la biblioteca cuando le falte espacio.
    void navigator.storage?.persist?.().catch(() => undefined);
  }
  const { App } = await import('./App');
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary label="root">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

void start(root).catch((error) => {
  console.error('[atlas] No se pudo iniciar la aplicación:', error);
  root.textContent = 'No se pudo iniciar Atlas Sónico. Vuelve a cargar la página.';
});

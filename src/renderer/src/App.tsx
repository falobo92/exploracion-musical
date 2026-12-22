import { lazy, Suspense, useEffect } from 'react';
import { AuthChecking, LoginScreen } from '@/components/Login';
import { useAuth } from '@/stores/auth';
import { useSettings } from '@/stores/settings';

// La pantalla de acceso no necesita el catálogo, la reproducción ni la geometría del mapa.
const Shell = lazy(() => import('./Shell'));
let authStarted = false;

/** En la web, nada se muestra (ni se pide al servidor) sin iniciar sesión. */
export function App() {
  const status = useAuth((s) => s.status);
  const theme = useSettings((s) => s.theme);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
    else delete root.dataset.theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--paper').trim());
    void window.atlas?.system.setTheme?.(theme).catch(() => undefined);
  }, [theme]);
  useEffect(() => {
    if (!authStarted) {
      authStarted = true;
      useAuth.getState().init(window.atlas?.platform === 'desktop');
    }
  }, []);
  if (status === 'out') return <LoginScreen />;
  if (status === 'checking') return <AuthChecking />;
  return <Suspense fallback={<AuthChecking opening />}><Shell /></Suspense>;
}

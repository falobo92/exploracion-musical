import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { MotionConfig } from 'motion/react';
import { AuthChecking, LoginScreen } from '@/components/Login';
import { bridge } from '@/platform/bridge';
import { useAuth } from '@/stores/auth';
import { useViewport } from './hooks/useViewport';
import { useSettings } from '@/stores/settings';

const PairScreen = lazy(() => import('@/components/DeskSettings').then((m) => ({ default: m.PairScreen })));
// La pantalla de acceso no necesita el catálogo, la reproducción ni la geometría del mapa.
const Shell = lazy(() => import('./Shell'));
let authStarted = false;

/** La página que sirve el computador: vacía hasta saber si este navegador está emparejado con él. */
function DeskGate({ children }: { children: ReactNode }) {
  const desk = bridge.desk!;
  const paired = useSyncExternalStore(desk.onChange, () => desk.state().paired);
  const [checked, setChecked] = useState(false);
  useEffect(() => void desk.check().catch(() => undefined).finally(() => setChecked(true)), [desk]);
  if (!checked) return <AuthChecking opening />;
  return paired ? children : <PairScreen />;
}

/** En la web, nada se muestra (ni se pide al servidor) sin iniciar sesión. */
export function App() {
  useViewport();
  const status = useAuth((s) => s.status);
  const theme = useSettings((s) => s.theme);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
    else delete root.dataset.theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--paper').trim());
    void bridge.system.setTheme?.(theme).catch(() => undefined);
  }, [theme]);
  useEffect(() => {
    if (!authStarted) {
      authStarted = true;
      useAuth.getState().init(bridge.platform !== 'web');
    }
  }, []);
  if (status === 'out') return <MotionConfig reducedMotion="user"><LoginScreen /></MotionConfig>;
  if (status === 'checking') return <MotionConfig reducedMotion="user"><AuthChecking /></MotionConfig>;
  const shell = bridge.platform === 'linked' ? <DeskGate><Shell /></DeskGate> : <Shell />;
  return (
    <MotionConfig reducedMotion="user">
      <Suspense fallback={<AuthChecking opening />}>{shell}</Suspense>
    </MotionConfig>
  );
}

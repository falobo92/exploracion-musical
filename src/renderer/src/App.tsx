import { lazy, Suspense, useEffect } from 'react';
import { isDesktop } from '@/platform/bridge';
import { startSync } from '@/lib/syncEngine';
import { useAccounts } from '@/stores/accounts';
import { useAuth } from '@/stores/auth';
import { usePlayer } from '@/stores/player';
import { useUpdates } from '@/stores/updates';
import { useUi } from '@/stores/ui';
import { useIsMobile, useMediaQuery } from '@/hooks/useMediaQuery';
import { useShortcuts } from '@/hooks/useShortcuts';
import { MobileTabs, TitleBar } from '@/components/Chrome';
import { AuthChecking, LoginScreen } from '@/components/Login';
import { DialogHost, Toasts, useWebNotice } from '@/components/Overlays';
import { MiniPlayer, PlayerBar } from '@/components/PlayerBar';
import { SidePanel } from '@/components/SidePanel';
import { Spinner } from '@/components/ui';
import { ExploreView } from '@/views/ExploreView';
import { LibraryView } from '@/views/LibraryView';
import { SettingsView } from '@/views/SettingsView';

// El mapa (Leaflet + geometría mundial) pesa: se carga aparte y se precarga al estar libre.
const loadMap = () => import('@/views/MapView');
const loadProfile = () => import('@/views/ProfileView');
const MapView = lazy(() => loadMap().then((m) => ({ default: m.MapView })));
const ProfileView = lazy(() => loadProfile().then((m) => ({ default: m.ProfileView })));

let accountsStarted = false;

function ViewLoading() {
  return (
    <div className="flex h-full items-center justify-center text-ink-3">
      <Spinner size={18} />
    </div>
  );
}

function Shell() {
  const view = useUi((s) => s.view);
  const mobile = useIsMobile();
  const roomForPanel = useMediaQuery('(min-width: 1280px)');
  const storage = useAuth((s) => s.session?.storage ?? false);

  useEffect(() => {
    if (!accountsStarted) {
      accountsStarted = true;
      void useAccounts.getState().init();
    }
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 1200));
    idle(() => {
      void loadMap();
      void loadProfile();
    });
    const stopUpdates = useUpdates.getState().init();
    const stopPlayer = usePlayer.getState().init();
    return () => {
      stopUpdates();
      stopPlayer();
    };
  }, []);
  useEffect(() => {
    if (!isDesktop && storage) startSync();
  }, [storage]);
  useEffect(() => {
    if (!roomForPanel) useUi.getState().setPanel(null);
  }, [view, roomForPanel]);
  useShortcuts();
  useWebNotice();

  return (
    <div className="flex h-full flex-col bg-paper text-ink">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1">
          <div key={view} className="h-full animate-fade">
            <Suspense fallback={<ViewLoading />}>
              {view === 'explore' && <ExploreView />}
              {view === 'map' && <MapView />}
              {view === 'profile' && <ProfileView />}
              {view === 'library' && <LibraryView />}
              {view === 'settings' && <SettingsView />}
            </Suspense>
          </div>
        </main>
        <SidePanel floating={!roomForPanel} />
      </div>
      {mobile ? (
        <>
          <MiniPlayer />
          <MobileTabs />
        </>
      ) : (
        <PlayerBar />
      )}
      <Toasts mobile={mobile} />
      <DialogHost />
    </div>
  );
}

let authStarted = false;

/** En la web, nada se muestra (ni se pide al servidor) sin iniciar sesión. */
export function App() {
  const status = useAuth((s) => s.status);
  useEffect(() => {
    if (!authStarted) {
      authStarted = true;
      useAuth.getState().init(isDesktop);
    }
  }, []);
  if (status === 'out') return <LoginScreen />;
  if (status === 'checking') return <AuthChecking />;
  return <Shell />;
}

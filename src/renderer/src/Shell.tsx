import { lazy, Suspense, useEffect, useState } from 'react';
import { Globe } from 'lucide-react';
import { hasAccounts } from '@/platform/bridge';
import { startSync } from '@/lib/syncEngine';
import { locateArtists } from '@/lib/enrich';
import { followQueue } from '@/lib/queuePlace';
import { markScrolling } from '@/lib/motion';
import { useExplore } from '@/stores/explore';
import { useAccounts } from '@/stores/accounts';
import { useAuth } from '@/stores/auth';
import { answerPhone, startDesk } from '@/stores/desk';
import { usePlayer } from '@/stores/player';
import { useUpdates } from '@/stores/updates';
import { useUi } from '@/stores/ui';
import { useIsMobile, useMediaQuery } from '@/hooks/useMediaQuery';
import { useStageSize } from './hooks/useViewport';
import { PHONE_HEADER, phoneLayout } from './lib/atlasLayout';
import { useShortcuts } from '@/hooks/useShortcuts';
import { cx } from '@/lib/cx';
import { useEnter } from '@/lib/motion';
import { MobileTabs, NAV, TitleBar } from '@/components/Chrome';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { DialogHost, Toasts } from '@/components/Overlays';
import { MiniPlayer, PlayerBar } from '@/components/PlayerBar';
import { SidePanel } from '@/components/SidePanel';
import { Spinner } from '@/components/ui';
import { AtlasView } from '@/views/AtlasView';

// Mantén la búsqueda y las listas disponibles incluso si el mapa no se descarga.
const Stage = lazy(() => import('@/components/Stage').then((m) => ({ default: m.Stage }), () => ({ default: MapUnavailable })));
function MapUnavailable() {
  const atlas = useUi((s) => s.view === 'explore' || s.view === 'profile');
  return (
    <div role="status" className={cx('absolute inset-x-5 top-[12dvh] flex flex-col items-center gap-2 text-center text-[14px] text-ink-2 md:top-[42%] md:left-[calc(var(--column)+64px)]', !atlas && 'hidden')}>
      <Globe size={28} aria-hidden className="text-accent-text" />
      <p>El globo no está disponible. Puedes buscar por lugar o estilo.</p>
    </div>
  );
}

const loadLibrary = () => import('@/views/LibraryView');
const loadProfile = () => import('@/views/ProfileView');
const loadSettings = () => import('@/views/SettingsView');
const LibraryView = lazy(() => loadLibrary().then((m) => ({ default: m.LibraryView })));
const ProfileView = lazy(() => loadProfile().then((m) => ({ default: m.ProfileView })));
const SettingsView = lazy(() => loadSettings().then((m) => ({ default: m.SettingsView })));

let accountsStarted = false;

function ViewLoading() {
  return (
    <div className="flex h-full items-center justify-center text-ink-3">
      <Spinner size={18} />
    </div>
  );
}

export default function Shell() {
  const view = useUi((s) => s.view);
  // Las secciones van en el orden del menú: hacia la derecha se avanza, hacia la izquierda se vuelve.
  const enter = useEnter(NAV.findIndex((n) => n.id === view));
  const mobile = useIsMobile();
  const roomForPanel = useMediaQuery('(min-width: 1100px)');
  const panel = useUi((s) => s.panel);
  const hasPlayer = usePlayer((s) => s.queue.length > 0);
  const [collapsed, setCollapsed] = useState(false);
  const [searching, setSearching] = useState(false);
  const results = useUi((s) => s.pane === 'results' && s.view === 'explore');
  const area = useStageSize(mobile);
  const phone = phoneLayout(area.width, area.height, results);
  const storage = useAuth((s) => s.session?.storage ?? false);

  useEffect(() => {
    if (!accountsStarted) {
      accountsStarted = true;
      void useAccounts.getState().init();
      // Una lista restaurada desde el disco no pasa por runExploration.
      const restored = useExplore.getState().results.filter((t) => t.countryUnchecked);
      if (restored.length) locateArtists(restored);
    }
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 1200));
    // Si una no llega (sin conexión), se vuelve a pedir al abrirla.
    const preload = idle(() => void Promise.allSettled([loadLibrary(), loadProfile(), loadSettings()]));
    const stopUpdates = useUpdates.getState().init();
    const stopPlayer = usePlayer.getState().init();
    const stopPlaces = followQueue();
    const stopScrolling = markScrolling();
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(preload);
      else window.clearTimeout(preload);
      stopUpdates();
      stopPlaces();
      stopScrolling();
      stopPlayer();
    };
  }, []);
  useEffect(() => {
    if (!hasAccounts && storage) return startSync();
  }, [storage]);
  // El teléfono busca a su computador; el computador contesta a sus teléfonos.
  useEffect(() => startDesk(), []);
  useEffect(() => answerPhone(), []);
  useEffect(() => {
    if (!roomForPanel) useUi.getState().setPanel(null);
  }, [view, roomForPanel]);
  useEffect(() => {
    if (document.activeElement?.id !== 'search-input') setSearching(false);
  }, [view, results]);
  useShortcuts();

  // Biblioteca y Ajustes son páginas; el atlas y «Lo que escucho» flotan sobre el globo.
  const page = view === 'library' || view === 'settings';
  const canShowMap = !page && phone.fits;
  const showMap = canShowMap && !collapsed && !searching;
  // El lienzo empieza debajo de la cabecera. Si los dos se superponen,
  // algunos navegadores recortan la parte inferior de la textura WebGL.
  const canvasHeight = Math.max(144, phone.mapHeight - PHONE_HEADER);
  return (
    <div
      className="atlas-shell relative flex h-full flex-col bg-paper pt-[var(--safe-top)] text-ink"
      data-mobile={mobile || undefined}
      data-searching={mobile && searching || undefined}
      data-split={mobile && phone.split || undefined}
      onFocusCapture={(e) => { if (e.target.id === 'search-input') setSearching(true); }}
      onBlurCapture={(e) => { if (e.target.id === 'search-input') setSearching(false); }}
    >
      <div ref={area.ref} inert={mobile && Boolean(panel)} className="stage-area relative min-h-0 flex-1 overflow-hidden">
        <div className={mobile ? 'absolute left-0' : 'contents'}
          style={mobile ? { top: PHONE_HEADER, width: phone.mapWidth, height: canvasHeight, visibility: showMap ? 'visible' : 'hidden' } : undefined}
          aria-hidden={mobile && !showMap || undefined}
        >
          <Suspense fallback={null}><Stage mapHeight={mobile ? canvasHeight : undefined} hidden={mobile && !showMap} /></Suspense>
        </div>
        <main
          className={cx('absolute inset-x-0 top-16', page ? 'z-10' : 'pointer-events-none z-10')}
          // Las páginas terminan sobre el reproductor; la columna del globo, también.
          style={mobile ? {
            top: showMap && !phone.split ? phone.mapHeight : PHONE_HEADER,
            bottom: 0, left: showMap && phone.split ? phone.mapWidth : 0,
          } : { bottom: hasPlayer ? 112 : 0, right: page && panel && roomForPanel ? 424 : 0 }}
        >
          <div key={view} className={cx('h-full', enter)}>
            <ErrorBoundary key={view} label={view}>
              <Suspense fallback={<ViewLoading />}>
                {view === 'explore' && <AtlasView />}
                {view === 'profile' && <ProfileView />}
                {view === 'library' && <LibraryView />}
                {view === 'settings' && <SettingsView />}
              </Suspense>
            </ErrorBoundary>
          </div>
        </main>
        <TitleBar mapVisible={showMap} onToggleMap={canShowMap ? () => setCollapsed(!collapsed) : undefined} />
        {!mobile && <SidePanel floating={!roomForPanel} />}
        {!mobile && <PlayerBar />}
      </div>
      {mobile && (
        <>
          {/* La hoja cubre las pestañas sin mover el mapa ni la portada de origen. */}
          <div className="shrink-0" inert={Boolean(panel)}>
            <div className="player-dock"><MiniPlayer /></div>
            <MobileTabs />
          </div>
          <SidePanel floating />
        </>
      )}
      <Toasts mobile={mobile} />
      <DialogHost />
    </div>
  );
}

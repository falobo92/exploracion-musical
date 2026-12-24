import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Globe, WifiOff } from '@/components/icons';
import { hasAccounts } from '@/platform/bridge';
import { startSync } from '@/lib/syncEngine';
import { locateArtists } from '@/lib/enrich';
import { followQueue } from '@/lib/queuePlace';
import { markScrolling } from '@/lib/motion';
import { useExplore } from '@/stores/explore';
import { watchFirstHeard } from '@/stores/firstHeard';
import { useAccounts } from '@/stores/accounts';
import { useAuth } from '@/stores/auth';
import { useHasPlayer } from '@/stores/channel';
import { answerPhone, startDesk } from '@/stores/desk';
import { usePlayer } from '@/stores/player';
import { useUpdates } from '@/stores/updates';
import { useUi } from '@/stores/ui';
import { useSoundColor } from '@/hooks/useSoundColor';
import { useIsMobile, useMediaQuery } from '@/hooks/useMediaQuery';
import { useStageSize } from '@/hooks/useViewport';
import { PANEL_WIDTH, PHONE_HEADER, phoneLayout } from '@/lib/atlasLayout';
import { useShortcuts } from '@/hooks/useShortcuts';
import { cx } from '@/lib/cx';
import { useEnter } from '@/lib/motion';
import { NAV, TitleBar } from '@/components/Chrome';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { DialogHost, Toasts } from '@/components/Overlays';
import { PhoneArea } from '@/components/MobileSheet';
import { PhoneDock } from '@/components/phone/Dock';
import { AskSheet } from '@/components/phone/AskSheet';
import { PhoneNow } from '@/components/phone/Now';
import { PhoneTop } from '@/components/phone/Top';
import { SearchScreen } from '@/components/phone/SearchScreen';
import { CommandPalette } from '@/components/CommandPalette';
import { PlayerBar } from '@/components/PlayerBar';
import { SidePanel } from '@/components/SidePanel';
import { Spinner } from '@/components/ui';
import { AtlasView } from '@/views/AtlasView';

// Mantén la búsqueda y las listas disponibles incluso si el mapa no se descarga.
const Stage = lazy(() => import('@/components/Stage').then((m) => ({ default: m.Stage }), () => ({ default: MapUnavailable })));
function MapUnavailable() {
  const atlas = useUi((s) => s.view === 'explore' || s.view === 'profile');
  return (
    <div role="status" className={cx('absolute inset-x-5 top-[12dvh] flex flex-col items-center gap-2 text-center text-label text-ink-2 md:top-[42%] md:left-[calc(var(--column)+64px)]', !atlas && 'hidden')}>
      <Globe size={28} aria-hidden className="text-ink-3" />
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
const TabletopView = lazy(() => import('@/components/TabletopView').then((m) => ({ default: m.TabletopView })));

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
  const tabletop = useUi((s) => s.tabletop);
  // Las secciones van en el orden del menú: hacia la derecha se avanza, hacia la izquierda se vuelve.
  const enter = useEnter(NAV.findIndex((n) => n.id === view));
  const mobile = useIsMobile();
  const roomForPanel = useMediaQuery('(min-width: 1100px)');
  const panel = useUi((s) => s.panel);
  const desktopFloat = !mobile && !roomForPanel && Boolean(panel);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  const hasPlayer = useHasPlayer();
  const searching = useUi((s) => s.searching) && mobile;
  const area = useStageSize(mobile);
  const phoneTop = area.safeTop + PHONE_HEADER;
  const phone = phoneLayout(area.width, area.height, phoneTop);
  const room = useMemo(() => ({ floats: phone.floats, full: phone.full, half: phone.half }), [phone.floats, phone.full, phone.half]);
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
    watchFirstHeard();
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
  useShortcuts();
  useSoundColor();

  // Biblioteca y Ajustes son páginas; el atlas y «Mi mapa» flotan sobre el globo.
  const page = view === 'library' || view === 'settings';
  // Con la hoja arriba del todo el mundo no se ve: deja de pintarse cuando termina de subir.
  const raised = useUi((s) => s.sheet === 'full' && !s.sheetMoving) && phone.floats;
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (!raised) return setCovered(false);
    const timer = window.setTimeout(() => setCovered(true), 420);
    return () => window.clearTimeout(timer);
  }, [raised]);
  const showMap = !page && (phone.floats || phone.split) && !searching && !(raised && covered);
  return (
    <div
      className={cx('atlas-shell relative flex h-full flex-col bg-paper text-ink', !mobile && 'pt-[var(--safe-top)]')}
      data-mobile={mobile || undefined}
      data-split={mobile && phone.split || undefined}
    >
      {!online && (
        <div
          role="status"
          aria-live="polite"
          className="flex min-h-9 shrink-0 items-center justify-center gap-2 border-b border-line bg-sunken px-3 py-1.5 text-center text-note text-ink-2"
        >
          <WifiOff size={14} aria-hidden className="shrink-0 text-warn" />
          <span>Sin conexión a internet. Algunas funciones y búsquedas no estarán disponibles.</span>
        </div>
      )}
      <div ref={area.ref} inert={tabletop || (mobile && (Boolean(panel) || searching))} className="stage-area relative min-h-0 flex-1 overflow-hidden">
        <div inert={desktopFloat || undefined} className="absolute inset-0">
          {/* En el teléfono el mundo llega a los bordes de la pantalla, también bajo la barra de estado. */}
          <div
            className={mobile ? 'absolute bottom-0 left-0 z-0' : 'contents'}
            style={mobile ? { top: phone.split ? phoneTop : 0, width: phone.mapWidth, visibility: showMap ? 'visible' : 'hidden' } : undefined}
            aria-hidden={mobile && !showMap || undefined}
          >
            <Suspense fallback={null}><Stage top={mobile ? (phone.split ? 0 : phoneTop) : undefined} hidden={mobile && !showMap} orbit={mobile && phone.floats} /></Suspense>
          </div>
          <main
            className={cx('absolute inset-x-0 top-16', page ? 'z-10' : 'pointer-events-none z-10')}
            // Las páginas terminan sobre el reproductor; la columna del globo, también.
            style={mobile ? {
              top: phoneTop, bottom: 0, left: !page && phone.split ? phone.mapWidth : 0,
            } : { bottom: hasPlayer ? 84 : 0, right: page && panel && roomForPanel ? PANEL_WIDTH : 0 }}
          >
            <PhoneArea value={room}>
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
            </PhoneArea>
          </main>
          {mobile ? <PhoneTop /> : <TitleBar />}
        </div>
        {/* Fuera de lo que se apaga: con el panel encima, lo que suena se sigue pudiendo parar. */}
        {!mobile && <PlayerBar />}
        {!mobile && <SidePanel floating={!roomForPanel} />}
      </div>
      {mobile && (
        <>
          <div className="shrink-0" inert={Boolean(panel) || searching}><PhoneDock /></div>
          {searching && <SearchScreen />}
          <PhoneNow />
          <AskSheet />
        </>
      )}
      <Toasts mobile={mobile} />
      <DialogHost />
      {!mobile && <CommandPalette />}
      {tabletop && (
        <Suspense fallback={null}>
          <TabletopView open={tabletop} onClose={() => useUi.getState().setTabletop(false)} />
        </Suspense>
      )}
    </div>
  );
}

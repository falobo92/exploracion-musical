import { useEffect } from 'react';
import { useAccounts } from '@/stores/accounts';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { useIsMobile, useMediaQuery } from '@/hooks/useMediaQuery';
import { useShortcuts } from '@/hooks/useShortcuts';
import { MobileTabs, NavRail, TitleBar } from '@/components/Chrome';
import { DialogHost, Toasts, useWebNotice } from '@/components/Overlays';
import { MiniPlayer, PlayerBar } from '@/components/PlayerBar';
import { SidePanel } from '@/components/SidePanel';
import { AccountsView } from '@/views/AccountsView';
import { ExploreView } from '@/views/ExploreView';
import { HistoryView } from '@/views/HistoryView';
import { LibraryView } from '@/views/LibraryView';
import { MapView } from '@/views/MapView';

let accountsStarted = false;

export function App() {
  const view = useUi((s) => s.view);
  const mobile = useIsMobile();
  const roomForPanel = useMediaQuery('(min-width: 1180px)');

  useEffect(() => {
    if (!accountsStarted) {
      accountsStarted = true;
      void useAccounts.getState().init();
    }
    return usePlayer.getState().init();
  }, []);
  useShortcuts();
  useWebNotice();

  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        {!mobile && <NavRail />}
        <main className="relative min-w-0 flex-1">
          <div key={view} className="h-full animate-rise">
            {view === 'explore' && <ExploreView />}
            {view === 'map' && <MapView />}
            {view === 'library' && <LibraryView />}
            {view === 'history' && <HistoryView />}
            {view === 'accounts' && <AccountsView />}
          </div>
        </main>
        <SidePanel floating={mobile || !roomForPanel} />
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

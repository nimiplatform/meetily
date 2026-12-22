import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { getNimiShell, type NimiAppView } from '@nimiplatform/app-shell/runtime';
import { MeetingRoom } from './meeting-room.js';
import './styles.css';

function subscribeShell(listener: () => void): () => void {
  const onEvent = () => listener();
  document.addEventListener('nimi:ready', onEvent);
  document.addEventListener('nimi:state-change', onEvent);
  document.addEventListener('nimi:scope-change', onEvent);
  return () => {
    document.removeEventListener('nimi:ready', onEvent);
    document.removeEventListener('nimi:state-change', onEvent);
    document.removeEventListener('nimi:scope-change', onEvent);
  };
}

function readDesktopView(): NimiAppView | null {
  const snapshot = getNimiShell()?.snapshot;
  return snapshot && !snapshot.revoked ? snapshot.view : null;
}

function MeetilyApp() {
  const view = useSyncExternalStore(subscribeShell, readDesktopView);
  if (!view?.scope || view.scope.signal.aborted) return null;
  return <MeetingRoom key={view.viewKey} scope={view.scope} />;
}

export function mountMeetily() {
  const root = createRoot(document.getElementById('root')!);
  root.render(<MeetilyApp />);
  return () => {
    root.unmount();
  };
}

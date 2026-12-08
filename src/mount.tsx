import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { getNimiShell, type NimiAppScope } from '@nimiplatform/app-shell/runtime';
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

function readDesktopScope(): NimiAppScope | null {
  const runtime = getNimiShell()?.snapshot.runtime;
  return runtime?.status === 'connected' ? runtime.scope : null;
}

function MeetilyApp() {
  const scope = useSyncExternalStore(subscribeShell, readDesktopScope);
  return <MeetingRoom key={scope?.viewKey ?? 'disconnected'} scope={scope} />;
}

export function mountMeetily() {
  const root = createRoot(document.getElementById('root')!);
  root.render(<MeetilyApp />);
  return () => {
    root.unmount();
  };
}

import {
  ensureNimiShellMounted,
  getNimiShell,
  type NimiShellBootstrap,
} from '@nimiplatform/app-shell/runtime';
import { mountMeetily } from './mount.js';

const DESKTOP_SHELL_BOOTSTRAP: NimiShellBootstrap = {
  appId: 'io.github.nimiplatform.meetily',
  displayName: 'Meetily',
  surfaceTone: 'light',
  accessMode: 'auth-required',
  carrier: 'native',
  aiSlots: [
    {
      slotId: 'transcribe',
      capabilityContract: 'audio.transcribe',
      label: 'Transcription Model',
      description: 'On-device speech recognition model with timestamps for meeting recordings.',
      required: true,
      localOnly: true,
    },
    {
      slotId: 'summary',
      capabilityContract: 'text.generate',
      label: 'Summary Model',
      description: 'Text generation model used to write structured meeting notes and summaries.',
      required: true,
    },
  ],
};

function initDesktopShell() {
  if (!document.getElementById('nimi-shell-bootstrap')) {
    const script = document.createElement('script');
    script.id = 'nimi-shell-bootstrap';
    script.type = 'application/json';
    script.textContent = JSON.stringify(DESKTOP_SHELL_BOOTSTRAP);
    (document.head ?? document.documentElement).appendChild(script);
  }
  ensureNimiShellMounted(document);
  window.addEventListener('pagehide', () => getNimiShell()?.session?.dispose(), { once: true });
}

initDesktopShell();
const dispose = mountMeetily();
if (import.meta.hot) import.meta.hot.dispose(dispose);

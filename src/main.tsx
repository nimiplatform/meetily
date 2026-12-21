import {
  ensureNimiShellMounted,
  getNimiShell,
} from '@nimiplatform/app-shell/runtime';
import { mountMeetily } from './mount.js';

function initDesktopShell() {
  if (!document.getElementById('nimi-shell-bootstrap') && typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== 'undefined') {
    const script = document.createElement('script');
    script.id = 'nimi-shell-bootstrap';
    script.type = 'application/json';
    script.textContent = JSON.stringify(__NIMI_APP_SHELL_BOOTSTRAP__);
    (document.head ?? document.documentElement).appendChild(script);
  }
  ensureNimiShellMounted(document);
}

initDesktopShell();
const dispose = mountMeetily();
const onPageHide = () => {
  dispose();
  getNimiShell()?.session?.dispose();
};
window.addEventListener('pagehide', onPageHide, { once: true });
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    window.removeEventListener('pagehide', onPageHide);
    dispose();
  });
}

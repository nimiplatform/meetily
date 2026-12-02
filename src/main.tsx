import { createDesktopNimiAppSession } from '@nimiplatform/kit/auth/app/desktop';
import { installNimiShellRuntimeBridge } from '@nimiplatform/kit/shell/renderer/bridge';
import { mountMeetily } from './mount.js';

installNimiShellRuntimeBridge();
const dispose = mountMeetily(createDesktopNimiAppSession(), false);
if (import.meta.hot) import.meta.hot.dispose(dispose);

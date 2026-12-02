import { createRoot } from 'react-dom/client';
import { NimiThemeProvider, TooltipProvider } from '@nimiplatform/kit/ui';
import { NimiAppChrome } from '@nimiplatform/kit/ui/app-chrome';
import {
  NimiAppSessionProvider,
  NimiAppAccessGate,
  type NimiAppSession,
} from '@nimiplatform/kit/auth/app';
import { MeetingRoom } from './meeting-room.js';
import './styles.css';

export function mountMeetily(session: NimiAppSession, web: boolean) {
  const root = createRoot(document.getElementById('root')!);
  root.render(
    <NimiThemeProvider accentPack="nimi-accent">
      <TooltipProvider>
        <NimiAppSessionProvider session={session}>
          {!web && (
            <NimiAppChrome
              metadata={{ name: 'Meetily', version: '0.5.0', license: 'MIT' }}
              locale="en"
            />
          )}
          {web ? (
            <NimiAppAccessGate title="Meetily" language="en" retainWebView webApp={{}}>
              {(view) => <MeetingRoom scope={view.scope} web />}
            </NimiAppAccessGate>
          ) : (
            <NimiAppAccessGate title="Meetily" language="en">
              {(scope) => <MeetingRoom scope={scope} web={false} />}
            </NimiAppAccessGate>
          )}
        </NimiAppSessionProvider>
      </TooltipProvider>
    </NimiThemeProvider>,
  );
  void session.start();
  return () => {
    session.dispose();
    root.unmount();
  };
}

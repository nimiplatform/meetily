import { invokeShell, type NimiAppScope } from '@nimiplatform/app-shell/runtime';

export function createMeetingClient(scope: NimiAppScope) {
  function allows(_operation: string) {
    return true;
  }
  async function call<T>(operation: string, input: Record<string, unknown> = {}): Promise<T> {
    scope.signal.throwIfAborted();
    const result = await invokeShell<T>(operation, input);
    scope.signal.throwIfAborted();
    return result;
  }
  return { call, allows };
}
export type MeetingClient = ReturnType<typeof createMeetingClient>;

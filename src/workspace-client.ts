import type { NimiAppScope } from '@nimiplatform/kit/core/app-session';
import { invokeShell } from '@nimiplatform/kit/shell/renderer/bridge';

export function createMeetingClient(scope: NimiAppScope, web: boolean) {
  let targetRef: string | undefined;
  async function call<T>(operation: string, input: Record<string, unknown> = {}): Promise<T> {
    scope.signal.throwIfAborted();
    if (!web) {
      const result = await invokeShell<T>(operation, input);
      scope.signal.throwIfAborted();
      return result;
    }
    const integration = scope.client.integration;
    if (!targetRef) {
      const rows = (await integration.listCatalog()).filter(
        (row) =>
          row.integrationId === 'io.github.nimiplatform.meetily.library.v1' &&
          row.available &&
          row.permittedOperations.includes(operation),
      );
      if (rows.length !== 1)
        throw new Error('Open Meetily on your PC and allow its meeting operations in Home.');
      targetRef = rows[0].targetRef;
    }
    let result = await integration.invoke({
      targetRef,
      operation,
      inputJson: JSON.stringify(input),
    });
    while (result.status === 'accepted') {
      scope.signal.throwIfAborted();
      await new Promise((resolve) => setTimeout(resolve, 200));
      scope.signal.throwIfAborted();
      result = await integration.getCall({ callId: result.callId });
    }
    scope.signal.throwIfAborted();
    if (result.status !== 'completed')
      throw new Error(result.errorCode || 'PC meeting operation failed.');
    return JSON.parse(result.resultJson);
  }
  return { call };
}
export type MeetingClient = ReturnType<typeof createMeetingClient>;

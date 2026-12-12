import type { NimiShellElement } from '@nimiplatform/app-shell';

export type MeetingSlot = 'transcribe' | 'summary';
type MeetingShell = Pick<NimiShellElement, 'scope' | 'openCenter'> | null;

export async function runMeetingAction(
  label: string,
  action: () => Promise<void>,
  setBusy: (status: string) => void,
  model?: { shell: MeetingShell; slotId: MeetingSlot },
) {
  try {
    if (model) {
      setBusy(model.slotId === 'summary' ? 'Checking summary model' : 'Checking transcription model');
      await requireMeetingModel(model.shell, model.slotId);
    }
    // Only the operation label enables cancellation in the meeting room.
    setBusy(label);
    await action();
  } finally {
    setBusy('');
  }
}

export async function requireMeetingModel(
  shell: MeetingShell,
  slotId: MeetingSlot,
): Promise<void> {
  if (!shell?.scope) throw new Error('Connect to the meeting library.');
  const { scope } = shell;
  const snapshot = await scope.client.aiConfig.get({ slotId });
  scope.signal.throwIfAborted();
  const capability = slotId === 'transcribe' ? 'audio.transcribe' : 'text.generate';
  const selected = snapshot.effectiveSelections.find((item) => item.capabilityContract === capability);
  if (
    selected?.state === 'ready' &&
    (slotId === 'summary' || selected.resource?.oneofKind === 'local')
  ) return;

  shell.openCenter({ section: 'models', slotId });
  throw new Error(
    slotId === 'transcribe'
      ? 'Transcription did not start. Choose a local model with timestamps and try again.'
      : 'Summary generation did not start. Choose a text model and try again.',
  );
}

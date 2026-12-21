import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
} from '@nimiplatform/app-shell';

export type MeetingSlot = 'transcribe' | 'summary';
export type MeetingRuntimeGuard = (
  options?: NimiRequireRuntimeOptions,
) => Promise<NimiRequireRuntimeResult>;

export async function runMeetingAction(
  label: string,
  action: () => Promise<void>,
  setBusy: (status: string) => void,
  model?: { slotId: MeetingSlot; requireRuntime?: MeetingRuntimeGuard },
): Promise<boolean> {
  try {
    if (model) {
      setBusy(
        model.slotId === 'summary' ? 'Checking summary model' : 'Checking transcription model',
      );
      const ready = await requireMeetingModel(
        model.slotId,
        model.requireRuntime ?? requireNimiRuntime,
      );
      if (!ready) return false;
    }
    // Only the operation label enables cancellation in the meeting room.
    setBusy(label);
    await action();
    return true;
  } finally {
    setBusy('');
  }
}

export async function requireMeetingModel(
  slotId: MeetingSlot,
  guard: MeetingRuntimeGuard = requireNimiRuntime,
): Promise<boolean> {
  const result = await guard({
    feature: slotId === 'summary' ? 'Meeting summary' : 'Audio transcription',
    action: 'ai',
    slotId,
  });
  if (result.ok) return true;
  if (isNimiConnectionRequiredResult(result) && result.prompted) return false;
  throw new Error(
    slotId === 'transcribe'
      ? 'Transcription did not start. Choose a local model with timestamps and try again.'
      : 'Summary generation did not start. Choose a text model and try again.',
  );
}

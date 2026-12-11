import { createNimiLocalAppRuntimeScenarioJobClient } from '@nimiplatform/sdk/app';
import { observeRuntimeSpeechTranscribe } from '@nimiplatform/kit/features/generation/runtime';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { Segment } from './meetings.js';

const TRANSCRIBE_SLOT_ID = 'transcribe';
const SUMMARY_SLOT_ID = 'summary';

export async function transcribe(
  services: NimiElectronAppBusinessServices,
  bytes: Uint8Array,
  language: string,
  start: number,
  signal: AbortSignal,
): Promise<Segment[]> {
  signal.throwIfAborted();
  const { artifactId } = await services.ai.artifacts.uploadStream({
    mimeType: 'audio/wav',
    body: bytes,
    signal,
  });
  signal.throwIfAborted();
  const submitted = await services.ai.scenarioJobs.submit(
    {
      type: 'speech-transcribe',
      mimeType: 'audio/wav',
      language,
      timestamps: true,
      prompt: '',
      responseFormat: '',
      inputs: [{ role: 'source', mediaKind: 'audio', ref: { artifactId } }],
    },
    {
      selection: { slotId: TRANSCRIBE_SLOT_ID },
      routePolicy: 'local-only',
    },
  );
  const jobId = submitted.job.jobId;
  if (signal.aborted) {
    await services.ai.scenarioJobs.cancel(jobId, 'Meeting transcription stopped');
    signal.throwIfAborted();
  }
  const result = await observeRuntimeSpeechTranscribe({
    runtime: {
      ai: createNimiLocalAppRuntimeScenarioJobClient(services.ai, {
        selection: { slotId: TRANSCRIBE_SLOT_ID },
      }),
    },
    jobId,
    signal,
    cancelSignal: signal,
    timestamps: true,
    abortReason: 'Meeting transcription stopped',
  });
  signal.throwIfAborted();
  if (!result.ok) throw result.error;
  const transcript = result.output.transcription;
  if (!transcript)
    throw new Error('The selected transcription model did not return a timed transcript.');
  if (transcript.status === 'no-speech') return [];
  const first = transcript.words.at(0),
    last = transcript.words.at(-1);
  if (!first || !last) throw new Error('Choose a local transcription model with timestamps.');
  return [
    { text: transcript.text, start: start + first.startSeconds, end: start + last.endSeconds },
  ];
}

type Template = {
  name: string;
  sections: { title: string; instruction: string; format: string; item_format?: string }[];
};
export async function summarize(
  services: NimiElectronAppBusinessServices,
  segments: Segment[],
  template: Template,
  language: string,
  prompt: string,
  signal: AbortSignal,
) {
  if (!segments.length) throw new Error('Add a transcript before generating meeting notes.');
  async function complete(instruction: string, content: string) {
    signal.throwIfAborted();
    const result = await services.ai.scenario.execute(
      {
        type: 'text-generate',
        messages: [
          { role: 'system', text: instruction },
          { role: 'user', text: content },
        ],
      },
      {
        signal,
        selection: { slotId: SUMMARY_SLOT_ID },
      },
    );
    signal.throwIfAborted();
    if (result.output.type !== 'text-generate' || result.output.finishReason !== 'stop')
      throw new Error('The meeting summary was interrupted.');
    const text = result.output.items
      .filter((item) => item.type === 'text')
      .map((item) => item.text)
      .join('')
      .trim();
    if (!text) throw new Error('The model returned an empty summary.');
    return text;
  }
  const chunks: string[] = [];
  let batch = '';
  for (const row of segments) {
    const line = (row.start == null ? '' : '[' + row.start.toFixed(1) + 's] ') + row.text + '\n';
    if (batch && batch.length + line.length > 12000) {
      chunks.push(batch);
      batch = '';
    }
    batch += line;
  }
  if (batch) chunks.push(batch);
  if (chunks.length > 1) {
    for (let i = 0; i < chunks.length; i++)
      chunks[i] = await complete(
        'Extract only facts, decisions, action owners and dates supported by this transcript. Preserve source timestamps and names.',
        chunks[i],
      );
  }
  const sections = template.sections
    .map((s) => '## ' + s.title + '\n' + s.instruction + '\n' + (s.item_format ?? s.format))
    .join('\n');
  return complete(
    'Write meeting notes in Markdown using this template. Use the meeting language unless a language is requested. Preserve uncertainty, source times and action owners.\n' +
      sections +
      (language ? '\nRequested language: ' + language : '') +
      (prompt ? '\nAdditional instructions: ' + prompt : ''),
    chunks.join('\n\n'),
  );
}

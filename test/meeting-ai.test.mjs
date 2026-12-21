import assert from 'node:assert/strict';
import test from 'node:test';
import { NIMI_CONNECTION_REQUIRED_REASON_CODE } from '@nimiplatform/app-shell';
import { summarize, transcribe } from '../src-electron/meeting-ai.ts';
import { requireMeetingModel, runMeetingAction } from '../src/meeting-model.ts';

test('the cancellable operation starts only after its model check, while Record starts immediately', async () => {
  const events = [];
  const calls = [];
  const status = (label) => events.push(label);
  const { promise, resolve } = Promise.withResolvers();
  const requireRuntime = (options) => {
    calls.push(options);
    return promise;
  };
  const running = runMeetingAction('Generating summary', async () => { events.push('submit'); }, status, {
    slotId: 'summary',
    requireRuntime,
  });
  assert.deepEqual(events, ['Checking summary model']);
  assert.deepEqual(calls, [{ feature: 'Meeting summary', action: 'ai', slotId: 'summary' }]);
  resolve({ ok: true, scope: { signal: new AbortController().signal } });
  assert.equal(await running, true);
  assert.deepEqual(events, ['Checking summary model', 'Generating summary', 'submit', '']);

  const recording = runMeetingAction('Starting recording', async () => { events.push('capture'); }, status);
  assert.equal(events.at(-1), 'capture');
  assert.equal(await recording, true);
});

test('missing or blocked meeting models cancel cleanly when prompted and require explicit retry', async () => {
  const requests = [];
  const slots = { transcribe: 'slot-blocked', summary: 'slot-unconfigured' };
  const requireRuntime = async (options) => {
    requests.push(options);
    const state = slots[options.slotId];
    if (state === 'ready') return { ok: true, scope: { signal: new AbortController().signal } };
    return {
      ok: false,
      reason: state,
      reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
      prompted: true,
      slotId: options.slotId,
    };
  };
  const executed = [];
  const statuses = [];
  assert.equal(
    await runMeetingAction(
      'Re-transcribing',
      async () => { executed.push('transcribe'); },
      (label) => statuses.push(label),
      { slotId: 'transcribe', requireRuntime },
    ),
    false,
  );
  assert.deepEqual(executed, []);
  assert.equal(statuses.at(-1), '');
  slots.transcribe = 'ready';
  assert.equal(await requireMeetingModel('transcribe', requireRuntime), true);

  assert.equal(
    await runMeetingAction(
      'Generating summary',
      async () => { executed.push('summary'); },
      (label) => statuses.push(label),
      { slotId: 'summary', requireRuntime },
    ),
    false,
  );
  assert.deepEqual(executed, []);
  slots.summary = 'ready';
  assert.equal(await requireMeetingModel('summary', requireRuntime), true);
  assert.deepEqual(requests.map((entry) => ({ feature: entry.feature, action: entry.action, slotId: entry.slotId })), [
    { feature: 'Audio transcription', action: 'ai', slotId: 'transcribe' },
    { feature: 'Audio transcription', action: 'ai', slotId: 'transcribe' },
    { feature: 'Meeting summary', action: 'ai', slotId: 'summary' },
    { feature: 'Meeting summary', action: 'ai', slotId: 'summary' },
  ]);

  const unprompted = async ({ slotId }) => ({
    ok: false,
    reason: 'shell-unavailable',
    reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
    prompted: false,
    slotId,
  });
  await assert.rejects(requireMeetingModel('transcribe', unprompted), /local model/);
  await assert.rejects(requireMeetingModel('summary', unprompted), /text model/);
});

test('transcribe uploads audio and submits local-only speech-transcribe on the transcribe slot', async () => {
  const uploads = [];
  const submits = [];
  const job = {
    jobId: 'job-transcribe-1',
    scenarioType: 'speech-transcribe',
    status: 'completed',
    progressPercent: 100,
    progressCurrentStep: 1,
    progressTotalSteps: 1,
    reasonCode: '',
    reasonDetail: '',
    artifacts: [],
    traceId: 'trace-1',
    createdAt: null,
    updatedAt: null,
    transcription: {
      status: 'transcribed',
      text: 'Ship on Friday.',
      language: 'en',
      words: [
        { text: 'Ship', startSeconds: 0.25, endSeconds: 0.6 },
        { text: 'Friday.', startSeconds: 1.0, endSeconds: 1.75 },
      ],
    },
  };
  const services = {
    ai: {
      artifacts: {
        async uploadStream(input) {
          uploads.push(input);
          return { artifactId: 'audio-artifact-1' };
        },
      },
      scenarioJobs: {
        async submit(spec, options) {
          submits.push({ spec, options });
          return { job };
        },
        async get() {
          return { job, asset: null, voiceReference: null };
        },
        async subscribe() {
          return {
            async cancel() {},
            events: {
              async *[Symbol.asyncIterator]() {
                yield { type: 'completed', job };
              },
            },
          };
        },
        async cancel() {
          return { job };
        },
      },
    },
  };

  const segments = await transcribe(
    services,
    new Uint8Array([1, 2, 3, 4]),
    'en',
    10,
    new AbortController().signal,
  );
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].mimeType, 'audio/wav');
  assert.equal(submits.length, 1);
  assert.equal(submits[0].spec.type, 'speech-transcribe');
  assert.deepEqual(submits[0].spec.inputs, [
    { role: 'source', mediaKind: 'audio', ref: { artifactId: 'audio-artifact-1' } },
  ]);
  assert.deepEqual(submits[0].options, {
    selection: { slotId: 'transcribe' },
    routePolicy: 'local-only',
  });
  assert.deepEqual(segments, [{ text: 'Ship on Friday.', start: 10.25, end: 11.75 }]);
});

test('summarize executes text-generate on the summary slot', async () => {
  const calls = [];
  const services = {
    ai: {
      scenario: {
        async execute(spec, options) {
          calls.push({ spec, options });
          return {
            output: {
              type: 'text-generate',
              finishReason: 'stop',
              items: [{ type: 'text', text: '## Decisions\n- Ship on Friday.' }],
            },
          };
        },
      },
    },
  };
  const template = {
    name: 'Standard',
    sections: [{ title: 'Decisions', instruction: 'List decisions', format: '- item' }],
  };
  const result = await summarize(
    services,
    [{ text: 'Ship on Friday.', start: 1, end: 2 }],
    template,
    'en',
    '',
    new AbortController().signal,
  );
  assert.equal(result, '## Decisions\n- Ship on Friday.');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].spec.type, 'text-generate');
  assert.deepEqual(calls[0].options.selection, { slotId: 'summary' });
});

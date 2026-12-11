import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize, transcribe } from '../src-electron/meeting-ai.ts';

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

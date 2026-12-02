import type { NimiLocalAppIntegrationClient } from '@nimiplatform/sdk/app';
import { integrationId, remoteOperations, type Workspace } from './workspace.js';

const descriptions = {
  'meetily.list': 'List meeting titles on this PC',
  'meetily.get': 'Read a meeting transcript, summary and notes',
  'meetily.note': 'Save meeting notes',
  'meetily.rename': 'Rename a meeting',
  'meetily.summary': 'Generate a meeting summary on this PC',
  'meetily.summary.edit': 'Save an edited meeting summary',
};
const fields = {
  id: { type: 'string', maxLength: 128 },
  title: { type: 'string', maxLength: 256 },
  language: { type: 'string', maxLength: 64 },
  prompt: { type: 'string', maxLength: 4000 },
  template: { type: 'string', maxLength: 256 },
  document: { type: 'string' },
  text: { type: 'string' },
  blocks: { type: ['string', 'null'] },
};
const inputs = {
  'meetily.list': [],
  'meetily.get': ['id'],
  'meetily.note': ['id', 'text', 'blocks'],
  'meetily.rename': ['id', 'title'],
  'meetily.summary': ['id', 'template', 'language', 'prompt'],
  'meetily.summary.edit': ['id', 'text', 'document'],
} as const;
export async function provideMeetings(port: NimiLocalAppIntegrationClient, workspace: Workspace) {
  const signal = workspace.controller.signal;
  const operations = remoteOperations.map((name) => ({
    name,
    displayName: descriptions[name],
    description: descriptions[name],
    effect: name === 'meetily.list' || name === 'meetily.get' ? 'read' : 'write',
    supportsCancel: false,
    retryPolicy: 'none',
    inputSchemaJson: JSON.stringify({
      type: 'object',
      additionalProperties: false,
      required: inputs[name],
      properties: Object.fromEntries(inputs[name].map((key) => [key, fields[key]])),
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  }));
  const target = await port.registerProvider({
    integrationId,
    displayName: 'Meetily on this PC',
    operations,
    skill:
      'Review transcripts and edit meeting notes on this PC. Recording starts only in the desktop application.',
  });
  try {
    while (!signal.aborted) {
      const { calls } = await port.pollProvider({ waitMs: 25000 });
      for (const call of calls) {
        if (signal.aborted) break;
        let resultJson = '',
          errorCode = '';
        try {
          if (!remoteOperations.some((op) => op === call.operation))
            throw new Error('Unsupported operation');
          resultJson = JSON.stringify(
            await workspace.run(call.operation, JSON.parse(call.inputJson)),
          );
        } catch {
          errorCode = 'MEETILY_OPERATION_FAILED';
        }
        if (!signal.aborted)
          await port.completeProvider({ callId: call.callId, resultJson, errorCode });
      }
    }
  } finally {
    await port.unregisterProvider({ targetRef: target.targetRef });
  }
}

import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MeetingLibrary } from '../src-electron/meetings.ts';

test('a failed recording import rolls back the meeting and its copied audio', async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'meetily-import-'));
  const library = new MeetingLibrary(directory);
  try {
    const source = path.join(directory, 'review.wav');
    writeFileSync(source, 'recording');
    library.db.exec("CREATE TRIGGER fail_segment BEFORE INSERT ON transcripts BEGIN SELECT RAISE(ABORT, 'disk error'); END");
    await assert.rejects(library.importRecording(source, [{ text: 'hello', start: 0, end: 1 }], new AbortController().signal), /disk error/);
    assert.deepEqual(library.list(), []);
    assert.deepEqual(readdirSync(path.join(directory, 'audio')), []);
  } finally {
    library.db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a reopened meeting retains Unicode, transcript timing, notes and the edited summary', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'meetily-test-'));
  let library = new MeetingLibrary(directory);
  try {
    const id = library.create('发布评审');
    library.saveSegments(id, [{ text: 'Tuesday at two. 周二两点。', start: 1.5, end: 4.25 }]);
    library.saveNote(id, '复核录音。', null);
    library.saveSummary(id, '## 决策\n周二两点发布。');
    library.db.close();
    library = new MeetingLibrary(directory);
    const meeting = library.get(id);
    assert.deepEqual(
      meeting.segments.map((s) => ({ ...s })),
      [{ text: 'Tuesday at two. 周二两点。', start: 1.5, end: 4.25 }],
    );
    assert.equal(meeting.notes, '复核录音。');
    assert.equal(meeting.summary, '## 决策\n周二两点发布。');
    assert.throws(() => library.saveSegments('missing', [{ text: 'x', start: 1, end: 2 }]));
  } finally {
    library.db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

import { DatabaseSync } from 'node:sqlite';
import { importLibrary } from '../src-electron/import-library.ts';

test('import reads historical meeting rows without copying credentials or replacing edits', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'meetily-legacy-test-'));
  const filename = path.join(directory, 'old.sqlite');
  const legacy = new DatabaseSync(filename);
  legacy.exec(`CREATE TABLE meetings(id TEXT,title TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE transcripts(id TEXT,meeting_id TEXT,transcript TEXT,timestamp TEXT);
    CREATE TABLE settings(provider TEXT,openaiApiKey TEXT);
    INSERT INTO meetings VALUES('meeting-legacy','会议','2025-12-01','2025-12-01');
    INSERT INTO transcripts VALUES('seg1','meeting-legacy','讨论里程碑','10:15');
    INSERT INTO settings VALUES('legacy','synthetic-placeholder');`);
  legacy.close();
  const library = new MeetingLibrary(path.join(directory, 'current'));
  try {
    assert.equal(importLibrary(library, filename).imported, 1);
    const row = library.get('meeting-legacy');
    assert.equal(row.segments[0].text, '讨论里程碑');
    assert.equal(row.segments[0].start, null);
    assert.equal(
      library.db.prepare("SELECT name FROM sqlite_master WHERE name='settings'").get(),
      undefined,
    );
    library.rename(row.id, '已编辑');
    assert.equal(importLibrary(library, filename).imported, 0);
    assert.equal(library.get(row.id).title, '已编辑');
  } finally {
    library.db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('synthetic WAV recording, timestamped transcript playback data, and notes/summary edits work without AI', async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'meetily-synthetic-audio-'));
  const library = new MeetingLibrary(directory);
  try {
    const pcm = Buffer.alloc(16000 * 2); // 1 second of 16 kHz mono 16-bit PCM silence
    const wav = Buffer.alloc(44 + pcm.length);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + pcm.length, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(pcm.length, 40);
    pcm.copy(wav, 44);

    const source = path.join(directory, 'synthetic-review.wav');
    writeFileSync(source, wav);
    const id = await library.importRecording(
      source,
      [
        { text: 'Design review kickoff.', start: 0.0, end: 0.5 },
        { text: 'Alice will bring the notebook.', start: 0.5, end: 1.0 },
      ],
      new AbortController().signal,
    );

    const storedAudio = readFileSync(path.join(directory, 'audio', id));
    assert.deepEqual(storedAudio, wav);

    library.saveNote(id, 'Manual note without AI', JSON.stringify([{ type: 'paragraph', content: 'Manual note without AI' }]));
    library.saveSummary(id, '## Manual Summary\n- Confirmed offline edit.', {
      markdown: '## Manual Summary\n- Confirmed offline edit.',
      summary_json: [{ type: 'paragraph', content: 'Confirmed offline edit.' }],
    });
    library.rename(id, 'Synthetic Review (Edited)');

    const meeting = library.get(id);
    assert.equal(meeting.title, 'Synthetic Review (Edited)');
    assert.deepEqual(
      meeting.segments.map((s) => ({ ...s })),
      [
        { text: 'Design review kickoff.', start: 0.0, end: 0.5 },
        { text: 'Alice will bring the notebook.', start: 0.5, end: 1.0 },
      ],
    );
    assert.equal(meeting.notes, 'Manual note without AI');
    assert.equal(meeting.summary, '## Manual Summary\n- Confirmed offline edit.');
    assert.equal(meeting.summaryData?.summary_json?.[0]?.content, 'Confirmed offline edit.');
  } finally {
    library.db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

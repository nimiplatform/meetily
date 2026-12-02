import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MeetingLibrary } from '../src-electron/meetings.ts';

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

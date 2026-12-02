import { DatabaseSync } from 'node:sqlite';
import type { MeetingLibrary } from './meetings.js';

/** Import meeting content only. Paths, provider settings and API keys in an old database are outside this operation. */
export function importLibrary(library: MeetingLibrary, filename: string) {
  const source = new DatabaseSync(filename, { readOnly: true });
  let imported = 0;
  try {
    source.exec('PRAGMA trusted_schema=OFF; BEGIN');
    const tables = new Set(
      source
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((row) => row.name),
    );
    if (!tables.has('meetings') || !tables.has('transcripts'))
      throw new Error('Select a Meetily meeting database.');
    const columns = new Set(
      source
        .prepare('PRAGMA table_info(transcripts)')
        .all()
        .map((row) => row.name),
    );
    const hasTime = columns.has('audio_start_time') && columns.has('audio_end_time');
    const readSegments = source.prepare(
      'SELECT id,transcript,timestamp,' +
        (hasTime
          ? 'audio_start_time,audio_end_time'
          : 'NULL AS audio_start_time,NULL AS audio_end_time') +
        ' FROM transcripts WHERE meeting_id=? ORDER BY rowid',
    );
    const notes = tables.has('meeting_notes')
      ? source.prepare(
          'SELECT notes_markdown,notes_json,created_at,updated_at FROM meeting_notes WHERE meeting_id=?',
        )
      : null;
    const summaries = tables.has('summary_processes')
      ? source.prepare(
          'SELECT status,result,created_at,updated_at FROM summary_processes WHERE meeting_id=? AND result IS NOT NULL',
        )
      : null;
    const db = library.db;
    const insert = db.prepare(
      'INSERT INTO meetings(id,title,created_at,updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING',
    );
    const segment = db.prepare(
      'INSERT INTO transcripts(id,meeting_id,transcript,timestamp,audio_start_time,audio_end_time,duration) VALUES (?,?,?,?,?,?,?)',
    );
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of source
        .prepare('SELECT id,title,created_at,updated_at FROM meetings ORDER BY rowid')
        .iterate()) {
        if (typeof row.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(row.id))
          throw new Error('The database contains an unsupported meeting identifier.');
        if (!insert.run(row.id, row.title, row.created_at, row.updated_at).changes) continue;
        for (const s of readSegments.iterate(row.id)) {
          const duration =
            typeof s.audio_start_time === 'number' && typeof s.audio_end_time === 'number'
              ? s.audio_end_time - s.audio_start_time
              : null;
          segment.run(
            s.id,
            row.id,
            s.transcript,
            s.timestamp,
            s.audio_start_time,
            s.audio_end_time,
            duration,
          );
        }
        const note = notes?.get(row.id);
        if (note)
          db.prepare(
            'INSERT INTO meeting_notes(meeting_id,notes_markdown,notes_json,created_at,updated_at) VALUES (?,?,?,?,?)',
          ).run(row.id, note.notes_markdown, note.notes_json, note.created_at, note.updated_at);
        const summary = summaries?.get(row.id);
        if (summary)
          db.prepare(
            'INSERT INTO summary_processes(meeting_id,status,result,created_at,updated_at) VALUES (?,?,?,?,?)',
          ).run(row.id, summary.status, summary.result, summary.created_at, summary.updated_at);
        imported++;
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { imported };
  } finally {
    source.close();
  }
}

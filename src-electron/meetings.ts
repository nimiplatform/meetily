import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { constants, mkdirSync } from 'node:fs';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

export type Segment = { text: string; start: number; end: number };
export type Meeting = { id: string; title: string; updated_at: string };
export class MeetingLibrary {
  readonly db: DatabaseSync;

  readonly directory: string;
  constructor(directory: string) {
    this.directory = directory;
    mkdirSync(directory, { recursive: true });
    this.db = new DatabaseSync(path.join(directory, 'meeting_minutes.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS meetings(id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, folder_path TEXT);
      CREATE TABLE IF NOT EXISTS transcripts(id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        transcript TEXT NOT NULL, timestamp TEXT NOT NULL, audio_start_time REAL, audio_end_time REAL, duration REAL);
      CREATE INDEX IF NOT EXISTS timeline ON transcripts(meeting_id, audio_start_time);
      CREATE TABLE IF NOT EXISTS meeting_notes(meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
        notes_markdown TEXT, notes_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS summary_processes(meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
        status TEXT NOT NULL, result TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    `);
  }

  list() {
    return this.db
      .prepare('SELECT id,title,updated_at FROM meetings ORDER BY updated_at DESC, id')
      .all() as Meeting[];
  }

  create(title: string, id = randomUUID()) {
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO meetings(id,title,created_at,updated_at) VALUES (?,?,?,?)')
      .run(id, title, now, now);
    return id;
  }

  async importRecording(source: string, segments: Segment[], signal: AbortSignal) {
    signal.throwIfAborted();
    const id = randomUUID();
    const directory = path.join(this.directory, 'audio');
    await mkdir(directory, { recursive: true });
    const destination = path.join(directory, id);
    await copyFile(source, destination, constants.COPYFILE_EXCL);
    try {
      signal.throwIfAborted();
      this.transaction(() => {
        this.create(path.parse(source).name, id);
        this.insertSegments(id, segments, new Date().toISOString());
      });
      return id;
    } catch (error) {
      await rm(destination, { force: true });
      throw error;
    }
  }

  get(id: string) {
    const meeting = this.db
      .prepare('SELECT id,title,updated_at FROM meetings WHERE id=?')
      .get(id) as Meeting | undefined;
    if (!meeting) throw new Error('Meeting not found');
    const segments = this.db
      .prepare(
        'SELECT transcript AS text, audio_start_time AS start, audio_end_time AS end FROM transcripts WHERE meeting_id=? ORDER BY audio_start_time,rowid',
      )
      .all(id) as Segment[];
    const note = this.db
      .prepare('SELECT notes_markdown,notes_json FROM meeting_notes WHERE meeting_id=?')
      .get(id);
    const summary = this.db
      .prepare('SELECT result FROM summary_processes WHERE meeting_id=?')
      .get(id);
    const result = summary?.result ? JSON.parse(String(summary.result)) : null;
    return {
      ...meeting,
      segments,
      notes: note?.notes_markdown ?? '',
      noteBlocks: note?.notes_json ? JSON.parse(String(note.notes_json)) : null,
      summary: result?.markdown ?? '',
      summaryData: result,
    };
  }

  saveSegments(id: string, segments: Segment[], replace = false) {
    this.transaction(() => {
      if (replace) this.db.prepare('DELETE FROM transcripts WHERE meeting_id=?').run(id);
      const now = new Date().toISOString();
      this.insertSegments(id, segments, now);
      this.touch(id, now);
    });
  }

  private insertSegments(id: string, segments: Segment[], now: string) {
    const insert = this.db.prepare(
      'INSERT INTO transcripts(id,meeting_id,transcript,timestamp,audio_start_time,audio_end_time,duration) VALUES (?,?,?,?,?,?,?)',
    );
    for (const segment of segments)
      insert.run(randomUUID(), id, segment.text, now, segment.start, segment.end, segment.end - segment.start);
  }

  saveNote(id: string, text: string, blocks: string | null) {
    const now = new Date().toISOString();
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO meeting_notes(meeting_id,notes_markdown,notes_json,created_at,updated_at) VALUES (?,?,?,?,?)
        ON CONFLICT(meeting_id) DO UPDATE SET notes_markdown=excluded.notes_markdown,notes_json=excluded.notes_json,updated_at=excluded.updated_at`,
        )
        .run(id, text, blocks, now, now);
      this.touch(id, now);
    });
  }

  saveSummary(id: string, markdown: string, richContent?: Record<string, unknown>) {
    const now = new Date().toISOString();
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO summary_processes(meeting_id,status,result,created_at,updated_at) VALUES (?,'completed',?,?,?)
        ON CONFLICT(meeting_id) DO UPDATE SET status=excluded.status,result=excluded.result,updated_at=excluded.updated_at`,
        )
        .run(id, JSON.stringify(richContent ?? { markdown }), now, now);
      this.touch(id, now);
    });
  }

  rename(id: string, title: string) {
    const result = this.db
      .prepare('UPDATE meetings SET title=?,updated_at=? WHERE id=?')
      .run(title, new Date().toISOString(), id);
    if (!result.changes) throw new Error('Meeting not found');
  }

  private touch(id: string, now: string) {
    if (!this.db.prepare('UPDATE meetings SET updated_at=? WHERE id=?').run(now, id).changes)
      throw new Error('Meeting not found');
  }

  private transaction(action: () => void) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      action();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

import path from 'node:path';
import { chooseRecording, selectAudio, transcribeFile } from './audio-import.js';
import { appendFileSync, existsSync, openSync, closeSync, readSync, statSync } from 'node:fs';
import { copyFile, link, mkdir, rm, writeFile } from 'node:fs/promises';
import { app, dialog, shell } from 'electron';
import { importLibrary } from './import-library.js';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import { MeetingLibrary } from './meetings.js';
import { summarize, transcribe } from './meeting-ai.js';
import templates from './templates.js';

function stringValue(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max) throw new Error('Invalid meeting input');
  return value;
}

function seconds(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new Error('Invalid audio position');
  return value;
}

export const integrationId = 'io.github.nimiplatform.meetily.library.v1';
export const remoteOperations = [
  'meetily.list',
  'meetily.get',
  'meetily.note',
  'meetily.rename',
  'meetily.summary',
  'meetily.summary.edit',
] as const;
export class Workspace {
  readonly controller = new AbortController();
  readonly library: MeetingLibrary;
  readonly services: NimiElectronAppBusinessServices;
  readonly pending = new Map<string, AbortController>();

  constructor(services: NimiElectronAppBusinessServices, library: MeetingLibrary) {
    this.services = services;
    this.library = library;
  }

  close() {
    this.controller.abort();
    this.library.db.close();
  }

  async run(operation: string, input: Record<string, unknown>) {
    this.controller.signal.throwIfAborted();
    if (operation === 'meetily.list') return { meetings: this.library.list() };
    if (operation === 'meetily.create')
      return {
        id: this.library.create(stringValue(input.title, 256).trim() || 'Untitled meeting'),
      };
    if (operation === 'meetily.library.import') {
      const choice = await dialog.showOpenDialog({
        title: 'Import Meetily library',
        properties: ['openFile'],
        filters: [{ name: 'Meetily database', extensions: ['sqlite', 'db'] }],
      });
      this.controller.signal.throwIfAborted();
      return choice.canceled ? { imported: 0 } : importLibrary(this.library, choice.filePaths[0]);
    }
    if (operation === 'meetily.import.cancel') {
      this.pending.get('import')?.abort();
      return { saved: false };
    }
    if (operation === 'meetily.import') {
      if (this.pending.has('import')) throw new Error('Another import is running.');
      const controller = new AbortController();
      this.pending.set('import', controller);
      try {
        return await selectAudio(
          this.library,
          stringValue(input.language, 16),
          this.services,
          AbortSignal.any([this.controller.signal, controller.signal]),
        );
      } finally {
        this.pending.delete('import');
      }
    }
    const id = stringValue(input.id, 128);
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid meeting identifier');
    if (!this.library.db.prepare('SELECT 1 FROM meetings WHERE id=?').get(id))
      throw new Error('Meeting not found.');
    const imported = path.join(this.library.directory, 'audio', id);
    const recording = existsSync(imported)
      ? imported
      : path.join(this.library.directory, id + '.webm');
    switch (operation) {
      case 'meetily.get':
        return { ...this.library.get(id), hasRecording: existsSync(recording) };
      case 'meetily.rename':
        this.library.rename(id, stringValue(input.title, 256).trim() || 'Untitled meeting');
        break;
      case 'meetily.note': {
        const blocks = input.blocks === null ? null : stringValue(input.blocks, 500000);
        if (blocks !== null && !Array.isArray(JSON.parse(blocks)))
          throw new Error('Invalid note blocks');
        this.library.saveNote(id, stringValue(input.text, 500000), blocks);
        break;
      }
      case 'meetily.summary.edit': {
        const text = stringValue(input.text, 500000);
        if (input.document === undefined) {
          this.library.saveSummary(id, text);
          break;
        }
        const document = JSON.parse(stringValue(input.document, 1000000));
        if (!document || typeof document !== 'object' || Array.isArray(document))
          throw new Error('Invalid summary document.');
        this.library.saveSummary(id, text, document);
        break;
      }
      case 'meetily.attach': {
        if (existsSync(recording)) throw new Error('This meeting already has a recording.');
        const source = await chooseRecording();
        if (!source) return { saved: false };
        const dir = path.dirname(imported);
        await mkdir(dir, { recursive: true });
        const temporary = path.join(dir, crypto.randomUUID() + '.partial');
        try {
          await copyFile(source, temporary);
          this.controller.signal.throwIfAborted();
          await link(temporary, imported);
        } finally {
          await rm(temporary, { force: true });
        }
        break;
      }
      case 'meetily.export': {
        const format = input.format;
        if (format !== 'md' && format !== 'txt') throw new Error('Unsupported export format.');
        const text = stringValue(input.text, 2_000_000);
        const title = this.library.get(id).title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0,120) || 'Meeting';
        const choice = await dialog.showSaveDialog({ title:'Export meeting', defaultPath:title+'.'+format, filters:[{name:format==='md'?'Markdown':'Text',extensions:[format]}] });
        this.controller.signal.throwIfAborted();
        if (choice.canceled || !choice.filePath) return { saved:false };
        await writeFile(choice.filePath,text,'utf8');
        return { saved:true };
      }
      case 'meetily.reveal':
        if (!existsSync(recording)) throw new Error('No saved recording.');
        shell.showItemInFolder(recording);
        break;
      case 'meetily.audio.append': {
        if (existsSync(imported)) throw new Error('Imported recordings are read-only.');
        const bytes = Buffer.from(stringValue(input.bytes, 4000000), 'base64');
        const offset = seconds(input.offset);
        if ((existsSync(recording) ? statSync(recording).size : 0) !== offset)
          throw new Error('The recording position changed.');
        appendFileSync(recording, bytes);
        return { offset: offset + bytes.length };
      }
      case 'meetily.audio.read': {
        const offset = seconds(input.offset);
        const size = statSync(recording).size;
        if (!Number.isSafeInteger(offset) || offset > size)
          throw new Error('Invalid recording position.');
        const bytes = Buffer.alloc(Math.min(size - offset, 256 * 1024));
        const fd = openSync(recording, 'r');
        try {
          const count = readSync(fd, bytes, 0, bytes.length, offset);
          return { bytes: bytes.subarray(0, count).toString('base64'), size };
        } finally {
          closeSync(fd);
        }
      }
      case 'meetily.cancel':
        this.pending.get(id)?.abort();
        break;
      case 'meetily.retranscribe':
      case 'meetily.transcribe':
      case 'meetily.summary': {
        if (this.pending.has(id)) throw new Error('Another meeting operation is running.');
        const controller = new AbortController();
        const signal = AbortSignal.any([this.controller.signal, controller.signal]);
        this.pending.set(id, controller);
        try {
          if (operation === 'meetily.retranscribe') {
            const rows = await transcribeFile(
              recording,
              stringValue(input.language, 16),
              this.services,
              signal,
            );
            signal.throwIfAborted();
            this.library.saveSegments(id, rows, true);
            return { saved: true };
          }
          if (operation === 'meetily.summary') {
            const template = templates.find((t) => t.name === input.template);
            if (!template) throw new Error('Choose a meeting template.');
            const text = await summarize(
              this.services,
              this.library.get(id).segments,
              template,
              stringValue(input.language, 64),
              stringValue(input.prompt, 4000),
              signal,
            );
            signal.throwIfAborted();
            this.library.saveSummary(id, text);
            return { text };
          }
          const bytes = Buffer.from(stringValue(input.bytes, 4000000), 'base64');
          const rows = await transcribe(
            this.services,
            bytes,
            stringValue(input.language, 16),
            seconds(input.start),
            signal,
          );
          signal.throwIfAborted();
          this.library.saveSegments(id, rows);
          return { segments: rows };
        } finally {
          this.pending.delete(id);
        }
      }
      default:
        throw new Error('Unknown meeting operation.');
    }
    return { saved: true };
  }
}

export async function openWorkspace(
  services: NimiElectronAppBusinessServices,
  signal: AbortSignal,
) {
  const key = 'meetily/library.json';
  let namespace: unknown;
  try {
    namespace = (await services.storage.readJson(key)).value;
  } catch (error) {
    if (!(
      error &&
      typeof error === 'object' &&
      'reasonCode' in error &&
      ['APP_STORAGE_ENTRY_NOT_FOUND', 'not-found'].includes(String(error.reasonCode))
    ))
      throw error;
  }
  if (namespace == null) {
    signal.throwIfAborted();
    namespace = (await services.storage.writeJson(key, crypto.randomUUID())).value;
  }
  if (typeof namespace !== 'string' || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(namespace))
    throw new Error('Invalid meeting library identity.');
  signal.throwIfAborted();
  return new Workspace(
    services,
    new MeetingLibrary(path.join(app.getPath('userData'), 'Meetily', namespace)),
  );
}

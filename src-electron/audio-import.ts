import { spawn } from 'node:child_process';
import { dialog } from 'electron';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import { transcribe } from './meeting-ai.js';
import type { MeetingLibrary, Segment } from './meetings.js';

const sampleRate = 16000;
const blockBytes = 15 * sampleRate * 2;

export function wave(pcm: Buffer) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function transcribeFile(
  file: string,
  language: string,
  services: NimiElectronAppBusinessServices,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    LANG: 'C.UTF-8',
  };
  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-i',
      file,
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      '-f',
      's16le',
      'pipe:1',
    ],
    { env, windowsHide: true, signal, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  ffmpeg.stderr.setEncoding('utf8');
  // Filenames and meeting content may be present in decoder diagnostics.
  ffmpeg.stderr.resume();
  const finished = new Promise<void>((resolve, reject) => {
    ffmpeg.once('error', reject);
    ffmpeg.once('close', (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(
              'Could not decode the selected audio. Check the file and the FFmpeg installation.',
            ),
          ),
    );
  });
  void finished.catch(() => {});
  let pending = Buffer.alloc(0),
    offset = 0;
  const segments: Segment[] = [];
  async function consume(pcm: Buffer) {
    const transcript = await transcribe(
      services,
      wave(pcm),
      language,
      offset / (sampleRate * 2),
      signal,
    );
    segments.push(...transcript);
    offset += pcm.length;
  }
  try {
    for await (const chunk of ffmpeg.stdout) {
      pending = Buffer.concat([pending, chunk as Buffer]);
      while (pending.length >= blockBytes) {
        await consume(pending.subarray(0, blockBytes));
        pending = pending.subarray(blockBytes);
      }
    }
    await finished;
    if (pending.length) await consume(pending);
    signal.throwIfAborted();
    if (!offset) throw new Error('The selected file contains no audio.');
    return segments;
  } finally {
    if (ffmpeg.exitCode === null && !ffmpeg.killed) ffmpeg.kill();
  }
}

export async function chooseRecording() {
  const selection = await dialog.showOpenDialog({
    title: 'Import meeting audio',
    properties: ['openFile'],
    filters: [
      {
        name: 'Audio and video',
        extensions: ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'mp4', 'webm', 'mkv'],
      },
    ],
  });
  return selection.canceled ? null : selection.filePaths[0];
}

export async function selectAudio(
  library: MeetingLibrary,
  language: string,
  services: NimiElectronAppBusinessServices,
  signal: AbortSignal,
) {
  const source = await chooseRecording();
  signal.throwIfAborted();
  if (!source) return { id: null };
  const rows = await transcribeFile(source, language, services, signal);
  return { id: await library.importRecording(source, rows, signal) };
}

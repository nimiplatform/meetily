import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getNimiShell,
  openDesktopIntent,
  type NimiAppScope,
} from '@nimiplatform/app-shell/runtime';
import { createNimiClientId } from '@nimiplatform/sdk/types';
import { Mic, FileAudio, Settings2, Square, Pause, Play, Download } from 'lucide-react';
import type { Block } from '@blocknote/core';
import {
  BlockNoteSummaryView,
  type BlockNoteSummaryViewRef,
} from '../frontend/src/components/AISummary/BlockNoteSummaryView';
import type { Summary, SummaryDataResponse } from '../frontend/src/types';
import Editor, { type EditorHandle } from '../frontend/src/components/BlockNoteEditor/Editor';
import { createMeetingClient } from './workspace-client.js';
import { startCapture } from './capture.js';

const APP_ID = 'io.github.nimiplatform.meetily';

type Row = { id: string; title: string; updated_at: string };
type Detail = Row & {
  segments: { text: string; start: number; end: number }[];
  notes: string;
  noteBlocks: Block[] | null;
  summary: string;
  summaryData: SummaryDataResponse | Summary | null;
  hasRecording: boolean;
};
const templates = Object.values(
  import.meta.glob<{ name: string }>('../frontend/src-tauri/templates/*.json', {
    eager: true,
    import: 'default',
  }),
);
const icon = new URL('../frontend/src-tauri/icons/icon_128x128.png', import.meta.url).href;
const time = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

export function MeetingRoom({ scope }: { scope: NimiAppScope | null }) {
  const client = useMemo(() => (scope ? createMeetingClient(scope) : null), [scope]);
  const [meetings, setMeetings] = useState<Row[]>([]),
    [detail, setDetail] = useState<Detail | null>(null);
  const [search, setSearch] = useState(''),
    [name, setName] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState('');
  const [config, setConfig] = useState(false),
    [tab, setTab] = useState<'Transcript' | 'Summary' | 'Notes'>('Transcript');
  const [template, setTemplate] = useState('Standard Meeting Notes'),
    [language, setLanguage] = useState(''),
    [summaryLanguage, setSummaryLanguage] = useState(''),
    [prompt, setPrompt] = useState('');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [mic, setMic] = useState(''),
    [system, setSystem] = useState(false),
    [saveAudio, setSaveAudio] = useState(true);
  const [recording, setRecording] = useState(false),
    [paused, setPaused] = useState(false),
    [source, setSource] = useState('');
  const capture = useRef<Awaited<ReturnType<typeof startCapture>> | null>(null),
    player = useRef<HTMLAudioElement>(null);
  const [summaryDirty, setSummaryDirty] = useState(false);
  const noteEditor = useRef<EditorHandle>(null);
  const summaryEditor = useRef<BlockNoteSummaryViewRef>(null);
  const legacyDraft = useRef<Summary | null>(null);
  const [summaryDraft, setSummaryDraft] = useState(''),
    [notesDraft, setNotesDraft] = useState<Block[] | null>(null);
  const selected = useRef<string | null>(null),
    request = useRef(0);
  const report = (cause: unknown) =>
    setError(cause instanceof Error ? cause.message : String(cause));
  const list = useCallback(async () => {
    if (!client) return;
    const r = await client.call<{ meetings: Row[] }>('meetily.list');
    setMeetings(r.meetings);
  }, [client]);
  const show = useCallback(
    async (id: string, reset = true) => {
      if (!client) return;
      const sequence = ++request.current;
      selected.current = id;
      const row = await client.call<Detail>('meetily.get', { id });
      if (sequence !== request.current) return;
      setDetail(row);
      if (reset) {
        legacyDraft.current = null;
        setSummaryDirty(false);
        setSummaryDraft(row.summary);
        setNotesDraft(row.noteBlocks);
        setTab('Transcript');
        setSource('');
      }
    },
    [client],
  );
  useEffect(() => {
    if (!client) return;
    void list().catch(report);
  }, [client, list]);
  useEffect(() => {
    void navigator.mediaDevices
      .enumerateDevices()
      .then((d) => setDevices(d.filter((x) => x.kind === 'audioinput')))
      .catch(report);
  }, []);
  useEffect(
    () => () => {
      capture.current?.dispose();
      capture.current = null;
    },
    [scope?.viewKey],
  );
  useEffect(
    () => () => {
      if (source) URL.revokeObjectURL(source);
    },
    [source],
  );
  async function run(label: string, action: () => Promise<void>) {
    setError('');
    setNotice('');
    setBusy(label);
    try {
      await action();
    } catch (cause) {
      report(cause);
    } finally {
      setBusy('');
    }
  }
  async function record() {
    if (!client) return;
    let id: string;
    const create = async () => {
      const result = await client.call<{ id: string }>('meetily.create', {
        title: name.trim() || 'Meeting ' + new Date().toLocaleString(),
      });
      id = result.id;
      await show(id);
      await list();
      return id;
    };
    capture.current = await startCapture(
      client,
      create,
      mic,
      system,
      language,
      saveAudio,
      () => {
        if (selected.current === id) void show(id, false).catch(report);
      },
      setError,
    );
    setRecording(true);
    setPaused(false);
  }
  async function stop() {
    if (!capture.current) return;
    try {
      await capture.current.stop();
    } finally {
      capture.current = null;
      setRecording(false);
      setPaused(false);
    }
    await list();
  }
  async function exportText(format: 'txt' | 'md', text: string) {
    if (!detail) return;
    if (!client) throw new Error('Connect to the meeting library.');
    const result = await client.call<{ saved: boolean }>('meetily.export', {
      id: detail.id,
      format,
      text,
    });
    if (result.saved) setNotice(format === 'md' ? 'Summary exported.' : 'Transcript exported.');
  }
  async function openRecording() {
    if (!detail || !client) return;
    const id = detail.id,
      chunks: ArrayBuffer[] = [];
    for (let at = 0; ;) {
      const r = await client.call<{ bytes: string; size: number }>('meetily.audio.read', {
        id,
        offset: at,
      });
      const chunk = Uint8Array.from(atob(r.bytes), (c) => c.charCodeAt(0));
      chunks.push(chunk.buffer);
      at += chunk.length;
      if (at >= r.size) break;
      if (!chunk.length) throw new Error('Recording ended unexpectedly.');
    }
    if (selected.current === id) setSource(URL.createObjectURL(new Blob(chunks)));
  }
  async function openHomeModelSettings() {
    await openDesktopIntent({
      requestId: createNimiClientId('desktop-open'),
      intent: { kind: 'open-apps', appId: APP_ID, section: 'ai-models' },
    });
  }
  const disabled = !client || !!busy;
  return (
    <div className="room">
      <aside>
        <div className="brand">
          <img src={icon} alt="" />
          <strong>Meetily</strong>
        </div>
        <button
          disabled={recording || disabled}
          onClick={() => {
            selected.current = null;
            request.current++;
            setDetail(null);
            setConfig(false);
            setSource('');
          }}
        >
          New meeting
        </button>
        <label>
          Meeting history
          <input
            placeholder="Search meetings"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <nav>
          {meetings
            .filter((m) => m.title.toLowerCase().includes(search.toLowerCase()))
            .map((m) => (
              <button
                key={m.id}
                disabled={recording || disabled}
                aria-current={detail?.id === m.id ? 'page' : undefined}
                onClick={() =>
                  void run('Opening meeting', async () => {
                    setConfig(false);
                    await show(m.id);
                  })
                }
              >
                {m.title}
                <small>{new Date(m.updated_at).toLocaleDateString()}</small>
              </button>
            ))}
        </nav>
        <div className="sidebar-footer">
          <button disabled={recording || !!busy} aria-pressed={config} onClick={() => setConfig(!config)}>
            <Settings2 size={16} /> AI models
          </button>
          <div className="shell-status">
            <nimi-status-pill variant="compact" align="start" />
          </div>
        </div>
      </aside>
      <main>
        {error && (
          <div className="error" role="alert">
            <p>{error}</p>
            {!config && (
              <button disabled={!scope || !!busy} onClick={() => setConfig(true)}>
                Open AI models
              </button>
            )}
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        {busy && <p role="status">{busy}…</p>}
        {client &&
          (busy === 'Importing and transcribing audio' ||
            busy === 'Re-transcribing' ||
            busy === 'Generating summary') && (
            <button
              onClick={() =>
                void client
                  .call(
                    busy === 'Importing and transcribing audio'
                      ? 'meetily.import.cancel'
                      : 'meetily.cancel',
                    detail ? { id: detail.id } : {},
                  )
                  .catch(report)
              }
            >
              Cancel operation
            </button>
          )}
        {config ? (
          <section className="model-settings">
            <h1>AI models</h1>
            <p>
              Transcription requires an on-device model with timestamps. Summaries use the text
              model you select.
            </p>
            <div className="model-slots">
              <div className="model-slot-card">
                <div>
                  <strong>Transcription Model</strong>
                  <small>On-device speech recognition with word timestamps (local only).</small>
                </div>
                <div className="actions">
                  <nimi-model-pill slot-id="transcribe" />
                  <button
                    type="button"
                    onClick={() => getNimiShell()?.openModelDrawer('transcribe')}
                  >
                    Choose transcription model
                  </button>
                </div>
              </div>
              <div className="model-slot-card">
                <div>
                  <strong>Summary Model</strong>
                  <small>Text generation model used for meeting notes and summaries.</small>
                </div>
                <div className="actions">
                  <nimi-model-pill slot-id="summary" />
                  <button
                    type="button"
                    onClick={() => getNimiShell()?.openModelDrawer('summary')}
                  >
                    Choose summary model
                  </button>
                </div>
              </div>
            </div>
            <div className="actions">
              <button
                type="button"
                onClick={() => void openHomeModelSettings().catch(report)}
              >
                Open Nimi Home model settings
              </button>
            </div>
          </section>
        ) : !detail ? (
          <section className="welcome">
            <h1>Record a meeting</h1>
            <label>
              Meeting name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Project sync"
              />
            </label>
            <div className="pair">
              <label>
                Microphone
                <select value={mic} onChange={(e) => setMic(e.target.value)}>
                  <option value="">System default</option>
                  {devices
                    .filter((x) => x.deviceId && x.deviceId !== 'default')
                    .map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || 'Microphone'}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Spoken language
                <input
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  placeholder="Auto, en, zh…"
                />
              </label>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={system}
                onChange={(e) => setSystem(e.target.checked)}
              />
              Include system audio
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={saveAudio}
                onChange={(e) => setSaveAudio(e.target.checked)}
              />
              Save recording for playback
            </label>
            <p>
              Recording starts when you choose Record. Audio is transcribed on this PC using
              your local model.
            </p>
            <div className="actions">
              <button
                className="primary"
                disabled={disabled}
                onClick={() => void run('Starting recording', record)}
              >
                <Mic size={16} />
                Record
              </button>
              <button
                disabled={disabled}
                onClick={() =>
                  void run('Importing and transcribing audio', async () => {
                    const result = await client!.call<{ id: string | null }>('meetily.import', {
                      language,
                    });
                    if (result.id) {
                      await show(result.id);
                      await list();
                    }
                  })
                }
              >
                <FileAudio size={16} />
                Import audio
              </button>
            </div>
            <button
              disabled={disabled}
              onClick={() =>
                void run('Importing library', async () => {
                  const r = await client!.call<{ imported: number }>('meetily.library.import');
                  await list();
                  setNotice('Imported ' + r.imported + ' meetings.');
                })
              }
            >
              Import existing Meetily library
            </button>
          </section>
        ) : (
          <section>
            <input
              className="meeting-title"
              aria-label="Meeting title"
              key={detail.id + detail.title}
              defaultValue={detail.title}
              disabled={disabled}
              onBlur={(e) => {
                const title = e.target.value.trim();
                if (title && title !== detail.title)
                  void run('Renaming', async () => {
                    await client!.call('meetily.rename', { id: detail.id, title });
                    await show(detail.id, false);
                    await list();
                  });
              }}
            />
            <p>{new Date(detail.updated_at).toLocaleString()}</p>
            {recording && (
              <div className="actions">
                <strong role="status">
                  {busy === 'Saving recording'
                    ? 'Finishing transcription'
                    : paused
                      ? 'Paused'
                      : 'Recording'}
                </strong>
                <button disabled={!!busy} onClick={() => setPaused(capture.current!.pause())}>
                  {paused ? <Play size={16} /> : <Pause size={16} />} {paused ? 'Resume' : 'Pause'}
                </button>
                <button disabled={!!busy} onClick={() => void run('Saving recording', stop)}>
                  <Square size={16} />
                  Stop
                </button>
              </div>
            )}
            <div className="tabs">
              {(['Transcript', 'Summary', 'Notes'] as const).map((t) => (
                <button key={t} disabled={busy === 'Opening meeting'} aria-pressed={tab === t} onClick={() => setTab(t)}>
                  {t}
                </button>
              ))}
            </div>
            {tab === 'Transcript' && (
              <>
                <div className="actions">
                  {!detail.hasRecording && !recording && (
                    <button
                      disabled={disabled}
                      onClick={() =>
                        void run('Attaching recording', async () => {
                          await client!.call('meetily.attach', { id: detail.id });
                          await show(detail.id, false);
                        })
                      }
                    >
                      Attach existing recording
                    </button>
                  )}
                  {detail.hasRecording && !recording && (
                    <>
                      <button
                        disabled={disabled}
                        onClick={() => void run('Opening audio', openRecording)}
                      >
                        Play recording
                      </button>
                      <button
                        disabled={disabled}
                        onClick={() =>
                          void run('Opening folder', async () => {
                            await client!.call('meetily.reveal', { id: detail.id });
                          })
                        }
                      >
                        Show audio in folder
                      </button>
                      <button
                        disabled={disabled}
                        onClick={() =>
                          void run('Re-transcribing', async () => {
                            await client!.call('meetily.retranscribe', { id: detail.id, language });
                            await show(detail.id, false);
                          })
                        }
                      >
                        Re-transcribe
                      </button>
                    </>
                  )}
                  {detail.segments.length > 0 && (
                    <button
                      onClick={() =>
                        void run('Copying transcript', async () => {
                          await navigator.clipboard.writeText(
                            detail.segments
                              .map((s) => (s.start == null ? '' : time(s.start) + '  ') + s.text)
                              .join('\n'),
                          );
                          setNotice('Transcript copied.');
                        })
                      }
                    >
                      Copy transcript
                    </button>
                  )}
                  {detail.segments.length > 0 && (
                    <button
                      onClick={() =>
                        void run('Exporting transcript', () =>
                          exportText(
                            'txt',
                            detail.segments
                              .map((s) => (s.start == null ? '' : time(s.start) + '  ') + s.text)
                              .join('\n'),
                          ),
                        )
                      }
                    >
                      <Download size={16} />
                      Export transcript
                    </button>
                  )}
                </div>
                {source && <audio ref={player} src={source} controls />}
                {detail.segments.length ? (
                  detail.segments.map((s, i) => (
                    <p className="segment" key={i}>
                      {s.start != null && (
                        <button
                          aria-label={'Seek to ' + time(s.start)}
                          disabled={!source}
                          onClick={() => {
                            if (player.current) {
                              player.current.currentTime = s.start;
                              void player.current.play().catch(report);
                            }
                          }}
                        >
                          {time(s.start)}
                        </button>
                      )}
                      {s.text}
                    </p>
                  ))
                ) : (
                  <p>Speech from this meeting will appear here.</p>
                )}
              </>
            )}
            {tab === 'Summary' && (
              <>
                <div className="pair">
                  <label>
                    Template
                    <select value={template} onChange={(e) => setTemplate(e.target.value)}>
                      {templates.map((t) => (
                        <option key={t.name}>{t.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Summary language
                    <input
                      value={summaryLanguage}
                      onChange={(e) => setSummaryLanguage(e.target.value)}
                      placeholder="Meeting language"
                    />
                  </label>
                </div>
                <label>
                  Additional instructions
                  <input
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="Optional"
                  />
                </label>
                <div className="actions">
                  <button
                    className="primary"
                    disabled={disabled || !detail.segments.length}
                    onClick={() =>
                      void run('Generating summary', async () => {
                        const out = await client!.call<{ text: string }>('meetily.summary', {
                          id: detail.id,
                          template,
                          language: summaryLanguage,
                          prompt,
                        });
                        setSummaryDraft(out.text);
                        await show(detail.id, false);
                      })
                    }
                  >
                    Generate summary
                  </button>
                  <nimi-model-pill slot-id="summary" />
                </div>
                {detail.summaryData && (
                  <div aria-label="Meeting summary" className="summary-editor">
                    <BlockNoteSummaryView
                      key={detail.id + detail.updated_at}
                      ref={summaryEditor}
                      onDirtyChange={setSummaryDirty}
                      summaryData={detail.summaryData}
                      status="completed"
                      onSummaryChange={(value) => {
                        legacyDraft.current = value;
                        setSummaryDirty(true);
                      }}
                      onSave={async (value) => {
                        await client!.call('meetily.summary.edit-document', {
                          id: detail.id,
                          text: value.markdown ?? summaryDraft,
                          document: JSON.stringify(value),
                        });
                        setSummaryDraft(value.markdown ?? summaryDraft);
                      }}
                    />
                    <div className="actions">
                      <button
                        disabled={disabled || !summaryDirty}
                        onClick={() =>
                          void run('Saving summary', async () => {
                            if (legacyDraft.current)
                              await client!.call('meetily.summary.edit-document', {
                                id: detail.id,
                                text: summaryDraft,
                                document: JSON.stringify(legacyDraft.current),
                              });
                            else await summaryEditor.current?.saveSummary();
                            await show(detail.id, false);
                            legacyDraft.current = null;
                            setSummaryDirty(false);
                            setNotice('Summary saved.');
                          })
                        }
                      >
                        Save edits
                      </button>
                      <button
                        onClick={() =>
                          void run('Exporting summary', async () => {
                            const text =
                              (await summaryEditor.current?.getMarkdown()) || summaryDraft;
                            if (!text.trim())
                              throw new Error('This summary contains no Markdown to export.');
                            await exportText('md', text);
                          })
                        }
                      >
                        Export Markdown
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
            {tab === 'Notes' && (
              <>
                <Editor
                  ref={noteEditor}
                  key={detail.id}
                  initialContent={
                    notesDraft ??
                    (detail.notes
                      ? [{ type: 'paragraph', content: detail.notes } as unknown as Block]
                      : undefined)
                  }
                  onChange={setNotesDraft}
                />
                <button
                  disabled={disabled || notesDraft === null}
                  onClick={() =>
                    void run('Saving notes', async () => {
                      await client!.call('meetily.note', {
                        id: detail.id,
                        text: await noteEditor.current!.getMarkdown(),
                        blocks: JSON.stringify(notesDraft),
                      });
                      await show(detail.id, false);
                    })
                  }
                >
                  Save notes
                </button>
              </>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

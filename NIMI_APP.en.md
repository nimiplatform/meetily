# Meetily

Record a meeting on your PC, read what was said alongside the recording, and turn the transcript into editable notes.

## First meeting

1. Open **AI models**. For **Audio Transcribe**, choose an on-device model with timestamps. Choose a **Text Generate** model for summaries. **Apply** uses the models already selected on your PC.
2. Choose **New meeting**, enter a name, and select a microphone. Enable **Include system audio** to record sound playing on the computer. The system asks you to confirm. Participants should know that the meeting is being recorded.
3. Choose **Record**. You can pause and resume. **Stop** finishes saving the recording and waits for the last transcription results. **Save recording for playback** controls whether the mixed audio is kept.
4. To use an existing file, choose **Import audio**. Open the meeting from **Meeting history**. Choose **Play recording** and then a timestamp to listen from that point. **Re-transcribe** replaces the transcript after the new result is ready.
5. Open **Summary**, choose a meeting template, and generate notes. You can edit the result and export Markdown. Use **Notes** for your own writing and choose **Save notes** before leaving.

## Your data

Recording and speech recognition take place on the PC. A transcription request requires a local execution route. If a cloud route is selected, the request fails before audio reaches a provider. A summary uses the text model you choose. Choosing a cloud model sends transcript text and summary instructions to that provider.

Meetings and notes are saved in a SQLite library under the app’s Electron profile. Saved recordings and imported audio are stored alongside it. A small Nimi-managed record identifies the library for your current account and app registration. Reopen the same development registration to recover its meetings. A new registration or installed copy uses a separate profile. A recording interrupted before **Stop** may need **Re-transcribe** to rebuild its transcript from the saved audio.

Choose **Import existing Meetily library** to copy meetings, transcripts, notes and summaries from a previous Meetily SQLite database. Existing records keep their edits. To reconnect an older meeting to its original recording, choose **Attach existing recording** and select the audio file yourself.

The companion Web interface is designed to review the PC library through a connection approved in Nimi Home. Keep Meetily open on the PC. The desktop development version currently uses FFmpeg on the PC to import or re-transcribe recordings. Speech recognition can take longer than playback on a slower computer. Check the transcript and generated summary before sharing.

Meetily Community Edition is by Zackriya Solutions and the Meetily contributors and is distributed under the MIT License. [Help and issues](https://github.com/nimiplatform/meetily/issues)

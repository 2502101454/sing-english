# Sing English

**English** | [简体中文](README.zh-CN.md)

Practice English like you practice a song: choose a podcast or your own text, read one passage at a time, record yourself, and use transcription and text comparison to find what to practice next.

**Connection, not perfection.** The goal is to be understood more easily, rather than to achieve a perfect accent.

Sing English is a personal project: a web app that runs on your computer. Its workflow is **prepare a transcript → review the text → Send → review tasks and recognition context → create a chapter → record, compare, and practice again**. All application-generated interface text is in English; your titles, scripts, and labels retain their original content.

## Two input modes

The modes differ only in how you provide the source text:

| Mode | Source |
| --- | --- |
| **Podcast PDF** | Upload a PDF. Local tools extract its pages into editable text. The filename becomes the default chapter title, which you can change. |
| **Custom text** | Enter a chapter title and paste your own text. |

Both modes follow the same review process: edit the full text, click **Send**, review the generated tasks and **Recognition context**, then click **Create chapter →**. Send makes one LLM request to organize tasks and generate context. Creating the chapter saves the reviewed result without generating it again.

Editing the source text invalidates the previous generated result. Restoring exactly the text used in the last successful Send lets you reuse that result. Implementation and validation records are in the [development log](docs/PROGRESS.md).

One source document becomes a **Chapter**. One original paragraph or uninterrupted speaker turn becomes a **Task**. A task can contain several sentences: you can practice a useful passage without reading the whole chapter or splitting every sentence into a separate exercise.

Speaker names and timestamps appear in labels such as **`Task 01 · 00:18 · Lindsay`**. You do not read those labels aloud, and they do not affect text matching. Missing names or timestamps stay empty.

For custom text, **blank lines separate paragraphs**. A line break within a paragraph stays in the same task. A clear new speaker or timestamp can also start a task:

```text
[00:18] Lindsay: Welcome back. Today we are talking about travel.
You can start with a short conversation.

[00:42] Michelle: That sounds good. What would you like to talk about?
```

This produces two tasks, with all three sentences in the first paragraph kept together. Text without paragraph breaks or speaker markers becomes one task.

For **Custom text**, the local parser preserves paragraph content, speakers, and timestamps. The LLM reads those paragraphs and returns context plus a complete, ordered list of task references. The server validates the references and assembles tasks from the original text, rather than asking the model to copy the transcript. Repetitions, spelling, punctuation, and different turns with the same timestamp are preserved.

## Features

Each chapter has ordered tasks, recordings, comparison results, recognition context, and a practice log.

| Feature | What you can do |
| --- | --- |
| Chapter management | Create, rename, edit, and delete chapters; see task counts, practice progress, passed tasks, and recent activity. |
| Input review | Review the full source text before Send, then check all generated tasks, speakers, timestamps, and context. |
| Task editing | Edit text, speakers, and timestamps, or add and remove tasks in either input mode. |
| Long-page navigation | Use fixed **Top** and **Bottom** buttons on chapter detail and edit pages without losing your edits. |
| PDF source reference | Read the complete reviewed PDF text above the task editor. This read-only reference keeps its line breaks and is preserved when tasks change. |
| Task practice | Record a whole passage in your browser, save it locally, listen back, and submit it when ready. |
| Submission control | **Auto-transcribe recordings** is off by default. Enable it per chapter to submit new recordings automatically. |
| Continuous reading | Select several tasks and read them in one recording. One transcription updates the selected tasks individually. |
| Specific feedback | See text match, unmatched words, and extra recognized words; filter by **All**, **Not practiced**, **Needs practice**, or **Passed**. |
| Resume and retry | Use **Continue practice** or move between tasks; passing is not required to continue. |
| Playback | Listen to the latest recording for a task, submit an unsent take, or transcribe it again. |
| Recognition context | Review and edit model-generated topic background and source-grounded key terms in one field, up to 300 words. |
| Practice history | Review completed task comparisons with their speaker and timestamp snapshots. |
| Local setup and migration | Use Finch on macOS; export the image, database, recordings, and settings to local files for transfer to another computer. |

## Quick start on Windows 11 x64

Enable virtualization and double-click `setup-finch.cmd` in the project folder. The first run needs internet access and may request administrator approval to install WSL 2 and Finch. If Windows requests a restart, restart and run the launcher again. Setup builds the image, starts the app and opens [Sing English](http://127.0.0.1:3000).

New installations default to `E:\DevTools`. To use another drive, see [Windows setup](docs/WINDOWS.md) before starting. For AI features, set `OPENAI_API_KEY` in the local `.env`, then stop and start the app. Keep `.env` and `data/` private.

Run these commands in PowerShell from the project folder.

```powershell
.\setup-finch.cmd start  # Reuse the existing image
.\setup-finch.cmd stop   # Keep recordings and database
.\setup-finch.cmd setup  # Rebuild and start after code changes
.\setup-finch.cmd check  # Check Finch and Compose
.\setup-finch.cmd logs   # Show application logs
```

## Quick start: macOS + Finch

Finch is the supported setup, runtime, and migration entry point. From the project directory, check your environment:

```sh
bash setup-finch.sh --check
```

Prepare the environment and start the app:

```sh
bash setup-finch.sh
bash sing-english-finch.sh start
```

Open **http://127.0.0.1:3000** in your browser.

The setup script reuses an existing Finch installation. **It does not reinstall, upgrade, or replace a detected installation**, or change existing runtime settings or VM shared directories. It starts an existing VM when needed, initializes one only if absent, builds or loads the application image, and initializes the database. Existing `.env`, database, and recordings are preserved.

For a custom installation path, set `SING_ENGLISH_FINCH_COMMAND` to the absolute path of your Finch executable. A detected client is never replaced just because its runtime check fails. If Finch is missing, the script can install the official cask using an existing Homebrew installation; otherwise, it provides official installation instructions.

Keep the project and export directories under your home directory, such as `~/IdeaProjects/sing_english/`, so the Finch VM can access them. If a native `npm start` or `npm run dev` process is already using the same data, stop it with Ctrl+C before switching.

Everyday commands:

```sh
bash sing-english-finch.sh start
bash sing-english-finch.sh stop
bash sing-english-finch.sh status
```

Check mode does not install software or start the VM. The first build may download base images and dependencies; application data stays on your computer. Image builds, startup, and data preservation have been verified on macOS Apple Silicon with Finch v1.19.0. See the [Finch guide](docs/FINCH.md) for details.

## API key and model settings

**Local features work without an API key:** extract PDF text, prepare chapter drafts, edit existing chapters, record, play back audio, edit context, and view saved results. Creating a new chapter in either mode requires a successful Send first.

To use Send, audio transcription, or context regeneration, configure your own OpenAI API key in `.env`:

```dotenv
OPENAI_API_KEY=your_api_key_here
```

Existing `.env` settings are reused. After changing them, stop and start the Finch app. **Settings** shows whether a key is configured and which models are active; it does not edit the configuration.

Use variables such as `TRANSCRIBE_MODEL` and `CHAT_MODEL` to configure models. See the [.env.example](.env.example) template and [configuration reference](docs/SETUP.md).

## A complete practice session

1. **Choose something to imitate.** Listen to a short passage in your usual podcast player and prepare its English transcript. The app manages the transcript, your recordings, and feedback; play the original audio separately.
2. **Prepare the source.** Click **＋ New chapter**. Upload a PDF to extract its pages locally into an editable text box, or select **Custom text** and paste your text. Review the title, content, speakers, and timestamps, and correct OCR errors.
3. **Send and review.** Click **Send** only when the full text is ready. One LLM request organizes tasks and generates context. Check the first and last tasks as well as the complete list. Use **Edit** to change **Recognition context**, keeping the total within 300 words; finish with **Save context** or **Cancel** before sending or creating. Click **Create chapter →** to save the reviewed result.
4. **Start a passage.** Review the saved context on the chapter page, then choose **Start first task** or **Practice this task →**. The practice page shows the full passage and its labels.
5. **Record locally.** Click **Start recording**, allow microphone access, read the passage, and click **Stop recording**. With automatic transcription off, the take is saved locally so you can listen and try again.
6. **Submit when ready.** Click **Play recording** to listen back, then **Send for transcription** when satisfied. Transcription is followed by local text comparison. If automatic transcription is enabled for the chapter, new recordings enter this step after saving.
7. **Review and continue.** Inspect the transcript and word differences, retry, or choose **Next task →**. Use **Needs practice** to revisit difficult passages or **Continue practice** to return to the last task remembered by your browser.

To try the input workflow, select **Use a sample text** in Custom text, review it, and click Send. Recording and playback on existing chapters do not require a key; you can submit saved takes after configuring one. Saving or listening alone does not create a new transcription or score.

Review credentials expire after 30 minutes or a server restart, requiring another Send. If a PDF's source credential also expires, upload the PDF again; custom text does not require a file upload.

### PDF extraction and later editing

PDF import uses Poppler to check and render pages in a private temporary directory, followed by English OCR with Tesseract. It preserves line breaks and joins pages in order. **Uploading a PDF does not call the LLM.** Only Send submits the reviewed text to `CHAT_MODEL` to organize tasks and generate context.

The chapter title comes from the filename. Coverage checks use the reviewed text, speaker markers, and timestamps. Failed page extraction or clearly incomplete model output rejects the partial result. Spoken promotions, subscription reminders, and sign-offs remain; non-spoken layout elements are removed. OCR and task coverage still need human review.

The Finch image includes the PDF tools. Temporary PDFs and page images are cleaned up rather than saved in `data/` or the database. Processing can take up to five minutes; the browser waits up to 330 seconds.

New PDF chapters retain the complete text reviewed before Send. **Edit chapter** displays it as a read-only reference above the tasks. Changing the title or tasks does not overwrite the reference. Viewing it does not call a model. Older PDF chapters without that snapshot display their saved chapter text with an explicit notice. The reference travels with the SQLite database during migration; the original PDF and page images are not retained.

Both input modes use the same saved-task editor. Change text, speakers, or timestamps, add or remove passages, then choose **Save chapter**. Saving does not require another Send or re-split your edited tasks. Title-only changes and unchanged tasks preserve practice data; content changes follow the reset rules below. Legacy chapters retain their full-text editing and explicit rebuild workflow.

## Practice first, transcribe when ready

**Auto-transcribe recordings** is a per-chapter setting shared by the chapter detail, single-task practice, and continuous-reading pages. It is **off by default** for new chapters and chapters upgraded from older versions.

- **Off:** save the recording locally, listen, or record again. **Send for transcription** submits that specific take and produces a comparison.
- **On:** newly saved recordings are submitted automatically. Enabling the switch does not submit older pending takes. Requests already in progress continue.
- The setting and pending takes persist across restarts and local migration. Each task and each chapter's continuous-reading session retains only its latest recording of that kind; this is not an archive of every take.

The switch controls audio submission only. Chapter-import Send and context Regenerate remain separate actions. Submitting fewer rehearsal takes reduces cloud audio processing; actual charges depend on your configured provider and usage.

Comparison is deterministic and local. The speech recognizer does not receive the transcript answers.

## Read several tasks in one take

Both input modes support selecting tasks on the chapter page. Use **Select all tasks** or **Clear selection** as needed.

1. Select at least two tasks and click **Read selected tasks**. You may skip passages; reading order always follows the original transcript.
2. Read the selected passages in order and stop recording when finished.
3. The app saves one shared recording. Listen and submit it manually, or enable automatic transcription. One transcription is compared locally against the selected tasks; unselected results stay unchanged.
4. Replay the full recording, retry the selection, or return to individual practice. Shared audio is not presented as separate clips, and existing individual recordings are retained.

Each chapter keeps its latest continuous recording and preserves historical results. The same 30-minute recording and 25 MB transcription limits apply; split a long selection into smaller groups if needed.

## Export locally and restore on another Mac

On the original computer, use a new destination outside the project. Its parent directory must already exist; a location under your home directory is recommended:

```sh
bash sing-english-finch.sh export "$HOME/SingEnglish-export"
```

The script stops this project's Finch app container and writes the local `finch-image.tar`, database snapshot, recordings, settings, and verification manifests. **It writes local files only: it does not push images to a registry or transfer data to another computer.**

API keys are excluded by default. To include your complete `.env` for a private migration, opt in explicitly:

```sh
bash sing-english-finch.sh export "$HOME/SingEnglish-private" --include-env
```

Copy the entire export directory to another Mac with Finch installed. From that directory, run:

```sh
bash setup-finch.sh
# After initial verification, add your key to .env if it was omitted.
bash sing-english-finch.sh start
```

Open the same local URL. Matching CPU architectures load the bundled image. When moving between Intel and Apple Silicon, use `bash setup-finch.sh --rebuild` on the destination Mac to rebuild locally with network access.

After export, the source app stays stopped. Run `bash sing-english-finch.sh start` to resume practice. The bundle contains the application environment and data, not the Finch installer or the entire VM. See the [Finch guide](docs/FINCH.md) for directory sharing and verification details.

## The recognizer cannot see the answers

Task organization and context generation can read the source transcript. **Audio transcription receives only the recording and checked recognition context.** It does not receive task text, chapter dialogue, adjacent passages, historical transcripts, or expected answers.

Context contains topic background and key terms, up to 300 words in total. Local checks run during generation, manual saves, and transcription preparation to prevent direct copying of answers. After recognition, the app compares the returned text with the source locally.

**Key terms must occur in the source as complete words or consecutive phrases.** Synonyms, changed word forms, and phrases assembled across tasks are not accepted. For example, if the source does not contain `interpersonal`, the app will not keep `interpersonal relationships` as a key term. Topic and Context descriptions can use independent wording.

Generated terms without source support are filtered locally without another model request. Manual saves reject unsupported terms. Existing context is not silently rewritten; unsupported terms are filtered from the copy prepared for transcription.

Generated context length adapts to source length and information density. Short material gets shorter context; long material generally targets 180–260 words, with a hard maximum of 300. Minimum-length checks reject clearly undersized generated context for longer sources. Those minimums do not apply to existing context or manual edits, which may be shortened or cleared. See the [configuration reference](docs/SETUP.md) for the full rules.

## Understanding results

**Text match** is a word-level comparison between the source and recognized text, calculated locally. It is not an AI pronunciation assessment.

- The app normalizes case, punctuation, and supported contractions, number forms, and equivalent spellings before comparison.
- A task score reflects matched source words. Speaker and timestamp labels are excluded. Chapter progress shows practiced and passed tasks without requiring a full-chapter recording.
- **Passed** means all normalized source words were matched in order. Extra recognized words are shown separately and currently do not directly reduce the score.
- Microphones, background noise, and recognition mistakes can affect results. Use them to locate passages worth revisiting; they do not measure a listener's comprehension, phonemes, stress, intonation, or accent.

## Data and current limits

No account is required. The service is available only on local `127.0.0.1`. Data is stored in:

```text
data/
├── trainer.sqlite   # Chapters, preferences, pending status, PDF references, transcripts, and practice logs
└── recordings/      # Latest task and continuous recordings, plus legacy chapter recordings
```

- A successfully saved new take replaces the previous recording of the same kind. Completed comparison snapshots remain in the practice log; the log is not an audio archive.
- An unsent take can be replayed or replaced without producing a new score or clearing the previous scored result. The interface distinguishes those result sources.
- Changing PDF/custom tasks or legacy chapter content rebuilds tasks and clears current comparisons and task recordings. Practice logs and legacy full-chapter recordings remain. Title-only changes and unchanged content do not reset practice.
- Older chapters keep their original task boundaries and saved data until an explicit content edit or rebuild; upgrades do not automatically regroup them.
- The API key stays on the local server. It is not returned to the browser or stored in the database. Cloud actions send the relevant audio, checked context, or reviewed source text to the configured AI provider and use your API quota.
- Recordings must be at least one second and no longer than 30 minutes. Audio over 25 MB can be saved locally but cannot be submitted for transcription. PDFs are limited to 32 MB and 1–100 pages.
- Original-audio import, TTS demonstrations, live captions, and dedicated pronunciation scoring are not built in. Real-provider performance and recording compatibility across browsers still need further validation.
- Only one service instance may use a `data/` directory at a time. A directory lock prevents concurrent service/export access. Use the export workflow for migration.
- The last visited task is remembered in the current browser. Chapters, recordings, results, and logs are persisted by the local service.

## Project structure and documentation

Node.js and Express provide the local service, SQLite stores data, native browser APIs handle recording and playback, and OpenAI providers handle cloud transcription and text processing.

| Location | Purpose |
| --- | --- |
| `public/` | English interface, recording, and playback |
| `src/core/` | Task parsing, labels, normalization, word alignment, and scoring |
| `src/services/`, `src/http/` | Practice workflows, APIs, and state updates |
| `src/providers/` | Transcription, context generation, and PDF extraction |
| `setup-finch.sh`, `sing-english-finch.sh` | Finch setup, lifecycle, status, and local export |
| `Dockerfile`, `.dockerignore`, `finch-compose.yaml` | Image build inputs and container configuration used by Finch |
| `test/` | Unit, property, and integration tests |
| `.kiro/specs/english-shadowing-trainer/` | Original Kiro requirements, design, and implementation plans |

The detailed supporting documents are currently in Chinese:

- [Finch setup, runtime, and migration](docs/FINCH.md)
- [Configuration and developer setup](docs/SETUP.md)
- [Product philosophy](docs/PHILOSOPHY.md)
- [Development progress, limits, and validation](docs/PROGRESS.md)
- [Interview case studies: PDF coverage and workflow design](docs/INTERVIEW-QUESTIONS.md)
- [Input modes and paragraph tasks](.kiro/specs/english-shadowing-trainer/task-modes.md)
- [Continuous reading and portability design](.kiro/specs/english-shadowing-trainer/continuous-and-portability.md)

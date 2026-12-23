CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  script TEXT NOT NULL,
  input_mode TEXT NOT NULL DEFAULT 'custom' CHECK (input_mode IN ('custom','pdf','legacy')),
  pdf_source_text TEXT,
  auto_transcribe INTEGER NOT NULL DEFAULT 0 CHECK (auto_transcribe IN (0,1)),
  script_version INTEGER NOT NULL DEFAULT 1,
  brief_summary TEXT NOT NULL DEFAULT '',
  brief_keywords TEXT NOT NULL DEFAULT '[]',
  brief_status TEXT NOT NULL DEFAULT 'idle'
    CHECK (brief_status IN ('idle','generating','done','failed','no_api_key')),
  brief_error TEXT CHECK (brief_error IN ('auth','quota','network','other')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sentence_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  display_text TEXT NOT NULL,
  compare_text TEXT NOT NULL,
  speaker TEXT NOT NULL DEFAULT '',
  source_time TEXT NOT NULL DEFAULT '',
  compared_at TEXT,
  result_recording_id INTEGER REFERENCES recordings(id) ON DELETE SET NULL,
  passed INTEGER NOT NULL DEFAULT 0 CHECK (passed IN (0,1)),
  score INTEGER NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  unmatched_words TEXT NOT NULL DEFAULT '[]',
  recognized_words TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  UNIQUE (chapter_id, seq)
);
CREATE INDEX IF NOT EXISTS ix_sentence_items_result_recording
  ON sentence_items(result_recording_id);
CREATE TABLE IF NOT EXISTS recordings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES sentence_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('chapter','item','batch')),
  selected_item_ids TEXT NOT NULL DEFAULT '[]',
  selection_snapshot TEXT NOT NULL DEFAULT '[]',
  comparison_json TEXT,
  file_name TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  script_version INTEGER NOT NULL,
  transcript TEXT,
  transcribe_status TEXT NOT NULL CHECK (transcribe_status IN ('pending','transcribing','done','failed')),
  transcribe_error TEXT CHECK (transcribe_error IN ('auth','quota','network','other','too_large')),
  compare_status TEXT NOT NULL DEFAULT 'none'
    CHECK (compare_status IN ('none','compared','stale','failed')),
  created_at TEXT NOT NULL,
  transcribed_at TEXT,
  CHECK ((kind IN ('chapter','batch') AND item_id IS NULL) OR (kind = 'item' AND item_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_recordings_chapter
  ON recordings(chapter_id) WHERE kind = 'chapter';
CREATE UNIQUE INDEX IF NOT EXISTS ux_recordings_item
  ON recordings(item_id) WHERE kind = 'item';
CREATE UNIQUE INDEX IF NOT EXISTS ux_recordings_batch
  ON recordings(chapter_id) WHERE kind = 'batch';
CREATE INDEX IF NOT EXISTS ix_recordings_status ON recordings(transcribe_status);
CREATE TABLE IF NOT EXISTS recording_tasks (
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES sentence_items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (recording_id, item_id),
  UNIQUE (recording_id, position)
);
CREATE INDEX IF NOT EXISTS ix_recording_tasks_item ON recording_tasks(item_id);
CREATE TABLE IF NOT EXISTS comparison_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id INTEGER NOT NULL UNIQUE REFERENCES chapters(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL UNIQUE REFERENCES recordings(id) ON DELETE CASCADE,
  chapter_score INTEGER NOT NULL,
  passed_count INTEGER NOT NULL,
  total_count INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS practice_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('chapter','item')),
  practice_mode TEXT NOT NULL DEFAULT 'single' CHECK (practice_mode IN ('single','batch')),
  created_at TEXT NOT NULL,
  recording_id INTEGER REFERENCES recordings(id) ON DELETE SET NULL,
  chapter_score INTEGER,
  passed_count INTEGER,
  total_count INTEGER,
  failed_item_seqs TEXT,
  item_seq INTEGER,
  item_text TEXT,
  item_speaker TEXT,
  item_timestamp TEXT,
  item_passed INTEGER,
  item_score INTEGER,
  unmatched_words TEXT
);
CREATE INDEX IF NOT EXISTS ix_practice_log_chapter_time
  ON practice_log(chapter_id, created_at DESC);

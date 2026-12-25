-- SiteGardener Cloudflare D1 初始化迁移脚本
-- 包含 7 张核心表：pa_sessions, pa_messages, inspection_runs, inbox_items, reminders, usage_events, rate_limits

-- 1. 站点 PA 多会话元数据
CREATE TABLE IF NOT EXISTS pa_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pa_sessions_updated_at
  ON pa_sessions (updated_at DESC);

-- 2. 站点 PA 会话消息明细
CREATE TABLE IF NOT EXISTS pa_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  command TEXT,
  referenced_json TEXT,
  model_name TEXT,
  used_live_llm INTEGER NOT NULL DEFAULT 0,
  actions_json TEXT,
  tool_trace_json TEXT,
  thinking TEXT,
  draft_pr_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES pa_sessions (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pa_messages_session_created
  ON pa_messages (session_id, created_at ASC);

-- 3. 定时 / 主动巡检批次记录
CREATE TABLE IF NOT EXISTS inspection_runs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'github-actions',
  commit_sha TEXT,
  branch TEXT,
  health_score INTEGER NOT NULL DEFAULT 0,
  article_count INTEGER NOT NULL DEFAULT 0,
  issue_count INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  payload_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inspection_runs_created_at
  ON inspection_runs (created_at DESC);

-- 4. 巡检发现的待决条目（Inbox）
CREATE TABLE IF NOT EXISTS inbox_items (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  proposal_key TEXT NOT NULL,
  article_id TEXT NOT NULL,
  article_title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'P1',
  status TEXT NOT NULL DEFAULT 'open',
  title TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '',
  why_now TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (run_id) REFERENCES inspection_runs (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_inbox_items_status_priority
  ON inbox_items (status, priority, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbox_items_run_id
  ON inbox_items (run_id);

CREATE INDEX IF NOT EXISTS idx_inbox_items_article_id
  ON inbox_items (article_id);

-- 5. 长期提醒事项
CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  cadence TEXT,
  article_id TEXT,
  article_title TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL,
  completed_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reminders_status_updated
  ON reminders (status, updated_at DESC);

-- 6. AI 调用 Token 用量审计记录
CREATE TABLE IF NOT EXISTS usage_events (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  provider_label TEXT NOT NULL,
  model TEXT NOT NULL,
  target_label TEXT,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER,
  cached_tokens INTEGER,
  reported INTEGER NOT NULL DEFAULT 0,
  elapsed_ms INTEGER,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_usage_events_created_at
  ON usage_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_usage_events_model
  ON usage_events (model, created_at DESC);

-- 7. 分布式滑动窗口限流表
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  prev_count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window_start
  ON rate_limits (window_start);

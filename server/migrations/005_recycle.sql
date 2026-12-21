-- 005_recycle.sql — V1-09 回收站物理清理日志（清理前写入，仅记录类型、ID、时间与脱敏标签）
CREATE TABLE IF NOT EXISTS recycle_purge_log (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('task', 'subscription', 'file', 'folder')),
  item_id TEXT NOT NULL,
  item_title_masked TEXT NOT NULL DEFAULT '',
  deleted_at TEXT,
  purged_at TEXT NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'expired'))
);

CREATE INDEX IF NOT EXISTS idx_recycle_purge_log_user_purged
  ON recycle_purge_log(user_id, purged_at);
CREATE INDEX IF NOT EXISTS idx_recycle_purge_log_item
  ON recycle_purge_log(item_type, item_id);

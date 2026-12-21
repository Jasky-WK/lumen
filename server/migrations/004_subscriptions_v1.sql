-- 004_subscriptions_v1.sql — D5：订阅续费提醒默认 5 天；续费撤销快照表
-- 重建 subscriptions 以更新列默认值，保留既有数据与所有字段。

ALTER TABLE subscriptions RENAME TO subscriptions_v0_backup;

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '其他',
  amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY' CHECK (currency IN ('CNY', 'USD')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'quarterly', 'semiannual', 'yearly', 'one_time')),
  next_renewal_date TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 1 CHECK (auto_renew IN (0, 1)),
  quota TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  remind_days_before INTEGER NOT NULL DEFAULT 5 CHECK (remind_days_before >= 0),
  account TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sensitivity TEXT NOT NULL DEFAULT 'normal' CHECK (sensitivity IN ('normal', 'private')),
  deleted_at TEXT,
  last_renewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO subscriptions (
  id, user_id, name, category, amount_minor, currency, billing_cycle,
  next_renewal_date, auto_renew, quota, status, remind_days_before,
  account, notes, sensitivity, deleted_at, last_renewed_at, created_at, updated_at
)
SELECT
  id, user_id, name, category, amount_minor, currency, billing_cycle,
  next_renewal_date, auto_renew, quota, status, remind_days_before,
  account, notes, sensitivity, deleted_at, last_renewed_at, created_at, updated_at
FROM subscriptions_v0_backup;

DROP TABLE subscriptions_v0_backup;

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status_renewal
  ON subscriptions(user_id, status, next_renewal_date);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user_deleted ON subscriptions(user_id, deleted_at);

CREATE TABLE IF NOT EXISTS subscription_renewals (
  id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  renewed_at TEXT NOT NULL,
  previous_state_json TEXT NOT NULL,
  undo_expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscription_renewals_sub
  ON subscription_renewals(subscription_id, renewed_at);

-- 002_seed_v0.sql — V0 单用户默认数据（密码为空，V1 首次设置密码后启用业务 API）

INSERT OR IGNORE INTO users (id, username, password_hash, display_name)
VALUES ('usr_local', 'owner', '', 'Owner');

INSERT OR IGNORE INTO lists (id, user_id, name, color, sort_order) VALUES
  ('list_inbox', 'usr_local', '收件箱', '#4C7DF0', 0),
  ('list_work', 'usr_local', '工作', '#2E9E6B', 1),
  ('list_personal', 'usr_local', '个人', '#E87461', 2);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('theme', '"system"'),
  ('sensitivity_default', '"normal"'),
  ('reminder_default_offset_minutes', '15'),
  ('reminder_default_time', '"09:00"'),
  ('backup_keep', '7');

INSERT OR IGNORE INTO integrations (id, user_id, provider, status, config_json)
VALUES ('int_lumo', 'usr_local', 'lumo', 'reserved', '{}');

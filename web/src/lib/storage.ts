export const STORAGE_KEYS = {
  external: 'daydeck_external_urls',
  assets: 'daydeck_assets',
  agentTemplates: 'daydeck_agent_templates',
  agentSettings: 'daydeck_agent_settings',
} as const;

export function readStorage(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式或存储不可用时忽略，与预览版行为一致
  }
}

export function validHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const url = new URL(value.trim());
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

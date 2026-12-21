export type AuthUser = {
  id: string;
  username: string;
  displayName: string;
};

export type AuthMe = {
  authenticated: boolean;
  setupRequired: boolean;
  user: AuthUser | null;
  csrfToken: string;
};

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let csrfToken = '';

function readCookie(name: string): string {
  if (typeof document === 'undefined') return '';
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const item = part.trim();
    if (item.startsWith(prefix)) return decodeURIComponent(item.slice(prefix.length));
  }
  return '';
}

export function setCsrfToken(token: string): void {
  csrfToken = token;
}

export function getCsrfToken(): string {
  const cookieToken = readCookie('daydeck_csrf');
  if (cookieToken) {
    csrfToken = cookieToken;
    return cookieToken;
  }
  return csrfToken;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type ApiRequestInit = Omit<RequestInit, 'body'> & { body?: unknown };

export async function apiRequest<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  let body: BodyInit | null | undefined = init.body as BodyInit | null | undefined;
  if (body !== undefined && body !== null && !(body instanceof FormData) && typeof body !== 'string') {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(body);
  }
  if (!SAFE_METHODS.has(method)) {
    const token = getCsrfToken();
    if (token) headers.set('X-CSRF-Token', token);
  }
  const response = await fetch(path, {
    ...init,
    method,
    headers,
    body,
    credentials: 'include',
  });

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const errorBody = payload as { error?: { code?: string; message?: string } } | null;
    const code = errorBody?.error?.code ?? `HTTP_${response.status}`;
    const message = errorBody?.error?.message ?? `请求失败（${response.status}）`;
    if (response.status === 401 && !path.startsWith('/api/auth/')) {
      window.dispatchEvent(new CustomEvent('daydeck:unauthorized'));
    }
    throw new ApiError(response.status, code, message);
  }

  return payload as T;
}

export async function getMe(): Promise<AuthMe> {
  const me = await apiRequest<AuthMe>('/api/auth/me');
  if (me.csrfToken) setCsrfToken(me.csrfToken);
  return me;
}

export async function setupAccount(password: string, displayName?: string): Promise<AuthMe> {
  const response = await apiRequest<{ user: AuthUser; csrfToken: string }>('/api/auth/setup', {
    method: 'POST',
    body: { password, displayName },
  });
  if (response.csrfToken) setCsrfToken(response.csrfToken);
  return {
    authenticated: true,
    setupRequired: false,
    user: response.user,
    csrfToken: response.csrfToken,
  };
}

export async function loginAccount(password: string): Promise<AuthMe> {
  const response = await apiRequest<{ user: AuthUser; csrfToken: string }>('/api/auth/login', {
    method: 'POST',
    body: { password },
  });
  if (response.csrfToken) setCsrfToken(response.csrfToken);
  return {
    authenticated: true,
    setupRequired: false,
    user: response.user,
    csrfToken: response.csrfToken,
  };
}

export async function logoutAccount(): Promise<void> {
  await apiRequest<void>('/api/auth/logout', { method: 'POST' });
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const response = await apiRequest<{ user: AuthUser; csrfToken: string }>('/api/auth/password', {
    method: 'PATCH',
    body: { currentPassword, newPassword },
  });
  if (response.csrfToken) setCsrfToken(response.csrfToken);
}

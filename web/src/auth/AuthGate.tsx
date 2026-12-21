import { createContext, useContext, useEffect, useState, type ReactNode, type FormEvent } from 'react';
import {
  ApiError,
  getMe,
  loginAccount,
  logoutAccount,
  setupAccount,
  type AuthMe,
  type AuthUser,
} from '../lib/api';

type AuthContextValue = {
  user: AuthUser;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth 必须在 AuthGate 内使用');
  return value;
}

type AuthFormProps = {
  setupRequired: boolean;
  onSuccess: (me: AuthMe) => void;
};

function AuthForm({ setupRequired, onSuccess }: AuthFormProps) {
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    if (setupRequired && password.length < 8) {
      setError('密码至少 8 个字符');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const me = setupRequired
        ? await setupAccount(password, displayName.trim() || undefined)
        : await loginAccount(password);
      setPassword('');
      onSuccess(me);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '操作失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" id="auth-form" onSubmit={onSubmit}>
        <div className="auth-brand">
          <span>DAYDECK</span>
          <small>PERSONAL SPACE</small>
        </div>
        <h1 className="auth-title">{setupRequired ? '首次使用，设置访问密码' : '登录 Daydeck'}</h1>
        <p className="auth-desc">
          {setupRequired
            ? '这是你自托管的私人空间。设置密码后，所有业务数据才会开始写入服务端。'
            : '输入访问密码继续。'}
        </p>

        {setupRequired && (
          <label className="auth-field">
            <span>显示名称（可选）</span>
            <input
              id="auth-display-name"
              name="displayName"
              type="text"
              autoComplete="nickname"
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Owner"
            />
          </label>
        )}

        <label className="auth-field">
          <span>访问密码</span>
          <input
            id="auth-password"
            name="password"
            type="password"
            autoComplete={setupRequired ? 'new-password' : 'current-password'}
            minLength={setupRequired ? 8 : 1}
            maxLength={128}
            required
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={setupRequired ? '至少 8 个字符' : '输入密码'}
          />
        </label>

        {setupRequired && <p className="auth-hint">密码至少 8 个字符，请妥善保管；忘记后无法通过邮箱找回。</p>}

        {error && (
          <p className="auth-error" id="auth-error" role="alert">
            {error}
          </p>
        )}

        <button className="btn primary auth-submit" id="auth-submit" type="submit" disabled={submitting}>
          {submitting ? '请稍候…' : setupRequired ? '设置密码并进入' : '登录'}
        </button>
      </form>
    </div>
  );
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<AuthMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    getMe()
      .then((result) => {
        if (!cancelled) setMe(result);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : '无法连接服务端');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    const onUnauthorized = () => {
      setMe((prev) =>
        prev ? { ...prev, authenticated: false, user: null } : prev,
      );
    };
    window.addEventListener('daydeck:unauthorized', onUnauthorized);
    return () => window.removeEventListener('daydeck:unauthorized', onUnauthorized);
  }, []);

  if (loading) {
    return (
      <div className="auth-page">
        <div className="auth-card auth-loading">正在检查登录状态…</div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="auth-page">
        <div className="auth-card" role="alert">
          <h1 className="auth-title">无法连接服务端</h1>
          <p className="auth-desc">{loadError}</p>
          <button className="btn primary auth-submit" type="button" onClick={() => setReloadKey((key) => key + 1)}>
            重试
          </button>
        </div>
      </div>
    );
  }

  if (!me || !me.authenticated || !me.user) {
    return (
      <AuthForm
        setupRequired={Boolean(me?.setupRequired)}
        onSuccess={(next) => setMe(next)}
      />
    );
  }

  const user = me.user;
  const value: AuthContextValue = {
    user,
    logout: async () => {
      try {
        await logoutAccount();
      } finally {
        setMe({ ...me, authenticated: false, user: null, setupRequired: false });
      }
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

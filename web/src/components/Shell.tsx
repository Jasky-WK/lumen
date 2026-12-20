import { useEffect, useRef } from 'react';
import { useApp } from '../app/store';
import { MOBILE_NAV, PAGE_LABELS, SIDEBAR_MAIN_NAV, SIDEBAR_PERSONAL_NAV } from '../lib/data';

export function Sidebar() {
  const { page, navigate, collapsed, toggleCollapse, todayPendingCount } = useApp();

  return (
    <aside className="sidebar">
      <div className="brand">
        <button
          className="collapse-btn"
          id="collapse-btn"
          aria-label="收起或展开侧栏"
          aria-expanded={!collapsed}
          title="收起 / 展开侧栏"
          onClick={toggleCollapse}
        >
          <svg>
            <use href="#i-chevron" />
          </svg>
        </button>
        <span className="brand-name">
          DAYDECK<small>PERSONAL SPACE</small>
        </span>
      </div>
      <div className="nav-label">工作台</div>
      <nav className="nav" aria-label="主导航">
        {SIDEBAR_MAIN_NAV.map((item) => (
          <button
            key={item.page}
            className={`nav-btn${page === item.page ? ' active' : ''}`}
            data-page={item.page}
            onClick={() => navigate(item.page)}
          >
            <svg>
              <use href={item.icon} />
            </svg>
            <span className="nav-text">{item.label}</span>
            {item.page === 'tasks' && (
              <span className="nav-count" id="nav-task-count">
                {todayPendingCount}
              </span>
            )}
            {item.page === 'subscriptions' && <span className="nav-count">3</span>}
          </button>
        ))}
      </nav>
      <div className="nav-label nav-label-spaced">个人</div>
      <nav className="nav">
        {SIDEBAR_PERSONAL_NAV.map((item) => (
          <button
            key={item.page}
            className={`nav-btn${page === item.page ? ' active' : ''}`}
            data-page={item.page}
            onClick={() => navigate(item.page)}
          >
            <svg>
              <use href={item.icon} />
            </svg>
            <span className="nav-text">{item.label}</span>
          </button>
        ))}
      </nav>
      <div className="sidebar-spacer"></div>
      <div className="profile">
        <div className="avatar">J</div>
        <div>
          <strong>Jasky</strong>
        </div>
      </div>
    </aside>
  );
}

export function Topbar() {
  const {
    page,
    navigate,
    dark: _dark,
    toggleTheme,
    pendingNotifications,
    globalTerm,
    globalOpen,
    globalResults,
    setGlobalOpen,
    onGlobalSearchChange,
    onGlobalSearchFocus,
    onGlobalSearchKeyDown,
    applyGlobalResult,
  } = useApp();
  const searchRef = useRef<HTMLLabelElement | null>(null);
  void _dark;

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (!searchRef.current) return;
      if (!searchRef.current.contains(event.target as Node)) setGlobalOpen(false);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, [setGlobalOpen]);

  return (
    <header className="topbar">
      <div className="crumb">
        <b>工作台</b>　/　<span id="crumb-page">{PAGE_LABELS[page]}</span>
      </div>
      <div className="top-actions">
        <label className="search-global" ref={searchRef}>
          <svg>
            <use href="#i-search" />
          </svg>
          <input
            id="global-search"
            placeholder=""
            aria-label="搜索待办和订阅"
            value={globalTerm}
            onChange={(e) => onGlobalSearchChange(e.target.value)}
            onFocus={onGlobalSearchFocus}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                onGlobalSearchKeyDown(e.key);
              }
            }}
          />
          <div
            className="global-results"
            id="global-results"
            hidden={!globalOpen}
            onMouseDown={(e) => e.preventDefault()}
          >
            {globalResults.length === 0 ? (
              <div className="global-no-result">没有匹配的待办或订阅</div>
            ) : (
              <>
                {(['task', 'sub'] as const).map((type) => {
                  const items = globalResults
                    .map((r, index) => ({ ...r, index }))
                    .filter((r) => r.type === type);
                  if (items.length === 0) return null;
                  const label = type === 'task' ? '待办' : '订阅';
                  return (
                    <div key={type}>
                      <div className="global-result-group">{label}</div>
                      {items.map((r) => (
                        <button
                          key={`${r.type}-${r.index}`}
                          type="button"
                          className="global-result"
                          data-result-index={r.index}
                          onClick={() => applyGlobalResult(r.index)}
                        >
                          <svg>
                            <use href={type === 'task' ? '#i-checklist' : '#i-repeat'} />
                          </svg>
                          <span>{r.name}</span>
                          <span className="result-kind">{label}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </label>
        <button
          className={`icon-btn top-set-btn${page === 'settings' ? ' active' : ''}`}
          id="top-set-btn"
          data-page="settings"
          aria-label="设置"
          onClick={() => navigate('settings')}
        >
          <svg>
            <use href="#i-settings" />
          </svg>
        </button>
        <button
          className={`icon-btn${page === 'notifications' ? ' active' : ''}`}
          id="bell-btn"
          data-page="notifications"
          aria-label="通知中心"
          onClick={() => navigate('notifications')}
        >
          <svg>
            <use href="#i-bell" />
          </svg>
          <span className="bell-dot" id="bell-dot" hidden={pendingNotifications.length === 0}></span>
        </button>
        <button className="icon-btn" id="theme-btn" aria-label="切换主题" onClick={toggleTheme}>
          <svg>
            <use href="#i-sun" />
          </svg>
        </button>
      </div>
    </header>
  );
}

export function MobileNav() {
  const { page, navigate } = useApp();
  return (
    <nav className="mobile-nav" aria-label="移动端导航">
      {MOBILE_NAV.map((item) => (
        <button
          key={item.page}
          className={page === item.page ? 'active' : undefined}
          data-page={item.page}
          onClick={() => navigate(item.page)}
        >
          <svg>
            <use href={item.icon} />
          </svg>
          {item.label}
        </button>
      ))}
    </nav>
  );
}

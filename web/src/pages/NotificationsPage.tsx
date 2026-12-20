import { useApp } from '../app/store';

export function NotificationsPage() {
  const {
    page,
    navigate,
    notifications,
    pendingNotifications,
    currentNotification,
    processNotification,
    deferNotification,
    selectNotification,
  } = useApp();

  const count = pendingNotifications.length;
  const countLabel = `${count} 条待处理`;
  const position = currentNotification
    ? `第 ${pendingNotifications.findIndex((n) => n.id === currentNotification.id) + 1} / ${count} 条`
    : '全部处理完成';

  return (
    <section className={`view${page === 'notifications' ? ' active' : ''}`} id="view-notifications">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <i className="date-dot"></i>消息中心 · <span id="notification-count-label">{countLabel}</span>
          </div>
          <h1>通知中心</h1>
          <p>像手机通知栏一样，一次处理一条。</p>
        </div>
        <button className="btn" data-page="today" onClick={() => navigate('today')}>
          返回 Today
        </button>
      </div>

      <div className="notification-layout">
        <article className="card notification-focus" id="notification-focus">
          <div className="notification-focus-head">
            <span className="notification-icon">
              <svg>
                <use id="notification-focus-icon" href={currentNotification ? currentNotification.icon : '#i-bell'} />
              </svg>
            </span>
            <div>
              <small id="notification-position">{position}</small>
              <h3 id="notification-title">{currentNotification ? currentNotification.title : '通知已全部处理'}</h3>
            </div>
            <span className="notification-time" id="notification-time" hidden={!currentNotification}>
              {currentNotification ? currentNotification.time : ''}
            </span>
          </div>
          <p id="notification-body">
            {currentNotification
              ? currentNotification.body
              : '新提醒到达后，会像手机通知栏一样在这里逐条出现。'}
          </p>
          <div className="notification-actions">
            <button className="btn" id="notification-later" hidden={!currentNotification} onClick={deferNotification}>
              稍后处理
            </button>
            <button className="btn primary" id="notification-done" hidden={!currentNotification} onClick={processNotification}>
              {count > 1 ? '处理并看下一条' : '处理完成'}
            </button>
          </div>
        </article>

        <article className="card notification-list-card">
          <div className="card-head" style={{ padding: '17px 0 0' }}>
            <div className="card-title">
              <h3>全部通知</h3>
              <small id="notification-summary">{count ? countLabel : '已全部处理'}</small>
            </div>
          </div>
          <div id="notification-list">
            {notifications.map((item) => {
              const isCurrent = currentNotification !== null && item.id === currentNotification.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`notification-row${item.done ? ' done' : ''}${isCurrent ? ' active' : ''}`}
                  data-notification={item.id}
                  onClick={() => {
                    if (item.done) return;
                    selectNotification(item.id);
                  }}
                >
                  <span className="notification-dot"></span>
                  <div>
                    <strong>{item.title}</strong>
                    <small>{item.body}</small>
                  </div>
                  <span className="notification-state">{item.done ? '已处理' : '待处理'}</span>
                </button>
              );
            })}
          </div>
        </article>
      </div>
    </section>
  );
}

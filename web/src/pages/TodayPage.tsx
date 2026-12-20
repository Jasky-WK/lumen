import { useRef, useState } from 'react';
import { useApp } from '../app/store';
import { TaskRowView } from '../components/TaskRowView';

export function TodayPage() {
  const {
    page,
    navigate,
    openModal,
    todayRows,
    todayPendingCount,
    todayDoneCount,
    todayTotalCount,
    progressPercent,
    addQuickTask,
    showToast,
  } = useApp();
  const [quick, setQuick] = useState('');
  const quickRef = useRef<HTMLInputElement | null>(null);

  const quickAdd = () => {
    const text = quick.trim();
    if (!text) {
      quickRef.current?.focus();
      return;
    }
    addQuickTask(text);
    setQuick('');
    showToast('任务已添加');
  };

  return (
    <section className={`view${page === 'today' ? ' active' : ''}`} id="view-today">
      <div className="welcome">
        <div>
          <div className="eyebrow">
            <i className="date-dot"></i>星期二 · 2026年12月15日
          </div>
          <h1>
            Hello，Jasky <span style={{ fontSize: 22 }}>☀️</span>
          </h1>
        </div>
        <div className="welcome-actions">
          <button className="btn secondary" data-page="nav" onClick={() => navigate('nav')}>
            <svg>
              <use href="#i-grid" />
            </svg>
            导航页
          </button>
          <button className="btn secondary" data-page="tasks" onClick={() => navigate('tasks')}>
            <svg>
              <use href="#i-calendar" />
            </svg>
            查看日程
          </button>
          <button className="btn primary" data-modal="task" onClick={() => openModal('task')}>
            <svg>
              <use href="#i-plus" />
            </svg>
            新建任务
          </button>
        </div>
      </div>

      <div className="hero-row">
        <div className="hero-card">
          <div className="hero-copy">
            <small>今日进度 · 周二，12月15日</small>
            <h2>一步一步，今天已经很不错了。</h2>
          </div>
          <div className="hero-progress">
            <div className="ring">
              <strong id="progress-percent">{progressPercent}%</strong>
            </div>
            <div className="ring-label">
              <b id="progress-count">
                {todayDoneCount} / {todayTotalCount}
              </b>
              项任务已完成
            </div>
          </div>
        </div>
        <div className="mini-stats">
          <div className="stat-card">
            <span className="stat-icon blue">
              <svg>
                <use href="#i-checklist" />
              </svg>
            </span>
            <div className="stat-copy">
              <small>今日待办</small>
              <strong id="stat-tasks">
                {todayPendingCount}
                <em>项</em>
              </strong>
            </div>
          </div>
          <div className="stat-card">
            <span className="stat-icon orange">
              <svg>
                <use href="#i-repeat" />
              </svg>
            </span>
            <div className="stat-copy">
              <small>7 天内续费</small>
              <strong>
                2<em>项</em>
              </strong>
            </div>
          </div>
          <div className="stat-card">
            <span className="stat-icon green">
              <svg>
                <use href="#i-folder" />
              </svg>
            </span>
            <div className="stat-copy">
              <small>最近文件</small>
              <strong>
                12<em>个</em>
              </strong>
            </div>
          </div>
          <div className="stat-card">
            <span className="stat-icon purple">
              <svg>
                <use href="#i-clock" />
              </svg>
            </span>
            <div className="stat-copy">
              <small>连续专注</small>
              <strong>
                3<em>天</em>
              </strong>
            </div>
          </div>
        </div>
      </div>

      <div className="quick-input">
        <svg>
          <use href="#i-plus" />
        </svg>
        <input
          id="quick-task"
          placeholder="快速记下要做的事…"
          ref={quickRef}
          value={quick}
          onChange={(e) => setQuick(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              quickAdd();
            }
          }}
        />
        <button className="btn primary small" id="quick-add" onClick={quickAdd}>
          添加
        </button>
      </div>

      <div className="grid-main">
        <article className="card">
          <div className="card-head">
            <div className="card-title">
              <span className="section-icon">
                <svg>
                  <use href="#i-checklist" />
                </svg>
              </span>
              <h3>今天要做</h3>
              <small id="task-subtitle">{todayPendingCount} 项待办</small>
            </div>
            <button className="btn ghost small" data-page="tasks" onClick={() => navigate('tasks')}>
              查看全部{' '}
              <svg>
                <use href="#i-chevron" />
              </svg>
            </button>
          </div>
          <div className="task-list" id="today-task-list">
            {todayRows.map((row) => (
              <TaskRowView key={row.id} row={row} list="today" />
            ))}
          </div>
          <div className="card-foot">
            <button className="btn ghost" data-page="tasks" onClick={() => navigate('tasks')}>
              打开任务列表{' '}
              <svg>
                <use href="#i-chevron" />
              </svg>
            </button>
          </div>
        </article>
        <div className="side-stack">
          <article className="card">
            <div className="card-head">
              <div className="card-title">
                <span className="section-icon" style={{ color: '#d58c4e', background: '#fff4e8' }}>
                  <svg>
                    <use href="#i-repeat" />
                  </svg>
                </span>
                <h3>即将续费</h3>
              </div>
              <button className="btn ghost small" data-page="subscriptions" onClick={() => navigate('subscriptions')}>
                全部
              </button>
            </div>
            <div className="renewal-list">
              <div className="renewal-item">
                <div className="service-logo openai">✳</div>
                <div>
                  <div className="service-name">ChatGPT Plus</div>
                  <div className="service-sub">12月18日 · 3 天后</div>
                </div>
                <div className="renewal-amount">
                  $20.00<small>每月</small>
                </div>
              </div>
              <div className="renewal-item">
                <div className="service-logo notion">N</div>
                <div>
                  <div className="service-name">Notion Plus</div>
                  <div className="service-sub">12月21日 · 6 天后</div>
                </div>
                <div className="renewal-amount">
                  ¥96.00<small>每月</small>
                </div>
              </div>
            </div>
            <div className="card-foot">
              <button className="btn ghost" data-page="subscriptions" onClick={() => navigate('subscriptions')}>
                管理订阅{' '}
                <svg>
                  <use href="#i-chevron" />
                </svg>
              </button>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

import { Fragment } from 'react';
import { useApp } from '../app/store';
import { TaskRowView } from '../components/TaskRowView';

const WEEKDAY_CHARS = ['一', '二', '三', '四', '五', '六', '日'];
const TASK_FILTERS: Array<[string, string]> = [
  ['today', '今天'],
  ['overdue', '逾期'],
  ['upcoming', '7 天内'],
  ['all', '全部'],
  ['completed', '已完成'],
];
const PRIORITIES: Array<[string, string]> = [
  ['all', '全部优先级'],
  ['high', '高优先级'],
  ['medium', '中优先级'],
  ['low', '低优先级'],
];

export function TasksPage() {
  const {
    page,
    openModal,
    allRows,
    activeTaskFilter,
    setActiveTaskFilter,
    activeTaskDate,
    selectWeekDay,
    toggleTaskDate,
    clearTaskDate,
    taskCalMonth,
    taskCalYear,
    prevTaskCalMonth,
    nextTaskCalMonth,
    taskSearch,
    setTaskSearch,
    taskPriorityFilter,
    setTaskPriorityFilter,
    multiMode,
    toggleMultiMode,
    toggleSortTasks,
    selectedTaskIds,
    batchComplete,
    batchPriority,
    batchDelete,
    clearTaskSelection,
    expandAllTasks,
    visibleTaskGroups,
    visibleTaskCount,
    allTaskOverdueCount,
    allTaskTodayCount,
    completionRate,
  } = useApp();

  const pad = (n: number) => String(n).padStart(2, '0');

  const weekDays = Array.from({ length: 7 }, (_, i) => 14 + i).map((day) => {
    const date = `2026-12-${pad(day)}`;
    const count = allRows.filter((r) => r.due === date).length;
    return {
      day,
      date,
      count,
      weekday: WEEKDAY_CHARS[(day + 4) % 7] ?? '',
    };
  });

  const firstDay = new Date(taskCalYear, taskCalMonth, 1);
  const offset = (firstDay.getDay() + 6) % 7;
  const totalDays = new Date(taskCalYear, taskCalMonth + 1, 0).getDate();
  const calBlanksBefore = Array.from({ length: offset }, (_, i) => i);
  const calDays = Array.from({ length: totalDays }, (_, i) => {
    const day = i + 1;
    const date = `${taskCalYear}-${pad(taskCalMonth + 1)}-${pad(day)}`;
    const count = allRows.filter((r) => r.due === date).length;
    return { day, date, count };
  });
  const usedCells = offset + totalDays;
  const calBlanksAfter = Array.from({ length: (7 - (usedCells % 7)) % 7 }, (_, i) => i);

  return (
    <section className={`view${page === 'tasks' ? ' active' : ''}`} id="view-tasks">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <i className="date-dot"></i>收集、安排、完成
          </div>
          <h1>待办任务</h1>
          <p>按日期分组，先处理今天与逾期，再决定接下来做什么。</p>
        </div>
        <button className="btn primary" data-modal="task" onClick={() => openModal('task')}>
          <svg>
            <use href="#i-plus" />
          </svg>
          新建任务
        </button>
      </div>

      <div className="tasks-summary tasks-summary-wide">
        <div className="summary-card">
          <small>今天到期</small>
          <strong id="task-summary-today">{allTaskTodayCount + allTaskOverdueCount}</strong>
        </div>
        <div className="summary-card">
          <small>已逾期</small>
          <strong id="task-summary-overdue" style={{ color: '#d8756c' }}>
            {allTaskOverdueCount}
          </strong>
        </div>
        <div className="summary-card">
          <small>本周完成</small>
          <strong>
            12 <span className="subtle">项</span>
          </strong>
        </div>
        <div className="summary-card">
          <small>任务完成率</small>
          <strong id="task-completion-rate">{completionRate}%</strong>
          <div className="mini-progress">
            <i style={{ width: `${completionRate}%` }}></i>
          </div>
        </div>
      </div>

      <div className="week-planner">
        <div className="week-planner-head">
          <span>本周安排</span>
          <small>点击日期筛选任务</small>
        </div>
        <div className="week-days" id="week-days">
          {weekDays.map((d) => (
            <button
              key={d.date}
              type="button"
              className={`week-day${d.day === 15 ? ' today' : ''}${activeTaskDate === d.date ? ' active' : ''}`}
              data-date={d.date}
              onClick={() => selectWeekDay(d.date)}
            >
              <small>周{d.weekday}</small>
              <strong>{d.day}</strong>
              <span>{d.count ? `${d.count} 项` : '—'}</span>
            </button>
          ))}
        </div>
      </div>

      <article className="card task-calendar-card">
        <div className="card-head">
          <div className="card-title">
            <span className="section-icon">
              <svg>
                <use href="#i-calendar" />
              </svg>
            </span>
            <h3 id="task-cal-title">
              {taskCalYear}年{taskCalMonth + 1}月
            </h3>
            <small>点击有任务的日期筛选</small>
          </div>
          <div className="card-toolbar">
            <button className="btn small" id="task-cal-prev" onClick={prevTaskCalMonth}>
              ‹ 上月
            </button>
            <button className="btn small" id="task-cal-next" onClick={nextTaskCalMonth}>
              下月 ›
            </button>
            <button className="btn ghost small" id="task-cal-clear" onClick={clearTaskDate}>
              清除日期
            </button>
          </div>
        </div>
        <div className="task-calendar" id="task-calendar">
          {WEEKDAY_CHARS.map((d) => (
            <div key={d} className="task-cal-week">
              {d}
            </div>
          ))}
          {calBlanksBefore.map((i) => (
            <div key={`b${i}`} className="task-cal-day muted"></div>
          ))}
          {calDays.map((d) => (
            <button
              key={d.date}
              type="button"
              className={`task-cal-day${d.date === '2026-12-15' ? ' today' : ''}${activeTaskDate === d.date ? ' active' : ''}${d.count ? ' has-task' : ''}`}
              data-date={d.date}
              onClick={() => toggleTaskDate(d.date)}
            >
              <strong>{d.day}</strong>
              <span>{d.count ? `${d.count} 项` : ''}</span>
            </button>
          ))}
          {calBlanksAfter.map((i) => (
            <div key={`a${i}`} className="task-cal-day muted"></div>
          ))}
        </div>
      </article>

      <div className="toolbar">
        <div className="search-inline">
          <svg>
            <use href="#i-search" />
          </svg>
          <input
            id="task-search"
            placeholder="搜索任务名称或标签"
            value={taskSearch}
            onChange={(e) => setTaskSearch(e.target.value)}
          />
        </div>
        {TASK_FILTERS.map(([value, label]) => (
          <button
            key={value}
            className={`filter-chip${activeTaskFilter === value ? ' active' : ''}`}
            data-task-filter={value}
            onClick={() => setActiveTaskFilter(value)}
          >
            {label}
          </button>
        ))}
        <select
          className="toolbar-select"
          id="task-priority-filter"
          value={taskPriorityFilter}
          onChange={(e) => setTaskPriorityFilter(e.target.value)}
        >
          {PRIORITIES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button
          className={`filter-chip${multiMode ? ' active' : ''}`}
          id="task-multi-toggle"
          onClick={toggleMultiMode}
        >
          多选
        </button>
        <button className="icon-btn" id="sort-tasks" aria-label="排序" onClick={toggleSortTasks}>
          <svg>
            <use href="#i-list" />
          </svg>
        </button>
      </div>

      <div className="batch-bar" id="batch-bar" hidden={!multiMode || selectedTaskIds.size === 0}>
        <span id="batch-count">已选 {selectedTaskIds.size} 项</span>
        <button className="btn small" id="batch-complete" onClick={batchComplete}>
          标记完成
        </button>
        <button className="btn small" id="batch-priority" onClick={batchPriority}>
          设为高优先级
        </button>
        <button className="btn small" id="batch-delete" onClick={batchDelete}>
          删除
        </button>
        <button className="btn ghost small" id="batch-clear" onClick={clearTaskSelection}>
          取消
        </button>
      </div>

      <article className="card">
        <div className="card-head">
          <div className="card-title">
            <span className="section-icon">
              <svg>
                <use href="#i-calendar" />
              </svg>
            </span>
            <h3>任务列表</h3>
            <small id="task-count-label">{visibleTaskCount} 项</small>
          </div>
          <button className="btn ghost small" id="expand-tasks" onClick={expandAllTasks}>
            展开全部
          </button>
        </div>
        <div className="task-board" id="all-task-list">
          {visibleTaskGroups.map((group) => (
            <Fragment key={group.key}>
              <div className="task-group-head">
                {group.label} <small>{group.rows.length} 项</small>
              </div>
              {group.rows.map((row) => (
                <TaskRowView key={row.id} row={row} list="all" selectable />
              ))}
            </Fragment>
          ))}
        </div>
        <div className="empty-state" id="task-empty" hidden={visibleTaskCount > 0}>
          没有符合条件的任务，换个筛选试试。
        </div>
      </article>
    </section>
  );
}

import { useState } from 'react';
import { useApp } from '../app/store';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

export function CalendarPage() {
  const { page, navigate } = useApp();
  const [calendarMonth, setCalendarMonth] = useState(11);
  const [calendarYear, setCalendarYear] = useState(2026);

  const first = new Date(calendarYear, calendarMonth, 1);
  const mondayOffset = (first.getDay() + 6) % 7;
  const totalDays = Math.ceil(
    (mondayOffset + new Date(calendarYear, calendarMonth + 1, 0).getDate()) / 7,
  ) * 7;

  const cells = Array.from({ length: totalDays }, (_, n) => {
    const date = new Date(calendarYear, calendarMonth, 1 - mondayOffset + n);
    return {
      key: n,
      day: date.getDate(),
      muted: date.getMonth() !== calendarMonth,
      today:
        date.getFullYear() === 2026 && date.getMonth() === 11 && date.getDate() === 15,
      planDot: date.getDate() === 15 && date.getMonth() === 11,
      renewDot: date.getDate() === 18 && date.getMonth() === 11,
    };
  });

  const prevMonth = () => {
    let nextMonth = calendarMonth - 1;
    let nextYear = calendarYear;
    if (nextMonth < 0) {
      nextMonth = 11;
      nextYear -= 1;
    }
    setCalendarMonth(nextMonth);
    setCalendarYear(nextYear);
  };

  const nextMonth = () => {
    let nextMonthValue = calendarMonth + 1;
    let nextYear = calendarYear;
    if (nextMonthValue > 11) {
      nextMonthValue = 0;
      nextYear += 1;
    }
    setCalendarMonth(nextMonthValue);
    setCalendarYear(nextYear);
  };

  return (
    <section className={`view${page === 'calendar' ? ' active' : ''}`} id="view-calendar">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <i className="date-dot"></i>规划视图 · 演示
          </div>
          <h1>日历预览</h1>
          <p>将任务和续费时间放在同一条时间线上。</p>
        </div>
        <button className="btn" data-page="today" onClick={() => navigate('today')}>
          返回 Today
        </button>
      </div>

      <article className="card" style={{ padding: 18 }}>
        <div className="card-head">
          <div className="card-title">
            <h3>2026年12月</h3>
          </div>
          <div className="card-toolbar">
            <button className="btn small" id="month-prev" onClick={prevMonth}>
              ‹ 上个月
            </button>
            <button className="btn small" id="month-next" onClick={nextMonth}>
              下个月 ›
            </button>
          </div>
        </div>
        <div className="calendar-row" id="calendar-days">
          {WEEKDAYS.map((label) => (
            <div
              key={label}
              className="calendar-day"
              style={{
                minHeight: 'auto',
                border: 0,
                background: 'transparent',
                fontWeight: 700,
              }}
            >
              {label}
            </div>
          ))}
          {cells.map((cell) => (
            <div
              key={cell.key}
              className={`calendar-day${cell.muted ? ' muted' : ''}${cell.today ? ' today' : ''}`}
            >
              {cell.day}
              {cell.planDot ? <span className="event-dot" title="整理项目计划"></span> : null}
              {cell.renewDot ? <span className="event-dot" title="ChatGPT Plus 续费"></span> : null}
            </div>
          ))}
        </div>
      </article>
    </section>
  );
}

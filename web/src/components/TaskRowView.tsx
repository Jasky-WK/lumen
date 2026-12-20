import { useState } from 'react';
import { useApp, subtaskChipText } from '../app/store';
import type { TaskRow } from '../lib/types';

type Props = {
  row: TaskRow;
  list: 'today' | 'all';
  selectable?: boolean;
  hidden?: boolean;
};

export function SubtaskPanel({ row, list, hidden = false }: { row: TaskRow; list: 'today' | 'all'; hidden?: boolean }) {
  const { subtasks, openPanels, panelKeyOf, toggleSubtask, removeSubtask, addSubtask } = useApp();
  const [input, setInput] = useState('');
  const panelKey = panelKeyOf(list, row);
  const open = openPanels.has(panelKey);
  const items = subtasks[row.subtaskKey] ?? [];

  const submit = () => {
    if (addSubtask(row, input)) setInput('');
  };

  return (
    <div className={`subtask-panel${open ? ' open' : ''}`} hidden={hidden}>
      {items.map((s, i) => (
        <div key={s.id} className={`subtask-line${s.done ? ' done' : ''}`}>
          <button
            type="button"
            className="subtask-check"
            data-subtask-toggle={i}
            onClick={(e) => {
              e.stopPropagation();
              toggleSubtask(row, i);
            }}
          >
            {s.done ? '✓' : ''}
          </button>
          <span>{s.title}</span>
          <button
            type="button"
            className="btn ghost"
            data-subtask-remove={i}
            style={{ fontSize: 9, padding: '2px 5px' }}
            onClick={(e) => {
              e.stopPropagation();
              removeSubtask(row, i);
            }}
          >
            删除
          </button>
        </div>
      ))}
      <div className="subtask-add-row">
        <input
          data-subtask-input
          placeholder="添加子任务…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button
          type="button"
          className="btn small"
          data-subtask-add
          onClick={(e) => {
            e.stopPropagation();
            submit();
          }}
        >
          添加
        </button>
      </div>
    </div>
  );
}

export function TaskRowView({ row, list, selectable = false, hidden = false }: Props) {
  const { subtasks, toggleTaskDone, multiMode, selectedTaskIds, toggleTaskSelection, panelKeyOf, togglePanel } = useApp();
  const key = row.subtaskKey;
  const chipText = subtaskChipText(subtasks[key] ?? []);
  const selected = selectable && selectedTaskIds.has(row.id);
  const panelKey = panelKeyOf(list, row);

  const onRowClick = () => {
    if (selectable && multiMode) toggleTaskSelection(row.id);
  };

  return (
    <>
      <div
        className={`task-row${row.done ? ' done' : ''}${selected ? ' selected' : ''}${row.priority === 'high' && list === 'all' && !hidden ? ' priority-high' : ''}`}
        data-task-id={row.id}
        data-subtask-key={row.subtaskKey}
        data-due={row.due}
        data-priority={row.priority}
        data-list={row.list}
        style={hidden ? { display: 'none' } : undefined}
        onClick={onRowClick}
      >
        <button
          className="check"
          aria-label="完成任务"
          onClick={(e) => {
            e.stopPropagation();
            toggleTaskDone(list, row.id);
          }}
        >
          <svg>
            <use href="#i-check" />
          </svg>
        </button>
        <div>
          <div className="task-name">{row.title}</div>
          <div className="task-meta">
            {row.tags.map((tag, i) => (
              <span key={`${tag.label}-${i}`} className={tag.color ? `tag ${tag.color}` : 'tag'}>
                {tag.label}
              </span>
            ))}
            {row.extra !== undefined && <span className={row.extraClass}>{row.extra}</span>}
            <button
              type="button"
              className="subtask-chip"
              onClick={(e) => {
                e.stopPropagation();
                togglePanel(panelKey);
              }}
            >
              {chipText}
            </button>
          </div>
        </div>
        <span className={`task-time${row.timeClass ? ` ${row.timeClass}` : ''}`}>{row.time}</span>
      </div>
      <SubtaskPanel row={row} list={list} hidden={hidden} />
    </>
  );
}

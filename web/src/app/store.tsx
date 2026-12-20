import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AGENT_DEFAULTS,
  ASSET_DEFAULTS,
  DEFAULT_AGENT_SETTINGS,
  EXT_DEFAULT,
  INITIAL_ALL_TASKS,
  INITIAL_NAV_GROUPS,
  INITIAL_NOTIFICATIONS,
  INITIAL_SUBSCRIPTIONS,
  INITIAL_TODAY_TASKS,
  INTERNAL_FILES,
  NAS_BASE,
  NAV_AGENT_FILES,
  NAV_AGENT_TEMPLATES,
  PAGES,
  TASK_GROUPS,
  TODAY_ISO,
  mockAgentValue,
} from '../lib/data';
import { readStorage, STORAGE_KEYS, validHttpUrl, writeStorage } from '../lib/storage';
import type {
  AgentLogEntry,
  AgentResult,
  AgentSettings,
  AgentTemplate,
  Asset,
  ModalType,
  NavAgentState,
  NavGroup,
  NavItem,
  NotificationItem,
  Page,
  Priority,
  Subscription,
  Subtask,
  Tag,
  TaskRow,
  ToastState,
} from '../lib/types';

export type ExternalUrls = { nav: string; files: string };
export type CardModalState = { gid: string; cid: string | null };
export type GroupModalState = { gid: string | null };
export type AgentTemplateModalState = { editingId: string | null };
export type ModalState = { type: ModalType; editId: string | null };
export type GlobalResult =
  | { type: 'task'; name: string; id: string }
  | { type: 'sub'; name: string; id: string };

function nextPageFromHash(): Page {
  const raw = window.location.hash.replace(/^#\/?/, '');
  return (PAGES as string[]).includes(raw) ? (raw as Page) : 'today';
}

function initialDarkTheme(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('theme') === 'dark';
  } catch {
    return false;
  }
}

function initialExternal(): ExternalUrls {
  const ext: ExternalUrls = { ...EXT_DEFAULT };
  const saved = readStorage(STORAGE_KEYS.external);
  if (saved && typeof saved === 'object') {
    const record = saved as Record<string, unknown>;
    if (validHttpUrl(record.nav)) ext.nav = record.nav.trim();
    if (validHttpUrl(record.files)) ext.files = record.files.trim();
  }
  return ext;
}

function initialAgentSettings(): AgentSettings {
  const saved = readStorage(STORAGE_KEYS.agentSettings);
  if (saved && typeof saved === 'object') {
    const record = saved as Record<string, unknown>;
    const level = record.level;
    return {
      enabled: record.enabled !== false,
      level: level === 'strict' || level === 'auto' || level === 'balanced' ? level : 'balanced',
    };
  }
  return { ...DEFAULT_AGENT_SETTINGS };
}

function initialTemplates(): AgentTemplate[] {
  const saved = readStorage(STORAGE_KEYS.agentTemplates);
  if (Array.isArray(saved) && saved.length > 0) return saved as AgentTemplate[];
  return AGENT_DEFAULTS.map((tpl) => ({ ...tpl }));
}

function initialAssets(): Asset[] {
  const saved = readStorage(STORAGE_KEYS.assets);
  if (Array.isArray(saved)) return saved as Asset[];
  return ASSET_DEFAULTS.map((asset) => ({ ...asset }));
}

export function taskGroupOf(row: TaskRow): string {
  if (row.done) return 'done';
  const due = row.due || '';
  if (!due) return 'none';
  if (due < TODAY_ISO) return 'overdue';
  if (due === TODAY_ISO) return 'today';
  if (due === '2026-12-16') return 'tomorrow';
  if (due <= '2026-12-21') return 'week';
  return 'later';
}

export function subtaskChipText(list: Subtask[]): string {
  return list.length ? `${list.filter((s) => s.done).length}/${list.length} 子任务` : '+ 子任务';
}

function taskMetaSearchText(row: TaskRow, subtasks: Record<string, Subtask[]>): string {
  const list = subtasks[row.subtaskKey] ?? [];
  return `${row.title} ${row.tags.map((t) => t.label).join('')}${row.extra ?? ''}${subtaskChipText(list)}`.toLowerCase();
}

export function agentTriggerLabel(trigger: string): string {
  switch (trigger) {
    case 'schedule':
      return '定时';
    case 'event':
      return '事件';
    case 'all':
      return '全部';
    default:
      return '手动';
  }
}

function useAppStore() {
  const stampRef = useRef<number>(Date.now());
  const stamp = useCallback((): number => {
    const now = Date.now();
    stampRef.current = now > stampRef.current ? now : stampRef.current + 1;
    return stampRef.current;
  }, []);

  /* ── UI / 导航 / 提示 ─────────────────────────────────────────────── */

  const [page, setPage] = useState<Page>(() => nextPageFromHash());
  const [dark, setDark] = useState<boolean>(() => initialDarkTheme());
  const [collapsed, setCollapsed] = useState(false);
  const [external, setExternal] = useState<ExternalUrls>(() => initialExternal());
  const [frameSrc, setFrameSrc] = useState<{ nav: string | null; files: string | null }>(() => {
    const initialPage = nextPageFromHash();
    const ext = initialExternal();
    return {
      nav: initialPage === 'nav' ? ext.nav : null,
      files: initialPage === 'files' ? ext.files : null,
    };
  });

  const [toast, setToast] = useState<ToastState>({ message: '已完成', undo: null, show: false });
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, undo: (() => void) | null = null) => {
    setToast({ message, undo, show: true });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(
      () => {
        setToast((prev) => ({ ...prev, show: false }));
        toastTimerRef.current = null;
      },
      undo ? 8000 : 2600,
    );
  }, []);

  const undoToast = useCallback(() => {
    const action = toast.undo;
    if (!action) return;
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast((prev) => ({ ...prev, show: false }));
    action();
  }, [toast.undo]);

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    document.body.classList.toggle('dark', dark);
  }, [dark]);
  useEffect(() => {
    document.body.classList.toggle('sidebar-collapsed', collapsed);
  }, [collapsed]);
  useEffect(() => {
    document.body.classList.toggle('frame-view', page === 'nav' || page === 'files');
  }, [page]);
  useEffect(
    () => () => {
      document.body.classList.remove('dark', 'sidebar-collapsed', 'frame-view', 'managing-nav');
    },
    [],
  );

  useEffect(() => {
    const onHash = () => {
      const next = nextPageFromHash();
      setPage(next);
      if (next === 'nav' || next === 'files') {
        setFrameSrc((prev) => ({ ...prev, [next]: external[next] }));
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [external]);

  const navigate = useCallback(
    (next: Page) => {
      setPage(next);
      if (next === 'nav' || next === 'files') {
        setFrameSrc((prev) => ({ ...prev, [next]: external[next] }));
      }
      const hash = `#/${next}`;
      if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [external],
  );

  const toggleTheme = useCallback(() => {
    const next = !dark;
    setDark(next);
    showToast(next ? '已切换深色模式' : '已切换浅色模式');
  }, [dark, showToast]);

  const toggleCollapse = useCallback(() => setCollapsed((prev) => !prev), []);

  const validateExternal = useCallback((nav: string, files: string) => {
    const errors: { nav?: string; files?: string } = {};
    const message = '地址无效：需为完整的 http:// 或 https:// 地址（如 http://localhost:3002）';
    if (!validHttpUrl(nav)) errors.nav = message;
    if (!validHttpUrl(files)) errors.files = message;
    return errors;
  }, []);

  const commitExternal = useCallback(
    (nav: string, files: string) => {
      setExternal({ nav, files });
      writeStorage(STORAGE_KEYS.external, { nav, files });
      setFrameSrc({
        nav: page === 'nav' ? nav : null,
        files: page === 'files' ? files : null,
      });
      showToast('地址配置已保存');
    },
    [page, showToast],
  );

  /* ── 弹窗 / 遮罩状态声明 ──────────────────────────────────────────── */

  const [modal, setModal] = useState<ModalState | null>(null);
  const [cardModal, setCardModal] = useState<CardModalState | null>(null);
  const [groupModal, setGroupModal] = useState<GroupModalState | null>(null);
  const [agentTemplateModal, setAgentTemplateModal] = useState<AgentTemplateModalState | null>(null);
  const [agentConfirmId, setAgentConfirmId] = useState<string | null>(null);
  const [navAgentOpen, setNavAgentOpen] = useState(false);
  const [navAgent, setNavAgent] = useState<NavAgentState>({ step: 0, files: ['f1', 'f2', 'f3'], tpl: 'archive', result: null });
  const [lumoOpen, setLumoOpen] = useState(false);

  const openModal = useCallback((type: ModalType, editId: string | null = null) => setModal({ type, editId }), []);
  const closeModal = useCallback(() => setModal(null), []);

  const closeOverlays = useCallback(() => {
    setCardModal(null);
    setGroupModal(null);
    setAgentTemplateModal(null);
    setAgentConfirmId(null);
    setNavAgentOpen(false);
    setLumoOpen(false);
  }, []);

  const closeAgentConfirm = useCallback(() => setAgentConfirmId(null), []);

  /* ── 待办任务 ─────────────────────────────────────────────────────── */

  const [todayRows, setTodayRows] = useState<TaskRow[]>(() =>
    INITIAL_TODAY_TASKS.map((r) => ({ ...r, tags: r.tags.map((t) => ({ ...t })) })),
  );
  const [allRows, setAllRows] = useState<TaskRow[]>(() =>
    INITIAL_ALL_TASKS.map((r) => ({ ...r, tags: r.tags.map((t) => ({ ...t })) })),
  );
  const [subtasks, setSubtasks] = useState<Record<string, Subtask[]>>(() => ({
    project: [
      { id: 'p1', title: '列出本周关键目标', done: true },
      { id: 'p2', title: '确认负责人和截止时间', done: false },
      { id: 'p3', title: '同步到任务列表', done: false },
    ],
    nas: [
      { id: 'n1', title: '检查磁盘健康状态', done: true },
      { id: 'n2', title: '确认备份任务日志', done: false },
    ],
  }));
  const [openPanels, setOpenPanels] = useState<Set<string>>(() => new Set());

  const [activeTaskFilter, setActiveTaskFilterState] = useState('today');
  const [activeTaskDate, setActiveTaskDate] = useState<string | null>(null);
  const [taskSortMode, setTaskSortMode] = useState<'date' | 'priority'>('date');
  const [multiMode, setMultiMode] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(() => new Set());
  const [taskCalMonth, setTaskCalMonth] = useState(11);
  const [taskCalYear, setTaskCalYear] = useState(2026);
  const [taskSearch, setTaskSearchState] = useState('');
  const [taskPriorityFilter, setTaskPriorityFilterState] = useState('all');

  useEffect(() => {
    setOpenPanels((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      for (const key of prev) if (key.startsWith('today:')) next.add(key);
      return next.size === prev.size ? prev : next;
    });
  }, [todayRows, allRows, activeTaskFilter, activeTaskDate, taskPriorityFilter, taskSearch, taskSortMode]);

  const panelKeyOf = useCallback((list: 'today' | 'all', row: TaskRow) => `${list}:${row.id}`, []);

  const togglePanel = useCallback((key: string) => {
    setOpenPanels((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleTaskDone = useCallback(
    (list: 'today' | 'all', rowId: string) => {
      const rows = list === 'today' ? todayRows : allRows;
      const row = rows.find((r) => r.id === rowId);
      if (!row) return;
      const setRows = list === 'today' ? setTodayRows : setAllRows;
      const wasDone = row.done;
      setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, done: !r.done } : r)));
      if (!wasDone) {
        showToast('任务已完成', () => {
          setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, done: false } : r)));
          showToast('已撤销完成');
        });
      } else {
        showToast('已恢复为待办');
      }
    },
    [todayRows, allRows, showToast],
  );

  const toggleSubtask = useCallback(
    (row: TaskRow, index: number) => {
      const key = row.subtaskKey;
      const item = (subtasks[key] ?? [])[index];
      if (!item) return;
      const nextDone = !item.done;
      setSubtasks((prev) => ({
        ...prev,
        [key]: (prev[key] ?? []).map((s, i) => (i === index ? { ...s, done: nextDone } : s)),
      }));
      showToast(nextDone ? '子任务已完成' : '子任务已恢复');
    },
    [subtasks, showToast],
  );

  const removeSubtask = useCallback(
    (row: TaskRow, index: number) => {
      const key = row.subtaskKey;
      const item = (subtasks[key] ?? [])[index];
      if (!item) return;
      setSubtasks((prev) => ({ ...prev, [key]: (prev[key] ?? []).filter((_, i) => i !== index) }));
      showToast('子任务已删除', () => {
        setSubtasks((prev) => {
          const current = [...(prev[key] ?? [])];
          current.splice(Math.min(index, current.length), 0, item);
          return { ...prev, [key]: current };
        });
      });
    },
    [subtasks, showToast],
  );

  const addSubtask = useCallback(
    (row: TaskRow, title: string) => {
      const text = title.trim();
      if (!text) return false;
      const key = row.subtaskKey;
      setSubtasks((prev) => ({
        ...prev,
        [key]: [...(prev[key] ?? []), { id: `s${stamp()}`, title: text, done: false }],
      }));
      showToast('子任务已添加');
      return true;
    },
    [showToast, stamp],
  );

  const buildTaskPair = useCallback(
    (title: string, opts: { due: string; priority: Priority; list: string; tags: Tag[]; extra: string; time: string; subtaskKey: string; todayId: string; allId: string }) => {
      const todayRow: TaskRow = {
        id: opts.todayId,
        subtaskKey: opts.subtaskKey,
        title,
        done: false,
        due: opts.due,
        priority: opts.priority,
        list: opts.list,
        tags: opts.tags.map((t) => ({ ...t })),
        extra: opts.extra,
        time: opts.time,
        timeClass: '',
      };
      const allRow: TaskRow = { ...todayRow, id: opts.allId, tags: opts.tags.map((t) => ({ ...t })) };
      return { todayRow, allRow };
    },
    [],
  );

  const addQuickTask = useCallback(
    (title: string): boolean => {
      const text = title.trim();
      if (!text) return false;
      const key = `task-${stamp()}`;
      setSubtasks((prev) => ({ ...prev, [key]: [] }));
      const { todayRow, allRow } = buildTaskPair(text, {
        due: TODAY_ISO,
        priority: 'medium',
        list: '收件箱',
        tags: [{ label: '收件箱', color: 'blue' }],
        extra: '今天',
        time: '待安排',
        subtaskKey: key,
        todayId: key,
        allId: `${key}-all`,
      });
      setTodayRows((prev) => [todayRow, ...prev]);
      setAllRows((prev) => [allRow, ...prev]);
      return true;
    },
    [buildTaskPair, stamp],
  );

  const addTaskFromModal = useCallback(
    (name: string, date: string, list: string, subtaskTitles: string[]) => {
      const key = `task-${stamp()}`;
      setSubtasks((prev) => ({
        ...prev,
        [key]: subtaskTitles.map((t, i) => ({ id: `${key}-${i}`, title: t, done: false })),
      }));
      const timeText = date.slice(5).replace('-', '/');
      const { todayRow, allRow } = buildTaskPair(name, {
        due: date,
        priority: 'medium',
        list,
        tags: [{ label: list, color: 'blue' }],
        extra: '今天',
        time: timeText,
        subtaskKey: key,
        todayId: key,
        allId: `${key}-all`,
      });
      setTodayRows((prev) => [todayRow, ...prev]);
      setAllRows((prev) => [allRow, ...prev]);
      showToast('任务已添加');
    },
    [buildTaskPair, showToast, stamp],
  );

  const setActiveTaskFilter = useCallback((filter: string) => {
    setActiveTaskFilterState(filter);
    setActiveTaskDate(null);
  }, []);

  const setTaskSearch = useCallback((term: string) => {
    setTaskSearchState(term);
    setActiveTaskDate(null);
  }, []);

  const setTaskPriorityFilter = useCallback((value: string) => setTaskPriorityFilterState(value), []);

  const toggleSortTasks = useCallback(() => {
    const next = taskSortMode === 'date' ? 'priority' : 'date';
    setTaskSortMode(next);
    showToast(next === 'priority' ? '已按优先级排序' : '已按日期排序');
  }, [taskSortMode, showToast]);

  const toggleMultiMode = useCallback(() => {
    const next = !multiMode;
    setMultiMode(next);
    if (!next) setSelectedTaskIds(new Set());
  }, [multiMode]);

  const clearTaskSelection = useCallback(() => setSelectedTaskIds(new Set()), []);

  const toggleTaskSelection = useCallback((rowId: string) => {
    setSelectedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }, []);

  const batchComplete = useCallback(() => {
    const changed = allRows
      .filter((r) => selectedTaskIds.has(r.id) && !r.done)
      .map((r) => ({ id: r.id, time: r.time }));
    const changedIds = new Set(changed.map((c) => c.id));
    if (changed.length > 0) {
      setAllRows((prev) => prev.map((r) => (changedIds.has(r.id) ? { ...r, done: true, time: '已完成' } : r)));
    }
    clearTaskSelection();
    showToast(`已完成 ${changed.length} 项`, () => {
      const timeById = new Map(changed.map((c) => [c.id, c.time]));
      setAllRows((prev) => prev.map((r) => (changedIds.has(r.id) ? { ...r, done: false, time: timeById.get(r.id) ?? '待安排' } : r)));
    });
  }, [allRows, selectedTaskIds, clearTaskSelection, showToast]);

  const batchPriority = useCallback(() => {
    const selected = allRows.filter((r) => selectedTaskIds.has(r.id));
    const changed = selected.map((r) => ({ id: r.id, old: r.priority, hadHighTag: r.tags.some((t) => t.color === 'red' && t.label === '高') }));
    const changedIds = new Set(changed.map((c) => c.id));
    if (changed.length > 0) {
      setAllRows((prev) =>
        prev.map((r) => {
          if (!changedIds.has(r.id)) return r;
          const hasHighTag = r.tags.some((t) => t.color === 'red' && t.label === '高');
          return { ...r, priority: 'high', tags: hasHighTag ? r.tags : [{ label: '高', color: 'red' as const }, ...r.tags] };
        }),
      );
    }
    clearTaskSelection();
    showToast(`已将 ${changed.length} 项设为高优先级`, () => {
      const infoById = new Map(changed.map((c) => [c.id, c]));
      setAllRows((prev) =>
        prev.map((r) => {
          const info = infoById.get(r.id);
          if (!info) return r;
          return {
            ...r,
            priority: info.old,
            tags: !info.hadHighTag && info.old !== 'high' ? r.tags.filter((t) => !(t.color === 'red' && t.label === '高')) : r.tags,
          };
        }),
      );
    });
  }, [allRows, selectedTaskIds, clearTaskSelection, showToast]);

  const batchDelete = useCallback(() => {
    const selectedSet = new Set(selectedTaskIds);
    const removed = allRows.filter((r) => selectedSet.has(r.id));
    const snapshot = allRows;
    if (removed.length > 0) setAllRows((prev) => prev.filter((r) => !selectedSet.has(r.id)));
    clearTaskSelection();
    showToast(`已删除 ${removed.length} 项`, () => setAllRows(snapshot));
  }, [allRows, selectedTaskIds, clearTaskSelection, showToast]);

  const expandAllTasks = useCallback(() => {
    setActiveTaskFilterState('all');
    setActiveTaskDate(null);
    setTaskSearchState('');
    setTaskPriorityFilterState('all');
    showToast('已展示全部任务');
  }, [showToast]);

  const selectWeekDay = useCallback((date: string) => {
    setActiveTaskDate((prev) => (prev === date ? null : date));
    setActiveTaskFilterState('all');
  }, []);

  const toggleTaskDate = useCallback((date: string) => {
    setActiveTaskDate((prev) => (prev === date ? null : date));
    setActiveTaskFilterState('all');
  }, []);

  const clearTaskDate = useCallback(() => {
    setActiveTaskDate(null);
    showToast('已清除日期筛选');
  }, [showToast]);

  const prevTaskCalMonth = useCallback(() => {
    if (taskCalMonth - 1 < 0) {
      setTaskCalMonth(11);
      setTaskCalYear((y) => y - 1);
    } else setTaskCalMonth(taskCalMonth - 1);
  }, [taskCalMonth]);

  const nextTaskCalMonth = useCallback(() => {
    if (taskCalMonth + 1 > 11) {
      setTaskCalMonth(0);
      setTaskCalYear((y) => y + 1);
    } else setTaskCalMonth(taskCalMonth + 1);
  }, [taskCalMonth]);

  const todayPendingCount = todayRows.filter((r) => !r.done).length;
  const todayDoneCount = todayRows.filter((r) => r.done).length;
  const todayTotalCount = todayPendingCount + todayDoneCount;
  const progressPercent = todayTotalCount ? Math.round((todayDoneCount / todayTotalCount) * 100) : 0;

  const taskMatches = useCallback(
    (row: TaskRow) => {
      const group = taskGroupOf(row);
      let byFilter = activeTaskFilter === 'all' || group === activeTaskFilter;
      if (activeTaskFilter === 'today' && (group === 'today' || group === 'overdue')) byFilter = true;
      if (activeTaskFilter === 'upcoming' && (group === 'tomorrow' || group === 'week')) byFilter = true;
      const byDate = !activeTaskDate || row.due === activeTaskDate;
      const byPriority = taskPriorityFilter === 'all' || row.priority === taskPriorityFilter;
      const term = taskSearch.trim().toLowerCase();
      return byFilter && byDate && byPriority && taskMetaSearchText(row, subtasks).includes(term);
    },
    [activeTaskFilter, activeTaskDate, taskPriorityFilter, taskSearch, subtasks],
  );

  const sortedAllRows = useMemo(() => {
    const rank: Record<string, number> = { high: 0, medium: 1, low: 2 };
    return [...allRows].sort((a, b) => {
      if (taskSortMode === 'priority') {
        const pr = (rank[a.priority] ?? 3) - (rank[b.priority] ?? 3);
        if (pr !== 0) return pr;
      }
      return (a.due || '9999').localeCompare(b.due || '9999');
    });
  }, [allRows, taskSortMode]);

  const visibleTaskGroups = useMemo(
    () =>
      TASK_GROUPS.map(([key, label]) => ({
        key,
        label,
        rows: sortedAllRows.filter((r) => taskGroupOf(r) === key && taskMatches(r)),
      })).filter((g) => g.rows.length > 0),
    [sortedAllRows, taskMatches],
  );

  const visibleTaskCount = visibleTaskGroups.reduce((sum, g) => sum + g.rows.length, 0);
  const allTaskOverdueCount = allRows.filter((r) => taskGroupOf(r) === 'overdue').length;
  const allTaskTodayCount = allRows.filter((r) => taskGroupOf(r) === 'today').length;
  const allTaskDoneCount = allRows.filter((r) => r.done).length;
  const completionRate = allRows.length ? Math.round((allTaskDoneCount / allRows.length) * 100) : 0;

  /* ── 订阅与会员 ───────────────────────────────────────────────────── */

  const [subscriptions, setSubscriptions] = useState<Subscription[]>(() => INITIAL_SUBSCRIPTIONS.map((s) => ({ ...s })));
  const [subFilter, setSubFilterState] = useState('all');
  const [subSort, setSubSortState] = useState<'date' | 'cost'>('date');
  const [subSearch, setSubSearchState] = useState('');

  const visibleSubs = useMemo(() => {
    const term = subSearch.trim().toLowerCase();
    return subscriptions.filter((s) => {
      const byFilter = subFilter === 'all' || s.status === subFilter || (subFilter === 'soon' && s.days > 0 && s.days <= 7);
      const text = `${s.name} ${s.category ?? ''}`.toLowerCase();
      return byFilter && text.includes(term);
    });
  }, [subscriptions, subFilter, subSearch]);

  const orderedSubscriptions = useMemo(() => {
    const visibleIds = new Set(visibleSubs.map((s) => s.id));
    const hidden = subscriptions.filter((s) => !visibleIds.has(s.id));
    const sortedVisible = [...visibleSubs].sort((a, b) => (subSort === 'cost' ? b.monthly - a.monthly : a.days - b.days));
    return [...sortedVisible, ...hidden];
  }, [subscriptions, visibleSubs, subSort]);

  const billableSubs = useMemo(() => subscriptions.filter((s) => s.status !== 'paused'), [subscriptions]);
  const subMonthly = billableSubs.reduce((sum, s) => sum + Number(s.monthly || 0), 0);
  const subNext30 = billableSubs.filter((s) => s.days > 0 && s.days <= 30).reduce((sum, s) => sum + Number(s.monthly || 0), 0);

  const categoryBreakdown = useMemo(() => {
    const map: Record<string, number> = {};
    billableSubs.forEach((s) => {
      const key = s.category || '其他';
      map[key] = (map[key] ?? 0) + Number(s.monthly || 0);
    });
    const total = Object.values(map).reduce((a, b) => a + b, 0);
    const rows = Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name, value]) => ({ name, value, percent: total ? Math.round((value / total) * 100) : 0 }));
    return { total, rows };
  }, [billableSubs]);

  const renewalTimeline = useMemo(() => {
    const rows = billableSubs.filter((s) => s.days > 0 && s.days <= 30).sort((a, b) => a.days - b.days);
    const total = rows.reduce((sum, s) => sum + Number(s.monthly || 0), 0);
    return {
      total,
      rows: rows.map((s) => ({
        id: s.id,
        date: (s.renew || '').replace('月', '/').replace('日', ''),
        name: s.name,
        days: s.days,
        category: s.category,
        monthly: s.monthly,
      })),
    };
  }, [billableSubs]);

  const simulator = useMemo(() => {
    const selected = subscriptions.filter((s) => s.simulate);
    return { count: selected.length, monthly: selected.reduce((sum, s) => sum + Number(s.monthly || 0), 0) };
  }, [subscriptions]);

  const setSubFilter = useCallback((filter: string) => setSubFilterState(filter), []);
  const setSubSearch = useCallback((term: string) => setSubSearchState(term), []);

  const toggleSubSort = useCallback(() => {
    const next = subSort === 'date' ? 'cost' : 'date';
    setSubSortState(next);
    showToast(next === 'cost' ? '已按月均成本排序' : '已按续费日期排序');
  }, [subSort, showToast]);

  const toggleSimulate = useCallback((id: string, checked: boolean) => {
    setSubscriptions((prev) => prev.map((s) => (s.id === id ? { ...s, simulate: checked } : s)));
  }, []);

  const resetSimulator = useCallback(() => {
    setSubscriptions((prev) => prev.map((s) => ({ ...s, simulate: false })));
    showToast('已重置省钱模拟');
  }, [showToast]);

  const renewSubscription = useCallback(
    (id: string) => {
      const card = subscriptions.find((s) => s.id === id);
      if (!card || card.buttonDisabled) return;
      const oldFooter = card.footerText;
      setSubscriptions((prev) =>
        prev.map((s) => (s.id === id ? { ...s, footerText: '下次续费 · 1月15日', buttonText: '已续费 ✓', buttonDisabled: true } : s)),
      );
      showToast('续费日期已顺延', () => {
        setSubscriptions((prev) =>
          prev.map((s) => (s.id === id ? { ...s, footerText: oldFooter, buttonText: '已续费', buttonDisabled: false } : s)),
        );
        showToast('已撤销续费');
      });
    },
    [subscriptions, showToast],
  );

  const addSubscriptionFromModal = useCallback(
    (name: string, price: string, cycle: string, date: string) => {
      const amount = Number(price || 0);
      const monthly = cycle === '每年' ? amount / 12 : cycle === '每季度' ? amount / 3 : amount;
      const days = date ? Math.max(0, Math.ceil((new Date(`${date}T00:00:00`).getTime() - new Date('2026-12-15T00:00:00').getTime()) / 86400000)) : 0;
      const renew = date ? `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日` : '待设置';
      const card: Subscription = {
        id: `sub-${stamp()}`,
        name,
        logo: '✦',
        logoClass: 'cloud',
        serviceLine: '个人服务 · 手动续费',
        status: 'active',
        statusLabel: '活跃',
        category: '其他',
        monthly: Number(monthly.toFixed(2)),
        days,
        renew,
        priceMain: `¥${Number(price).toFixed(2)}`,
        priceRest: `/ ${cycle.replace('每', '')}`,
        detail: `按月摊销 ¥${monthly.toFixed(2)} · 手动录入`,
        metaText: `下次续费 · ${renew}`,
        countdownText: days ? `${days} 天后` : '待安排',
        footerText: '提醒提前 3 天',
        buttonText: '已续费',
        buttonDisabled: false,
        simulate: false,
      };
      setSubscriptions((prev) => [card, ...prev]);
      showToast('订阅已添加');
    },
    [showToast, stamp],
  );

  /* ── 通知中心 ─────────────────────────────────────────────────────── */

  const [notifications, setNotifications] = useState<NotificationItem[]>(() => INITIAL_NOTIFICATIONS.map((n) => ({ ...n })));
  const [notificationCursor, setNotificationCursor] = useState(0);

  const pendingNotifications = notifications.filter((n) => !n.done);
  const cursorItem = notifications[notificationCursor];
  const currentNotification = (cursorItem && !cursorItem.done ? cursorItem : null) ?? pendingNotifications[0] ?? null;

  const processNotification = useCallback(() => {
    const current = currentNotification;
    if (!current) return;
    const currentIndex = notifications.findIndex((n) => n.id === current.id);
    const nextNotifications = notifications.map((n) => (n.id === current.id ? { ...n, done: true } : n));
    const nextAfter = nextNotifications.findIndex((n, i) => !n.done && i > currentIndex);
    const firstPending = nextNotifications.findIndex((n) => !n.done);
    setNotifications(nextNotifications);
    setNotificationCursor(nextAfter >= 0 ? nextAfter : Math.max(0, firstPending));
    showToast(`已处理：${current.title}`);
  }, [currentNotification, notifications, showToast]);

  const deferNotification = useCallback(() => {
    const current = currentNotification;
    if (!current) return;
    const index = notifications.findIndex((n) => n.id === current.id);
    if (index < 0) return;
    const next = [...notifications];
    const [item] = next.splice(index, 1);
    if (item) next.push(item);
    setNotifications(next);
    setNotificationCursor(0);
    showToast('已移到稍后处理');
  }, [currentNotification, notifications, showToast]);

  const selectNotification = useCallback(
    (id: string) => {
      const item = notifications.find((n) => n.id === id);
      if (!item || item.done) return;
      setNotificationCursor(notifications.findIndex((n) => n.id === id));
    },
    [notifications],
  );

  const agentProcessNotifications = useCallback((): AgentResult => {
    const processed: string[] = [];
    const next = notifications.map((n) => {
      if (!n.done) {
        processed.push(n.title);
        return { ...n, done: true };
      }
      return n;
    });
    setNotifications(next);
    setNotificationCursor(0);
    if (processed.length === 0) return { ok: true, message: '通知已全部处理', undo: null };
    return {
      ok: true,
      message: `已处理 ${processed.length} 条通知`,
      undo: () => {
        const names = new Set(processed);
        setNotifications((prev) => prev.map((n) => (names.has(n.title) ? { ...n, done: false } : n)));
        setNotificationCursor(0);
      },
    };
  }, [notifications]);

  /* ── 资产与凭证 ───────────────────────────────────────────────────── */

  const [assets, setAssets] = useState<Asset[]>(() => initialAssets());
  const [revealedAssets, setRevealedAssets] = useState<Set<string>>(() => new Set());

  const assetStats = useMemo(() => {
    const total = assets.reduce((sum, a) => sum + Number(a.value || 0), 0);
    const expiring = assets.filter((a) => a.expiry && a.expiry >= '2026-12-15' && a.expiry <= '2026-12-22').length;
    return {
      count: assets.length,
      total,
      secretCount: assets.filter((a) => a.password).length,
      expiring,
    };
  }, [assets]);

  const toggleAssetReveal = useCallback((id: string) => {
    setRevealedAssets((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const deleteAsset = useCallback(
    (id: string) => {
      const snapshot = assets;
      const next = assets.filter((a) => a.id !== id);
      if (next.length === assets.length) return;
      setAssets(next);
      writeStorage(STORAGE_KEYS.assets, next);
      showToast('资产已删除', () => {
        setAssets(snapshot);
        writeStorage(STORAGE_KEYS.assets, snapshot);
      });
    },
    [assets, showToast],
  );

  const saveAsset = useCallback(
    (payload: Omit<Asset, 'id'>, editId: string | null) => {
      const data: Asset = { ...payload, id: editId ?? `as${stamp()}` };
      const index = assets.findIndex((a) => a.id === data.id);
      const next = [...assets];
      if (index >= 0) next[index] = data;
      else next.push(data);
      setAssets(next);
      writeStorage(STORAGE_KEYS.assets, next);
      showToast(index >= 0 ? '资产已更新' : '资产已添加');
    },
    [assets, showToast, stamp],
  );

  const copyText = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.append(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        } catch {
          // 忽略复制失败
        }
      }
      showToast('已复制到剪贴板');
    },
    [showToast],
  );

  const copyAssetValue = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // 忽略复制失败
      }
      showToast(`${label}已复制`);
    },
    [showToast],
  );

  const copyAllAssets = useCallback(async () => {
    const text = assets
      .map((a) =>
        [
          `名称：${a.name}`,
          `类型：${a.type || '其他'}`,
          `账号：${a.account || '—'}`,
          `密码 / 激活码：${a.password || '—'}`,
          `面值：¥${Number(a.value || 0).toFixed(2)}`,
          `到期日：${a.expiry || '长期有效'}`,
          `分类：${a.category || '其他'}`,
          `备注：${a.note || '—'}`,
        ].join('\n'),
      )
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // 忽略复制失败
    }
    showToast('资产清单已复制');
  }, [assets, showToast]);

  /* ── 全局搜索 ─────────────────────────────────────────────────────── */

  const [globalTerm, setGlobalTerm] = useState('');
  const [globalOpen, setGlobalOpen] = useState(false);

  const globalResults = useMemo<GlobalResult[]>(() => {
    const term = globalTerm.trim().toLowerCase();
    if (!term) return [];
    const tasks = allRows
      .filter((r) => taskMetaSearchText(r, subtasks).includes(term))
      .slice(0, 5)
      .map((r) => ({ type: 'task' as const, name: r.title, id: r.id }));
    const subs = subscriptions
      .filter((s) => `${s.name} ${s.category ?? ''}`.toLowerCase().includes(term))
      .slice(0, 5)
      .map((s) => ({ type: 'sub' as const, name: s.name, id: s.id }));
    return [...tasks, ...subs];
  }, [globalTerm, allRows, subtasks, subscriptions]);

  const onGlobalSearchChange = useCallback((value: string) => {
    setGlobalTerm(value);
    setGlobalOpen(value.trim().length > 0);
  }, []);

  const onGlobalSearchFocus = useCallback(() => {
    if (globalTerm.trim()) setGlobalOpen(true);
  }, [globalTerm]);

  const applyGlobalResult = useCallback(
    (index: number) => {
      const result = globalResults[index];
      if (!result) return;
      if (result.type === 'task') {
        navigate('tasks');
        setActiveTaskFilterState('all');
        setActiveTaskDate(null);
        setTaskSearchState(result.name);
        setTaskPriorityFilterState('all');
      } else {
        navigate('subscriptions');
        setSubFilterState('all');
        setSubSearchState(result.name);
      }
      setGlobalOpen(false);
    },
    [globalResults, navigate],
  );

  const onGlobalSearchKeyDown = useCallback(
    (key: string) => {
      if (key === 'Enter') {
        if (globalResults.length > 0) applyGlobalResult(0);
        else showToast('没有匹配的待办或订阅');
      } else if (key === 'Escape') {
        setGlobalOpen(false);
      }
    },
    [globalResults, applyGlobalResult, showToast],
  );

  /* ── 导航页状态（Agent 统计卡片数量需要） ─────────────────────────── */

  const [navGroups, setNavGroups] = useState<NavGroup[]>(() =>
    INITIAL_NAV_GROUPS.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i })) })),
  );
  const [managingNav, setManagingNav] = useState(false);
  const [navSearch, setNavSearch] = useState('');
  const [navEngine, setNavEngine] = useState('秘塔');

  useEffect(() => {
    document.body.classList.toggle('managing-nav', managingNav);
  }, [managingNav]);

  const navCardCount = navGroups.reduce((sum, g) => sum + g.items.length, 0);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeOverlays();
        setModal(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [closeOverlays]);

  /* ── Agent 自动化 ─────────────────────────────────────────────────── */

  const [agentTemplates, setAgentTemplates] = useState<AgentTemplate[]>(() => initialTemplates());
  const [agentSettings, setAgentSettings] = useState<AgentSettings>(() => initialAgentSettings());
  const [agentLog, setAgentLog] = useState<AgentLogEntry[]>([]);
  const [agentSelectedIdRaw, setAgentSelectedId] = useState('add-todo');
  const agentSelectedId = agentTemplates.some((t) => t.id === agentSelectedIdRaw)
    ? agentSelectedIdRaw
    : agentTemplates[0]?.id ?? '';

  const persistAgent = useCallback((templates: AgentTemplate[], settings: AgentSettings) => {
    writeStorage(STORAGE_KEYS.agentTemplates, templates);
    writeStorage(STORAGE_KEYS.agentSettings, settings);
  }, []);

  const toggleAgentEnabled = useCallback(() => {
    const next = { ...agentSettings, enabled: !agentSettings.enabled };
    setAgentSettings(next);
    persistAgent(agentTemplates, next);
    showToast(next.enabled ? 'Agent 执行已开启' : 'Agent 执行已停用');
  }, [agentSettings, agentTemplates, persistAgent, showToast]);

  const setAgentLevel = useCallback(
    (level: AgentSettings['level']) => {
      const next = { ...agentSettings, level };
      setAgentSettings(next);
      persistAgent(agentTemplates, next);
      showToast('执行级别已更新');
    },
    [agentSettings, agentTemplates, persistAgent, showToast],
  );

  const agentAddTodo = useCallback(
    (opt: { title?: string; due?: string; priority?: string; list?: string } = {}): AgentResult => {
      const title = String(opt.title ?? '未命名待办').trim();
      const due = opt.due ?? '';
      const priority: Priority = opt.priority === 'high' || opt.priority === 'medium' || opt.priority === 'low' ? opt.priority : 'medium';
      const list = opt.list || '收件箱';
      const uid = `agent-${stamp()}`;
      const tags: Tag[] = [];
      if (priority === 'high') tags.push({ label: '高', color: 'red' });
      tags.push({ label: list });
      const dueText = due ? due.slice(5).replace('-', '/') : '待安排';
      const { todayRow, allRow } = buildTaskPair(title, {
        due,
        priority,
        list,
        tags,
        extra: dueText,
        time: dueText,
        subtaskKey: uid,
        todayId: `${uid}-today`,
        allId: uid,
      });
      const todayClone: TaskRow = { ...todayRow, subtaskKey: `${uid}-today` };
      setAllRows((prev) => [...prev, allRow]);
      setTodayRows((prev) => [todayClone, ...prev]);
      return {
        ok: true,
        message: `已创建待办「${title}」`,
        undo: () => {
          setAllRows((prev) => prev.filter((r) => r.id !== uid));
          setTodayRows((prev) => prev.filter((r) => r.id !== todayClone.id));
        },
      };
    },
    [buildTaskPair, stamp],
  );

  const agentRenewSubscription = useCallback(
    (name?: string): AgentResult => {
      const cards = orderedSubscriptions;
      const card = (name ? cards.find((s) => s.name === name) : undefined) ?? cards.find((s) => s.days > 0 && s.days <= 7) ?? cards[0];
      if (!card) return { ok: false, message: '没有可处理的订阅', undo: null };
      const snapshot = {
        days: card.days,
        renew: card.renew,
        footerText: card.footerText,
        buttonText: card.buttonText,
        buttonDisabled: card.buttonDisabled,
      };
      setSubscriptions((prev) =>
        prev.map((s) =>
          s.id === card.id
            ? { ...s, days: 31, renew: '1月15日', footerText: '下次续费 · 1月15日', buttonText: '已续费 ✓', buttonDisabled: true }
            : s,
        ),
      );
      return {
        ok: true,
        message: `已处理续费：${card.name}`,
        undo: () => {
          setSubscriptions((prev) => prev.map((s) => (s.id === card.id ? { ...s, ...snapshot } : s)));
        },
      };
    },
    [orderedSubscriptions],
  );

  const agentListRenewals = useCallback(
    () => orderedSubscriptions.map((s) => ({ name: s.name, days: Number(s.days || 0), monthly: Number(s.monthly || 0), category: s.category || '' })),
    [orderedSubscriptions],
  );

  const executeAgentTemplate = useCallback(
    (tpl: AgentTemplate, source: string, confirmed: boolean) => {
      let result: AgentResult;
      if (tpl.id === 'add-todo') {
        result = agentAddTodo({ title: '整理本周计划', due: '2026-12-15', priority: 'high', list: '工作' });
      } else if (tpl.id === 'renew-subscription') {
        result = agentRenewSubscription();
      } else if (tpl.id === 'notification-cleanup') {
        result = agentProcessNotifications();
      } else if (tpl.id === 'nav-organize') {
        result = { ok: true, message: `读取到 ${navCardCount} 张导航卡片，未做删除`, undo: null };
      } else if (tpl.id === 'file-archive') {
        result = { ok: true, message: `读取到 ${INTERNAL_FILES.length} 个文件，仅生成归档建议`, undo: null };
      } else {
        result = { ok: true, message: `模板「${tpl.name}」已交给桌面 Agent；预览不执行自定义代码`, undo: null };
      }
      const now = new Date();
      const entry: AgentLogEntry = {
        name: tpl.name,
        source,
        message: result.message,
        undo: result.ok ? result.undo ?? null : null,
        needConfirm: confirmed,
        time: now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
        date: now.toDateString(),
      };
      setAgentLog((prev) => [entry, ...prev]);
      showToast(result.message);
    },
    [agentAddTodo, agentRenewSubscription, agentProcessNotifications, navCardCount, showToast],
  );

  const runAgentTemplate = useCallback(
    (id: string, source: string) => {
      const tpl = agentTemplates.find((t) => t.id === id);
      if (!tpl) return;
      if (!agentSettings.enabled) {
        showToast('Agent 执行已停用，请先在设置中开启');
        return;
      }
      const needConfirm = agentSettings.level === 'strict' || (agentSettings.level === 'balanced' && tpl.mode === 'confirm');
      if (needConfirm) {
        setAgentConfirmId(id);
        return;
      }
      executeAgentTemplate(tpl, source, false);
    },
    [agentTemplates, agentSettings, executeAgentTemplate, showToast],
  );

  const confirmAgentRun = useCallback(() => {
    const tpl = agentTemplates.find((t) => t.id === agentConfirmId);
    setAgentConfirmId(null);
    if (tpl) executeAgentTemplate(tpl, '已确认', true);
  }, [agentConfirmId, agentTemplates, executeAgentTemplate]);

  const openAgentTemplate = useCallback((id?: string) => setAgentTemplateModal({ editingId: id ?? null }), []);

  const saveAgentTemplate = useCallback(
    (editingId: string | null, data: Omit<AgentTemplate, 'id'>) => {
      const tpl: AgentTemplate = { ...data, id: editingId ?? `agent-${stamp()}` };
      const index = agentTemplates.findIndex((t) => t.id === tpl.id);
      const next = [...agentTemplates];
      if (index >= 0) next[index] = tpl;
      else next.push(tpl);
      setAgentTemplates(next);
      persistAgent(next, agentSettings);
      setAgentTemplateModal(null);
      showToast(index >= 0 ? '模板已更新' : '模板已新增');
    },
    [agentTemplates, agentSettings, persistAgent, showToast, stamp],
  );

  const deleteAgentTemplate = useCallback(
    (id: string) => {
      const snapshot = agentTemplates;
      const next = agentTemplates.filter((t) => t.id !== id);
      if (next.length === agentTemplates.length) return;
      setAgentTemplates(next);
      persistAgent(next, agentSettings);
      showToast('模板已删除', () => {
        setAgentTemplates(snapshot);
        persistAgent(snapshot, agentSettings);
        showToast('已撤销删除');
      });
    },
    [agentTemplates, agentSettings, persistAgent, showToast],
  );

  const resetAgentTemplates = useCallback(() => {
    const snapshot = agentTemplates;
    const next = AGENT_DEFAULTS.map((t) => ({ ...t }));
    setAgentTemplates(next);
    persistAgent(next, agentSettings);
    showToast('已恢复默认模板', () => {
      setAgentTemplates(snapshot);
      persistAgent(snapshot, agentSettings);
      showToast('已撤销恢复');
    });
  }, [agentTemplates, agentSettings, persistAgent, showToast]);

  const copyAllTemplates = useCallback(() => {
    void copyText(JSON.stringify(agentTemplates, null, 2));
  }, [agentTemplates, copyText]);

  const simulateSchedule = useCallback(() => {
    const tpl = agentTemplates.find((t) => t.trigger === 'schedule' || t.trigger === 'all');
    if (tpl) runAgentTemplate(tpl.id, '定时');
    else showToast('没有可定时触发的模板');
  }, [agentTemplates, runAgentTemplate, showToast]);

  const simulateEvent = useCallback(() => {
    const tpl = agentTemplates.find((t) => t.trigger === 'event' || t.trigger === 'all');
    if (tpl) runAgentTemplate(tpl.id, '事件');
    else showToast('没有可事件触发的模板');
  }, [agentTemplates, runAgentTemplate, showToast]);

  const runSelectedAgent = useCallback(() => {
    runAgentTemplate(agentSelectedId, '手动');
  }, [runAgentTemplate, agentSelectedId]);

  const clearAgentLog = useCallback(() => {
    setAgentLog([]);
    showToast('执行记录已清空');
  }, [showToast]);

  const undoAgentLog = useCallback(
    (index: number) => {
      const entry = agentLog[index];
      if (entry?.undo) {
        entry.undo();
        showToast('已撤销 Agent 执行结果');
      }
    },
    [agentLog, showToast],
  );

  const todayAgentRunCount = agentLog.filter((x) => x.date === new Date().toDateString()).length;

  /* ── 导航页交互 ───────────────────────────────────────────────────── */

  const toggleManagingNav = useCallback(() => {
    const next = !managingNav;
    setManagingNav(next);
    showToast(next ? '已进入管理态：可编辑/删除/拖拽排序/分组管理' : '已退出管理态');
  }, [managingNav, showToast]);

  const openCardModal = useCallback(
    (gid: string, cid?: string) => {
      const group = navGroups.find((x) => x.id === gid) ?? navGroups[0];
      if (!group) return;
      setCardModal({ gid: group.id, cid: cid ?? null });
    },
    [navGroups],
  );

  const openGroupModal = useCallback((gid?: string) => setGroupModal({ gid: gid ?? null }), []);

  const commitNavCard = useCallback(
    (payload: {
      id: string;
      gid: string;
      title: string;
      icon: string;
      desc: string;
      isPrivate: boolean;
      badge: string;
      kind: 'internal' | 'external' | 'agent' | 'lumo';
      target: string;
    }) => {
      const { id, gid, title, icon, desc, isPrivate, badge, kind, target } = payload;
      const item: NavItem = { id: id || `c${stamp()}`, title, icon, desc, private: isPrivate };
      if (badge) item.badge = badge;
      if (kind === 'external') {
        item.kind = 'external';
        item.url = target;
      } else if (kind === 'agent') {
        item.action = 'agent';
      } else if (kind === 'lumo') {
        item.action = 'lumo';
      } else {
        item.view = target;
      }
      setNavGroups((prev) => {
        const next = prev.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i })) }));
        const targetGroup = next.find((x) => x.id === gid) ?? next[0];
        if (!targetGroup) return prev;
        if (id) {
          for (const gr of next) {
            const idx = gr.items.findIndex((x) => x.id === id);
            if (idx < 0) continue;
            const old = gr.items[idx];
            if (!old) continue;
            if (gr.id !== targetGroup.id) {
              item.hidden = old.hidden;
              gr.items.splice(idx, 1);
              targetGroup.items.push(item);
            } else {
              gr.items[idx] = { ...old, ...item };
            }
          }
        } else {
          targetGroup.items.push(item);
        }
        return next;
      });
      setCardModal(null);
      showToast(id ? '卡片已更新（演示态）' : '卡片已新增（演示态）');
    },
    [stamp, showToast],
  );

  const commitNavGroup = useCallback(
    (gid: string | null, name: string) => {
      const exists = gid ? navGroups.some((x) => x.id === gid) : false;
      setNavGroups((prev) => {
        if (exists && gid) return prev.map((x) => (x.id === gid ? { ...x, name } : x));
        return [...prev, { id: `g${stamp()}`, name, items: [] }];
      });
      setGroupModal(null);
      showToast(gid ? '分组已更新（演示态）' : '分组已新增（演示态）');
    },
    [navGroups, stamp, showToast],
  );

  const deleteNavGroup = useCallback(
    (gid: string) => {
      const index = navGroups.findIndex((g) => g.id === gid);
      const group = navGroups[index];
      if (!group) return;
      const items = group.items.map((i) => ({ ...i }));
      setNavGroups((prev) => prev.filter((g) => g.id !== gid));
      showToast(`已删除分组 ${group.name}`, () => {
        setNavGroups((prev) => {
          const next = [...prev];
          next.splice(Math.min(index, next.length), 0, { ...group, items });
          return next;
        });
        showToast('已撤销删除分组');
      });
    },
    [navGroups, showToast],
  );

  const deleteNavCard = useCallback(
    (gid: string, cid: string) => {
      const group = navGroups.find((g) => g.id === gid);
      const item = group?.items.find((i) => i.id === cid);
      if (!group || !item) return;
      const idx = group.items.findIndex((i) => i.id === cid);
      setNavGroups((prev) => prev.map((g) => (g.id === gid ? { ...g, items: g.items.filter((i) => i.id !== cid) } : g)));
      showToast(`已删除卡片 ${item.title}`, () => {
        setNavGroups((prev) =>
          prev.map((g) => {
            if (g.id !== gid) return g;
            const items = [...g.items];
            items.splice(Math.min(idx, items.length), 0, item);
            return { ...g, items };
          }),
        );
        showToast('已撤销删除卡片');
      });
    },
    [navGroups, showToast],
  );

  const moveNavCard = useCallback((gid: string, fromId: string, toId: string) => {
    setNavGroups((prev) =>
      prev.map((g) => {
        if (g.id !== gid) return g;
        const fi = g.items.findIndex((x) => x.id === fromId);
        const ti = g.items.findIndex((x) => x.id === toId);
        if (fi < 0 || ti < 0 || fi === ti) return g;
        const items = [...g.items];
        const [moved] = items.splice(fi, 1);
        if (!moved) return g;
        items.splice(ti, 0, moved);
        return { ...g, items };
      }),
    );
  }, []);

  const openNavAgent = useCallback(() => {
    setNavAgent({ step: 0, files: ['f1', 'f2', 'f3'], tpl: 'archive', result: null });
    setNavAgentOpen(true);
  }, []);

  const openLumo = useCallback(() => setLumoOpen(true), []);

  const handleNavItemClick = useCallback(
    (gid: string, item: NavItem) => {
      if (managingNav) return;
      if (item.private) {
        setNavGroups((prev) => prev.map((g) => (g.id === gid ? { ...g, items: g.items.map((i) => (i.id === item.id ? { ...i, private: false } : i)) } : g)));
        showToast('已在本页展开私密项目');
        return;
      }
      if (item.view) {
        if ((PAGES as string[]).includes(item.view)) navigate(item.view as Page);
        return;
      }
      if (item.action === 'agent') {
        openNavAgent();
        return;
      }
      if (item.action === 'lumo') {
        openLumo();
        return;
      }
      if (item.kind === 'external' && item.url) {
        let u = item.url;
        if (item.dyn === 'files') {
          const base = external.files.replace(/\/+$/, '');
          u = item.url.startsWith(NAS_BASE) ? base + item.url.slice(NAS_BASE.length) : base;
        }
        window.open(u, '_blank', 'noopener,noreferrer');
        showToast('已在新标签打开：' + (item.dyn === 'files' ? 'OpenList 文件柜' : 'NAS 链接'));
        return;
      }
      showToast(`打开：${item.title}（演示）`);
    },
    [managingNav, external.files, navigate, openNavAgent, openLumo, showToast],
  );

  const toggleNavAgentFile = useCallback((id: string, checked: boolean) => {
    setNavAgent((prev) => {
      const files = new Set(prev.files);
      if (checked) files.add(id);
      else files.delete(id);
      return { ...prev, files: [...files] };
    });
  }, []);

  const selectNavAgentTpl = useCallback((tpl: NavAgentState['tpl']) => setNavAgent((prev) => ({ ...prev, tpl })), []);

  const updateNavAgentCell = useCallback((r: number, c: number, value: string) => {
    setNavAgent((prev) => {
      if (!prev.result) return prev;
      return {
        ...prev,
        result: prev.result.map((row, ri) => (ri === r ? { ...row, values: row.values.map((v, ci) => (ci === c ? value : v)) } : row)),
      };
    });
  }, []);

  const navAgentNext = useCallback(() => {
    if (navAgent.step === 0 && navAgent.files.length === 0) {
      showToast('请至少选择一个文件');
      return;
    }
    if (navAgent.step === 1) {
      const tpl = NAV_AGENT_TEMPLATES[navAgent.tpl];
      const selected = NAV_AGENT_FILES.filter((f) => navAgent.files.includes(f.id)).slice(0, 4);
      const result = selected.map((f, i) => ({
        source: f.name,
        values: tpl.fields.map((field) => mockAgentValue(field, f, i, tpl.target)),
      }));
      setNavAgent((prev) => ({ ...prev, step: 2, result }));
      return;
    }
    if (navAgent.step === 2) {
      setNavAgent((prev) => ({ ...prev, step: 3 }));
      showToast('已确认，正在批量导入…');
      return;
    }
    if (navAgent.step === 3) {
      setNavAgentOpen(false);
      showToast('批量导入完成');
      return;
    }
    setNavAgent((prev) => ({ ...prev, step: prev.step + 1 }));
  }, [navAgent, showToast]);

  const navAgentPrev = useCallback(() => setNavAgent((prev) => (prev.step > 0 ? { ...prev, step: prev.step - 1 } : prev)), []);

  const agentAutoTemplates = agentTemplates.filter((t) => t.mode === 'auto');
  const agentConfirmTemplates = agentTemplates.filter((t) => t.mode !== 'auto');

  /* ── 全局桥接接口 ─────────────────────────────────────────────────── */

  const bridgeRef = useRef({
    agentAddTodo,
    agentListRenewals,
    agentRenewSubscription,
    agentProcessNotifications,
    navGroups,
    agentSettings,
    allRows,
    subscriptions,
    notifications,
  });
  bridgeRef.current = {
    agentAddTodo,
    agentListRenewals,
    agentRenewSubscription,
    agentProcessNotifications,
    navGroups,
    agentSettings,
    allRows,
    subscriptions,
    notifications,
  };

  useEffect(() => {
    const api = {
      addTodo: async (opt?: { title?: string; due?: string; priority?: string; list?: string }) => bridgeRef.current.agentAddTodo(opt ?? {}),
      listRenewals: () => bridgeRef.current.agentListRenewals(),
      renewSubscription: async (name?: string) => bridgeRef.current.agentRenewSubscription(name),
      processNotifications: async () => bridgeRef.current.agentProcessNotifications(),
      listNavCards: () =>
        bridgeRef.current.navGroups.flatMap((g) => g.items.map((it) => ({ name: it.private ? '私密项目' : it.title, url: '' }))),
      listFiles: () => INTERNAL_FILES.map((f) => ({ name: f.name, folder: f.folder, private: f.isPrivate === true })),
      getSnapshot: () => ({
        tasks: bridgeRef.current.allRows.length,
        subscriptions: bridgeRef.current.subscriptions.length,
        notifications: bridgeRef.current.notifications.length,
        enabled: bridgeRef.current.agentSettings.enabled,
      }),
    };
    (window as unknown as { DaydeckAgent?: typeof api }).DaydeckAgent = api;
    return () => {
      delete (window as unknown as { DaydeckAgent?: typeof api }).DaydeckAgent;
    };
  }, []);

  return {
    // UI / 导航
    page,
    navigate,
    dark,
    toggleTheme,
    collapsed,
    toggleCollapse,
    external,
    frameSrc,
    validateExternal,
    commitExternal,
    toast,
    showToast,
    undoToast,
    globalTerm,
    globalOpen,
    setGlobalOpen,
    globalResults,
    onGlobalSearchChange,
    onGlobalSearchFocus,
    onGlobalSearchKeyDown,
    applyGlobalResult,

    // 待办
    todayRows,
    allRows,
    subtasks,
    openPanels,
    panelKeyOf,
    togglePanel,
    toggleTaskDone,
    toggleSubtask,
    removeSubtask,
    addSubtask,
    addQuickTask,
    addTaskFromModal,
    activeTaskFilter,
    setActiveTaskFilter,
    activeTaskDate,
    setActiveTaskDate,
    taskSortMode,
    toggleSortTasks,
    multiMode,
    toggleMultiMode,
    selectedTaskIds,
    toggleTaskSelection,
    clearTaskSelection,
    batchComplete,
    batchPriority,
    batchDelete,
    expandAllTasks,
    taskCalMonth,
    taskCalYear,
    prevTaskCalMonth,
    nextTaskCalMonth,
    selectWeekDay,
    toggleTaskDate,
    clearTaskDate,
    taskSearch,
    setTaskSearch,
    taskPriorityFilter,
    setTaskPriorityFilter,
    todayPendingCount,
    todayDoneCount,
    todayTotalCount,
    progressPercent,
    visibleTaskGroups,
    visibleTaskCount,
    allTaskOverdueCount,
    allTaskTodayCount,
    completionRate,

    // 订阅
    subscriptions,
    orderedSubscriptions,
    visibleSubs,
    subFilter,
    setSubFilter,
    subSearch,
    setSubSearch,
    subSort,
    toggleSubSort,
    toggleSimulate,
    resetSimulator,
    renewSubscription,
    addSubscriptionFromModal,
    subMonthly,
    subNext30,
    categoryBreakdown,
    renewalTimeline,
    simulator,
    billableSubCount: billableSubs.length,

    // 通知
    notifications,
    pendingNotifications,
    currentNotification,
    processNotification,
    deferNotification,
    selectNotification,

    // 资产
    assets,
    revealedAssets,
    assetStats,
    toggleAssetReveal,
    deleteAsset,
    saveAsset,
    copyAssetValue,
    copyAllAssets,

    // 弹窗
    modal,
    openModal,
    closeModal,
    closeOverlays,

    // Agent
    agentTemplates,
    agentSettings,
    agentLog,
    agentSelectedId,
    setAgentSelectedId,
    toggleAgentEnabled,
    setAgentLevel,
    runAgentTemplate,
    confirmAgentRun,
    agentConfirmId,
    closeAgentConfirm,
    agentTemplateModal,
    openAgentTemplate,
    closeAgentTemplateModal: () => setAgentTemplateModal(null),
    saveAgentTemplate,
    deleteAgentTemplate,
    resetAgentTemplates,
    copyAllTemplates,
    simulateSchedule,
    simulateEvent,
    runSelectedAgent,
    clearAgentLog,
    undoAgentLog,
    agentAutoTemplates,
    agentConfirmTemplates,
    todayAgentRunCount,
    copyText,

    // 导航（内部视图 + 弹窗）
    navGroups,
    managingNav,
    toggleManagingNav,
    navSearch,
    setNavSearch,
    navEngine,
    setNavEngine,
    cardModal,
    openCardModal,
    groupModal,
    openGroupModal,
    commitNavCard,
    commitNavGroup,
    deleteNavGroup,
    deleteNavCard,
    moveNavCard,
    handleNavItemClick,
    openNavAgent,
    openLumo,
    navAgentOpen,
    navAgent,
    toggleNavAgentFile,
    selectNavAgentTpl,
    updateNavAgentCell,
    navAgentNext,
    navAgentPrev,
    lumoOpen,
  };
}

export type AppStore = ReturnType<typeof useAppStore>;

const AppContext = createContext<AppStore | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const store = useAppStore();
  return <AppContext.Provider value={store}>{children}</AppContext.Provider>;
}

export function useApp(): AppStore {
  const store = useContext(AppContext);
  if (!store) throw new Error('useApp 必须在 AppProvider 内使用');
  return store;
}

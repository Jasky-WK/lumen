export type Page =
  | 'today'
  | 'nav'
  | 'tasks'
  | 'subscriptions'
  | 'files'
  | 'settings'
  | 'notifications'
  | 'agent'
  | 'calendar';

export type TagColor = 'blue' | 'orange' | 'green' | 'red';

export type Tag = {
  label: string;
  color?: TagColor;
};

export type Priority = 'high' | 'medium' | 'low' | '';

export type TaskRow = {
  id: string;
  subtaskKey: string;
  title: string;
  done: boolean;
  due: string;
  priority: Priority;
  list: string;
  tags: Tag[];
  extra?: string;
  extraClass?: 'overdue';
  time: string;
  timeClass?: '' | 'today' | 'overdue';
};

export type Subtask = {
  id: string;
  title: string;
  done: boolean;
};

export type SubStatus = 'active' | 'trial' | 'paused';

export type Subscription = {
  id: string;
  name: string;
  logo: string;
  logoClass: string;
  serviceLine: string;
  status: SubStatus;
  statusLabel: string;
  category: string;
  monthly: number;
  days: number;
  renew: string;
  priceMain: string;
  priceRest: string;
  detail: string;
  metaText: string;
  countdownText: string;
  footerText: string;
  buttonText: string;
  buttonDisabled: boolean;
  simulate: boolean;
};

export type Asset = {
  id: string;
  name: string;
  type: string;
  account: string;
  password: string;
  value: number;
  expiry: string;
  category: string;
  note: string;
};

export type AgentMode = 'auto' | 'confirm';
export type AgentTrigger = 'manual' | 'schedule' | 'event' | 'all';

export type AgentTemplate = {
  id: string;
  name: string;
  category: string;
  mode: AgentMode;
  trigger: AgentTrigger;
  prompt: string;
  code: string;
};

export type AgentSettings = {
  enabled: boolean;
  level: 'balanced' | 'strict' | 'auto';
};

export type AgentLogEntry = {
  name: string;
  source: string;
  message: string;
  undo: (() => void) | null;
  needConfirm: boolean;
  time: string;
  date: string;
};

export type AgentResult = {
  ok: boolean;
  message: string;
  undo?: (() => void) | null;
};

export type NotificationItem = {
  id: string;
  icon: string;
  title: string;
  body: string;
  time: string;
  done: boolean;
};

export type NavItem = {
  id: string;
  title: string;
  desc?: string;
  icon: string;
  view?: string;
  action?: 'agent' | 'lumo';
  kind?: 'external';
  dyn?: 'files';
  url?: string;
  badge?: string;
  private?: boolean;
  hidden?: boolean;
};

export type NavGroup = {
  id: string;
  name: string;
  items: NavItem[];
};

export type FileCard = {
  id: string;
  name: string;
  kind: 'pdf' | 'image' | 'text';
  folder: string;
  badge: string;
  info: string;
  isPrivate?: boolean;
};

export type NavAgentFile = {
  id: string;
  name: string;
  size: string;
  type: string;
  private?: boolean;
};

export type NavAgentTemplate = {
  name: string;
  target: string;
  fields: string[];
};

export type NavAgentState = {
  step: number;
  files: string[];
  tpl: 'archive' | 'subscription' | 'nav';
  result: Array<{ source: string; values: string[] }> | null;
};

export type ModalType = 'task' | 'subscription' | 'asset';

export type ToastState = {
  message: string;
  undo: (() => void) | null;
  show: boolean;
};

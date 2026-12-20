import { useEffect, useRef, useState } from 'react';
import { useApp, agentTriggerLabel } from '../app/store';
import { validHttpUrl } from '../lib/storage';

const URL_ERROR = '地址无效：需为完整的 http:// 或 https:// 地址（如 http://localhost:3002）';
const URL_SAVED_HINT = '保存后，对应内容区将加载该地址';
const NAV_HINT = '保存后，所有导航页入口将跳转到该地址';
const FILES_HINT = '保存后，所有文件柜入口将跳转到该地址';

export function SettingsPage() {
  const {
    page,
    navigate,
    dark,
    toggleTheme,
    showToast,
    external,
    commitExternal,
    agentTemplates,
    agentSettings,
    toggleAgentEnabled,
    setAgentLevel,
    openAgentTemplate,
    copyAllTemplates,
    resetAgentTemplates,
    deleteAgentTemplate,
    runAgentTemplate,
    copyText,
  } = useApp();

  const [notifyOn, setNotifyOn] = useState(true);
  const [navUrl, setNavUrl] = useState(external.nav);
  const [filesUrl, setFilesUrl] = useState(external.files);
  const [navInvalid, setNavInvalid] = useState(false);
  const [filesInvalid, setFilesInvalid] = useState(false);
  const [navHint, setNavHint] = useState({ text: NAV_HINT, err: false });
  const [filesHint, setFilesHint] = useState({ text: FILES_HINT, err: false });

  const externalRef = useRef(external);
  externalRef.current = external;

  useEffect(() => {
    if (page !== 'settings') return;
    const ext = externalRef.current;
    setNavUrl(ext.nav);
    setFilesUrl(ext.files);
    setNavInvalid(false);
    setFilesInvalid(false);
  }, [page]);

  const saveExternal = () => {
    const nav = navUrl.trim();
    const files = filesUrl.trim();
    const navOk = validHttpUrl(nav);
    const filesOk = validHttpUrl(files);
    setNavInvalid(!navOk);
    setFilesInvalid(!filesOk);
    setNavHint(navOk ? { text: URL_SAVED_HINT, err: false } : { text: URL_ERROR, err: true });
    setFilesHint(filesOk ? { text: URL_SAVED_HINT, err: false } : { text: URL_ERROR, err: true });
    if (!navOk || !filesOk) {
      showToast('地址无效，请检查后重试');
      return;
    }
    commitExternal(nav, files);
  };

  const toggleNotify = () => {
    const next = !notifyOn;
    setNotifyOn(next);
    showToast(next ? '已开启站内通知' : '已关闭站内通知');
  };

  return (
    <section className={`view${page === 'settings' ? ' active' : ''}`} id="view-settings">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <i className="date-dot"></i>让 Daydeck 按你的习惯工作
          </div>
          <h1>设置</h1>
          <p>个人资料、提醒偏好和数据安全。</p>
        </div>
      </div>

      <div style={{ maxWidth: 760 }}>
        <article className="setting-card">
          <div className="setting-title">个人资料</div>
          <div className="setting-row">
            <div>
              <strong>显示名称</strong>
              <small>在 Today 和提醒中使用</small>
            </div>
            <button className="btn small" id="edit-name" onClick={() => showToast('个人资料编辑已打开')}>
              Jasky　编辑
            </button>
          </div>
          <div className="setting-row">
            <div>
              <strong>账号安全</strong>
              <small>上次修改密码 · 尚未设置</small>
            </div>
            <button className="btn small" id="change-password" onClick={() => showToast('首次设置密码流程已打开')}>
              设置密码
            </button>
          </div>
        </article>

        <article className="setting-card">
          <div className="setting-title">提醒设置</div>
          <div className="setting-row">
            <div>
              <strong>站内通知</strong>
              <small>应用打开时每 60 秒同步一次</small>
            </div>
            <button
              className={`switch${notifyOn ? ' on' : ''}`}
              role="switch"
              aria-checked={notifyOn}
              onClick={toggleNotify}
            ></button>
          </div>
          <div className="setting-row">
            <div>
              <strong>默认任务提醒</strong>
              <small>无具体时间任务的提醒时刻</small>
            </div>
            <select className="setting-select" defaultValue="09:00">
              <option>09:00</option>
              <option>08:00</option>
              <option>10:00</option>
            </select>
          </div>
          <div className="setting-row">
            <div>
              <strong>续费提前提醒</strong>
              <small>适用于所有新建订阅</small>
            </div>
            <select className="setting-select" defaultValue="提前 3 天">
              <option>提前 3 天</option>
              <option>提前 1 天</option>
              <option>提前 7 天</option>
            </select>
          </div>
        </article>

        <article className="setting-card">
          <div className="setting-title">外观与隐私</div>
          <div className="setting-row">
            <div>
              <strong>主题</strong>
              <small>跟随系统设置，也可以手动切换</small>
            </div>
            <button className="btn small" id="settings-theme" onClick={toggleTheme}>
              {dark ? '深色模式' : '浅色模式'}
            </button>
          </div>
          <div className="setting-row">
            <div>
              <strong>隐私默认级别</strong>
              <small>新任务和文件使用的默认值</small>
            </div>
            <select className="setting-select" defaultValue="普通">
              <option>普通</option>
              <option>私密</option>
            </select>
          </div>
        </article>

        <article className="setting-card">
          <div className="setting-title">数据与备份</div>
          <div className="setting-row">
            <div>
              <strong>数据库备份</strong>
              <small>每日 03:00 · 保留最近 7 份</small>
            </div>
            <button className="btn small" id="backup-now" onClick={() => showToast('演示备份已创建 · 最近备份刚刚完成')}>
              立即备份
            </button>
          </div>
          <div className="setting-row">
            <div>
              <strong>NAS 文件备份</strong>
              <small>最近备份 · 今天 03:30</small>
            </div>
            <span className="tag green">运行正常</span>
          </div>
          <div className="setting-row">
            <div>
              <strong>数据导出</strong>
              <small>导出任务、订阅和文件索引</small>
            </div>
            <button className="btn small" id="export-data" onClick={() => showToast('演示模式：已准备导出数据')}>
              导出 JSON
            </button>
          </div>
        </article>

        <article className="setting-card">
          <div className="setting-title">外部服务地址</div>
          <div className="form-row">
            <label htmlFor="nav-url">导航页地址（SunPanel）</label>
            <input
              id="nav-url"
              type="text"
              placeholder="http://localhost:3002"
              spellCheck={false}
              className={navInvalid ? 'invalid' : undefined}
              value={navUrl}
              onChange={(e) => {
                setNavUrl(e.target.value);
                setNavInvalid(false);
              }}
            />
            <div
              className="form-hint"
              id="nav-url-hint"
              style={navHint.err ? { color: 'var(--red)' } : undefined}
            >
              {navHint.text}
            </div>
          </div>
          <div className="form-row">
            <label htmlFor="files-url">文件柜地址（OpenList）</label>
            <input
              id="files-url"
              type="text"
              placeholder="http://localhost:5244"
              spellCheck={false}
              className={filesInvalid ? 'invalid' : undefined}
              value={filesUrl}
              onChange={(e) => {
                setFilesUrl(e.target.value);
                setFilesInvalid(false);
              }}
            />
            <div
              className="form-hint"
              id="files-url-hint"
              style={filesHint.err ? { color: 'var(--red)' } : undefined}
            >
              {filesHint.text}
            </div>
          </div>
          <div className="form-row" style={{ marginBottom: 0 }}>
            <button className="btn primary small" id="save-external" onClick={saveExternal}>
              保存地址配置
            </button>
          </div>
        </article>

        <article className="setting-card agent-setting-card">
          <div className="setting-title">Agent 自动化</div>
          <div className="setting-row">
            <div>
              <strong>允许 Agent 执行</strong>
              <small>关闭后模板只能复制，不会在预览中触发</small>
            </div>
            <button
              className={`switch${agentSettings.enabled ? ' on' : ''}`}
              id="agent-enabled"
              role="switch"
              aria-checked={agentSettings.enabled}
              onClick={toggleAgentEnabled}
            ></button>
          </div>
          <div className="setting-row">
            <div>
              <strong>执行级别</strong>
              <small>决定“自动执行”任务是否需要二次确认</small>
            </div>
            <select
              className="setting-select"
              id="agent-level"
              value={agentSettings.level}
              onChange={(e) => setAgentLevel(e.target.value as 'balanced' | 'strict' | 'auto')}
            >
              <option value="balanced">自动低风险 · 其余确认</option>
              <option value="strict">全部需确认</option>
              <option value="auto">全部自动（谨慎）</option>
            </select>
          </div>
          <div className="agent-template-toolbar">
            <button className="btn small" id="agent-open-console" onClick={() => navigate('agent')}>
              打开 Agent 控制台
            </button>
            <button className="btn small" id="agent-add-template" onClick={() => openAgentTemplate()}>
              <svg>
                <use href="#i-plus" />
              </svg>
              新增模板
            </button>
            <button className="btn small" id="agent-copy-all" onClick={copyAllTemplates}>
              复制全部配置
            </button>
            <button className="btn ghost small" id="agent-reset-templates" onClick={resetAgentTemplates}>
              恢复默认
            </button>
          </div>
          <div className="agent-template-list" id="agent-template-list">
            {agentTemplates.length === 0 ? (
              <div className="global-no-result">暂无模板，点击“新增模板”开始配置。</div>
            ) : (
              agentTemplates.map((tpl) => (
                <div key={tpl.id} className="agent-template" data-tpl={tpl.id}>
                  <div className="agent-template-head">
                    <h4>{tpl.name}</h4>
                    <span className="agent-badge">{tpl.category || '其他'}</span>
                    <span className={`agent-badge ${tpl.mode === 'auto' ? 'auto' : 'confirm'}`}>
                      {tpl.mode === 'auto' ? '自动执行' : '需确认'}
                    </span>
                    <span className="agent-badge">{agentTriggerLabel(tpl.trigger)}</span>
                    <p>{tpl.prompt}</p>
                  </div>
                  <pre>{tpl.code}</pre>
                  <div className="agent-template-actions">
                    <button className="btn small" data-act="copy-prompt" onClick={() => void copyText(tpl.prompt)}>
                      复制提示词
                    </button>
                    <button className="btn small" data-act="copy-code" onClick={() => void copyText(tpl.code)}>
                      复制代码
                    </button>
                    <button className="btn small" data-act="run" onClick={() => runAgentTemplate(tpl.id, '手动')}>
                      立即运行
                    </button>
                    <button className="btn ghost small" data-act="edit" onClick={() => openAgentTemplate(tpl.id)}>
                      编辑
                    </button>
                    <button className="btn ghost small" data-act="delete" onClick={() => deleteAgentTemplate(tpl.id)}>
                      删除
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </article>
      </div>
    </section>
  );
}

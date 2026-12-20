import { useApp } from '../app/store';

const AGENT_API_TEXT = `window.DaydeckAgent.addTodo({...})
window.DaydeckAgent.listRenewals()
window.DaydeckAgent.renewSubscription(name)
window.DaydeckAgent.processNotifications()
window.DaydeckAgent.getSnapshot()`;

export function AgentPage() {
  const {
    page,
    navigate,
    agentSettings,
    agentTemplates,
    agentAutoTemplates,
    agentConfirmTemplates,
    todayAgentRunCount,
    agentSelectedId,
    setAgentSelectedId,
    runSelectedAgent,
    simulateSchedule,
    simulateEvent,
    agentLog,
    clearAgentLog,
    undoAgentLog,
  } = useApp();

  return (
    <section className={`view${page === 'agent' ? ' active' : ''}`} id="view-agent">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <i className="date-dot"></i>让桌面 Agent 接管日常流程
          </div>
          <h1>Agent 控制台</h1>
          <p>复制模板给 Agent，或在此模拟触发；所有执行都有记录与撤销。</p>
        </div>
        <button className="btn" data-page="settings" onClick={() => navigate('settings')}>
          管理提示词模板
        </button>
      </div>

      <div className="agent-status-grid">
        <div className="summary-card">
          <small>执行状态</small>
          <strong id="agent-status-text">{agentSettings.enabled ? '已启用' : '已停用'}</strong>
        </div>
        <div className="summary-card">
          <small>可自动执行</small>
          <strong id="agent-auto-count">{agentAutoTemplates.length}</strong>
        </div>
        <div className="summary-card">
          <small>需人工确认</small>
          <strong id="agent-confirm-count">{agentConfirmTemplates.length}</strong>
        </div>
        <div className="summary-card">
          <small>今日执行</small>
          <strong id="agent-run-count">{todayAgentRunCount}</strong>
        </div>
      </div>

      <div className="agent-console-layout">
        <div className="agent-main">
          <article className="card">
            <div className="card-head">
              <div className="card-title">
                <span className="section-icon">
                  <svg>
                    <use href="#i-spark" />
                  </svg>
                </span>
                <h3>任务触发</h3>
                <small>预览版使用模拟触发</small>
              </div>
            </div>
            <div className="agent-trigger-body">
              <div className="trigger-row">
                <div>
                  <strong>手动触发</strong>
                  <small>选择模板立即运行，按权限判断是否确认</small>
                </div>
                <select
                  className="toolbar-select"
                  id="agent-template-select"
                  value={agentSelectedId}
                  onChange={(e) => setAgentSelectedId(e.target.value)}
                >
                  {agentTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </select>
                <button className="btn primary small" id="agent-run-selected" onClick={runSelectedAgent}>
                  运行模板
                </button>
              </div>
              <div className="trigger-row">
                <div>
                  <strong>定时触发</strong>
                  <small>正式版由桌面 Agent 每日定时调用同一接口</small>
                </div>
                <span></span>
                <button className="btn small" id="agent-simulate-schedule" onClick={simulateSchedule}>
                  模拟定时触发
                </button>
              </div>
              <div className="trigger-row">
                <div>
                  <strong>事件触发</strong>
                  <small>任务到期、订阅临近、通知到达时调用</small>
                </div>
                <span></span>
                <button className="btn small" id="agent-simulate-event" onClick={simulateEvent}>
                  模拟事件触发
                </button>
              </div>
            </div>
          </article>

          <article className="card">
            <div className="card-head">
              <div className="card-title">
                <span className="section-icon">
                  <svg>
                    <use href="#i-checklist" />
                  </svg>
                </span>
                <h3>自动化边界</h3>
                <small>谁来做，一目了然</small>
              </div>
            </div>
            <div className="agent-boundary">
              <div>
                <h4>可自动执行</h4>
                <div id="agent-auto-list">
                  {agentAutoTemplates.length ? (
                    agentAutoTemplates.map((tpl) => (
                      <div key={tpl.id} className="boundary-item">
                        <i className="boundary-dot"></i>
                        {tpl.name}
                      </div>
                    ))
                  ) : (
                    <div className="boundary-item">无</div>
                  )}
                </div>
              </div>
              <div>
                <h4>需人工确认</h4>
                <div id="agent-confirm-list">
                  {agentConfirmTemplates.length ? (
                    agentConfirmTemplates.map((tpl) => (
                      <div key={tpl.id} className="boundary-item">
                        <i className="boundary-dot wait"></i>
                        {tpl.name}
                      </div>
                    ))
                  ) : (
                    <div className="boundary-item">无</div>
                  )}
                </div>
              </div>
            </div>
          </article>

          <article className="card">
            <div className="card-head">
              <div className="card-title">
                <span className="section-icon">
                  <svg>
                    <use href="#i-clock" />
                  </svg>
                </span>
                <h3>执行记录</h3>
                <small id="agent-log-count">{agentLog.length} 条</small>
              </div>
              <button className="btn ghost small" id="agent-clear-log" onClick={clearAgentLog}>
                清空记录
              </button>
            </div>
            <div className="agent-log" id="agent-log">
              {agentLog.length === 0 ? (
                <div className="global-no-result">暂无执行记录。运行模板后，结果会显示在这里。</div>
              ) : (
                agentLog.map((entry, index) => (
                  <div key={`${entry.time}-${entry.name}-${index}`} className="log-row">
                    <span className={`log-status${entry.needConfirm ? ' wait' : ''}`}>
                      {entry.needConfirm ? '已确认' : '自动'}
                    </span>
                    <div>
                      <strong>{entry.name}</strong>
                      <small>
                        {entry.time} · {entry.source} · {entry.message}
                      </small>
                    </div>
                    {entry.undo ? (
                      <button className="btn ghost small" data-log-undo={index} onClick={() => undoAgentLog(index)}>
                        撤销
                      </button>
                    ) : (
                      <span></span>
                    )}
                  </div>
                ))
              )}
            </div>
          </article>
        </div>

        <aside className="agent-side">
          <article className="card">
            <div className="card-head">
              <div className="card-title">
                <h3>桥接接口</h3>
              </div>
            </div>
            <pre className="agent-api">{AGENT_API_TEXT}</pre>
          </article>
          <article className="card">
            <div className="card-head">
              <div className="card-title">
                <h3>使用方式</h3>
              </div>
            </div>
            <div className="reminder-note">
              <strong>1.</strong> 在设置中复制提示词与代码
              <br />
              <strong>2.</strong> 粘贴给桌面 Agent 执行
              <br />
              <strong>3.</strong> 这里查看结果与撤销
              <br />
              <strong>4.</strong> 高权限动作仍需你确认
            </div>
          </article>
        </aside>
      </div>
    </section>
  );
}

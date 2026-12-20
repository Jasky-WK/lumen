import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { useApp } from '../app/store';
import { ALLOWED_VIEWS, NAV_AGENT_FILES, NAV_AGENT_TEMPLATES } from '../lib/data';
import { validHttpUrl } from '../lib/storage';
import type { AgentMode, AgentTrigger } from '../lib/types';

/* ── 主弹窗：新建任务 / 添加订阅 / 添加或编辑资产 ───────────────────── */

const ASSET_TYPES = ['储值卡', '激活码', '账号', '会员', '其他'];

function MainModal() {
  const { modal, assets, closeModal, saveAsset, addSubscriptionFromModal, addTaskFromModal } = useApp();
  const fieldsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!modal) return;
    const timer = window.setTimeout(() => {
      fieldsRef.current?.querySelector<HTMLInputElement>('#field-name')?.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [modal]);

  const isAsset = modal?.type === 'asset';
  const isSub = modal?.type === 'subscription';
  const asset = modal?.type === 'asset' && modal.editId ? assets.find((a) => a.id === modal.editId) ?? null : null;
  const title = isAsset ? (asset ? '编辑资产/凭证' : '添加资产/凭证') : isSub ? '添加订阅' : '新建任务';
  const desc = isAsset
    ? '集中保管储值卡、激活码、账号密码和备注。'
    : isSub
      ? '记下服务名称、金额和下次续费日。'
      : '先记下来，细节可以之后再补。';
  const submitLabel = isAsset ? '保存资产' : isSub ? '保存订阅' : '保存任务';

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!modal) return;
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? '');
    const name = text('field-name').trim();
    if (modal.type === 'asset') {
      saveAsset(
        {
          name,
          type: text('field-asset-type') || '储值卡',
          account: text('field-account').trim(),
          password: text('field-password').trim(),
          value: Number(text('field-value') || 0),
          expiry: text('field-expiry'),
          category: text('field-asset-category').trim() || '其他',
          note: text('field-note').trim(),
        },
        modal.editId,
      );
    } else if (modal.type === 'subscription') {
      addSubscriptionFromModal(name, text('field-amount') || '0', text('field-cycle') || '每月', text('field-date'));
    } else {
      const date = text('field-date') || '2026-12-15';
      const list = text('field-list') || '收件箱';
      const subtaskTitles = text('field-subtasks')
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean);
      addTaskFromModal(name, date, list, subtaskTitles);
    }
    closeModal();
  };

  return (
    <div
      className={`modal-backdrop${modal ? ' open' : ''}`}
      id="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) closeModal();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h3 id="modal-title">{title}</h3>
            <p id="modal-desc">{desc}</p>
          </div>
          <button className="close" id="modal-close" aria-label="关闭" onClick={closeModal}>
            <svg>
              <use href="#i-more" />
            </svg>
          </button>
        </div>
        <form id="modal-form" onSubmit={handleSubmit}>
          <div id="modal-fields" ref={fieldsRef}>
            {isAsset ? (
              <>
                <div className="form-row">
                  <label htmlFor="field-name">名称</label>
                  <input
                    required
                    id="field-name"
                    name="field-name"
                    placeholder="例如：JetBrains 激活码"
                    defaultValue={asset?.name ?? ''}
                  />
                </div>
                <div className="form-row">
                  <label htmlFor="field-asset-type">类型</label>
                  <select
                    id="field-asset-type"
                    name="field-asset-type"
                    defaultValue={asset && ASSET_TYPES.includes(asset.type) ? asset.type : '储值卡'}
                  >
                    {ASSET_TYPES.map((type) => (
                      <option key={type}>{type}</option>
                    ))}
                  </select>
                </div>
                <div className="form-row">
                  <label htmlFor="field-account">账号 / 卡号</label>
                  <input id="field-account" name="field-account" placeholder="可留空" defaultValue={asset?.account ?? ''} />
                </div>
                <div className="form-row">
                  <label htmlFor="field-password">密码 / 激活码</label>
                  <input id="field-password" name="field-password" placeholder="可留空" defaultValue={asset?.password ?? ''} />
                </div>
                <div className="form-row">
                  <label htmlFor="field-value">面值 / 余额</label>
                  <input
                    id="field-value"
                    name="field-value"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    defaultValue={asset?.value || ''}
                  />
                </div>
                <div className="form-row">
                  <label htmlFor="field-expiry">到期日</label>
                  <input id="field-expiry" name="field-expiry" type="date" defaultValue={asset?.expiry ?? ''} />
                </div>
                <div className="form-row">
                  <label htmlFor="field-asset-category">分类</label>
                  <input id="field-asset-category" name="field-asset-category" placeholder="例如：开发工具" defaultValue={asset?.category ?? ''} />
                </div>
                <div className="form-row">
                  <label htmlFor="field-note">备注</label>
                  <textarea
                    id="field-note"
                    name="field-note"
                    rows={3}
                    placeholder="使用范围、恢复码、注意事项…"
                    defaultValue={asset?.note ?? ''}
                  ></textarea>
                </div>
              </>
            ) : isSub ? (
              <>
                <div className="form-row">
                  <label htmlFor="field-name">服务名称</label>
                  <input required id="field-name" name="field-name" placeholder="例如：音乐会员" />
                </div>
                <div className="form-row">
                  <label htmlFor="field-amount">金额</label>
                  <input required id="field-amount" name="field-amount" type="number" min="0" step="0.01" placeholder="0.00" />
                </div>
                <div className="form-row">
                  <label htmlFor="field-cycle">周期</label>
                  <select id="field-cycle" name="field-cycle">
                    <option>每月</option>
                    <option>每季度</option>
                    <option>每年</option>
                  </select>
                </div>
                <div className="form-row">
                  <label htmlFor="field-date">下次续费</label>
                  <input id="field-date" name="field-date" type="date" defaultValue="2027-01-15" />
                </div>
              </>
            ) : modal?.type === 'task' ? (
              <>
                <div className="form-row">
                  <label htmlFor="field-name">任务名称</label>
                  <input required id="field-name" name="field-name" placeholder="例如：整理本周计划" />
                </div>
                <div className="form-row">
                  <label htmlFor="field-date">截止日期</label>
                  <input id="field-date" name="field-date" type="date" defaultValue="2026-12-15" />
                </div>
                <div className="form-row">
                  <label htmlFor="field-list">清单</label>
                  <select id="field-list" name="field-list">
                    <option>收件箱</option>
                    <option>工作</option>
                    <option>个人</option>
                    <option>生活</option>
                  </select>
                </div>
                <div className="form-row">
                  <label htmlFor="field-subtasks">子任务（每行一个）</label>
                  <textarea id="field-subtasks"
                    name="field-subtasks" rows={3} placeholder="拆成可勾选的小步骤"></textarea>
                </div>
              </>
            ) : null}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" id="modal-cancel" onClick={closeModal}>
              取消
            </button>
            <button type="submit" className="btn primary" id="modal-submit">
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ── 导航页：卡片编辑 ─────────────────────────────────────────────── */

type CardKind = 'internal' | 'external' | 'agent' | 'lumo';

const cardHintFor = (kind: CardKind): string =>
  kind === 'external'
    ? '必须是 http 或 https 开头的完整链接（OpenList 网关）'
    : '应用内可选：today / nav / tasks / subscriptions / files / settings';

function CardOverlayContent({ gid, cid }: { gid: string; cid: string | null }) {
  const { navGroups, commitNavCard, closeOverlays } = useApp();
  const group = navGroups.find((x) => x.id === gid) ?? navGroups[0];
  const item = cid && group ? group.items.find((x) => x.id === cid) ?? null : null;

  const [groupId, setGroupId] = useState(group?.id ?? '');
  const [title, setTitle] = useState(item?.title ?? '');
  const [icon, setIcon] = useState(item?.icon ?? '');
  const [desc, setDesc] = useState(item?.desc ?? '');
  const [kind, setKind] = useState<CardKind>(
    item ? ((item.action || item.kind || 'internal') as CardKind) : 'internal',
  );
  const [target, setTarget] = useState(item ? item.view || item.url || '' : 'today');
  const [privacy, setPrivacy] = useState<'normal' | 'private'>(item?.private ? 'private' : 'normal');
  const [badge, setBadge] = useState(item?.badge ?? '');
  const [targetInvalid, setTargetInvalid] = useState(false);
  const [hintErr, setHintErr] = useState(false);
  const [hintText, setHintText] = useState(() =>
    cardHintFor(item ? ((item.action || item.kind || 'internal') as CardKind) : 'internal'),
  );
  const titleRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => titleRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, []);

  const targetRowHidden = kind === 'agent' || kind === 'lumo';
  const targetLabel = kind === 'external' ? '完整链接' : '目标页面';
  const targetPlaceholder =
    kind === 'external' ? 'http://localhost:5244/d/...' : 'today / tasks / files，或完整 http(s) 链接';

  const failTarget = (message: string) => {
    setTargetInvalid(true);
    setHintErr(true);
    setHintText(message);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      titleRef.current?.focus();
      return;
    }
    const targetValue = target.trim();
    if (kind === 'external') {
      if (!validHttpUrl(targetValue)) {
        failTarget('请输入合法的 http(s) 完整链接（禁止 javascript:/data:）');
        return;
      }
    } else if (kind === 'internal') {
      if (!ALLOWED_VIEWS.includes(targetValue)) {
        failTarget(`目标页面须为：${ALLOWED_VIEWS.join(' / ')}`);
        return;
      }
    }
    commitNavCard({
      id: cid ?? '',
      gid: groupId,
      title: trimmedTitle,
      icon: icon.trim() || trimmedTitle.slice(0, 1),
      desc: desc.trim(),
      isPrivate: privacy === 'private',
      badge: badge.trim(),
      kind,
      target: targetValue,
    });
  };

  return (
    <div className="modal2" role="dialog" aria-modal="true">
      <div className="modal2-head">
        <div>
          <h3 id="cardModalTitle">{item ? '编辑卡片' : '新增卡片'}</h3>
          <p className="sub" id="cardModalSub">
            {item ? '修改卡片的名称、地址与显示方式' : '设置卡片的名称、地址与显示方式'}
          </p>
        </div>
        <div className="spacer"></div>
        <button className="btn" data-close="cardOverlay" onClick={closeOverlays}>
          关闭
        </button>
      </div>
      <form id="cardForm" onSubmit={handleSubmit}>
        <div id="cardFields">
          <input type="hidden" id="cf-id" value={cid ?? ''} readOnly />
          <div className="form-row">
            <label>所属分组</label>
            <select id="cf-group" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              {navGroups.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-row">
            <label>标题</label>
            <input
              id="cf-title"
              ref={titleRef}
              required
              placeholder="例如：NAS 管理"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="form-row">
            <label>图标文字</label>
            <input
              id="cf-icon"
              maxLength={4}
              placeholder="1-2 个字，例如：N"
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
            />
          </div>
          <div className="form-row">
            <label>描述</label>
            <input
              id="cf-desc"
              placeholder="可选描述"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          </div>
          <div className="form-row">
            <label>打开方式</label>
            <select
              id="cf-kind"
              value={kind}
              onChange={(e) => {
                const nextKind = e.target.value as CardKind;
                setKind(nextKind);
                setHintText(cardHintFor(nextKind));
              }}
            >
              <option value="internal">应用内页面</option>
              <option value="external">外部链接（NAS / OpenList）</option>
              <option value="agent">Agent 整理</option>
              <option value="lumo">Lumo 入口</option>
            </select>
          </div>
          <div className="form-row" id="cf-target-row" style={targetRowHidden ? { display: 'none' } : undefined}>
            <label id="cf-target-label">{targetLabel}</label>
            <input
              id="cf-target"
              className={targetInvalid ? 'invalid' : undefined}
              placeholder={targetPlaceholder}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
            <div className={`form-hint${hintErr ? ' err' : ''}`} id="cf-target-hint">
              {hintText}
            </div>
          </div>
          <div className="form-row">
            <label>隐私级别</label>
            <select id="cf-private" value={privacy} onChange={(e) => setPrivacy(e.target.value as 'normal' | 'private')}>
              <option value="normal">普通</option>
              <option value="private">私密（未展开时隐藏名称）</option>
            </select>
          </div>
          <div className="form-row">
            <label>角标</label>
            <input
              id="cf-badge"
              placeholder="可选，例如：V1.1"
              value={badge}
              onChange={(e) => setBadge(e.target.value)}
            />
          </div>
        </div>
        <div className="modal2-actions">
          <button type="button" className="btn" data-close="cardOverlay" onClick={closeOverlays}>
            取消
          </button>
          <button type="submit" className="btn primary" id="cardSave">
            保存
          </button>
        </div>
      </form>
    </div>
  );
}

function CardOverlay() {
  const { cardModal, closeOverlays } = useApp();
  const contentKey = cardModal ? `${cardModal.gid}-${cardModal.cid ?? 'new'}` : 'closed';
  return (
    <div
      className={`overlay${cardModal ? ' open' : ''}`}
      id="cardOverlay"
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) closeOverlays();
      }}
    >
      {cardModal ? (
        <CardOverlayContent key={contentKey} gid={cardModal.gid} cid={cardModal.cid} />
      ) : (
        <div className="modal2" role="dialog" aria-modal="true">
          <div className="modal2-head">
            <div>
              <h3 id="cardModalTitle">新增卡片</h3>
              <p className="sub" id="cardModalSub">
                设置卡片的名称、地址与显示方式
              </p>
            </div>
            <div className="spacer"></div>
            <button className="btn" data-close="cardOverlay" onClick={closeOverlays}>
              关闭
            </button>
          </div>
          <form id="cardForm">
            <div id="cardFields"></div>
            <div className="modal2-actions">
              <button type="button" className="btn" data-close="cardOverlay" onClick={closeOverlays}>
                取消
              </button>
              <button type="submit" className="btn primary" id="cardSave">
                保存
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ── 导航页：分组编辑 ─────────────────────────────────────────────── */

function GroupOverlayContent({ gid }: { gid: string | null }) {
  const { navGroups, commitNavGroup, closeOverlays } = useApp();
  const group = gid ? navGroups.find((x) => x.id === gid) : undefined;
  const [name, setName] = useState(group?.name ?? '');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    commitNavGroup(gid, trimmed);
  };

  return (
    <div className="modal2" style={{ maxWidth: 460 }} role="dialog" aria-modal="true">
      <div className="modal2-head">
        <div>
          <h3 id="groupModalTitle">{group ? '编辑分组' : '新增分组'}</h3>
          <p className="sub">分组用于归类导航卡片</p>
        </div>
        <div className="spacer"></div>
        <button className="btn" data-close="groupOverlay" onClick={closeOverlays}>
          关闭
        </button>
      </div>
      <form id="groupForm" onSubmit={handleSubmit}>
        <div className="form-row">
          <label htmlFor="gname">分组名称</label>
          <input
            id="gname"
            ref={inputRef}
            placeholder="例如：常用 · 服务"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="modal2-actions">
          <button type="button" className="btn" data-close="groupOverlay" onClick={closeOverlays}>
            取消
          </button>
          <button type="submit" className="btn primary">
            保存分组
          </button>
        </div>
      </form>
    </div>
  );
}

function GroupOverlay() {
  const { groupModal, closeOverlays } = useApp();
  return (
    <div
      className={`overlay${groupModal ? ' open' : ''}`}
      id="groupOverlay"
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) closeOverlays();
      }}
    >
      {groupModal ? (
        <GroupOverlayContent key={groupModal.gid ?? 'new'} gid={groupModal.gid} />
      ) : (
        <div className="modal2" style={{ maxWidth: 460 }} role="dialog" aria-modal="true">
          <div className="modal2-head">
            <div>
              <h3 id="groupModalTitle">新增分组</h3>
              <p className="sub">分组用于归类导航卡片</p>
            </div>
            <div className="spacer"></div>
            <button className="btn" data-close="groupOverlay" onClick={closeOverlays}>
              关闭
            </button>
          </div>
          <form id="groupForm">
            <div className="form-row">
              <label htmlFor="gname">分组名称</label>
              <input id="gname" placeholder="例如：常用 · 服务" required />
            </div>
            <div className="modal2-actions">
              <button type="button" className="btn" data-close="groupOverlay" onClick={closeOverlays}>
                取消
              </button>
              <button type="submit" className="btn primary">
                保存分组
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ── Agent 自动化：模板编辑 / 执行确认 ───────────────────────────── */

function AgentTemplateOverlayContent({ editingId }: { editingId: string | null }) {
  const { agentTemplates, saveAgentTemplate, closeOverlays, showToast } = useApp();
  const tpl = editingId ? agentTemplates.find((t) => t.id === editingId) : undefined;
  const [name, setName] = useState(tpl?.name ?? '');
  const [category, setCategory] = useState(tpl?.category ?? '');
  const [mode, setMode] = useState<AgentMode>(tpl?.mode ?? 'auto');
  const [trigger, setTrigger] = useState<AgentTrigger>(tpl?.trigger ?? 'manual');
  const [prompt, setPrompt] = useState(tpl?.prompt ?? '');
  const [code, setCode] = useState(tpl?.code ?? '');

  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      showToast('请填写模板名称');
      return;
    }
    saveAgentTemplate(editingId, {
      name: trimmed,
      category: category.trim() || '其他',
      mode,
      trigger,
      prompt: prompt.trim(),
      code: code.trim(),
    });
  };

  return (
    <div className="modal2" role="dialog" aria-modal="true">
      <div className="modal2-head">
        <div>
          <h3 id="agent-template-title">{tpl ? '编辑 Agent 模板' : '新增 Agent 模板'}</h3>
          <p className="sub">提示词与代码会保存在本机，复制到 Agent 即可使用</p>
        </div>
        <div className="spacer"></div>
        <button className="btn" data-close="agent-template-overlay" onClick={closeOverlays}>
          关闭
        </button>
      </div>
      <div className="form-row">
        <label htmlFor="agent-field-name">模板名称</label>
        <input
          id="agent-field-name"
          placeholder="例如：添加今日待办"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="form-row">
        <label htmlFor="agent-field-category">分类</label>
        <input
          id="agent-field-category"
          placeholder="待办 / 会员 / 通知 / 导航"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
      </div>
      <div className="form-row">
        <label htmlFor="agent-field-mode">执行权限</label>
        <select id="agent-field-mode" value={mode} onChange={(e) => setMode(e.target.value as AgentMode)}>
          <option value="auto">自动执行</option>
          <option value="confirm">需人工确认</option>
        </select>
      </div>
      <div className="form-row">
        <label htmlFor="agent-field-trigger">触发方式</label>
        <select
          id="agent-field-trigger"
          value={trigger}
          onChange={(e) => setTrigger(e.target.value as AgentTrigger)}
        >
          <option value="manual">手动</option>
          <option value="schedule">定时</option>
          <option value="event">事件</option>
          <option value="all">全部</option>
        </select>
      </div>
      <div className="form-row">
        <label htmlFor="agent-field-prompt">提示词</label>
        <textarea
          id="agent-field-prompt"
          rows={4}
          placeholder="告诉 Agent 要做什么、何时做、边界是什么"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        ></textarea>
      </div>
      <div className="form-row">
        <label htmlFor="agent-field-code">代码模板</label>
        <textarea
          id="agent-field-code"
          rows={4}
          placeholder="window.DaydeckAgent.addTodo({...})"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        ></textarea>
      </div>
      <div className="modal2-actions">
        <button className="btn" data-close="agent-template-overlay" onClick={closeOverlays}>
          取消
        </button>
        <button className="btn primary" id="agent-save-template" onClick={save}>
          保存模板
        </button>
      </div>
    </div>
  );
}

function AgentTemplateOverlay() {
  const { agentTemplateModal, closeOverlays } = useApp();
  return (
    <div
      className={`overlay${agentTemplateModal ? ' open' : ''}`}
      id="agent-template-overlay"
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) closeOverlays();
      }}
    >
      {agentTemplateModal ? (
        <AgentTemplateOverlayContent
          key={agentTemplateModal.editingId ?? 'new'}
          editingId={agentTemplateModal.editingId}
        />
      ) : (
        <div className="modal2" role="dialog" aria-modal="true">
          <div className="modal2-head">
            <div>
              <h3 id="agent-template-title">新增 Agent 模板</h3>
              <p className="sub">提示词与代码会保存在本机，复制到 Agent 即可使用</p>
            </div>
            <div className="spacer"></div>
            <button className="btn" data-close="agent-template-overlay" onClick={closeOverlays}>
              关闭
            </button>
          </div>
          <div className="form-row">
            <label htmlFor="agent-field-name">模板名称</label>
            <input id="agent-field-name" placeholder="例如：添加今日待办" />
          </div>
          <div className="form-row">
            <label htmlFor="agent-field-category">分类</label>
            <input id="agent-field-category" placeholder="待办 / 会员 / 通知 / 导航" />
          </div>
          <div className="form-row">
            <label htmlFor="agent-field-mode">执行权限</label>
            <select id="agent-field-mode">
              <option value="auto">自动执行</option>
              <option value="confirm">需人工确认</option>
            </select>
          </div>
          <div className="form-row">
            <label htmlFor="agent-field-trigger">触发方式</label>
            <select id="agent-field-trigger">
              <option value="manual">手动</option>
              <option value="schedule">定时</option>
              <option value="event">事件</option>
              <option value="all">全部</option>
            </select>
          </div>
          <div className="form-row">
            <label htmlFor="agent-field-prompt">提示词</label>
            <textarea id="agent-field-prompt" rows={4} placeholder="告诉 Agent 要做什么、何时做、边界是什么"></textarea>
          </div>
          <div className="form-row">
            <label htmlFor="agent-field-code">代码模板</label>
            <textarea id="agent-field-code" rows={4} placeholder="window.DaydeckAgent.addTodo({...})"></textarea>
          </div>
          <div className="modal2-actions">
            <button className="btn" data-close="agent-template-overlay" onClick={closeOverlays}>
              取消
            </button>
            <button className="btn primary" id="agent-save-template">
              保存模板
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AgentConfirmOverlay() {
  const { agentConfirmId, agentTemplates, confirmAgentRun, closeOverlays } = useApp();
  const tpl = agentConfirmId ? agentTemplates.find((t) => t.id === agentConfirmId) : undefined;
  return (
    <div
      className={`overlay${agentConfirmId ? ' open' : ''}`}
      id="agent-confirm-overlay"
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) closeOverlays();
      }}
    >
      <div className="modal2" style={{ maxWidth: 520 }} role="dialog" aria-modal="true">
        <div className="modal2-head">
          <div>
            <h3>Agent 请求确认</h3>
            <p className="sub" id="agent-confirm-desc">
              {tpl ? `「${tpl.name}」需要人工确认` : '该任务需要你确认后才能执行'}
            </p>
          </div>
          <div className="spacer"></div>
          <button className="btn" data-close="agent-confirm-overlay" onClick={closeOverlays}>
            关闭
          </button>
        </div>
        <div className="step-notice" id="agent-confirm-detail">
          {tpl?.prompt ?? ''}
        </div>
        <div className="modal2-actions">
          <button className="btn" data-close="agent-confirm-overlay" onClick={closeOverlays}>
            取消
          </button>
          <button className="btn primary" id="agent-confirm-run" onClick={confirmAgentRun}>
            确认执行
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── 导航页：Agent 四步 ───────────────────────────────────────────── */

const AGENT_STEP_LABELS = ['选择文件', '选择模板', '整理预览', '批量导入'];
const NAV_AGENT_TPL_KEYS: Array<keyof typeof NAV_AGENT_TEMPLATES> = ['archive', 'subscription', 'nav'];

function NavAgentOverlay() {
  const {
    navAgentOpen,
    navAgent,
    toggleNavAgentFile,
    selectNavAgentTpl,
    updateNavAgentCell,
    navAgentNext,
    navAgentPrev,
    closeOverlays,
  } = useApp();

  const step = navAgent.step;
  const tpl = NAV_AGENT_TEMPLATES[navAgent.tpl];
  const result = navAgent.result ?? [];

  return (
    <div
      className={`overlay${navAgentOpen ? ' open' : ''}`}
      id="agentOverlay"
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) closeOverlays();
      }}
    >
      <div className="modal2" role="dialog" aria-modal="true">
        <div className="modal2-head">
          <div>
            <h3>Agent · 模板整理与批量导入</h3>
            <p className="sub">按模板把文件交给 AI 整理，确认后再批量写入 Daydeck</p>
          </div>
          <div className="spacer"></div>
          <button className="btn" data-close="agentOverlay" onClick={closeOverlays}>
            关闭
          </button>
        </div>
        <div className="steps" id="agentSteps">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className={`step-elem${i < step ? ' done' : i === step ? ' active' : ''}`}
            >
              <i></i>
            </div>
          ))}
        </div>
        <div className="step-label">
          <span id="agentStepLabel">
            {step + 1} / 4 {AGENT_STEP_LABELS[step] ?? ''}
          </span>
          <span>AI 已配置</span>
        </div>
        <div className="step-notice">
          AI 生成，需人工确认；未经确认不会写入任务、订阅、文件柜或导航页。
        </div>
        <div id="agentBody">
          {step === 0 ? (
            <div>
              {NAV_AGENT_FILES.map((file) => (
                <label key={file.id} className="file-row">
                  <input
                    type="checkbox"
                    data-file={file.id}
                    checked={navAgent.files.includes(file.id)}
                    onChange={(e) => toggleNavAgentFile(file.id, e.target.checked)}
                  />
                  <span>
                    {file.name}
                    {file.private ? ' · 私密' : ''}
                  </span>
                  <span className="file-meta">
                    {file.size} · {file.type}
                  </span>
                </label>
              ))}
            </div>
          ) : step === 1 ? (
            <div className="tpl-grid">
              {NAV_AGENT_TPL_KEYS.map((key) => {
                const entry = NAV_AGENT_TEMPLATES[key];
                return (
                  <div
                    key={key}
                    className={`tpl${navAgent.tpl === key ? ' selected' : ''}`}
                    data-tpl={key}
                    onClick={() => selectNavAgentTpl(key)}
                  >
                    <b>{entry.name}</b>
                    <span>目标：{entry.target}</span>
                  </div>
                );
              })}
            </div>
          ) : step === 2 ? (
            <table className="nav-table">
              <thead>
                <tr>
                  <th>来源文件</th>
                  {tpl.fields.map((field) => (
                    <th key={field}>{field}</th>
                  ))}
                  <th>置信度</th>
                </tr>
              </thead>
              <tbody>
                {result.map((row, ri) => (
                  <tr key={row.source}>
                    <td>{row.source}</td>
                    {row.values.map((value, ci) => (
                      <td key={ci}>
                        <input
                          className="cell-input"
                          data-r={ri}
                          data-c={ci}
                          value={value}
                          onChange={(e) => updateNavAgentCell(ri, ci, e.target.value)}
                        />
                      </td>
                    ))}
                    <td>
                      <span className="conf">{92 - ri * 3}%</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <>
              <div className="summary-stats">
                <div className="stat-box">
                  <b>{result.length}</b>
                  <span>成功导入</span>
                </div>
                <div className="stat-box">
                  <b>0</b>
                  <span>失败</span>
                </div>
                <div className="stat-box">
                  <b>0</b>
                  <span>跳过重复</span>
                </div>
              </div>
              <div className="step-notice">
                导入目标：{tpl.target} · 已按用户确认写入，可在对应模块查看。
              </div>
            </>
          )}
        </div>
        <div className="modal2-actions">
          <button className="btn" id="agentPrev" disabled={step === 0} onClick={navAgentPrev}>
            上一步
          </button>
          <button className="btn primary" id="agentNext" onClick={navAgentNext}>
            {step === 3 ? '完成' : step === 2 ? '确认批量导入' : '下一步'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── 导航页：Lumo 预留 ────────────────────────────────────────────── */

const LUMO_CONTRACT = `integrations.provider = "lumo"
integrations.status   = "reserved"

只读契约字段：
  account_id, category_id, amount_minor,
  currency, occurred_at, note, is_recurring

边界：
  · 不进入 Today 统计条
  · 不混入订阅年化与资产统计`;

function LumoOverlay() {
  const { lumoOpen, closeOverlays } = useApp();
  return (
    <div
      className={`overlay${lumoOpen ? ' open' : ''}`}
      id="lumoOverlay"
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) closeOverlays();
      }}
    >
      <div className="modal2" style={{ maxWidth: 560 }} role="dialog" aria-modal="true">
        <div className="modal2-head">
          <div>
            <h3>Lumo 记账 · 扩展入口预留</h3>
            <p className="sub">V1 仅展示契约与能力说明，不读取任何账本数据</p>
          </div>
          <div className="spacer"></div>
          <button className="btn" data-close="lumoOverlay" onClick={closeOverlays}>
            关闭
          </button>
        </div>
        <div className="step-notice">
          状态：接口预留 · 当前不可用。未来支持用户主动导出 JSON/CSV 后只读解析，不写回 Lumo。
        </div>
        <pre className="lumo-pre">{LUMO_CONTRACT}</pre>
        <div className="modal2-actions">
          <button className="btn" data-close="lumoOverlay" onClick={closeOverlays}>
            知道了
          </button>
          <button className="btn" disabled>
            启用同步（V2）
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── 全局提示 ─────────────────────────────────────────────────────── */

function Toast() {
  const { toast, undoToast } = useApp();
  return (
    <div className={`toast${toast.show ? ' show' : ''}`} id="toast">
      <span id="toast-message">{toast.message}</span>
      <button className="undo" id="undo-btn" hidden={!toast.undo} onClick={undoToast}>
        撤销
      </button>
    </div>
  );
}

export function Overlays() {
  return (
    <>
      <MainModal />
      <CardOverlay />
      <GroupOverlay />
      <AgentTemplateOverlay />
      <AgentConfirmOverlay />
      <NavAgentOverlay />
      <LumoOverlay />
      <Toast />
    </>
  );
}

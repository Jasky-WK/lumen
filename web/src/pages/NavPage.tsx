import { useState, type DragEvent } from 'react';
import { useApp } from '../app/store';
import type { NavGroup, NavItem } from '../lib/types';

const ENGINES: Array<[string, string]> = [
  ['秘塔', '秘塔AI搜索'],
  ['百度', '百度一下'],
  ['Bing', 'Bing必应'],
  ['DuckDuckGo', 'DuckDuckGo'],
  ['GitHub', 'GitHub'],
];

export function NavPage() {
  const {
    navGroups,
    managingNav,
    toggleManagingNav,
    navSearch,
    setNavSearch,
    navEngine,
    setNavEngine,
    openCardModal,
    openGroupModal,
    deleteNavGroup,
    deleteNavCard,
    moveNavCard,
    handleNavItemClick,
    openNavAgent,
    openLumo,
    showToast,
  } = useApp();

  const [draggingId, setDraggingId] = useState<string | null>(null);

  const term = navSearch.trim().toLowerCase();

  const groupOfCard = (cardId: string): NavGroup | undefined =>
    navGroups.find((group) => group.items.some((item) => item.id === cardId));

  const onCardDragOver = (event: DragEvent, gid: string, targetId: string) => {
    event.preventDefault();
    if (!managingNav || !draggingId || draggingId === targetId) return;
    const dragGroup = groupOfCard(draggingId);
    if (!dragGroup || dragGroup.id !== gid) return;
    moveNavCard(gid, draggingId, targetId);
    setDraggingId(null);
  };

  const renderCard = (group: NavGroup, item: NavItem) => {
    const isHidden = !!term && `${item.title} ${item.desc || ''}`.toLowerCase().indexOf(term) < 0;
    const dragging = draggingId === item.id;
    return (
      <div
        key={item.id}
        className={`nav-card${isHidden ? ' hidden' : ''}${dragging ? ' dragging' : ''}`}
        data-id={item.id}
        data-title={`${item.title} ${item.desc || ''}`.toLowerCase()}
        draggable={managingNav ? true : undefined}
        onDragStart={(e) => {
          if (!managingNav) return;
          setDraggingId(item.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', item.id);
        }}
        onDragEnd={() => setDraggingId(null)}
        onDragOver={(e) => onCardDragOver(e, group.id, item.id)}
        onClick={() => handleNavItemClick(group.id, item)}
      >
        <span className="nav-card-actions">
          <button
            className="mini-btn"
            data-cedit
            title="编辑"
            onClick={(e) => {
              e.stopPropagation();
              openCardModal(group.id, item.id);
            }}
          >
            ✎
          </button>
          <button
            className="mini-btn"
            data-cdel
            title="删除"
            onClick={(e) => {
              e.stopPropagation();
              deleteNavCard(group.id, item.id);
            }}
          >
            ×
          </button>
        </span>
        {item.badge ? <span className="nav-badge">{item.badge}</span> : null}
        <span className="nav-icon">{item.icon}</span>
        <span className="nav-card-title">{item.private ? '私密项目' : item.title}</span>
        <span className="nav-card-desc">{item.private ? '点击后展开' : item.desc || ''}</span>
      </div>
    );
  };

  return (
    <section className="view" id="view-nav">
      <div className="nav-hero">
        <h1>DAYDECK · 从这里开始</h1>
        <p>常用入口一站直达 · 点击卡片跳转应用或打开 NAS 链接 · 布局参考 Sunpanel</p>
        <div className="nav-actions">
          <button className="btn primary" id="nav-open-agent" onClick={openNavAgent}>
            <svg>
              <use href="#i-spark" />
            </svg>
            Agent 批量整理
          </button>
          <button className="btn" id="nav-manage" onClick={toggleManagingNav}>
            <svg>
              <use href="#i-settings" />
            </svg>
            {managingNav ? '完成管理' : '管理卡片'}
          </button>
          <button
            className="btn"
            id="nav-add-card"
            onClick={() => {
              const first = navGroups[0];
              if (first) openCardModal(first.id);
            }}
          >
            <svg>
              <use href="#i-plus" />
            </svg>
            新增卡片
          </button>
          <button className="btn" id="nav-add-group" onClick={() => openGroupModal()}>
            <svg>
              <use href="#i-plus" />
            </svg>
            新增分组
          </button>
          <button className="btn" id="nav-open-lumo" onClick={openLumo}>
            <svg>
              <use href="#i-clock" />
            </svg>
            Lumo 记账入口
          </button>
        </div>
      </div>

      <div className="search-panel">
        <div className="engines" id="nav-engines">
          {ENGINES.map(([value, label]) => (
            <div
              key={value}
              className={`engine${navEngine === value ? ' active' : ''}`}
              data-engine={value}
              onClick={() => {
                setNavEngine(value);
                showToast(`搜索引擎：${value}`);
              }}
            >
              {label}
            </div>
          ))}
        </div>
        <div className="search-row">
          <input
            id="nav-search"
            placeholder="搜索导航卡片（演示过滤已生效）"
            aria-label="搜索导航卡片"
            value={navSearch}
            onChange={(e) => setNavSearch(e.target.value)}
          />
          <button
            className="btn primary"
            id="nav-search-btn"
            onClick={() => showToast(`搜索：${navSearch || '空'}（演示过滤已生效）`)}
          >
            搜索
          </button>
        </div>
      </div>

      <main className="nav-groups" id="nav-groups">
        {navGroups.map((group) => {
          const count = group.items.filter((item) => !item.hidden).length;
          return (
            <section key={group.id} className="nav-group" data-gid={group.id}>
              <div className="nav-group-head">
                <span className="nav-group-bar"></span>
                <span className="nav-group-title">{group.name}</span>
                <span className="nav-group-count">{count} 项</span>
                <span className="nav-group-actions">
                  <button className="mini-btn" data-cadd title="在本组新增卡片" onClick={() => openCardModal(group.id)}>
                    ＋
                  </button>
                  <button className="mini-btn" data-gedit title="编辑分组" onClick={() => openGroupModal(group.id)}>
                    ✎
                  </button>
                  <button className="mini-btn" data-gdel title="删除分组" onClick={() => deleteNavGroup(group.id)}>
                    ×
                  </button>
                </span>
              </div>
              <div className="nav-grid" data-gid={group.id}>
                {group.items.map((item) => renderCard(group, item))}
              </div>
            </section>
          );
        })}
      </main>
    </section>
  );
}

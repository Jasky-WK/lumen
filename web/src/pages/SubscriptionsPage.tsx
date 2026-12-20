import { useApp } from '../app/store';
import type { Subscription } from '../lib/types';

const SUB_FILTERS: Array<[string, string]> = [
  ['all', '全部'],
  ['active', '使用中'],
  ['soon', '7 天内续费'],
  ['trial', '试用中'],
  ['paused', '已暂停'],
];

function SubscriptionCard({ sub, isHidden }: { sub: Subscription; isHidden: boolean }) {
  const { toggleSimulate, renewSubscription } = useApp();
  return (
    <article
      className={`subscription-card${sub.status === 'paused' ? ' paused' : ''}`}
      data-subscription={sub.name}
      data-monthly={sub.monthly}
      data-category={sub.category}
      data-status={sub.status}
      data-days={sub.days}
      data-renew={sub.renew}
      style={isHidden ? { display: 'none' } : undefined}
    >
      <div className="sub-head">
        <div className="sub-service">
          <div className={`service-logo ${sub.logoClass}`}>{sub.logo}</div>
          <div>
            <div className="service-name">{sub.name}</div>
            <div className="service-sub">{sub.serviceLine}</div>
          </div>
        </div>
        <span className={`sub-status ${sub.status}`}>{sub.statusLabel}</span>
      </div>
      <label className="simulate-toggle">
        <input
          type="checkbox"
          data-simulate
          checked={sub.simulate}
          onChange={(e) => toggleSimulate(sub.id, e.target.checked)}
        />{' '}
        加入省钱模拟
      </label>
      <div className="sub-price">
        {sub.priceMain} <span>{sub.priceRest}</span>
      </div>
      <div className="sub-detail">{sub.detail}</div>
      <div className="sub-meta">
        <span>{sub.metaText}</span>
        <span className="countdown">{sub.countdownText}</span>
      </div>
      <div className="sub-footer">
        <span>{sub.footerText}</span>
        <button
          className="btn small renew-btn"
          disabled={sub.buttonDisabled}
          onClick={() => renewSubscription(sub.id)}
        >
          {sub.buttonText}
        </button>
      </div>
    </article>
  );
}

export function SubscriptionsPage() {
  const {
    page,
    openModal,
    orderedSubscriptions,
    visibleSubs,
    subFilter,
    setSubFilter,
    subSearch,
    setSubSearch,
    subSort,
    toggleSubSort,
    subMonthly,
    subNext30,
    billableSubCount,
    categoryBreakdown,
    renewalTimeline,
    simulator,
    resetSimulator,
    assets,
    revealedAssets,
    assetStats,
    toggleAssetReveal,
    deleteAsset,
    copyAssetValue,
    copyAllAssets,
  } = useApp();

  const visibleIds = new Set(visibleSubs.map((s) => s.id));
  const subAnnual = subMonthly * 12;

  return (
    <section className={`view${page === 'subscriptions' ? ' active' : ''}`} id="view-subscriptions">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <i className="date-dot"></i>持续支出与权益
          </div>
          <h1>订阅与会员</h1>
          <p>在下次扣款前看清成本、续费节点与可取消项。</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" data-modal="asset" onClick={() => openModal('asset')}>
            <svg>
              <use href="#i-file" />
            </svg>
            添加资产/凭证
          </button>
          <button className="btn primary" data-modal="subscription" onClick={() => openModal('subscription')}>
            <svg>
              <use href="#i-plus" />
            </svg>
            添加订阅
          </button>
        </div>
      </div>

      <div className="tasks-summary tasks-summary-wide">
        <div className="summary-card">
          <small>月均支出</small>
          <strong id="sub-monthly">
            ¥ {subMonthly} <span className="subtle">/ 月</span>
          </strong>
        </div>
        <div className="summary-card">
          <small>年度预计</small>
          <strong id="sub-annual">¥ {subAnnual}</strong>
        </div>
        <div className="summary-card">
          <small>未来 30 天扣费</small>
          <strong id="sub-next30">
            ¥ {subNext30} <span className="subtle">/ 30 天</span>
          </strong>
        </div>
        <div className="summary-card">
          <small>活跃订阅</small>
          <strong id="sub-active">
            {billableSubCount} <span className="subtle">项</span>
          </strong>
        </div>
      </div>

      <div className="subscription-layout">
        <div className="subscription-main">
          <div className="toolbar">
            <div className="search-inline">
              <svg>
                <use href="#i-search" />
              </svg>
              <input
                id="subscription-search"
                placeholder="搜索订阅名称或分类"
                value={subSearch}
                onChange={(e) => setSubSearch(e.target.value)}
              />
            </div>
            {SUB_FILTERS.map(([value, label]) => (
              <button
                key={value}
                className={`filter-chip${subFilter === value ? ' active' : ''}`}
                data-sub-filter={value}
                onClick={() => setSubFilter(value)}
              >
                {label}
              </button>
            ))}
            <button className="btn small" id="renewal-sort" onClick={toggleSubSort}>
              <svg>
                <use href="#i-calendar" />
              </svg>
              {subSort === 'date' ? '按续费日期' : '按月均成本'}
            </button>
          </div>

          <div className="subscription-grid" id="subscription-list">
            {orderedSubscriptions.map((sub) => (
              <SubscriptionCard key={sub.id} sub={sub} isHidden={!visibleIds.has(sub.id)} />
            ))}
          </div>
          <div className="empty-state" id="subscription-empty" hidden={visibleSubs.length > 0}>
            没有符合条件的订阅。
          </div>
          <div className="simulator-bar" id="simulator-bar">
            <div>
              <strong>如果模拟器</strong>
              <small id="simulator-desc">
                {simulator.count
                  ? `已勾选 ${simulator.count} 项，取消后每月可省 ¥${simulator.monthly}`
                  : '勾选订阅卡片上的选项，立刻看到能省多少'}
              </small>
            </div>
            <div className="simulator-stats">
              <span id="simulator-count">{simulator.count} 项</span>
              <strong id="simulator-saving">¥{simulator.monthly} / 月</strong>
              <small id="simulator-year">年省 ¥{simulator.monthly * 12}</small>
            </div>
            <button className="btn small" id="simulator-reset" onClick={resetSimulator}>
              重置
            </button>
          </div>
        </div>

        <aside className="subscription-side">
          <article className="card side-insight">
            <div className="card-head">
              <div className="card-title">
                <span className="section-icon">
                  <svg>
                    <use href="#i-grid" />
                  </svg>
                </span>
                <h3>分类占比</h3>
              </div>
            </div>
            <div className="category-breakdown" id="category-breakdown">
              {categoryBreakdown.total ? (
                categoryBreakdown.rows.map((row) => (
                  <div key={row.name} className="category-row">
                    <div>
                      <span>{row.name}</span>
                      <span>¥{row.value}</span>
                    </div>
                    <div className="category-bar">
                      <i style={{ width: `${row.percent}%` }}></i>
                    </div>
                  </div>
                ))
              ) : (
                <div className="global-no-result">暂无可统计的订阅</div>
              )}
            </div>
          </article>

          <article className="card side-insight">
            <div className="card-head">
              <div className="card-title">
                <span className="section-icon">
                  <svg>
                    <use href="#i-calendar" />
                  </svg>
                </span>
                <h3>未来 30 天扣费</h3>
                <small id="timeline-total">¥{renewalTimeline.total}</small>
              </div>
            </div>
            <div className="renewal-timeline" id="renewal-timeline">
              {renewalTimeline.rows.length ? (
                renewalTimeline.rows.map((row) => (
                  <div key={row.id} className="renewal-line">
                    <span className="renewal-date">{row.date}</span>
                    <div>
                      <strong>{row.name}</strong>
                      <small>
                        {row.days} 天后 · {row.category}
                      </small>
                    </div>
                    <b>¥{row.monthly}</b>
                  </div>
                ))
              ) : (
                <div className="global-no-result">未来 30 天没有扣费</div>
              )}
            </div>
          </article>

          <article className="card side-insight">
            <div className="card-head">
              <div className="card-title">
                <span className="section-icon">
                  <svg>
                    <use href="#i-bell" />
                  </svg>
                </span>
                <h3>提醒节奏</h3>
              </div>
            </div>
            <div className="reminder-note">
              <strong>7 天前</strong>考虑要不要继续
              <br />
              <strong>3 天前</strong>对比更划算的套餐
              <br />
              <strong>1 天前</strong>最后取消机会
            </div>
          </article>
        </aside>
      </div>

      <div className="asset-section">
        <div className="asset-head">
          <div>
            <h3>资产与凭证</h3>
            <p>储值卡、软件激活码、账号密码和备注集中保管</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn small" data-modal="asset" onClick={() => openModal('asset')}>
              <svg>
                <use href="#i-plus" />
              </svg>
              添加资产
            </button>
            <button className="btn ghost small" id="asset-copy-all" onClick={() => void copyAllAssets()}>
              复制清单
            </button>
          </div>
        </div>

        <div className="asset-summary">
          <div className="summary-card">
            <small>资产总数</small>
            <strong id="asset-count">{assetStats.count}</strong>
          </div>
          <div className="summary-card">
            <small>储值余额</small>
            <strong id="asset-value">¥{assetStats.total}</strong>
          </div>
          <div className="summary-card">
            <small>含密码项</small>
            <strong id="asset-secret-count">{assetStats.secretCount}</strong>
          </div>
          <div className="summary-card">
            <small>即将到期</small>
            <strong id="asset-expiring">{assetStats.expiring}</strong>
          </div>
        </div>

        <div className="asset-grid" id="asset-grid">
          {assets.length === 0 ? (
            <div className="global-no-result">暂无资产，点击“添加资产”开始保管凭证。</div>
          ) : (
            assets.map((asset) => {
              const revealed = revealedAssets.has(asset.id);
              const password = asset.password ? (revealed ? asset.password : '••••••••') : '—';
              return (
                <article key={asset.id} className="asset-card" data-asset={asset.id}>
                  <div className="asset-card-head">
                    <div>
                      <h4>{asset.name}</h4>
                      <p>{asset.category || '未分类'}</p>
                    </div>
                    <span className="asset-type">{asset.type || '其他'}</span>
                  </div>
                  <div className="asset-field">
                    <span>账号 / 卡号</span>
                    <span>{asset.account || '—'}</span>
                  </div>
                  <div className="asset-field">
                    <span>密码 / 激活码</span>
                    <span>{password}</span>
                  </div>
                  <div className="asset-field">
                    <span>面值 / 余额</span>
                    <span>¥{Number(asset.value || 0).toFixed(2)}</span>
                  </div>
                  <div className="asset-field">
                    <span>到期日</span>
                    <span>{asset.expiry || '长期有效'}</span>
                  </div>
                  {asset.note ? <p className="asset-note">{asset.note}</p> : null}
                  <div className="asset-actions">
                    {asset.password ? (
                      <>
                        <button className="btn small" data-act="toggle" onClick={() => toggleAssetReveal(asset.id)}>
                          {revealed ? '隐藏' : '显示'}
                        </button>
                        <button
                          className="btn small"
                          data-act="copy-password"
                          onClick={() => void copyAssetValue(asset.password, '密码 / 激活码')}
                        >
                          复制密码
                        </button>
                      </>
                    ) : null}
                    {asset.account ? (
                      <button
                        className="btn small"
                        data-act="copy-account"
                        onClick={() => void copyAssetValue(asset.account, '账号')}
                      >
                        复制账号
                      </button>
                    ) : null}
                    {asset.note ? (
                      <button
                        className="btn ghost small"
                        data-act="copy-note"
                        onClick={() => void copyAssetValue(asset.note, '备注')}
                      >
                        复制备注
                      </button>
                    ) : null}
                    <button className="btn ghost small" data-act="edit" onClick={() => openModal('asset', asset.id)}>
                      编辑
                    </button>
                    <button className="btn ghost small" data-act="delete" onClick={() => deleteAsset(asset.id)}>
                      删除
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}

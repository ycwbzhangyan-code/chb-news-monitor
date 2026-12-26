/* ===== 创兴银行新闻监测系统 前端逻辑 ===== */

// 视图切换
document.querySelectorAll('.nav-link').forEach(link => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    const view = link.dataset.view;
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    link.classList.add('active');
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById('view-' + view).classList.add('active');
    if (view === 'archive') loadArchive();
    if (view === 'sources') loadSources();
    if (view === 'allnews') loadAllNews(1);
    if (view === 'stats') loadStats();
    if (view === 'wiser') loadWiser(1);
    if (view === 'targetmedia') loadTargetMedia(1);
    if (view === 'sentiment') loadSentiment();
  });
});

// ===== Wiser 2026 对标 =====
async function loadWiserStats() {
  try {
    const resp = await fetch('/api/wiser/stats');
    const d = await resp.json();
    const el = document.getElementById('wiser-overview');
    if (!el) return;
    if (!d.total) { el.innerHTML = '<div class="loading">暂无 Wiser 对标数据</div>'; return; }
    const pct = d.total ? Math.round(d.official_verified / d.total * 100) : 0;
    el.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card kpi-total"><div class="kpi-label">Wiser 全年记录</div><div class="kpi-value">${d.total}</div></div>
        <div class="kpi-card kpi-b"><div class="kpi-label">正文已核验·正式监测</div><div class="kpi-value">${d.official_verified}</div></div>
        <div class="kpi-card kpi-c"><div class="kpi-label">对标参考·未核验</div><div class="kpi-value">${d.reference_only}</div></div>
      </div>
      <div style="color:#666;font-size:13px;margin-top:10px;">记录范围：${d.date_range.from} 至 ${d.date_range.to} ｜ 来源 ${Object.keys(d.by_month||{}).length} 个月 ｜ 正文核验覆盖率 ${pct}%</div>`;
    const badge = document.getElementById('wiser-total-badge');
    if (badge) badge.textContent = `${d.total} 条`;
  } catch (e) { console.error('Wiser stats error', e); }
}

async function loadWiser(page) {
  await loadWiserStats();
  try {
    const layer = document.getElementById('wiser-layer')?.value || '';
    const q = document.getElementById('wiser-q')?.value || '';
    const params = new URLSearchParams({ page, pageSize: 50 });
    if (layer) params.set('layer', layer);
    if (q) params.set('q', q);
    const resp = await fetch('/api/wiser/list?' + params.toString());
    const d = await resp.json();
    const tbody = document.getElementById('wiser-tbody');
    if (!tbody) return;
    if (!d.items || !d.items.length) { tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">无匹配记录</td></tr>'; return; }
    const labelClass = { matched_ours: 'kpi-b', title_has_chb: 'kpi-c', wide_unverified: '' };
    tbody.innerHTML = d.items.map(x => `
      <tr>
        <td>${x.date}</td>
        <td>${escapeHtml(x.source)}</td>
        <td title="${escapeHtml(x.title)}">${escapeHtml(x.title.length > 70 ? x.title.slice(0, 70) + '…' : x.title)}</td>
        <td style="font-size:12px;">${escapeHtml(x.label)}</td>
      </tr>`).join('');
    const pages = Math.ceil(d.total / d.pageSize);
    const pag = document.getElementById('wiser-pagination');
    if (pag) pag.innerHTML = `共 ${d.total} 条 / ${pages} 页 ｜ 当前第 ${d.page} 页` +
      (d.page > 1 ? ` <button onclick="loadWiser(${d.page - 1})">上一页</button>` : '') +
      (d.page < pages ? ` <button onclick="loadWiser(${d.page + 1})">下一页</button>` : '');
  } catch (e) { console.error('Wiser list error', e); }
}

// ===== 目标媒体库 =====
async function loadTargetMediaStats() {
  try {
    const d = await (await fetch('/api/target-media/stats')).json();
    const el = document.getElementById('targetmedia-overview');
    if (!el || !d.total) return;
    const rss = d.by_status.has_rss || 0;
    const gnews = d.by_status.gnews_site || 0;
    el.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card kpi-total"><div class="kpi-label">目标媒体</div><div class="kpi-value">${d.total}</div></div>
        <div class="kpi-card kpi-b"><div class="kpi-label">有官方RSS</div><div class="kpi-value">${rss}</div></div>
        <div class="kpi-card kpi-c"><div class="kpi-label">GNews定向监测</div><div class="kpi-value">${gnews}</div></div>
        <div class="kpi-card kpi-total"><div class="kpi-label">系统总源数</div><div class="kpi-value">${d.system_total_sources}</div></div>
      </div>
      <div style="color:#666;font-size:13px;margin-top:10px;">来自 ${d.source_news_count} 条新闻 · 新增定向源 ${d.target_sources} 个 · 覆盖方式：官方RSS优先，无RSS用Google News站点限定 · 目标媒体覆盖率 100%</div>`;
    const badge = document.getElementById('targetmedia-badge');
    if (badge) badge.textContent = `${d.total} 个媒体`;
  } catch (e) { console.error('Target media stats error', e); }
}

async function loadTargetMedia(page) {
  await loadTargetMediaStats();
  try {
    const status = document.getElementById('targetmedia-status')?.value || '';
    const priority = document.getElementById('targetmedia-priority')?.value || '';
    const q = document.getElementById('targetmedia-q')?.value || '';
    const params = new URLSearchParams({ page, pageSize: 50 });
    if (status) params.set('status', status);
    if (priority) params.set('priority', priority);
    if (q) params.set('q', q);
    const d = await (await fetch('/api/target-media/list?' + params.toString())).json();
    const tbody = document.getElementById('targetmedia-tbody');
    if (!tbody) return;
    if (!d.items || !d.items.length) { tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;">无匹配媒体</td></tr>'; return; }
    const statusLabel = { has_rss: '官方RSS', gnews_site: 'GNews定向', no_auto_source: '无自动源' };
    const statusClass = { has_rss: 'verified', gnews_site: 'wiser-title', no_auto_source: 'wiser-wide' };
    const prioLabel = { high: '高', medium: '中', low: '低' };
    tbody.innerHTML = d.items.map((m, i) => {
      const seq = (d.page - 1) * d.pageSize + i + 1;
      const aliases = (m.aliases || []).filter(a => a !== m.name).slice(0, 3).join('、');
      return `<tr>
        <td>${seq}</td>
        <td style="font-weight:500;">${escapeHtml(m.name)}</td>
        <td>${m.news_count}</td>
        <td style="font-size:12px;">${escapeHtml(m.domain || '--')}</td>
        <td><span class="src-tag ${statusClass[m.coverage_status] || ''}">${statusLabel[m.coverage_status] || m.coverage_status}</span></td>
        <td>${prioLabel[m.priority] || m.priority}</td>
        <td style="font-size:11px;color:#666;">${escapeHtml(aliases)}</td>
      </tr>`;
    }).join('');
    const pages = Math.ceil(d.total / d.pageSize);
    const pag = document.getElementById('targetmedia-pagination');
    if (pag) pag.innerHTML = `共 ${d.total} 个媒体 / ${pages} 页 ｜ 当前第 ${d.page} 页` +
      (d.page > 1 ? ` <button onclick="loadTargetMedia(${d.page - 1})">上一页</button>` : '') +
      (d.page < pages ? ` <button onclick="loadTargetMedia(${d.page + 1})">下一页</button>` : '');
  } catch (e) { console.error('Target media list error', e); }
}

// 格式化日期
function formatDate(dateStr) {
  if (!dateStr) return '--';
  const d = new Date(dateStr);
  if (isNaN(d)) return dateStr;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const wd = ['日','一','二','三','四','五','六'][d.getDay()];
  return `${y}年${m}月${day}日 星期${wd}`;
}

function formatTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d)) return '';
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

// 加载系统运行状态
async function loadSystemStatus() {
  try {
    const resp = await fetch('/api/system/status');
    const data = await resp.json();
    const el = document.getElementById('system-status');
    if (!el) return;

    const lastRun = data.last_collection ? new Date(data.last_collection) : null;
    // 转换为香港时间显示
    let runTimeStr = '--';
    if (lastRun) {
      runTimeStr = new Intl.DateTimeFormat('zh-HK', {
        timeZone: 'Asia/Hong_Kong',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false,
      }).format(lastRun);
    }

    const s = data.last_run_stats || {};
    const h = data.run_health || {};
    const paid = (data.paid_subscriptions || []).map(p => {
      if (p.active) return `${p.name} 已生效`;
      return `${p.name} ${p.days_until_active} 天后生效`;
    }).join(' · ');

    // P0-3：根据运行健康状态显示不同横幅，不把采集失败显示成"今日无新闻"
    const HEALTH = {
      ok:                { icon: '✓', title: '系统运行正常 · 每日自动采集中', cls: '' },
      ok_no_hits:        { icon: '✓', title: '采集正常完成 · 今日无命中', cls: '' },
      partial_failure:   { icon: '!', title: '部分采集环节失败 · 请检查', cls: 'warn' },
      failed:            { icon: '✕', title: '采集失败 · 今日结果不可信', cls: 'error' },
    };
    const hinfo = HEALTH[h.status] || HEALTH[(!s.fetched && lastRun) ? 'failed' : 'ok'];
    let detail = `最近采集：${runTimeStr}（香港时间） · 扫描 ${s.fetched || 0} 条资讯 · 覆盖 ${s.sources || 0} 个媒体源`;
    if (h.status === 'ok_no_hits') {
      detail += ' · <strong>采集环节均正常，确认今日无正文含创兴的新闻</strong>';
    } else if (h.status === 'partial_failure' || h.status === 'failed') {
      detail += ` · <strong>${h.note || '存在失败环节'}</strong>`;
      const failed = (h.failed_steps || []).join('、');
      if (failed) detail += `（失败环节：${failed}）`;
    } else if (s.matched === 0) {
      detail += ' · 本轮暂无创兴银行相关新闻';
    } else {
      detail += ` · 命中 ${s.matched} 条`;
    }

    el.innerHTML = `
      <div class="status-icon ${hinfo.cls}">${hinfo.icon}</div>
      <div class="status-content">
        <div class="status-title ${hinfo.cls}">${hinfo.title}</div>
        <div class="status-detail">${detail}</div>
        ${paid ? `<div class="status-detail" style="margin-top:4px">付费订阅：${paid}</div>` : ''}
      </div>
    `;
  } catch (e) {
    console.error('加载系统状态失败:', e);
    const el = document.getElementById('system-status');
    if (el) el.innerHTML = '';
  }
}

// 加载最新研报
async function loadLatestReport() {
  try {
    const resp = await fetch('/api/report/latest');
    const data = await resp.json();

    if (data.error) {
      document.getElementById('empty-state').style.display = 'block';
      document.getElementById('kpi-total').textContent = '0';
      document.getElementById('kpi-b').textContent = '0';
      document.getElementById('kpi-c').textContent = '0';
      document.getElementById('report-date').textContent = '暂无数据';
      return;
    }

    // KPI
    document.getElementById('kpi-total').textContent = data.stats.total;
    document.getElementById('kpi-b').textContent = data.stats.B;
    document.getElementById('kpi-c').textContent = data.stats.C;

    // 报告日期
    document.getElementById('report-date').innerHTML =
      `<strong>${formatDate(data.report_date)}</strong> · 生成于 ${formatTime(data.generated_at) || '自动'}`;

    // 摘要
    document.getElementById('report-summary').textContent = data.summary || '';

    // 渲染各分级
    renderTier('B', data.tiers.B);
    renderTier('C', data.tiers.C);

    if (data.stats.total === 0) {
      document.getElementById('empty-state').style.display = 'block';
    } else {
      document.getElementById('empty-state').style.display = 'none';
    }
  } catch (e) {
    console.error('加载研报失败:', e);
    document.getElementById('report-date').textContent = '加载失败，请刷新重试';
  }
}

function renderTier(tier, items) {
  const section = document.getElementById('section-' + tier.toLowerCase());
  const list = document.getElementById('list-' + tier.toLowerCase());
  const count = document.getElementById('count-' + tier.toLowerCase());

  if (!items || items.length === 0) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  count.textContent = items.length;
  list.innerHTML = items.map(item => renderNewsItem(item, tier)).join('');
}

function renderNewsItem(item, tier) {
  const desc = item.description || '';
  const descShort = desc.length > 300 ? desc.substring(0, 300) + '...' : desc;
  return `
    <div class="news-item">
      <div class="news-title">
        ${item.link ? `<a href="${item.link}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a>` : escapeHtml(item.title)}
      </div>
      <div class="news-meta">
        <span class="news-source">${escapeHtml(item.source_name || '未知来源')}</span>
        <span class="news-date">${formatDate(item.pub_date)} ${formatTime(item.pub_date)}</span>
        <span class="news-tier-tag ${tier}">${tier}</span>
        ${item.tier_reason ? `<span>${escapeHtml(item.tier_reason)}</span>` : ''}
      </div>
      ${descShort ? `<div class="news-desc">${escapeHtml(descShort)}</div>` : ''}
    </div>
  `;
}

function escapeHtml(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// 加载归档
async function loadArchive() {
  try {
    const resp = await fetch('/api/reports/list?limit=30');
    const list = await resp.json();
    const container = document.getElementById('archive-list');

    if (!list || list.length === 0) {
      container.innerHTML = '<div class="loading">暂无归档报告</div>';
      return;
    }

    container.innerHTML = list.map(r => {
      const tierClass = r.b_count > 0 ? 'has-b' : 'has-c';
      return `
        <div class="archive-item ${tierClass}" onclick="loadArchiveReport('${r.report_date}')">
          <div class="archive-item-date">${formatDate(r.report_date)}</div>
          <div class="archive-item-stats">
            <span>总计 ${r.total_items} 条</span>
            <span style="color:var(--c-b)">B: ${r.b_count}</span>
            <span style="color:var(--c-c)">C: ${r.c_count}</span>
          </div>
          ${r.summary ? `<div class="archive-item-summary">${escapeHtml(r.summary.substring(0, 200))}</div>` : ''}
        </div>
      `;
    }).join('');
  } catch (e) {
    console.error('加载归档失败:', e);
  }
}

async function loadArchiveReport(date) {
  // 切换到dashboard视图并加载该日期报告
  document.querySelector('.nav-link[data-view="dashboard"]').click();
  try {
    const resp = await fetch(`/api/report/${date}`);
    const data = await resp.json();
    if (data && !data.error) {
      document.getElementById('kpi-total').textContent = data.stats.total;
      document.getElementById('kpi-b').textContent = data.stats.B;
      document.getElementById('kpi-c').textContent = data.stats.C;
      document.getElementById('report-date').innerHTML =
        `<strong>${formatDate(data.report_date)}</strong>（历史归档）`;
      document.getElementById('report-summary').textContent = data.summary || '';
      renderTier('B', data.tiers.B);
      renderTier('C', data.tiers.C);
      document.getElementById('empty-state').style.display = 'none';
    }
  } catch (e) {
    console.error('加载历史报告失败:', e);
  }
}

// 媒体源分页状态
let sourcesCurrentPage = 1;
let sourcesTotalPages = 1;
let sourcesPageSize = 50;

// 加载媒体源状态（分页版）
async function loadSources(page) {
  if (page) sourcesCurrentPage = page;
  const catFilter = document.getElementById('sources-cat-filter')?.value || '';
  const rssOnly = document.getElementById('sources-rss-only')?.checked ? '1' : '';

  try {
    const params = new URLSearchParams({
      page: sourcesCurrentPage,
      pageSize: sourcesPageSize,
    });
    if (catFilter) params.set('cat', catFilter);
    if (rssOnly) params.set('rssOnly', '1');

    const resp = await fetch(`/api/sources/status?${params}`);
    const data = await resp.json();

    sourcesTotalPages = data.totalPages || 1;

    // 总数徽章
    const badge = document.getElementById('sources-total-badge');
    if (badge) badge.textContent = `共 ${data.total_sources || data.total} 源`;

    // 分类下拉框（仅首次加载）
    const catSelect = document.getElementById('sources-cat-filter');
    if (catSelect && catSelect.options.length <= 1 && data.categories) {
      for (const [key, label] of Object.entries(data.categories)) {
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = label;
        catSelect.appendChild(opt);
      }
    }

    // 汇总
    document.getElementById('sources-summary').innerHTML = `
      <div class="summary-card">
        <div class="summary-label">媒体源总数</div>
        <div class="summary-value">${data.total_sources || data.total}</div>
      </div>
      <div class="summary-card">
        <div class="summary-label">有RSS地址</div>
        <div class="summary-value">${data.with_rss}</div>
      </div>
      <div class="summary-card">
        <div class="summary-label">当前显示</div>
        <div class="summary-value">${data.sources.length}</div>
      </div>
    `;

    // 页面信息
    const pageInfo = document.getElementById('sources-page-info');
    if (pageInfo) {
      pageInfo.textContent = `第 ${sourcesCurrentPage}/${sourcesTotalPages} 页 (每页${sourcesPageSize}条)`;
    }

    // 表格
    const tbody = document.getElementById('sources-tbody');
    tbody.innerHTML = data.sources.map(s => {
      const st = s.status;
      let statusBadge;
      if (s.rss && s.rss.length > 0) {
        if (!st) {
          statusBadge = '<span class="status-badge status-no_rss">待采集</span>';
        } else if (st.consecutive_fails === 0) {
          statusBadge = '<span class="status-badge status-ok">正常</span>';
        } else {
          statusBadge = `<span class="status-badge status-error">失败(${st.consecutive_fails})</span>`;
        }
      } else {
        statusBadge = '<span class="status-badge status-no_rss">无RSS</span>';
      }
      const totalHits = st ? st.total_hits : 0;
      const catLabel = s.cat_name || s.cat || '--';
      return `
        <tr>
          <td>${s.id}</td>
          <td>${escapeHtml(s.name)}</td>
          <td>${escapeHtml(catLabel)}</td>
          <td>${s.lang || '--'}</td>
          <td>${s.rss ? '<span style="color:#155724">RSS</span>' : '—'}</td>
          <td>${totalHits}</td>
          <td>${statusBadge}</td>
        </tr>
      `;
    }).join('');

    // 分页按钮
    renderSourcesPagination();

  } catch (e) {
    console.error('加载媒体源失败:', e);
  }
}

function renderSourcesPagination() {
  const container = document.getElementById('sources-pagination');
  if (!container) return;

  const cur = sourcesCurrentPage;
  const total = sourcesTotalPages;
  let html = '';

  // 上一页
  html += `<button class="page-btn" ${cur <= 1 ? 'disabled' : ''} onclick="loadSources(${cur - 1})">上一页</button>`;

  // 页码按钮（最多显示7个）
  let startPage = Math.max(1, cur - 3);
  let endPage = Math.min(total, startPage + 6);
  if (endPage - startPage < 6) startPage = Math.max(1, endPage - 6);

  if (startPage > 1) {
    html += `<button class="page-btn" onclick="loadSources(1)">1</button>`;
    if (startPage > 2) html += '<span class="page-info">...</span>';
  }

  for (let i = startPage; i <= endPage; i++) {
    html += `<button class="page-btn ${i === cur ? 'active' : ''}" onclick="loadSources(${i})">${i}</button>`;
  }

  if (endPage < total) {
    if (endPage < total - 1) html += '<span class="page-info">...</span>';
    html += `<button class="page-btn" onclick="loadSources(${total})">${total}</button>`;
  }

  // 下一页
  html += `<button class="page-btn" ${cur >= total ? 'disabled' : ''} onclick="loadSources(${cur + 1})">下一页</button>`;

  container.innerHTML = html;
}

// 搜索
async function doSearch() {
  const q = document.getElementById('search-input').value.trim();
  if (!q) return;

  const container = document.getElementById('search-results');
  container.innerHTML = '<div class="loading">搜索中...</div>';

  try {
    const resp = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
    const data = await resp.json();

    if (!data.items || data.items.length === 0) {
      container.innerHTML = '<div class="loading">未找到匹配的新闻</div>';
      return;
    }

    container.innerHTML = data.items.map(item =>
      renderNewsItem(item, item.tier || 'C')
    ).join('');
  } catch (e) {
    container.innerHTML = '<div class="loading">搜索失败</div>';
  }
}

document.getElementById('search-input').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') doSearch();
});

// ===== 全部新闻 =====
let allNewsCurrentPage = 1;
let allNewsTotalPages = 1;
let allNewsPageSize = 50;

async function loadAllNews(page) {
  if (page) allNewsCurrentPage = page;
  const tier = document.getElementById('allnews-tier-filter')?.value || 'all';
  const sort = document.getElementById('allnews-sort')?.value || 'date_desc';
  const prov = document.getElementById('allnews-prov-filter')?.value || 'all';

  try {
    const params = new URLSearchParams({
      page: allNewsCurrentPage,
      pageSize: allNewsPageSize,
      sort: sort,
      tier: tier,
      provenance: prov,
    });
    const resp = await fetch(`/api/news/all?${params}`);
    const data = await resp.json();

    allNewsTotalPages = data.totalPages || 1;
    const badge = document.getElementById('allnews-total-badge');
    if (badge) badge.textContent = `共 ${data.total} 条`;

    const pageInfo = document.getElementById('allnews-page-info');
    if (pageInfo) pageInfo.textContent = `第 ${allNewsCurrentPage}/${allNewsTotalPages} 页`;

    const tbody = document.getElementById('allnews-tbody');
    tbody.innerHTML = data.items.map((item, i) => {
      const seq = (allNewsCurrentPage - 1) * allNewsPageSize + i + 1;
      const tierClass = item.tier === 'B' ? 'tier-badge-b' : 'tier-badge-c';
      const titleHtml = item.link
        ? `<a href="${item.link}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a>`
        : escapeHtml(item.title);
      let statusHtml;
      if (item.provenance === 'broad_scan') {
        statusHtml = '<span class="src-tag broadscan">广撒网自主发现</span> ' +
          '<span class="src-tag verified">正文已核验含创兴</span>';
      } else if (item.provenance === 'wiser_archive') {
        // Wiser 归档：按分层给出核验状态标签
        const layerMap = {
          matched_ours: '<span class="src-tag verified">正文已核验含创兴</span>',
          title_has_chb: '<span class="src-tag wiser-title">Wiser·标题含创兴·未核验</span>',
          wide_unverified: '<span class="src-tag wiser-wide">Wiser·宽口径·未核验</span>',
        };
        statusHtml = `<span class="src-tag wiser-archive">Wiser归档</span> ` +
          (layerMap[item.wiser_layer] || `<span class="src-tag wiser-wide">${escapeHtml(item.wiser_label || 'Wiser归档')}</span>`);
      } else {
        statusHtml = item.body_verified
          ? '<span class="src-tag verified">正文已核验含创兴</span>'
          : '<span class="src-tag ours">我方采集</span>';
      }
      return `<tr>
        <td>${seq}</td>
        <td class="news-date-cell">${item.date_normalized || '--'}</td>
        <td><span class="tier-badge ${tierClass}">${item.tier}</span></td>
        <td class="news-title-cell">${titleHtml}</td>
        <td class="news-source-cell">${escapeHtml(item.source_name)}</td>
        <td class="news-status-cell">${statusHtml}</td>
      </tr>`;
    }).join('');

    renderAllNewsPagination();
  } catch (e) {
    console.error('加载全部新闻失败:', e);
  }
}

function renderAllNewsPagination() {
  const container = document.getElementById('allnews-pagination');
  if (!container) return;
  const cur = allNewsCurrentPage;
  const total = allNewsTotalPages;
  let html = '';
  html += `<button class="page-btn" ${cur <= 1 ? 'disabled' : ''} onclick="loadAllNews(${cur - 1})">上一页</button>`;
  let startPage = Math.max(1, cur - 3);
  let endPage = Math.min(total, startPage + 6);
  if (endPage - startPage < 6) startPage = Math.max(1, endPage - 6);
  if (startPage > 1) {
    html += `<button class="page-btn" onclick="loadAllNews(1)">1</button>`;
    if (startPage > 2) html += '<span class="page-info">...</span>';
  }
  for (let i = startPage; i <= endPage; i++) {
    html += `<button class="page-btn ${i === cur ? 'active' : ''}" onclick="loadAllNews(${i})">${i}</button>`;
  }
  if (endPage < total) {
    if (endPage < total - 1) html += '<span class="page-info">...</span>';
    html += `<button class="page-btn" onclick="loadAllNews(${total})">${total}</button>`;
  }
  html += `<button class="page-btn" ${cur >= total ? 'disabled' : ''} onclick="loadAllNews(${cur + 1})">下一页</button>`;
  container.innerHTML = html;
}

// 导出新闻
function exportNews(format) {
  window.open(`/api/news/export?format=${format}`, '_blank');
}

// ===== 数据统计 =====
async function loadStats() {
  try {
    // 全局统计
    const [statsResp, dailyResp] = await Promise.all([
      fetch('/api/stats'),
      fetch('/api/stats/daily'),
    ]);
    const stats = await statsResp.json();
    const daily = await dailyResp.json();

    // 概览卡片
    const overview = document.getElementById('stats-overview');
    overview.innerHTML = `
      <div class="stats-cards">
        <div class="stats-card stats-card-total">
          <div class="stats-label">新闻总数</div>
          <div class="stats-value">${stats.total_items}</div>
        </div>
        <div class="stats-card stats-card-b">
          <div class="stats-label">B类·重要新闻</div>
          <div class="stats-value">${(stats.tier_breakdown.find(t => t.tier === 'B') || {}).count || 0}</div>
        </div>
        <div class="stats-card stats-card-c">
          <div class="stats-label">C类·例行提及</div>
          <div class="stats-value">${(stats.tier_breakdown.find(t => t.tier === 'C') || {}).count || 0}</div>
        </div>
        <div class="stats-card stats-card-days">
          <div class="stats-label">监测天数</div>
          <div class="stats-value">${daily.total_days}</div>
        </div>
        <div class="stats-card stats-card-range">
          <div class="stats-label">监测日期范围</div>
          <div class="stats-value-text">${daily.daily.length > 0 ? daily.daily[daily.daily.length-1].date + ' ~ ' + daily.daily[0].date : '--'}</div>
        </div>
        <div class="stats-card stats-card-reports">
          <div class="stats-label">报告总数</div>
          <div class="stats-value">${stats.total_reports}</div>
        </div>
      </div>
    `;

    // 按日统计表
    const dailyEl = document.getElementById('stats-daily');
    dailyEl.innerHTML = `
      <h3 class="stats-section-title">每日新闻统计</h3>
      <table class="stats-table">
        <thead>
          <tr><th>日期</th><th>总数</th><th>B类</th><th>C类</th><th>占比</th></tr>
        </thead>
        <tbody>
          ${daily.daily.map(d => {
            const bPct = d.total > 0 ? Math.round(d.B / d.total * 100) : 0;
            return `<tr>
              <td>${d.date}</td>
              <td><strong>${d.total}</strong></td>
              <td style="color:var(--c-b)">${d.B}</td>
              <td style="color:var(--c-c)">${d.C}</td>
              <td>B占${bPct}%</td>
            </tr>`;
          }).join('')}
        </tbody>
        <tfoot>
          <tr style="font-weight:bold;background:#f5f7fa;">
            <td>合计</td>
            <td>${daily.total_items}</td>
            <td>${daily.daily.reduce((s,d) => s + d.B, 0)}</td>
            <td>${daily.daily.reduce((s,d) => s + d.C, 0)}</td>
            <td>—</td>
          </tr>
        </tfoot>
      </table>
    `;

    // 来源统计
    const sourcesEl = document.getElementById('stats-sources');
    sourcesEl.innerHTML = `
      <h3 class="stats-section-title">新闻来源TOP20</h3>
      <table class="stats-table">
        <thead>
          <tr><th>#</th><th>来源</th><th>新闻数</th><th>占比</th></tr>
        </thead>
        <tbody>
          ${(stats.top_sources || []).map((s, i) => {
            const pct = stats.total_items > 0 ? (s.count / stats.total_items * 100).toFixed(1) : 0;
            return `<tr>
              <td>${i + 1}</td>
              <td>${escapeHtml(s.source_name)}</td>
              <td><strong>${s.count}</strong></td>
              <td>${pct}%</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;

  } catch (e) {
    console.error('加载统计数据失败:', e);
    document.getElementById('stats-overview').innerHTML = '<div class="loading">加载失败，请刷新重试</div>';
  }
}

// 手动触发采集
async function runFetch() {
  const btn = document.getElementById('btn-refresh');
  btn.disabled = true;
  btn.querySelector('span').textContent = '采集中...';

  try {
    await fetch('/api/fetch/run', { method: 'POST' });
    // 等5秒后刷新数据
    setTimeout(() => {
      loadLatestReport();
      btn.disabled = false;
      btn.querySelector('span').textContent = '刷新';
    }, 5000);
  } catch (e) {
    btn.disabled = false;
    btn.querySelector('span').textContent = '刷新';
  }
}

document.getElementById('btn-refresh').addEventListener('click', runFetch);

// 初始加载
loadLatestReport();
loadSystemStatus();

// ===== 网民舆情看板（与新闻看板独立）=====
const SENT_LABEL = { critical: '严重预警', negative: '负面', neutral: '中性', positive: '正面', pending: '待分析' };
const SENT_STATUS = { pending: '待评估', escalated: '需回应/转交', responded: '已回应', archived: '已归档' };
const SENT_PLAT = { instagram: 'Instagram', facebook: 'Facebook', baby_kingdom: '亲子王国',
  xiaohongshu: '小红书', threads: 'Threads', x: 'X', lihkg: '连登', discuss: '讨论区',
  linkedin: 'LinkedIn', wechat: '微信', manual: '人工补录',
  flyert: '飞客茶馆', hongkongcard: 'HongKongCard', google_maps: 'Google 地图',
  localhongkong: 'LocalHongKong' };
let SENT_ITEMS = [];

async function loadSentiment() {
  const params = new URLSearchParams({ limit: 150 });
  const plat = document.getElementById('sent-platform')?.value;
  const sent = document.getElementById('sentiment')?.value;
  const st = document.getElementById('sent-status')?.value;
  const q = document.getElementById('sent-q')?.value.trim();
  const ugc = document.getElementById('sent-ugconly')?.checked;
  if (plat) params.set('platform', plat);
  if (sent) params.set('sentiment', sent);
  if (st) params.set('status', st);
  if (q) params.set('q', q);
  if (ugc) params.set('ugcOnly', '1');

  try {
    const [statsResp, listResp] = await Promise.all([
      fetch('/api/sentiment/stats'), fetch('/api/sentiment/list?' + params.toString())
    ]);
    const stats = await statsResp.json();
    const data = await listResp.json();
    document.getElementById('sent-kpi-total').textContent = stats.total ?? 0;
    document.getElementById('sent-kpi-neg').textContent = `${stats.negative ?? 0} / ${stats.critical ?? 0}`;
    document.getElementById('sent-kpi-ocr').textContent = stats.ocr_hits ?? 0;
    document.getElementById('sent-kpi-today').textContent = stats.today ?? 0;
    document.getElementById('sent-meta').textContent = `显示 ${data.total} 条 · 更新于 ${stats.generated_at ? stats.generated_at.slice(0, 16).replace('T', ' ') : '-'}`;

    const sel = document.getElementById('sent-platform');
    if (sel && sel.options.length <= 1) {
      sel.innerHTML = '<option value="">全部平台</option>' + Object.entries(stats.platforms || {})
        .map(([k, v]) => `<option value="${escapeHtml(k)}">${escapeHtml(SENT_PLAT[k] || k)} (${v})</option>`).join('');
      sel.value = plat || '';
    }

    SENT_ITEMS = data.items || [];
    const el = document.getElementById('sentiment-list');
    if (!SENT_ITEMS.length) { el.innerHTML = '<div class="loading">暂无符合条件的舆情</div>'; return; }
    el.innerHTML = SENT_ITEMS.map(r => {
      const cls = r.sentiment === 'critical' ? 'crit' : (r.sentiment === 'negative' ? 'neg' : '');
      const isOcr = String(r.content || '').includes('[圖片OCR命中品牌]');
      const content = String(r.content || '').replace('[圖片OCR命中品牌]', '').trim();
      return `<div class="sent-post ${cls}">
        <div class="sent-meta-row">
          <span class="sent-chip sent-${escapeHtml(r.sentiment || 'pending')}">${SENT_LABEL[r.sentiment] || '待分析'}</span>
          <span>${escapeHtml(SENT_PLAT[r.platform] || r.platform)}</span>
          <span>${escapeHtml(r.author_masked || '匿名')}</span>
          <span>${r.posted_at ? r.posted_at.slice(0, 16).replace('T', ' ') : ''}</span>
          <span class="sent-score">烈度 ${r.negative_score || 0}
            <span class="sent-score-bar"><i style="width:${Math.min(100, r.negative_score || 0)}%"></i></span></span>
          <span class="sent-chip sent-pending">${SENT_STATUS[r.status] || r.status || '待评估'}</span>
          ${isOcr ? '<span class="sent-chip sent-ocr">图片OCR命中</span>' : ''}
          ${r.is_ugc === false ? '<span class="sent-chip sent-official">官方/非UGC</span>' : ''}
          ${r.url ? `<a href="${escapeHtml(r.url)}" target="_blank" rel="noopener">查看原帖 ↗</a>` : ''}
        </div>
        <div class="sent-content">${escapeHtml(content)}</div>
        ${r.one_liner ? `<div class="sent-oneliner"><b>一句话总结：</b>${escapeHtml(r.one_liner)}</div>` : ''}
        ${r.reply_suggestion ? `<div class="sent-reply"><b>回应口径建议：</b>${escapeHtml(r.reply_suggestion)}</div>` : ''}
        <div class="sent-tags">${(r.tags || []).map(t => `<span class="sent-tag">${escapeHtml(t)}</span>`).join('')}</div>
      </div>`;
    }).join('');
  } catch (e) {
    console.error('加载舆情失败', e);
    document.getElementById('sentiment-list').innerHTML = '<div class="loading">加载失败，请刷新重试</div>';
  }
}

function toggleManualForm() {
  const el = document.getElementById('sent-manual-form');
  if (el) el.style.display = (el.style.display === 'none') ? 'block' : 'none';
}

async function submitManualSentiment() {
  const content = (document.getElementById('manual-content')?.value || '').trim();
  const url = (document.getElementById('manual-url')?.value || '').trim();
  const platform = document.getElementById('manual-platform')?.value || 'manual';
  const author = (document.getElementById('manual-author')?.value || '').trim();
  const msg = document.getElementById('manual-msg');
  const btn = document.getElementById('manual-submit');
  if (!content) { msg.textContent = '请先粘贴点评原文'; msg.className = 'sent-manual-msg err'; return; }
  if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }
  msg.textContent = '正在校验、去重并调用 AI 分析…'; msg.className = 'sent-manual-msg';
  try {
    const r = await fetch('/api/sentiment/manual', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, url, platform, author: author || null }),
    });
    const d = await r.json();
    if (!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`);
    msg.textContent = `✓ 已入库（${SENT_LABEL[d.item?.sentiment] || d.item?.sentiment} · AI: ${d.ai_mode}）。GitHub 已更新，约 30-60 秒后线上生效，请稍后刷新。`;
    msg.className = 'sent-manual-msg ok';
    ['manual-content', 'manual-url', 'manual-author'].forEach(id => { const e = document.getElementById(id); if (e) e.value = ''; });
    setTimeout(() => loadSentiment(), 4000);
  } catch (e) {
    msg.textContent = '✗ ' + e.message;
    msg.className = 'sent-manual-msg err';
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '入库并 AI 打标'; }
  }
}

function exportSentimentCSV() {
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const cols = [['平台', 'platform'], ['脱敏昵称', 'author_masked'], ['情绪', 'sentiment'],
    ['负面烈度', 'negative_score'], ['业务标签', 'tags'], ['一句话总结', 'one_liner'],
    ['回应口径', 'reply_suggestion'], ['状态', 'status'], ['原文', 'content'],
    ['原帖链接', 'url'], ['发布时间', 'posted_at']];
  const lines = [cols.map(c => q(c[0])).join(',')].concat(
    SENT_ITEMS.map(r => cols.map(c => q(Array.isArray(r[c[1]]) ? r[c[1]].join('、') : r[c[1]])).join(',')));
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'chb_sentiment_posts.csv'; a.click();
}

#!/usr/bin/env node
/**
 * 2026-12-30 更新：
 *  1) 补录 12/29 傍晚 hket 稿（Google News 交叉核对发现，正文含创兴）：
 *     inews 4247893《【港元定存】盤點12月新推港元定存息最高18厘 拆解銀行「乾塘」急撲353億未掀搶存戰玄機》
 *     正文「創興5連加：累升3個月0.45厘至3.7厘」；datePublished 2026-12-29T17:04:52+08:00。
 *     （12/30 06:59 GNews 再抓到的 wealth 4247648《8大高息遺珠》datePublished 为 12/29 17:00，已由
 *      hket 站内搜索入库并记 12/29，不重复。）
 *  2) 每日流程「更新最近 7 天报告」会重存报告并冲掉 run_health：从 HEAD 恢复 12/26、12/28、12/29。
 *  3) 重建 12/29、12/30 报告；12/30 截至本次更新暂无新稿。
 * 幂等：按文章 ID / 链接判重。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { getReportForDate, saveDailyReport } = require('../src/services/reportBuilder');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const REPORTS = path.join(ROOT, 'data', 'reports.json');
const NOW = new Date().toISOString();

const ITEM = {
  key: 'hket_4247893',
  url: 'https://inews.hket.com/article/4247893/',
  title: '【港元定存】盤點12月新推港元定存息最高18厘 拆解銀行「乾塘」急撲353億未掀搶存戰玄機',
  pub_date: '2026-12-29',
  source_name: '香港經濟日報',
  source_id: 's0160',
  source_cat: 'hk_business',
  evidence: '創興5連加：累升3個月0.45厘至3.7厘（港元定存加息盤點段落；發布時間 2026/12/29 17:04）',
  reason: '港元定存·创兴5连加，3个月累升至3.7厘',
  scope: 'article',
};

// ---------- 1) 补录 ----------
const news = JSON.parse(fs.readFileSync(NEWS, 'utf8'));
const norm = s => String(s || '').replace(/[\s，。：、｜|「」《》（）()【】\[\].,…*]/g, '').toLowerCase();
const articleIdOf = u => (String(u || '').match(/\/article\/(\d+)/) || [])[1] || '';
const existIds = new Set(news.map(n => articleIdOf(n.link)).filter(Boolean));
const existUrls = new Set(news.map(n => String(n.link || '').replace(/\/$/, '')));
const existTitles = new Set(news.map(n => norm(n.title)));
let added = 0;
if (existIds.has('4247893') || existUrls.has(ITEM.url.replace(/\/$/, '')) || existTitles.has(norm(ITEM.title))) {
  console.log('跳过（已存在）', ITEM.key);
} else {
  news.push({
    id: news.length + 1,
    hash: crypto.createHash('sha1').update(ITEM.url + '|' + ITEM.pub_date).digest('hex'),
    title: ITEM.title,
    link: ITEM.url,
    description: '原文正文核验：' + ITEM.evidence,
    source_id: ITEM.source_id,
    source_name: ITEM.source_name,
    source_cat: ITEM.source_cat,
    lang: 'CH',
    pub_date: ITEM.pub_date,
    fetch_date: NOW,
    tier: 'C',
    tier_reason: ITEM.reason,
    body_verified: true,
    body_scope: ITEM.scope,
    body_verified_at: NOW,
    verified_by: 'body',
    status: 'active',
    provenance: 'catchup_gnews_1230',
    created_at: NOW,
  });
  added++;
  console.log('入库', ITEM.pub_date, ITEM.key, ITEM.title.slice(0, 40));
}
news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
news.forEach((n, i) => { n.id = i + 1; });
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log(`新增 ${added} 条 | 主库 ${news.length} 条 | active ${news.filter(n => n.status === 'active').length}`);

// ---------- 2) 恢复 run_health ----------
const reports = JSON.parse(fs.readFileSync(REPORTS, 'utf-8'));
const head = JSON.parse(execFileSync('git', ['show', 'HEAD:data/reports.json'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }).toString('utf8'));
const headMap = new Map(head.map(x => [x.report_date, x]));
for (const d of ['2026-12-26', '2026-12-28', '2026-12-29']) {
  const o = headMap.get(d);
  const c = reports.find(x => x.report_date === d);
  if (o && o.run_health && c && !c.run_health) {
    c.run_health = o.run_health;
    console.log('恢复 run_health:', d);
  }
}
// 12/29 的运行健康说明补上 12/29 傍晚两条 hket 稿
{
  const c = reports.find(x => x.report_date === '2026-12-29');
  if (c && c.run_health) {
    const note = '12/29 本地全量采集（Actions 的 hket 通道仍被拦，本地跑全流程）：rss 653/717 源正常、命中 2584；hket 站内搜索新增 1 条（12/28 創興銀行港元定存最高10厘 2027版）；Google News 交叉核对补录 3 条（12/28 hket 期間限定激賞25厘倒數、12/28 hket 28大銀行比較、12/29 明報 創興3個月美元定存4.35厘）；12/29 当日 1 条（明報）。另完成两项系统改进：①聚焦监测上线——4275 源中每日实抓 256 个唯一源（聚焦 232 + 发现雷达 24），暂停 348 个从未报道/死链源（保留在库 90 天复检）、合并重复源 148 个、3523 个无 RSS 原库条目仅存档；②内地扩容——新增 42 个内地媒体/机构源，并补录 4 条内地报道。12/30 更新：补录 12/29 傍晚 hket 两条——4247648《8大高息遺珠》創興銀行3.7厘（全新客戶50萬元起存，hket 站内搜索 12/30 凌晨入库）、4247893《盤點12月新推港元定存息最高18厘》創興5連加至3.7厘（Google News 交叉核对补录）';
    if (!/4247893/.test(c.run_health.note || '')) c.run_health.note = note;
  }
}
// 12/30：采集正常但当日暂无新稿（本次新增 1 条属 12/29 傍晚稿）
{
  const c = reports.find(x => x.report_date === '2026-12-30');
  if (c) {
    c.run_health = {
      run_at: new Date().toISOString(),
      steps: JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'run_health.json'), 'utf-8')).steps || [],
      status: 'ok_no_hits',
      failed_steps: [],
      note: '12/30 本地全量采集：rss 255/256 源正常、命中 2506；hket 站内搜索扫描 170 篇、新增 1 条（4247648《8大高息遺珠》創興銀行3.7厘，發布時間 2026/12/29 17:00，已计入 12/29 日报）；Google News 交叉核对补录 1 条（4247893《盤點12月新推港元定存息最高18厘》創興5連加至3.7厘，12/29 17:04，已计入 12/29 日报）；其余环节 0 新增。12/30 截至 09:50 暂无新稿。',
    };
  }
}
fs.writeFileSync(REPORTS, JSON.stringify(reports, null, 2));

// ---------- 3) 重建 12/29、12/30 ----------
const byDate = new Map(reports.map(r => [r.report_date, r]));
for (const d of ['2026-12-29', '2026-12-30']) {
  const prev = byDate.get(d);
  const report = getReportForDate(d);
  if (!report) { console.log('无报告', d); continue; }
  if (prev && prev.run_health) report.run_health = prev.run_health;
  saveDailyReport(report);
  console.log('  ✓ ' + d + ' → ' + report.stats.total + ' 条 (B' + report.stats.B + '/C' + report.stats.C + ')');
}
const after = JSON.parse(fs.readFileSync(REPORTS, 'utf-8'));
for (const x of [...after].sort((a, b) => a.report_date.localeCompare(b.report_date)).slice(-6)) {
  console.log(x.report_date, JSON.stringify(x.stats), 'health:', x.run_health ? x.run_health.status : '-');
}

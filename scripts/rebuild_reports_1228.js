#!/usr/bin/env node
/**
 * 2026-12-28：只重建本次新增条目涉及的日期报告（12/18、12/21、12/22、12/24、12/25、12/26），
 * 并保留各日期原有 run_health（若原报告带）。不动其它日期。
 */
const fs = require('fs');
const path = require('path');
const { getReportForDate, saveDailyReport } = require('../src/services/reportBuilder');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const REPORTS = path.join(ROOT, 'data', 'reports.json');

const news = JSON.parse(fs.readFileSync(NEWS, 'utf-8'));
const reports = JSON.parse(fs.readFileSync(REPORTS, 'utf-8'));
const byDate = new Map(reports.map(r => [r.report_date, r]));

const TODAY = '2026-12-28';
const touched = new Set(news
  .filter(n => ['catchup_gnews_1228', 'hket_search', 'broad_scan'].includes(n.provenance)
    && String(n.created_at || n.added_at || '').slice(0, 10) === TODAY && n.status !== 'superseded')
  .map(n => (n.pub_date || '').slice(0, 10))
  .filter(d => /^2026-\d{2}-\d{2}$/.test(d)));

console.log('本次新增涉及日期: ' + [...touched].sort().join(', '));
let changed = 0;
for (const d of [...touched].sort()) {
  const old = byDate.get(d);
  const report = getReportForDate(d);
  if (!report) continue;
  if (old && old.run_health) report.run_health = old.run_health;
  if (old && JSON.stringify(old) === JSON.stringify(report)) continue;
  saveDailyReport(report);
  changed++;
  console.log('  ✓ ' + d + ' → ' + report.stats.total + ' 条 (B' + report.stats.B + '/C' + report.stats.C + ')');
}
const after = JSON.parse(fs.readFileSync(REPORTS, 'utf-8'));
console.log('重建 ' + changed + ' 份 | 报告总数 ' + after.length);

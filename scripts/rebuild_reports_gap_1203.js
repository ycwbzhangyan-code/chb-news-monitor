#!/usr/bin/env node
/**
 * 只为 2026-12-03 缺口补采实际新增新闻的日期重建报告。
 * 不动其它日期（此前曾误改 233 份报告，已回滚），保证全年归档稳定。
 */
const fs = require('fs');
const path = require('path');
const { getReportForDate, saveDailyReport } = require('../src/services/reportBuilder');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const REPORTS = path.join(ROOT, 'data', 'reports.json');

const news = JSON.parse(fs.readFileSync(NEWS, 'utf-8'));
const reports = JSON.parse(fs.readFileSync(REPORTS, 'utf-8'));
const before = reports.length;
const byDate = new Map(reports.map(r => [r.report_date, r]));

// 只认本次补采的两个 provenance，避免触碰历史报告
const touched = new Set(news
  .filter(n => (n.provenance === 'hket_search' || n.provenance === 'catchup_1203') && n.status !== 'superseded')
  .map(n => (n.pub_date || '').slice(0, 10))
  .filter(d => /^2026-\d{2}-\d{2}$/.test(d)));

console.log('本次补采涉及日期: ' + [...touched].sort().join(', '));
let changed = 0;
for (const d of [...touched].sort()) {
  const report = getReportForDate(d);
  if (!report) continue;
  // 证据回填也会改变 tiers[].description，所以按整份报告比对，不能只比 stats/summary。
  const old = byDate.get(d);
  if (old && JSON.stringify(old) === JSON.stringify(report)) continue;
  saveDailyReport(report);
  changed++;
  console.log('  ✓ ' + d + ' → ' + report.stats.total + ' 条 (A' + report.stats.A + '/B' + report.stats.B + '/C' + report.stats.C + ')');
}
const after = JSON.parse(fs.readFileSync(REPORTS, 'utf-8'));
console.log('\n报告数: ' + before + ' → ' + after.length + ' | 重建 ' + changed + ' 份');

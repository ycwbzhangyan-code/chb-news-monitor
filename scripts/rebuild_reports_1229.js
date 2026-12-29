#!/usr/bin/env node
/**
 * 2026-12-29：重建 12/28、12/29 两日报告（12/28 新增 3 条、12/29 新增 1 条），
 * 保留原有 run_health；并把 12/26、12/28 被 Actions 自动提交冲掉的 run_health 从历史版本恢复。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { getReportForDate, saveDailyReport } = require('../src/services/reportBuilder');

const ROOT = path.join(__dirname, '..');
const REPORTS = path.join(ROOT, 'data', 'reports.json');

// 1) 恢复历史 run_health
const reports = JSON.parse(fs.readFileSync(REPORTS, 'utf-8'));
const oldRaw = execFileSync('git', ['show', 'a772956:data/reports.json'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
const old = JSON.parse(oldRaw);
for (const d of ['2026-12-26', '2026-12-28']) {
  const o = old.find(x => x.report_date === d);
  const c = reports.find(x => x.report_date === d);
  if (o && o.run_health && c && !c.run_health) {
    c.run_health = o.run_health;
    console.log('恢复 run_health:', d);
  }
}
fs.writeFileSync(REPORTS, JSON.stringify(reports, null, 2));

// 2) 重建 12/28、12/29
const byDate = new Map(reports.map(r => [r.report_date, r]));
for (const d of ['2026-12-28', '2026-12-29']) {
  const prev = byDate.get(d);
  const report = getReportForDate(d);
  if (!report) { console.log('无报告', d); continue; }
  if (prev && prev.run_health) report.run_health = prev.run_health;
  saveDailyReport(report);
  console.log('  ✓ ' + d + ' → ' + report.stats.total + ' 条 (B' + report.stats.B + '/C' + report.stats.C + ')');
}
const after = JSON.parse(fs.readFileSync(REPORTS, 'utf-8'));
for (const x of [...after].sort((a, b) => a.report_date.localeCompare(b.report_date)).slice(-5)) {
  console.log(x.report_date, JSON.stringify(x.stats), 'health:', x.run_health ? x.run_health.status : '-');
}

#!/usr/bin/env node
/**
 * 2026-12-29 暂停源复检：对 monitor=paused 且暂停满 RECHECK_DAYS（默认 90 天）的源重新抓一次 RSS，
 * 若近 30 天内出现含创兴关键词的条目，则恢复为 focus（monitor_reason=reeval_hit:日期）。
 * 用法：
 *   node scripts/reevaluate_paused_sources.js            # 只看哪些到期
 *   node scripts/reevaluate_paused_sources.js --run      # 到期源逐个复检并写回配置
 *   node scripts/reevaluate_paused_sources.js --run --days 30   # 自定义复检周期
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CFG = path.join(ROOT, 'config', 'sources_full_config.json');
const RUN = process.argv.includes('--run');
const daysArg = process.argv.indexOf('--days');
const RECHECK_DAYS = daysArg > 0 ? Number(process.argv[daysArg + 1]) : 90;
const KW = /(创兴银行|創興銀行|创興銀行|創興|创兴|Chong\s*Hing|chbank)/i;
const TODAY = new Date().toISOString().slice(0, 10);

const cfg = JSON.parse(fs.readFileSync(CFG, 'utf8'));
const paused = cfg.sources.filter(s => s.monitor === 'paused');
const due = paused.filter(s => {
  const t = Date.parse(s.paused_at || '');
  return !isNaN(t) && (Date.now() - t) / 86400000 >= RECHECK_DAYS;
});
console.log(`暂停源 ${paused.length} 个，满 ${RECHECK_DAYS} 天到期 ${due.length} 个`);
if (!RUN) { due.forEach(s => console.log('  DUE', s.id, s.name.slice(0, 34), s.paused_at)); process.exit(0); }

(async () => {
  let resumed = 0;
  for (const s of due) {
    let hit = null;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const res = await fetch(s.rss, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/122.0' } });
      clearTimeout(timer);
      const text = await res.text();
      const items = text.match(/<item[\s\S]*?<\/item>/g) || text.match(/<entry[\s\S]*?<\/entry>/g) || [];
      for (const it of items) {
        const t = (it.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || '';
        if (KW.test(t)) { hit = t.replace(/<!\[CDATA\[|\]\]>/g, '').trim().slice(0, 80); break; }
      }
    } catch (e) { /* ignore */ }
    if (hit) {
      s.monitor = 'focus';
      s.monitor_reason = `reeval_hit:${TODAY}`;
      delete s.paused_at;
      resumed++;
      console.log('  RESUME', s.id, s.name.slice(0, 30), '|', hit);
    }
  }
  if (resumed) {
    cfg.meta.focus = cfg.meta.focus || {};
    cfg.meta.focus.reeval = { date: TODAY, checked: due.length, resumed };
    fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
  }
  console.log(`复检完成：到期 ${due.length}，恢复 focus ${resumed}`);
})();

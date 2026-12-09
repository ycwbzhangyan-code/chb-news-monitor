#!/usr/bin/env node
/**
 * 2026-12-09 数据修复：把非 YYYY-MM-DD 的 pub_date 统一为日期。
 * 背景：12/08 星岛 RSS 条目把 pubDate 原样写入，导致按日期分组出现
 * "Tue, 08 Dec 2026 13:58:10 +0800" 这样的键，日报/首页日期统计失真。
 * 同时修复已保存日报中内嵌条目的同一字段。幂等，可重复运行。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const REPORTS = path.join(ROOT, 'data', 'reports.json');

function toDate(v) {
  const s = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  // 用本地时区（+08:00）取日期，避免 UTC 跨日
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const news = JSON.parse(fs.readFileSync(NEWS, 'utf-8'));
let newsFixed = 0;
for (const item of news) {
  const next = toDate(item.pub_date);
  if (next !== item.pub_date) { item.pub_date = next; newsFixed++; }
}
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));

const reports = JSON.parse(fs.readFileSync(REPORTS, 'utf-8'));
let reportFixed = 0;
for (const report of reports) {
  for (const key of ['B', 'C', 'X']) {
    for (const item of (report.tiers && report.tiers[key]) || []) {
      const next = toDate(item.pub_date);
      if (next !== item.pub_date) { item.pub_date = next; reportFixed++; }
    }
  }
  for (const arr of Object.values(report.by_category || {})) {
    for (const item of arr || []) {
      const next = toDate(item.pub_date);
      if (next !== item.pub_date) { item.pub_date = next; reportFixed++; }
    }
  }
}
fs.writeFileSync(REPORTS, JSON.stringify(reports, null, 2));

console.log(`news fixed=${newsFixed}, report items fixed=${reportFixed}`);

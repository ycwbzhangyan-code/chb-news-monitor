#!/usr/bin/env node
/**
 * 香港金管局「欺詐銀行網站、偽冒電郵及類似的詐騙事件」警示页扫描器（2026-12-26 新增）
 *
 * 背景：金管局公众警示（如 12/10「創興銀行有限公司 欺詐網站及網上銀行登入畫面」）
 * 不在 Google News / RSS 覆盖内，标题也不带「创兴」关键词，导致此前漏检。
 * 本脚本直接解析金管局警示页表格（日期 / 机构 / 类型 / 网址），把含「創興」的条目
 * 按日期入库（正文即金管局原文，证据可审计）。
 *
 * 用法：node scripts/hkma_fraud_scan.js [--days 14] [--import|--dry-run]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const PAGE = 'https://www.hkma.gov.hk/chi/smart-consumers/beware-of-fraudsters/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0 Safari/537.36';

const argv = process.argv.slice(2);
function arg(name, def) { const i = argv.indexOf('--' + name); return i >= 0 ? (argv[i + 1] || def) : def; }
const DAYS = parseInt(arg('days', '14'), 10);
const DRY = argv.includes('--dry-run');
function hkDateStr(ts = Date.now()) { return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10); }
const CUTOFF = hkDateStr(Date.now() - DAYS * 86400000);
const NOW = new Date().toISOString();

function fetchPage() {
  try {
    return execFileSync('curl', ['-sL', '--compressed', '--max-time', '30', '-A', UA, '-H', 'Accept-Language: zh-HK,zh-TW;q=0.9', PAGE], { maxBuffer: 32 * 1024 * 1024 }).toString('utf8');
  } catch (e) { return ''; }
}

function parseEntries(html) {
  const lines = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, '\n').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .split('\n').map(s => s.trim()).filter(Boolean);
  const out = [];
  for (let i = 0; i < lines.length - 2; i++) {
    const dm = /^(20\d{2})年(\d{1,2})月(\d{1,2})日$/.exec(lines[i]);
    if (!dm) continue;
    const bank = lines[i + 1];
    if (!/創興|创兴|Chong\s*Hing/i.test(bank)) continue;
    const type = lines[i + 2] || '';
    // 后续 URL 行（直到下一条日期）
    const urls = [];
    for (let j = i + 3; j < lines.length; j++) {
      if (/^20\d{2}年\d{1,2}月\d{1,2}日$/.test(lines[j])) break;
      if (/^h?xx?ps?:|^[a-z0-9.\-\[\]]+\.[a-z]{2,}/i.test(lines[j])) urls.push(lines[j]);
      if (urls.length >= 4) break;
    }
    out.push({
      pub_date: dm[1] + '-' + dm[2].padStart(2, '0') + '-' + dm[3].padStart(2, '0'),
      bank, type, urls,
    });
  }
  return out;
}

function main() {
  console.log('=== 金管局诈骗警示扫描 ===');
  console.log('模式: ' + (DRY ? 'DRY-RUN' : '入库') + ' | 近 ' + DAYS + ' 天 | 截止 ' + CUTOFF);
  const html = fetchPage();
  if (!html || html.length < 5000) { console.log('  [通道失败] 金管局页面抓取为空'); process.exit(2); }
  const entries = parseEntries(html).filter(e => e.pub_date >= CUTOFF);
  console.log('  命中含創興条目 ' + entries.length + ' 条');
  const news = JSON.parse(fs.readFileSync(NEWS, 'utf8'));
  const exist = new Set(news.map(n => String(n.title || '').trim() + '|' + n.pub_date));
  let added = 0;
  for (const e of entries) {
    const title = '香港金融管理局：' + e.bank + ' ' + e.type;
    const key = title.trim() + '|' + e.pub_date;
    console.log('  ' + e.pub_date + ' | ' + title + ' | ' + (e.urls[0] || ''));
    if (exist.has(key)) continue;
    if (DRY) continue;
    const [yy, mm, dd] = e.pub_date.split('-');
    const evidence = `${yy}年${Number(mm)}月${Number(dd)}日 ${e.bank} ${e.type}${e.urls.length ? ' ' + e.urls.join(' ') : ''}`;
    news.push({
      id: news.length + 1,
      hash: crypto.createHash('sha1').update(PAGE + '|' + e.pub_date + '|' + title).digest('hex'),
      title, link: PAGE,
      description: '金管局原文核验：' + evidence,
      source_id: 's_hkma', source_name: '香港金融管理局', source_cat: 'government', lang: 'CH',
      pub_date: e.pub_date, fetch_date: NOW,
      tier: 'C', tier_reason: '金管局公众警示·创兴银行涉及欺诈网站/伪冒网上银行',
      body_verified: true, body_scope: 'article', body_verified_at: NOW,
      verified_by: 'body', status: 'active', provenance: 'hkma_fraud_scan', created_at: NOW,
    });
    exist.add(key); added++;
  }
  if (!DRY && added > 0) {
    news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
    news.forEach((n, i) => { n.id = i + 1; });
    fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
  }
  console.log('入库新增 ' + added + ' 条 | 主库 ' + news.length + ' 条');
}
main();

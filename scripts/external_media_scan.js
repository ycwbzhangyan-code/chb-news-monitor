#!/usr/bin/env node
/**
 * Wisers 外媒体主动扫描器（2026-12-03 新增）
 *
 * 背景：扩容的 21 个 Wisers 外源中，16 个只有 Google News site: 发现源，
 * 但 GNews 链接是新加密格式（batchexecute 反查被封），无法直接抓正文核验。
 * 本扫描器：
 *   1. 从 GNews site: 发现源拿「标题 + 日期 + 媒体」
 *   2. 标题精确过滤创兴银行本体（排除创兴资源/鹏华创兴/科创兴噪音）
 *   3. 用媒体自己的站内搜索 API 反查真实文章链接
 *      - 东方财富：search-api-web.eastmoney.com（实测可用）
 *      - 经济观察网/人民网/中新网/证券时报/第一财经：真实 RSS 直接给链接
 *   4. 抓真实链接正文，严格核验含创兴银行字样
 *   5. 正文核验通过 → 入库 news_items.json（标 provenance=external_media_scan）
 *      抓不到真实链接 → 记入 output/external_media_discoveries.json（发现待核验）
 *
 * 用法：node scripts/external_media_scan.js [--days 30] [--import]
 *       node scripts/external_media_scan.js --days 30 --dry-run
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const store = require('../src/services/store');
const { extractArticleBody } = require('./verify_and_import.js');

const ROOT = path.join(__dirname, '..');
const NEWS_FILE = path.join(ROOT, 'data', 'news_items.json');
const CFG_FILE = path.join(ROOT, 'config', 'sources_full_config.json');
const DISC_FILE = path.join(ROOT, 'output', 'external_media_discoveries.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const CHB = /(创兴银行|創興銀行|创興銀行|Chong\s*Hing\s*Bank|Chong\s*Hing|chbank|廖创兴银行|廖創興銀行)/i;
const NOISE = /(创兴资源|創興資源|ST创兴|ST創興|鹏华创兴|鵬華創興|科创兴|科創興|创兴增利|創興增利|香农芯创|華興銀行|华兴银行)/i;

const argv = process.argv.slice(2);
function arg(name, def) { const i = argv.indexOf('--' + name); return i >= 0 ? (argv[i + 1] || def) : def; }
const DAYS = parseInt(arg('days', '30'), 10);
const DRY = !argv.includes('--import');
const CUTOFF = new Date(Date.now() - DAYS * 86400000 + 8 * 3600 * 1000).toISOString().slice(0, 10);

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function curl(url, timeout = 20000) {
  try { return execFileSync('curl', ['-sL', '--compressed', '-m', String(Math.ceil(timeout / 1000)), '-A', UA, url], { maxBuffer: 16 * 1024 * 1024, timeout: timeout + 5000 }).toString('utf8'); }
  catch (e) { return null; }
}
function hashUrl(u) { return crypto.createHash('sha1').update(u).digest('hex'); }
function normTitle(s) { return String(s || '').replace(/[\s，。：、｜|「」《》（）()【】\[\].,…*<em>\/]/gi, '').toLowerCase(); }

// Google News site: RSS 发现
function discover(cfg) {
  const out = [];
  const srcs = cfg.sources.filter(s => s.id && s.id.startsWith('ext_'));
  for (const s of srcs) {
    if (!s.rss) continue; // crawl_only 等无发现通道的源跳过
    const xml = curl(s.rss, 20000);
    if (!xml) { console.log('  [发现失败] ' + s.name); continue; }
    let n = 0;
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const b = m[1];
      const tm = /<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/.exec(b);
      const dm = /<pubDate>([^<]+)<\/pubDate>/.exec(b);
      if (!tm) continue;
      let title = tm[1].trim().replace(/\s+-\s+[^-]+$/, ''); // 剥离 " - 媒体名"
      if (!CHB.test(title) || NOISE.test(title)) continue;
      const date = dm ? new Date(dm[1]).toISOString().slice(0, 10) : '';
      if (date && date < CUTOFF) continue;
      out.push({ title, date, domain: s.domain, source: s.name.replace('Wisers外-', ''), srcId: s.id, gnewsLink: (/<link>([^<]+)<\/link>/.exec(b) || [])[1] || '' });
      n++;
    }
    console.log('  [发现] ' + s.name.padEnd(16) + ' ' + n + ' 条创兴本体');
  }
  return out;
}

// 东方财富站内搜索 API（实测可用，返回真实文章 URL）
function eastmoneyResolve(keyword) {
  const param = {
    uid: '', keyword, type: ['cmsArticleWebOld'], client: 'web', clientType: 'web', clientVersion: 'curr',
    param: { cmsArticleWebOld: { searchScope: 'default', sort: 'time', pageIndex: 1, pageSize: 10 } },
  };
  const u = 'https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=' + encodeURIComponent(JSON.stringify(param));
  const t = curl(u);
  if (!t) return [];
  const jm = /^cb\(([\s\S]*)\)$/.exec(t.trim());
  if (!jm) return [];
  try {
    const j = JSON.parse(jm[1]);
    return (j.result && j.result.cmsArticleWebOld || []).map(a => ({
      title: String(a.title || '').replace(/<[^>]+>/g, ''),
      url: a.url,
      date: (a.date || '').slice(0, 10),
    }));
  } catch (e) { return []; }
}

// 真实 RSS 源：直接解析文章链接
function rssResolve(rssUrl) {
  const xml = curl(rssUrl);
  if (!xml) return [];
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const tm = /<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/.exec(b);
    const lm = /<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/.exec(b);
    const dm = /<pubDate>([^<]+)<\/pubDate>/.exec(b);
    if (tm && lm) out.push({ title: tm[1].trim(), url: lm[1].trim(), date: dm ? new Date(dm[1]).toISOString().slice(0, 10) : '' });
  }
  return out;
}

function verifyBody(url) {
  const html = curl(url);
  if (!html || html.length < 500) return null;
  if (/chbank\.com/.test(url)) return null; // 官网稿不算
  const { text, scope } = extractArticleBody(html);
  const m = CHB.exec(text);
  if (!m) return null;
  return { evidence: text.slice(Math.max(0, m.index - 60), m.index + 120), scope };
}

async function main() {
  console.log('=== Wisers 外媒体主动扫描 ===');
  console.log('模式: ' + (DRY ? 'DRY-RUN' : '入库') + ' | 近 ' + DAYS + ' 天 | 截止 ' + CUTOFF);
  const cfg = JSON.parse(fs.readFileSync(CFG_FILE, 'utf-8'));

  console.log('\n[1/3] GNews site: 发现...');
  const discovered = discover(cfg);
  console.log('  发现创兴本体标题 ' + discovered.length + ' 条');

  console.log('\n[2/3] 真实链接反查 + 正文核验...');
  const resolved = [];
  const unverified = [];
  // 东方财富：用站内 API 反查
  const emHits = discovered.filter(d => d.domain === 'eastmoney.com');
  for (const d of emHits) {
    const cands = eastmoneyResolve(d.title.replace(/[《》]/g, ''));
    const hit = cands.find(c => CHB.test(c.title) && !NOISE.test(c.title));
    if (hit) {
      const v = verifyBody(hit.url);
      if (v) { resolved.push({ ...d, realUrl: hit.url, ...v }); console.log('  ★ 核验通过 ' + d.title.slice(0, 45)); }
      else unverified.push({ ...d, reason: 'body_no_chb' });
    } else unverified.push({ ...d, reason: 'no_real_link' });
    await sleep(400);
  }
  // 真实 RSS 源：直接核验 RSS 里的创兴条目
  // 2026-12-26 改进：比较类/排行榜/公告类稿件的标题往往不点名创兴（创兴只出现在正文表格里），
  // 原先「标题必须含创兴」会把这类稿件整条丢掉。改为：近窗口内 RSS 条目逐条抓正文核验，
  // 正文（含图片 OCR 兜底）确实含创兴才入库；标题不含创兴但正文命中的标 C 级。
  for (const s of cfg.sources.filter(x => x.id && x.id.startsWith('ext_') && x.access === 'rss')) {
    const recent = rssResolve(s.rss).filter(x => (!x.date || x.date >= CUTOFF) && !NOISE.test(x.title)).slice(0, 40);
    for (const it of recent) {
      const titleHit = CHB.test(it.title);
      const v = verifyBody(it.url);
      if (v) {
        resolved.push({ title: it.title, date: it.date, source: s.name.replace('Wisers外-', ''), srcId: s.id, realUrl: it.url, ...v });
        console.log('  ★ RSS核验通过 ' + (titleHit ? '' : '[正文命中] ') + it.title.slice(0, 45));
      } else if (titleHit) {
        unverified.push({ title: it.title, date: it.date, source: s.name.replace('Wisers外-', ''), srcId: s.id, reason: 'body_no_chb', realUrl: it.url });
      }
      await sleep(250);
    }
  }
  // 其它媒体：GNews 发现到但无法反查真实链接 → 记入待核验
  for (const d of discovered.filter(x => x.domain !== 'eastmoney.com')) unverified.push({ ...d, reason: 'no_search_api' });

  console.log('\n[3/3] 汇总...');
  // 2026-12-04：此前每次运行都整份覆盖发现清单，导致历史「已发现但拿不到原文」
  // 的条目（如北京分行被罚、隋洋加盟）在次日短窗口扫描中被抹掉。改为合并保留。
  const prev = (() => { try { return JSON.parse(fs.readFileSync(DISC_FILE, 'utf8')); } catch (e) { return null; } })();
  const discKey = x => (x.title || '') + '|' + (x.domain || x.source || '');
  const seenDisc = new Set(unverified.map(discKey));
  const carried = (prev && prev.unverified ? prev.unverified : []).filter(x => !seenDisc.has(discKey(x)));
  const allUnverified = unverified.concat(carried);
  console.log('  正文核验通过 ' + resolved.length + ' 条 | 发现待核验 ' + allUnverified.length + ' 条（历史保留 ' + carried.length + ' 条）');
  fs.writeFileSync(DISC_FILE, JSON.stringify({ run: new Date().toISOString(), days: DAYS, discovered: discovered.length, verified: resolved.length, pending: allUnverified.length, carried_over: carried.length, resolved, unverified: allUnverified }, null, 2));

  if (DRY) { console.log('  DRY-RUN 未入库。发现清单: output/external_media_discoveries.json'); return; }

  const news = JSON.parse(fs.readFileSync(NEWS_FILE, 'utf-8'));
  const existHashes = new Set(news.map(n => n.hash));
  const existUrls = new Set(news.map(n => n.link));
  const existTitles = new Set(news.map(n => normTitle(n.title)));
  let added = 0;
  for (const r of resolved) {
    const h = hashUrl(r.realUrl);
    if (existHashes.has(h) || existUrls.has(r.realUrl) || existTitles.has(normTitle(r.title))) continue;
    news.push({
      id: news.length + 1, hash: h, title: r.title, link: r.realUrl,
      description: 'Wisers外媒体正文核验：' + r.evidence,
      source_id: r.srcId, source_name: r.source, source_cat: 'cn_mainland', lang: 'CH',
      pub_date: r.date || new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10), fetch_date: new Date().toISOString(),
      tier: CHB.test(r.title) ? 'B' : 'C', tier_reason: 'Wisers外扩容源·正文核验含创兴银行',
      body_verified: true, body_scope: r.scope, body_verified_at: new Date().toISOString(),
      verified_by: 'body', status: 'active', provenance: 'external_media_scan',
      created_at: new Date().toISOString(),
    });
    existHashes.add(h); existUrls.add(r.realUrl); existTitles.add(normTitle(r.title)); added++;
  }
  news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
  news.forEach((n, i) => n.id = i + 1);
  fs.writeFileSync(NEWS_FILE, JSON.stringify(news, null, 2));
  console.log('\n入库新增 ' + added + ' 条 | 主库 ' + news.length + ' 条');
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });

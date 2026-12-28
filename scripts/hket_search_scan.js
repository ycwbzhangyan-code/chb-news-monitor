#!/usr/bin/env node
/**
 * hket 站内搜索主动监测（2026-12-03 新增）
 *
 * 背景：broad_scan.js 的 hket 通道在 11/30 之后连续失效——
 *   - wealth.hket.com/*.xml 现在返回 HTML 频道壳（0 篇）
 *   - service.hket.com 搜索 POST 偶发被 Cloudflare 临时拦截，一次失败即返回 0 篇
 * 但搜索页实际仍返回全年真文章（含「今日」新稿），故本脚本：
 *   1. POST 搜索 + 重试退避（一次失败不放弃整条通道）
 *   2. 多关键词（創興銀行 / 創興 / 创兴银行 / Chong Hing）
 *   3. 从搜索结果解析标题 + 相对日期（今日/昨日/日期）
 *   4. 逐篇抓正文，严格核验正文含创兴（article 容器优先，排除导航）
 *   5. 图片 OCR 兜底（繁体简称「創興」表格）
 *   6. 按 URL hash / 精确标题 / 链接去重后入库
 *
 * 2026-12-14 加固：
 *   - 页深默认 4（原 2）。搜索按相关度排序而非时间，近期稿常被压在 3–4 页，
 *     只翻 2 页会漏掉 3–5 天前的文章（12/11–12/12 的 4 条即如此漏检）。
 *   - 搜索全空 / 正文全抓不到时不再静默按「新增 0 条」记账，改为写日志
 *     status=search_empty|fetch_empty 并以退出码 2/3 失败退出，让上游健康状态可见。
 *     背景：12/11、12/12、12/13 三次自动跑 scanned 均为 0（通道被拦），
 *     但 daily_collect 记成 ok，导致连续三日「看起来正常」的漏检。
 *
 * 用法：node scripts/hket_search_scan.js --days 10 --pages 4 --import
 *       node scripts/hket_search_scan.js --days 10 --pages 4 --dry-run
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const store = require('../src/services/store');
const { extractArticleBody } = require('./verify_and_import.js');

const ROOT = path.join(__dirname, '..');
const NEWS_FILE = path.join(ROOT, 'data', 'news_items.json');
const LOG_FILE = path.join(ROOT, 'data', 'hket_search_scan_log.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const GOOGLEBOT_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const AL = 'zh-HK,zh-TW;q=0.9,zh;q=0.8';
const CHB = /(创兴银行|創興銀行|创興銀行|Chong\s*Hing\s*Bank|Chong\s*Hing|chbank)/i;
const CHB_SHORT = /(創興|创兴)/;
const FIN = /(厘|%|利率|息率|年息|定存|定期|存款|戶口|客戶|開立|美元|理財)/;
const OFFICIAL = /(chbank\.com|创兴银行官网|創興銀行官網)/i;

const argv = process.argv.slice(2);
function arg(name, def) { const i = argv.indexOf('--' + name); return i >= 0 ? (argv[i + 1] || def) : def; }
// 香港时间日期（UTC+8）：云端 runner 为 UTC，07:00–07:59 HKT 运行时会落在 UTC 前一天。
function hkDateStr(ts = Date.now()) { return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10); }
const DAYS = parseInt(arg('days', '10'), 10);
const PAGES = parseInt(arg('pages', '4'), 10);
const DRY = argv.includes('--dry-run');
const CUTOFF = hkDateStr(Date.now() - DAYS * 86400000);
const KEYWORDS = (arg('keywords', '創興銀行,創興,创兴银行,Chong Hing')).split(',').filter(Boolean);

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function curl(args, timeout) {
  try {
    return execFileSync('curl', args, { maxBuffer: 16 * 1024 * 1024, timeout: timeout + 5000 }).toString('utf8');
  } catch (e) { return null; }
}
function curlPost(url, timeout = 20000, tries = 3) {
  for (let i = 0; i < tries; i++) {
    const t = curl(['-sL', '--compressed', '--max-time', String(Math.ceil(timeout / 1000)),
      '-X', 'POST', '-A', UA, '-H', 'Accept-Language: ' + AL,
      '-H', 'Referer: https://service.hket.com/', url], timeout);
    if (t && /搜索結果|search-result|listing-title|article\/\d+/.test(t) && !/Attention Required|Just a moment/i.test(t.slice(0, 3000))) return t;
    if (i < tries - 1) sleepClock(1200 * (i + 1));
  }
  return null;
}
function sleepClock(ms) { const end = Date.now() + ms; while (Date.now() < end) {} }
function curlGet(url, timeout = 15000, tries = 2) {
  for (let i = 0; i < tries; i++) {
    const t = curl(['-sL', '--compressed', '--max-time', String(Math.ceil(timeout / 1000)),
      '-A', UA, '-H', 'Accept-Language: ' + AL, url], timeout);
    if (t && t.length > 800 && !/Attention Required|Just a moment/i.test(t.slice(0, 3000))) {
      // 2026-12-28：invest.hket.com 等频道对普通 UA 只返回 700 字节左右的 SPA 空壳
      // （<div id=root> + JS 渲染），extractArticleBody 取不到正文 → 正文含创兴判定失败 → 漏检。
      // 实测 Googlebot UA 仍返回完整 SSR 正文（含发布时间与全部段落），空壳时改用 Googlebot UA 重抓一次。
      if (t.length < 3000 || /id=["']?root["']?/i.test(t) || !/<article|article-body|article-content|發布時間|article:published_time/i.test(t)) {
        const g = curl(['-sL', '--compressed', '--max-time', String(Math.ceil(timeout / 1000)),
          '-A', GOOGLEBOT_UA, '-H', 'Accept-Language: ' + AL, url], timeout);
        if (g && g.length > t.length && !/Attention Required|Just a moment/i.test(g.slice(0, 3000))) return g;
      }
      return t;
    }
    if (i < tries - 1) sleepClock(1000);
  }
  return null;
}
function unescapeHtml(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}
function hashUrl(u) { return crypto.createHash('sha1').update(u).digest('hex'); }
function normTitle(s) { return String(s || '').replace(/[\s，。：、｜|「」《》（）()【】\[\].,…*]/g, '').toLowerCase(); }

// 搜索结果：一条结果块 = <div class="listing-title"><a href=... title=...> ... <div class="listing-date"><span>今日</span>
function parseResults(html) {
  const out = [];
  const blocks = html.split(/<div class="template_item/).slice(1);
  for (const b of blocks) {
    const m = /<a[^>]*href="(https?:\/\/[a-z]+\.hket\.com\/article\/(\d+)[^"]*)"[^>]*title="([^"]+)"/i.exec(b);
    if (!m) continue;
    const dm = /<div class="listing-date">([\s\S]{0,200}?)<\/div>/i.exec(b);
    const dateTxt = dm ? unescapeHtml(dm[1].replace(/<[^>]+>/g, ' ')) : '';
    out.push({ url: m[1].replace(/&amp;/g, '&'), id: m[2], title: unescapeHtml(m[3]), dateTxt });
  }
  // 兜底：无 template_item 结构时用旧正则
  if (!out.length) {
    const re = /href="(https?:\/\/[a-z]+\.hket\.com\/article\/(\d+)[^"]*)"[^>]*title="([^"]+)"/gi;
    let m;
    while ((m = re.exec(html)) !== null) out.push({ url: m[1].replace(/&amp;/g, '&'), id: m[2], title: unescapeHtml(m[3]), dateTxt: '' });
  }
  const seen = new Set();
  return out.filter(x => { if (seen.has(x.id)) return false; seen.add(x.id); return true; });
}
function resolveDate(dateTxt, html) {
  const now = new Date();
  // 优先用文章自身的发布日期元数据：搜索结果里的「今日」可能是更新时间，不是首发日。
  // 只有文章页没有可靠日期时，才退回搜索结果的相对日期。
  for (const re of [
    /property="article:published_time"\s+content="([^"]+)"/i,
    /content="([^"]+)"\s+property="article:published_time"/i,
    /"datePublished"\s*:\s*"([^"]+)"/i,
    /<time[^>]*datetime="([^"]+)"/i,
  ]) {
    const r = re.exec(html);
    if (r && /^20\d{2}-\d{2}-\d{2}/.test(r[1])) return r[1].slice(0, 10);
  }
  if (/今日|今天/.test(dateTxt)) return hkDateStr();
  if (/昨日|昨天/.test(dateTxt)) return hkDateStr(now.getTime() - 86400000);
  const m = dateTxt.match(/(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  const md = dateTxt.match(/(\d{1,2})\/(\d{1,2})/);
  if (md) return new Date(now.getTime() + 8 * 3600 * 1000).getUTCFullYear() + '-' + md[1].padStart(2, '0') + '-' + md[2].padStart(2, '0');
  return '';
}

async function main() {
  console.log('=== hket 站内搜索主动监测 ===');
  console.log('模式: ' + (DRY ? 'DRY-RUN' : '入库') + ' | 近 ' + DAYS + ' 天 | 每关键词 ' + PAGES + ' 页 | 截止 ' + CUTOFF);
  const candidates = [];
  // 整轮零候选说明通道被拦/返回空壳，不是「没有新闻」——重试一次再判定失败。
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt > 1) {
      console.log('  [重试] 上一轮零候选，' + (attempt === 2 ? '等待 8 秒后重扫全部关键词' : ''));
      await sleep(8000);
    }
    for (const kw of KEYWORDS) {
      let got = 0;
      for (let p = 1; p <= PAGES; p++) {
        const url = 'https://service.hket.com/search/result?dis=basic&keyword=' + encodeURIComponent(kw) + '&p=' + p;
        const html = curlPost(url);
        if (!html) { console.log('  [搜索失败] ' + kw + ' p' + p); continue; }
        const rs = parseResults(html);
        got += rs.length;
        candidates.push(...rs.map(x => ({ ...x, source: '香港經濟日報·搜尋·' + kw, kw })));
        await sleep(500);
      }
      console.log('  [搜索] ' + kw + ': ' + got + ' 篇');
    }
    if (candidates.length) break;
  }
  // 同一篇文章会因不同关键词带上不同 srkw 查询串，必须按文章 ID 去重，不能按完整 URL。
  const seenId = new Set();
  const uniq = candidates.filter(x => { if (seenId.has(x.id)) return false; seenId.add(x.id); return true; });
  console.log('\n候选合计 ' + candidates.length + ' → 按文章ID去重后 ' + uniq.length);

  // 通道失败必须显式失败：零候选 ≠ 没有新闻。否则会被上游记成「ok / 新增0条」，
  // 连续多日静默漏检（12/11–12/13 实际发生过）。
  if (!candidates.length) {
    fs.writeFileSync(LOG_FILE, JSON.stringify({
      run: new Date().toISOString(), days: DAYS, pages: PAGES, dry: DRY,
      keywords: KEYWORDS, status: 'search_empty', scanned: 0, found: 0,
      ocrHit: 0, skippedDate: 0, skippedDup: 0, items: [],
    }, null, 2));
    console.log('[通道失败] 搜索全部关键词返回 0 篇（重试后仍为空），判定通道被拦截或返回空壳，按失败退出。');
    process.exit(2);
  }

  const news = JSON.parse(fs.readFileSync(NEWS_FILE, 'utf-8'));
  const existHashes = new Set(news.map(n => n.hash));
  const existUrls = new Set(news.map(n => n.link));
  const existTitles = new Set(news.map(n => normTitle(n.title)));
  // 2026-12-28：同一 hket 文章 ID 在同一天只保留一条。
  // 同一稿被 hket 原地改标题（如「2026稅貸戰」→「2027稅貸戰」）后，URL 带 srkw 参数、
  // 标题也不同，会绕过 hash/标题判重，导致同一篇文章同日入库两条（12/20 4243105 实测）。
  // 跨日期仍允许各记一条（与 Wisers 按日 clipping 口径一致，如 12/21 与 12/24 的 4244413）。
  const articleIdOf = u => (String(u || '').match(/\/article\/(\d+)/) || [])[1] || '';
  const existIdDate = new Set(news.map(n => articleIdOf(n.link) + '|' + String(n.pub_date || '').slice(0, 10)).filter(x => !x.startsWith('|')));
  const wiserNoLink = new Map();
  for (const n of news) {
    if (n.provenance === 'wiser_archive' && !n.link) {
      const k = normTitle(n.title);
      if (!k) continue;
      if (!wiserNoLink.has(k)) wiserNoLink.set(k, []);
      wiserNoLink.get(k).push(n);
    }
  }

  let scanned = 0, bodyHit = 0, ocrHit = 0, skippedDate = 0, skippedDup = 0;
  const found = [];
  let ocrBudget = parseInt(process.env.OCR_MAX_PER_RUN || '8', 10);
  for (let i = 0; i < uniq.length; i++) {
    const c = uniq[i];
    const html = curlGet(c.url);
    if (!html) continue;
    scanned++;
    await sleep(350);
    if (OFFICIAL.test(c.url)) { skippedDup++; continue; }
    const { text: rawBody, scope } = extractArticleBody(html);
    // 2026-12-28：財資快訊等每日行情稿文末固定附「各行港元最優惠利率一覽」样表，
    // 表内列有「創興」字样，会让正文闸门把整篇行情稿误判为提及创兴（10 天 15 条）。
    // 核验前剔除该样板表，只认真实新闻正文；命中证据也取自剔除后的正文。
    const body = String(rawBody || '').replace(/各行港元最優惠利率一覽[\s\S]{0,800}?－{5,}/, ' ');
    let matched = CHB.test(body);
    let ocrKind = '';
    if (!matched && CHB_SHORT.test(body) && FIN.test(body)) matched = true; // 简称+金融语境
    if (!matched && ocrBudget > 0 && /<img\b/i.test(html)) {
      ocrBudget--;
      try {
        const { verifyImagesInHtml } = require('./image_ocr_verify.js');
        const o = verifyImagesInHtml(html, c.url, { maxImages: 6 });
        if (o.ok) { matched = true; ocrKind = o.kind || 'image_ocr'; ocrHit++; }
      } catch (e) {}
    }
    if (!matched) continue;
    const date = resolveDate(c.dateTxt, html) || c.dateTxt;
    if (date && date < CUTOFF) { skippedDate++; continue; }
    const urlHash = hashUrl(c.url);
    if (existHashes.has(urlHash) || existUrls.has(c.url)) { skippedDup++; continue; }
    const aid = articleIdOf(c.url);
    if (aid && existIdDate.has(aid + '|' + (date || ''))) { skippedDup++; continue; }
    const key = normTitle(c.title);
    const m = new RegExp('.{0,80}(?:' + CHB.source + ').{0,140}', 'i').exec(body);
    const evidence = ocrKind ? '图片OCR含创兴' : (m ? m[0] : body.slice(0, 200));
    const base = {
      source: c.source, srcId: 's0160', title: c.title, url: c.url, date: date || hkDateStr(),
      titleHasChb: CHB.test(c.title), body: evidence, hash: urlHash, key, scope,
      verified_by: ocrKind ? 'image_ocr' : 'body', ocr_kind: ocrKind,
    };
    if (key && existTitles.has(key)) {
      const targets = wiserNoLink.get(key) || [];
      const target = targets.find(n => (n.pub_date || '').slice(0, 10) === base.date);
      if (target && !target.link) { found.push({ ...base, upgradeId: target.id }); bodyHit++; continue; }
      skippedDup++; continue;
    }
    found.push(base); bodyHit++;
    console.log('  ★ [' + base.date + '] ' + c.title.slice(0, 60));
  }

  console.log('\n=== 结果 ===');
  console.log('抓取正文 ' + scanned + ' | 正文含创兴 ' + found.length + '（图片OCR ' + ocrHit + '）| 日期过旧 ' + skippedDate + ' | 重复 ' + skippedDup);
  const log = { run: new Date().toISOString(), days: DAYS, pages: PAGES, dry: DRY, keywords: KEYWORDS, status: scanned ? 'ok' : 'fetch_empty', scanned, found: found.length, ocrHit, skippedDate, skippedDup, items: found };
  fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2));

  // 有候选却一篇正文都没抓到：同样是通道问题，不能记成「0 命中」。
  if (!scanned) {
    console.log('[通道失败] 候选 ' + uniq.length + ' 篇但正文全部抓取失败，按失败退出。');
    process.exit(3);
  }
  if (DRY) { console.log('DRY-RUN 完成，未入库。日志: data/hket_search_scan_log.json'); return; }

  // 兜底：同一文章 ID 只保留一条（不同关键词的 srkw 参数会生成不同 URL）
  const dedupFound = [];
  const foundIds = new Set();
  for (const f of found) {
    const aid = (f.url.match(/\/article\/(\d+)/) || [])[1] || f.hash;
    if (foundIds.has(aid)) continue;
    foundIds.add(aid); dedupFound.push(f);
  }
  found.length = 0; found.push(...dedupFound);

  let upgraded = 0, added = 0;
  for (const f of found.filter(x => x.upgradeId)) {
    const target = news.find(n => n.id === f.upgradeId);
    if (!target || target.link) continue;
    target.link = f.url; target.hash = f.hash;
    target.description = 'hket站内搜索正文核验证据：' + f.body;
    target.body_verified = true; target.body_scope = f.scope;
    target.source_name = f.source; target.source_id = f.srcId;
    target.tier_reason = (target.tier_reason || '') + '｜hket站内搜索回填原文+正文核验';
    target.verified_at = new Date().toISOString(); target.verified_by = f.verified_by;
    upgraded++;
  }
  for (const f of found.filter(x => !x.upgradeId)) {
    const item = {
      id: news.length + 1, hash: f.hash, title: f.title, link: f.url,
      description: 'hket站内搜索正文核验证据：' + f.body,
      source_id: f.srcId, source_name: f.source, source_cat: 'hk_business', lang: 'CH',
      pub_date: f.date, fetch_date: new Date().toISOString(),
      tier: f.titleHasChb ? 'B' : 'C',
      tier_reason: 'hket站内搜索正文核验·' + (f.titleHasChb ? '标题点名创兴' : '正文含创兴·标题未点名'),
      body_verified: true, body_scope: f.scope, body_verified_at: new Date().toISOString(),
      verified_by: f.verified_by, status: 'active', provenance: 'hket_search',
      created_at: new Date().toISOString(),
    };
    news.push(item); existHashes.add(f.hash); existUrls.add(f.url); existTitles.add(f.key); added++;
  }
  news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
  news.forEach((n, i) => n.id = i + 1);
  fs.writeFileSync(NEWS_FILE, JSON.stringify(news, null, 2));
  console.log('\n入库新增 ' + added + ' 条 | 归档回填 ' + upgraded + ' 条 | 主库 active ' + news.filter(n => n.status === 'active' || !n.status).length);
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });

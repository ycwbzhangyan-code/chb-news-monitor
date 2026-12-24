/**
 * 广撒网正文核验抓取器 — 把「关键词命中」升级为「广撒网 + 正文核验」
 *
 * 核心逻辑（与旧爬虫的本质区别）：
 *   旧：标题关键词命中 → 才抓正文 → 入库        （标题不点名创兴就漏掉）
 *   新：从媒体 sitemap/栏目页拿全部文章 URL → 逐篇抓正文 → 正文含创兴才入库
 *      → 能自主发现「标题不点名创兴、正文利率表点名创兴」的宽口径新闻
 *
 * 用法：
 *   node scripts/broad_scan.js --dry-run        # 只扫描不入库，看效果
 *   node scripts/broad_scan.js --days 7          # 扫描近7天，入库
 *   node scripts/broad_scan.js --days 30 --max 40  # 近30天，每源最多40篇
 *
 * 幂等：URL hash + 规范化标题去重，重复运行不产生重复条目。
 * 限速：并发 2，每篇间隔 600ms；遇到 WAF 人机验证自动降速退避，避免被封。
 */
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const store = require('../src/services/store');

const NEWS_FILE = path.join(__dirname, '..', 'data', 'news_items.json');
const LOG_FILE = path.join(__dirname, '..', 'data', 'broad_scan_log.json');

const HDR = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-HK,zh-TW;q=0.9,zh;q=0.8',
};
// 完整行名 + 繁简变体；简称「創興/创兴」由 image_ocr_verify 在金融语境下单独判定，
// 避免正文里「創興業」等词误伤。
const CHB = /(创兴银行|創興銀行|创興銀行|Chong\s*Hing\s*Bank|Chong\s*Hing|chbank)/i;

// 高价值媒体 sitemap —— 提供真实文章 URL（不是 GNews 加密链接）
// 按目标库命中条数排序，优先覆盖命中多的媒体栏目
const SITEMAPS = [
  { name: '香港經濟日報·理財', srcId: 's0160', urls: [
    'https://wealth.hket.com/interest.xml', 'https://wealth.hket.com/saving.xml',
    'https://wealth.hket.com/manage.xml', 'https://wealth.hket.com/workplace.xml',
  ]},
  { name: '香港經濟日報·即時', srcId: 's0573', urls: [
    'https://news.hket.com/hknews.xml', 'https://news.hket.com/policy.xml',
  ]},
  { name: '香港01', srcId: 's0171', urls: ['https://www.hk01.com/sitemap.xml'] },
  // 星島頭條：sitemap-index.xml 实际是完整 urlset，含 lastmod，最新在前
  { name: '星島頭條', srcId: 's0165', urls: ['https://www.stheadline.com/sitemap-index.xml'] },
];

// 栏目页 HTML 模式（从页面提取文章链接，逐篇抓正文核验，不筛标题）
// 信报栏目页为静态 HTML；明报首页是 JS 跳转壳，真实入口 /明報新聞網/main 为静态 HTML；
// U Lifestyle 理财栏目静态 HTML。三者均已实测可提取真实文章链接。
const LIST_PAGES = [
  { name: '信報·財經', srcId: 's0152', base: 'https://www.hkej.com',
    urls: ['https://www.hkej.com/dailynews/finnews', 'https://www.hkej.com/dailynews/investment'],
    linkRe: /href=["'](\/dailynews\/[^"']*\/article\/\d+\/[^"']+)["']/gi },
  { name: '信報·頭條評論', srcId: 's0152', base: 'https://www.hkej.com',
    urls: ['https://www.hkej.com/dailynews/headline', 'https://www.hkej.com/dailynews/commentary'],
    linkRe: /href=["'](\/dailynews\/[^"']*\/article\/\d+\/[^"']+)["']/gi },
  // 信报即时新闻：用户 11-23 的「港元定期2026丨波動市尋資金避風港」即在此栏目
  // （/instantnews/hongkong/article/4570272/…），此前只扫 dailynews 会漏掉整条即时新闻线。
  { name: '信報·即時新聞', srcId: 's0152', base: 'https://www.hkej.com',
    urls: ['https://www.hkej.com/instantnews/hongkong'],
    linkRe: /href=["'](\/instantnews\/[^"']*\/article\/\d+\/[^"']+)["']/gi },
  // 明报：首页是 JS 跳转壳，真实入口 /ins/經濟/main（401KB/86篇）为静态 HTML。
  // 文章链接为 ../ins/... 相对路径，base 用两级深度的壳 URL 才能 new URL 解析到域名根；
  // node-fetch 被 403（TLS 指纹），整条通道走 curl。
  { name: '明報', srcId: 's0162', base: 'https://news.mingpao.com/明報新聞網/main', useCurl: true,
    urls: ['https://news.mingpao.com/ins/%E7%B6%93%E6%BF%9F/main',
           'https://news.mingpao.com/ins/%E5%B0%88%E9%A1%8C/focus/latest'],
    linkRe: /href=["']([^"']*\/article\/20\d{6}\/[^"']+)["']/gi },
  // U Lifestyle：绝对 URL，topic/detail 为文章，activity/detail 为活动，都抓正文核验
  { name: 'U Lifestyle·理財', srcId: 'tmedia_e607af', base: '',
    urls: ['https://hk.ulifestyle.com.hk/category/10404/理財'],
    linkRe: /href=["'](https:\/\/hk\.ulifestyle\.com\.hk\/(?:topic|activity)\/detail\/\d+[^"']*)["']/gi },
];

// 站内搜索入口：对无按日期 sitemap、栏目页仅当日的媒体，用关键词搜索逐页回溯。
// hket 实测 service.hket.com/search/result?dis=basic&keyword=..&p=N（POST）可翻页至 2025 年。
// 每天只取前 1-2 页（最新），即可覆盖当日新增，实现主动监测。
const SEARCH_PAGES = [
  { name: '香港經濟日報·搜尋', srcId: 's0160',
    endpoint: 'https://service.hket.com/search/result?dis=basic',
    keywords: ['創興銀行'], pages: 2,
    linkRe: /href="(https?:\/\/[a-z]+\.hket\.com\/article\/\d+[^"]*)"[^>]*title="([^"]+)"/gi },
];

const argv = process.argv.slice(2);
function arg(name, def) {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? (argv[i + 1] || def) : def;
}
const DRY = argv.includes('--dry-run');
const DAYS = parseInt(arg('days', '7'), 10);
const MAX_PER_SITE = parseInt(arg('max', '25'), 10);
const CUTOFF = new Date(Date.now() - DAYS * 86400000 + 8 * 3600 * 1000).toISOString().slice(0, 10);

// 降级通道：部分站点（如明报）对 node-fetch 的 TLS 指纹返回 403，但 curl 正常
function curlText(url, timeout = 15000) {
  try {
    const secs = Math.max(5, Math.ceil(timeout / 1000));
    const buf = execFileSync('curl', [
      '-sL', '--compressed', '--max-time', String(secs),
      '-A', HDR['User-Agent'],
      '-H', 'Accept-Language: ' + HDR['Accept-Language'],
      url,
    ], { maxBuffer: 12 * 1024 * 1024, timeout: timeout + 5000 });
    let t = buf.toString('utf8');
    if ((t.match(/\uFFFD/g) || []).length > 5) t = buf.toString('gbk');
    return t;
  } catch (e) { return null; }
}

// POST 抓取：hket 站内搜索翻页必须用 POST（GET 的 p 参数无效）
function curlPostText(url, timeout = 20000) {
  try {
    const secs = Math.max(5, Math.ceil(timeout / 1000));
    const origin = (() => { try { return new URL(url).origin + '/'; } catch (e) { return ''; } })();
    const args = ['-sL', '--compressed', '--max-time', String(secs), '-X', 'POST',
      '-A', HDR['User-Agent'], '-H', 'Accept-Language: ' + HDR['Accept-Language']];
    if (origin) args.push('-H', 'Referer: ' + origin);
    args.push(url);
    const buf = execFileSync('curl', args, { maxBuffer: 12 * 1024 * 1024, timeout: timeout + 5000 });
    return buf.toString('utf8');
  } catch (e) { return null; }
}

// 判断是否 WAF / 人机验证 / Cloudflare 拦截页
function isBlocked(t) {
  return /Human Verification|awsWaf|gokuProps|Access Denied|Attention Required|cf-browser-verification|Just a moment/i.test(t.slice(0, 3000));
}

async function getText(url, timeout = 15000, useCurl = false) {
  for (let i = 0; i < 2; i++) {
    let t = null;
    if (useCurl) {
      t = curlText(url, timeout);
      if (!t || isBlocked(t)) { await new Promise(r => setTimeout(r, 1500 * (i + 1))); continue; }
      return t;
    }
    try {
      const resp = await fetch(url, { headers: HDR, timeout });
      if (!resp.ok) {
        // 403/429 可能被 TLS 指纹识别拦截，尝试 curl 降级
        if (resp.status === 403 || resp.status === 429) {
          const alt = curlText(url, timeout);
          if (alt && !isBlocked(alt)) return alt;
        }
        return null;
      }
      const buf = await resp.buffer();
      t = buf.toString('utf8');
      if ((t.match(/\uFFFD/g) || []).length > 5) t = buf.toString('gbk');
      // WAF 人机验证页不是正文，视为失败并退避
      if (isBlocked(t)) {
        await new Promise(r => setTimeout(r, 3000 * (i + 1)));
        continue;
      }
      return t;
    } catch (e) { if (i === 1) return null; }
  }
  return null;
}

function parseSitemap(xml) {
  const out = [];
  const re = /<url>[\s\S]*?<loc>([^<]+)<\/loc>[\s\S]*?(?:<lastmod>([^<]+)<\/lastmod>)?[\s\S]*?<\/url>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    out.push({ url: m[1].trim(), lastmod: (m[2] || '').trim() });
  }
  return out;
}

function stripBody(html) {
  let t = html.replace(/<script[\s\S]*?<\/script>/gi, ' ')
              .replace(/<style[\s\S]*?<\/style>/gi, ' ')
              .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
              .replace(/<header[\s\S]*?<\/header>/gi, ' ')
              .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
              .replace(/<footer[\s\S]*?<\/footer>/gi, ' ');
  t = t.replace(/<[^>]+>/g, ' ')
       .replace(/&nbsp;|&#160;/g, ' ')
       .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
       .replace(/\s+/g, ' ').trim();
  return t;
}

function extractMeta(html, url) {
  const tm = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  let title = tm ? stripBody(tm[1]) : '';
  // 常见 CMS 标题尾巴清理
  title = title.replace(/\s*[-|｜]\s*(香港經濟日報|HKET|明報|香港01|星島頭條).*$/, '').trim();
  // 发布日期：优先 meta / JSON-LD / 正文中的 YYYY-MM-DD 或 YYYYMMDD
  let date = '';
  const pats = [
    /<meta[^>]+(?:article:published_time|datePublished|publishdate)[^>]+content=["']([^"']+)["']/i,
    /"datePublished"\s*:\s*"(\d{4}-\d{2}-\d{2})/i,
    /(20\d{2}-\d{2}-\d{2})/,
    /\/(20\d{2})(\d{2})(\d{2})\//,
  ];
  for (const p of pats) {
    const m = html.match(p);
    if (m) {
      date = (m[1] || '').slice(0, 10);
      if (date.length === 8) date = date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6,8);
      if (m[2] && m[3]) date = m[1]+'-'+m[2]+'-'+m[3];
      break;
    }
  }
  return { title, date };
}

// 去重与 Wiser 回填一律用「完整规范化标题」精确比对；
// 旧版20字前缀会把「港元定存…3.25厘」「港元定存…3.5厘」等不同报道误判为同一篇，已废弃。
function normalizeKey(title) {
  return store.titleKey(title);
}

function hashUrl(url) {
  return crypto.createHash('sha1').update(url).digest('hex');
}

async function mapLimit(items, limit, fn) {
  const out = [];
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

async function main() {
  console.log('=== 广撒网正文核验抓取器 ===');
  console.log('模式: ' + (DRY ? 'DRY-RUN（不入库）' : '入库') + ' | 近 ' + DAYS + ' 天 | 每源最多 ' + MAX_PER_SITE + ' 篇 | 截止 ' + CUTOFF + '\n');

  // 1. 收集候选 URL
  const candidates = [];
  for (const sm of SITEMAPS) {
    for (const su of sm.urls) {
      const xml = await getText(su);
      if (!xml) { console.log('  [跳过] ' + su); continue; }
      const urls = parseSitemap(xml);
      const picked = urls.slice(0, MAX_PER_SITE).map(u => ({ ...u, source: sm.name, srcId: sm.srcId }));
      candidates.push(...picked);
      console.log('  [sitemap] ' + sm.name + ' ' + su.split('/').pop() + ': ' + urls.length + ' 篇，取 ' + picked.length);
    }
  }
  for (const lp of LIST_PAGES) {
    for (const pu of lp.urls) {
      const html = await getText(pu, 15000, !!lp.useCurl);
      if (!html) { console.log('  [跳过] ' + pu); continue; }
      const links = new Set(); let m;
      lp.linkRe.lastIndex = 0;
      while ((m = lp.linkRe.exec(html)) !== null) {
        let href = m[1];
        // 相对/根相对链接解析成绝对 URL
        if (lp.base) {
          try { href = new URL(href, lp.base).href; } catch (e) { continue; }
        }
        links.add(href);
      }
      const picked = [...links].slice(0, MAX_PER_SITE).map(u => ({ url: u, lastmod: '', source: lp.name, srcId: lp.srcId, useCurl: !!lp.useCurl }));
      candidates.push(...picked);
      console.log('  [栏目页] ' + lp.name + ': ' + links.size + ' 篇，取 ' + picked.length);
    }
  }
  for (const sp of SEARCH_PAGES) {
    for (const kw of sp.keywords) {
      const links = new Set();
      for (let p = 1; p <= sp.pages; p++) {
        const url = sp.endpoint + '&keyword=' + encodeURIComponent(kw) + '&p=' + p;
        const html = curlPostText(url, 20000);
        if (!html || isBlocked(html)) break;
        sp.linkRe.lastIndex = 0;
        let m;
        while ((m = sp.linkRe.exec(html)) !== null) links.add(m[1]);
      }
      const picked = [...links].slice(0, MAX_PER_SITE).map(u => ({ url: u, lastmod: '', source: sp.name + '·' + kw, srcId: sp.srcId }));
      candidates.push(...picked);
      console.log('  [站内搜索] ' + sp.name + '「' + kw + '」: ' + links.size + ' 篇，取 ' + picked.length);
    }
  }
  console.log('\n候选 URL 合计: ' + candidates.length);

  // 去重 URL
  const seenUrl = new Set();
  const uniq = candidates.filter(c => {
    if (seenUrl.has(c.url)) return false;
    seenUrl.add(c.url); return true;
  });
  console.log('去重后: ' + uniq.length);

  // 2. 逐篇抓正文核验
  let scanned = 0, bodyHit = 0, titleHit = 0, skippedDate = 0, skippedDup = 0;
  const found = [];

  const news = JSON.parse(fs.readFileSync(NEWS_FILE, 'utf-8'));
  const existHashes = new Set(news.map(n => n.hash));
  const existKeys = new Set(news.filter(n => n.status === 'active' || !n.status).map(n => normalizeKey(n.title)));
  const existUrls = new Set(news.map(n => n.link));
  // Wiser 归档无链接、未核验的记录：按 (日期+标题key) 与 标题key 建索引，
  // 若广撒网用真实原文链接 + 正文证据重新找到同一篇，则回填升级，而不是当重复丢弃。
  const wiserNoLink = new Map();   // key -> [item]
  for (const n of news) {
    if (n.provenance === 'wiser_archive' && !n.link) {
      const k = normalizeKey(n.title);
      if (!k) continue;
      if (!wiserNoLink.has(k)) wiserNoLink.set(k, []);
      wiserNoLink.get(k).push(n);
    }
  }

  // 图片 OCR 很昂贵（每篇要下载+识别多张图），设全局预算防止每日采集超时。
  // 正文已含创兴的报道不需要 OCR；只有正文无创兴的候选才消耗预算。
  const OCR_MAX_PER_RUN = parseInt(process.env.OCR_MAX_PER_RUN || '6', 10);
  let ocrBudget = OCR_MAX_PER_RUN;
  const results = await mapLimit(uniq, 2, async (c) => {
    const html = await getText(c.url, 15000, !!c.useCurl);
    await new Promise(r => setTimeout(r, 600)); // 每篇后限速，避免 WAF
    if (!html) return null;
    scanned++;
    const body = stripBody(html);
    let ocrHit = null;
    if (!CHB.test(body)) {
      // 正文无创兴：降级到图片 OCR。
      // Wiser 宽口径记录中大量报道的创兴只出现在利率表格图片里，且用繁体简称「創興」。
      // 受全局预算限制：每天最多 OCR OCR_MAX_PER_RUN 篇，优先保障正文通道不被拖慢。
      if (ocrBudget > 0 && /<img\b/i.test(html)) {
        ocrBudget--;
        try {
          const { verifyImagesInHtml } = require('./image_ocr_verify.js');
          const o = verifyImagesInHtml(html, c.url, { maxImages: parseInt(process.env.OCR_MAX_IMAGES || '8', 10) });
          if (o.ok) ocrHit = o;
        } catch (e) {}
      }
      if (!ocrHit) return null;
    }
    const meta = extractMeta(html, c.url);
    let date = meta.date || (c.lastmod || '').slice(0, 10);
    if (!date) {
      const dm = c.url.match(/\/(20\d{2})(\d{2})(\d{2})\//);
      if (dm) date = dm[1]+'-'+dm[2]+'-'+dm[3];
    }
    // 日期窗口：有日期且过旧则跳过；无日期保守放行（sitemap 取的是近期）
    if (date && date < CUTOFF) { skippedDate++; return null; }
    const titleHasChb = CHB.test(meta.title);
    const urlHash = hashUrl(c.url);
    if (existHashes.has(urlHash) || existUrls.has(c.url)) { skippedDup++; return null; }
    const key = normalizeKey(meta.title);
    const hitMatch = body.match(new RegExp('.{0,80}(?:' + CHB.source + ').{0,140}', 'i'));
    const evidence = ocrHit ? ocrHit.evidence : (hitMatch ? hitMatch[0] : body.slice(0, 300));
    const base = {
      source: c.source, srcId: c.srcId, title: meta.title || '',
      url: c.url, date: date || new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10),
      titleHasChb, body: evidence, hash: urlHash, key,
      verified_by: ocrHit ? 'image_ocr' : 'body',
      ocr_kind: ocrHit ? ocrHit.kind : '',
    };
    if (key && existKeys.has(key)) {
      // 命中完整同题：优先回填同日期的 Wiser 无链接记录（精确标题+日期双条件）
      const cands = wiserNoLink.get(key) || [];
      const target = cands.find(n => (n.pub_date || '').slice(0, 10) === base.date);
      if (target && !target.link) return { ...base, upgradeId: target.id };
      skippedDup++;
      return null;
    }
    return base;
  });

  let ocrHitCount = 0;
  for (const r of results) {
    if (!r) continue;
    found.push(r);
    if (r.verified_by === 'image_ocr') ocrHitCount++;
    if (r.titleHasChb) titleHit++; else bodyHit++;
  }

  console.log('\n=== 扫描结果 ===');
  console.log('抓取正文: ' + scanned + ' | 正文含创兴: ' + found.length + '（标题含 ' + titleHit + ' / ★标题不含正文含 ' + bodyHit + '）');
  if (ocrHitCount) console.log('其中 ★图片OCR命中（正文无创兴、图片含繁体創興）: ' + ocrHitCount + ' 篇');
  console.log('日期过旧跳过: ' + skippedDate + ' | 重复跳过: ' + skippedDup);
  console.log('\n★ 自主发现（标题不含创兴、正文含）:');
  found.filter(f => !f.titleHasChb).forEach(f => console.log('  - [' + f.source + '] ' + f.date + ' ' + f.title.slice(0, 55)));

  const log = { run: new Date().toISOString(), days: DAYS, dry: DRY, scanned, found: found.length, titleHit, bodyHit, ocrHitCount, skippedDate, skippedDup, items: found };
  fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2), 'utf-8');

  if (DRY) {
    const upgradable = found.filter(f => f.upgradeId);
    console.log('\n★ Wiser归档回填机会（真实原文链接 + 正文核验）: ' + upgradable.length + ' 条');
    upgradable.forEach(f => console.log('  - [回填 #' + f.upgradeId + '] ' + f.date + ' ' + f.title.slice(0, 50) + '\n      ' + f.url.slice(0, 95)));
    console.log('\nDRY-RUN 完成，未入库。日志: data/broad_scan_log.json');
    return;
  }

  // 3. 入库 —— 先回填 Wiser 归档无链接记录，再新增全新文章
  let upgraded = 0, added = 0;
  for (const f of found.filter(x => x.upgradeId)) {
    const target = news.find(n => n.id === f.upgradeId);
    if (!target || target.link) continue;
    target.link = f.url;                      // 补真实原文链接
    target.hash = f.hash;
    target.description = '广撒网正文核验证据：' + f.body;
    target.body_verified = true;              // 正文已经逐篇核验含创兴
    target.source_name = f.source;
    target.source_id = f.srcId;
    target.tier_reason = (target.tier_reason || '') + '｜广撒网回填原文链接+正文核验';
    target.verified_at = new Date().toISOString();
    upgraded++;
  }
  if (upgraded) console.log('Wiser归档回填升级: ' + upgraded + ' 条（补原文链接+正文核验）');

  for (const f of found.filter(x => !x.upgradeId)) {
    const item = {
      id: news.length + 1,
      hash: f.hash,
      title: f.title,
      link: f.url,
      description: f.body,
      source_id: f.srcId,
      source_name: f.source,
      source_cat: 'hk_business',
      lang: 'CH',
      pub_date: f.date,
      fetch_date: new Date().toISOString(),
      tier: f.titleHasChb ? 'B' : 'C',
      tier_reason: '广撒网正文核验·' + (f.titleHasChb ? '标题点名创兴' : '正文含创兴·标题未点名（关键词方案会漏）'),
      body_verified: true,
      status: 'active',
      provenance: 'broad_scan',
      created_at: new Date().toISOString(),
    };
    news.push(item);
    existHashes.add(f.hash); existKeys.add(f.key); existUrls.add(f.url);
    added++;
  }
  news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
  news.forEach((n, i) => n.id = i + 1);
  fs.writeFileSync(NEWS_FILE, JSON.stringify(news, null, 2), 'utf-8');
  console.log('\n入库新增: ' + added + ' 条 | 归档回填升级: ' + upgraded + ' 条 | 主库 active: ' + news.filter(n => n.status === 'active' || !n.status).length);
}

main();

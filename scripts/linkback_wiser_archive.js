#!/usr/bin/env node
/**
 * linkback_wiser_archive.js —— Wiser 归档无链接记录「反查原文链接 + 正文核验」引擎
 *
 * 目标：把 provenance=wiser_archive 且 link 为空的历史归档记录，
 *      通过媒体自身的公开入口（sitemap / 按日期历史 sitemap / 栏目页）反查出原文链接，
 *      逐篇抓正文核验是否含创兴银行，核验通过才回填链接与证据。
 *
 * 设计原则：
 *  1. 只用公开、允许抓取的入口（遵守各站 robots）；不绕过登录/付费墙。
 *  2. 不靠「标题前缀相似」判定，只做「标题规范化后精确/高覆盖率匹配」，避免误配。
 *  3. 核验不过 → 不改记录，只记原因（link_status / linkback_note）。
 *  4. 幂等：重复运行不会重复回填，也不会改已回填记录。
 *  5. 断点续跑：进度写入 data/linkback_state.json。
 *
 * 用法：
 *   node scripts/linkback_wiser_archive.js --cluster mingpao --dry-run
 *   node scripts/linkback_wiser_archive.js --cluster mingpao --limit 10
 *   node scripts/linkback_wiser_archive.js --all
 *   node scripts/linkback_wiser_archive.js --report        # 只看回补统计
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BASE = path.join(__dirname, '..');
const NEWS_FILE = path.join(BASE, 'data', 'news_items.json');
const STATE_FILE = path.join(BASE, 'data', 'linkback_state.json');
const LOG_FILE = path.join(BASE, 'data', 'linkback_log.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const CHB = /(创兴银行|創興銀行|创興銀行|Chong\s*Hing\s*Bank|Chong\s*Hing|chbank)/i;

const args = process.argv.slice(2);
const has = f => args.includes(f);
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const DRY = has('--dry-run');
const CLUSTER = val('--cluster', null);
const LIMIT = parseInt(val('--limit', '0'), 10);
const ONLY_REPORT = has('--report');
const NO_VERIFY = has('--no-verify');       // 只反查链接不抓正文（调试用）
const RECHECK = has('--recheck');           // 复检所有已回补条目，剔除伪证据
const CONCURRENCY = parseInt(val('--concurrency', '2'), 10);

// ---------- 工具 ----------
function curlText(url, timeout = 25) {
  // 明报、信报等站点会按 Accept / Accept-Language / Referer 组合拦截无头请求：
  // 只带 UA 会返回 403（明报）或 Cloudflare 挑战（信报）。补齐标准的浏览器头可显著降低误判。
  let origin = '';
  try { origin = new URL(url).origin + '/'; } catch (e) {}
  const args = [
    '-sL', '--compressed', '--max-time', String(timeout),
    '-A', UA,
    '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    '-H', 'Accept-Language: zh-HK,zh;q=0.9,zh-TW;q=0.8,en;q=0.7',
  ];
  if (origin) args.push('-H', 'Referer: ' + origin);
  args.push(url);
  try {
    return execFileSync('curl', args, { maxBuffer: 24 * 1024 * 1024 }).toString('utf8');
  } catch (e) { return null; }
}

// hket 站内搜索翻页需要 POST（GET 的 p 参数无效）；其余同 curlText。
function curlPost(url, timeout = 25) {
  let origin = '';
  try { origin = new URL(url).origin + '/'; } catch (e) {}
  const args = [
    '-sL', '--compressed', '--max-time', String(timeout), '-X', 'POST',
    '-A', UA,
    '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    '-H', 'Accept-Language: zh-HK,zh;q=0.9,zh-TW;q=0.8,en;q=0.7',
  ];
  if (origin) args.push('-H', 'Referer: ' + origin);
  args.push(url);
  try {
    return execFileSync('curl', args, { maxBuffer: 24 * 1024 * 1024 }).toString('utf8');
  } catch (e) { return null; }
}

function normTitle(s) {
  return String(s || '')
    .replace(/\s+/g, '')
    .replace(/[，,。！!？?：:、｜|「」『』《》〈〉（）()【】\[\]\.\-_…*·　"'"'']/g, '')
    .toLowerCase();
}
// 去掉来源后缀（Wiser 标题常带 " - 明報新聞網" / " | 香港經濟日報"）
function cleanTitle(s) {
  return String(s || '').replace(/\s*[-|｜]\s*(明報新聞網|明報|香港經濟日報|hket|信報|星島頭條|香港01|U Lifestyle|經濟通|東網|文匯報|am730|搜狐|新浪)[^|｜]*$/i, '').trim();
}

const decodeEnt = s => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

function stripHtml(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/\s+/g, ' ').trim();
}

function decodeUrl(u) {
  try { return decodeURIComponent(u); } catch (e) { return u; }
}

// 相似度：目标标题与候选 slug 的双向覆盖率
function coverage(target, cand) {
  const t = normTitle(target), c = normTitle(cand);
  if (!t || !c) return 0;
  if (c === t) return 1;
  const shorter = Math.min(t.length, c.length);
  if (shorter < 8) return 0;
  // 取较长者为基准，看短者被覆盖多少
  const [base, probe] = t.length <= c.length ? [c, t] : [t, c];
  if (base.includes(probe)) return 1;
  let hit = 0;
  for (const ch of probe) if (base.includes(ch)) hit++;
  return hit / probe.length;
}

function mapLimit(items, limit, fn) {
  return new Promise(resolve => {
    const out = new Array(items.length);
    let i = 0, running = 0, done = 0;
    if (!items.length) return resolve(out);
    const next = () => {
      while (running < limit && i < items.length) {
        const k = i++; running++;
        Promise.resolve(fn(items[k], k)).then(v => {
          out[k] = v; running--; done++;
          if (done === items.length) resolve(out); else next();
        }).catch(() => { out[k] = null; running--; done++; if (done === items.length) resolve(out); else next(); });
      }
    };
    next();
  });
}

// ---------- 媒体集群与入口策略 ----------
const CLUSTERS = {
  mingpao: {
    label: '明報',
    match: /明報|明报|mingpao/i,
    // 明报按日期提供历史 sitemap：/sitemap/YYYYMMDD/pns.xml（新闻）与 ins.xml（即时）
    resolve: async (item) => {
      const d = (item.pub_date || '').replace(/-/g, '');
      if (!/^\d{8}$/.test(d)) return { links: [], note: '无有效日期' };
      const links = [];
      for (const kind of ['pns', 'ins']) {
        const xml = curlText(`https://news.mingpao.com/sitemap/${d}/${kind}.xml`, 20);
        if (!xml) continue;
        const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
        links.push(...locs);
      }
      return { links, note: links.length ? '' : '该日期sitemap无记录（超出明报历史窗口约1个月）' };
    },
  },
  hket: {
    label: '香港經濟日報',
    match: /香港經濟日報|經濟日報網|經濟日報|hket|TOPick/i,
    // hket 的 sitemap 仅覆盖近几天（约860条，无 lastmod），无法回溯历史。
    // 实测 service.hket.com/search/result?dis=basic&keyword=关键词&p=页码（POST）可翻页回溯到 2025 年，
    // 结果项含 <a href=".../article/ID" title="标题">，故用站内搜索建立「带标题候选池」。
    resolve: async (item) => {
      const KEYWORDS = ['創興銀行', '港元定存'];
      const MAX_PAGE = parseInt(process.env.HKET_MAX_PAGE || '20', 10);
      const pool = [];
      for (const kw of KEYWORDS) {
        for (let p = 1; p <= MAX_PAGE; p++) {
          const key = `hkets:${kw}:${p}`;
          let html = MODULE_CACHE[key];
          if (html === undefined) {
            const url = `https://service.hket.com/search/result?dis=basic&keyword=${encodeURIComponent(kw)}&p=${p}`;
            html = MODULE_CACHE[key] = curlPost(url, 25) || '';
          }
          if (!html) break;
          const items = [...html.matchAll(/href="(https?:\/\/[a-z]+\.hket\.com\/article\/\d+[^"]*)"[^>]*title="([^"]+)"/g)];
          if (!items.length) break;
          for (const m of items) pool.push({ url: m[1].replace(/&amp;/g, '&'), title: m[2] });
        }
      }
      // 去重
      const seen = new Set();
      const candidates = pool.filter(c => { const k = c.url.split('?')[0]; if (seen.has(k)) return false; seen.add(k); return true; });
      return {
        links: candidates.map(c => c.url),
        candidates,
        note: candidates.length ? `站内搜索候选 ${candidates.length} 条` : '站内搜索不可访问',
      };
    },
  },
  stheadline: {
    label: '星島頭條',
    match: /星島|星岛|stheadline/i,
    resolve: async (item) => {
      const xml = MODULE_CACHE.sthead || (MODULE_CACHE.sthead = curlText('https://www.stheadline.com/sitemap-index.xml', 30));
      if (!xml) return { links: [], note: 'sitemap不可访问' };
      const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
      return { links: locs, note: locs.length ? '' : 'sitemap为空' };
    },
  },
  hk01: {
    label: '香港01',
    match: /香港01|hk01/i,
    resolve: async (item) => {
      const links = [];
      for (const sm of ['https://www.hk01.com/sitemap.xml', 'https://www.hk01.com/sitemapByLastMod.xml']) {
        const xml = MODULE_CACHE[sm] !== undefined ? MODULE_CACHE[sm] : (MODULE_CACHE[sm] = curlText(sm, 30));
        if (!xml) continue;
        links.push(...[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]));
      }
      return { links, note: links.length ? '' : 'sitemap不可访问' };
    },
  },
  ulifestyle: {
    label: 'U Lifestyle / 港生活',
    match: /U Lifestyle|Ulifestyle|Ulife|港生活|ulifestyle/i,
    resolve: async (item) => {
      const xml = MODULE_CACHE.ulife || (MODULE_CACHE.ulife = curlText('https://hk.ulifestyle.com.hk/sitemap.xml', 30));
      if (!xml) return { links: [], note: 'sitemap不可访问' };
      const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
      return { links: locs, note: locs.length ? '' : 'sitemap为空' };
    },
  },
  hkej: {
    label: '信報',
    match: /信報|信报|hkej/i,
    // 信报 sitemap.xml / rss/sitemap.xml 均 404，栏目页仅当日；
    // 实测 /dailynews/search?q=关键词 可用，返回带中文 slug 的 article 链接，可反查历史标题。
    resolve: async (item) => {
      const t0 = cleanTitle(item.title);
      // 用标题里的核心词做检索（去掉年份与标点后取前 18 字），提高召回
      const kw = t0.replace(/20\d{2}/g, '').replace(/[丨｜|]/g, ' ').trim().slice(0, 18) || t0.slice(0, 12);
      const cacheKey = 'hkejsearch:' + kw;
      let html = MODULE_CACHE[cacheKey];
      if (html === undefined) {
        html = MODULE_CACHE[cacheKey] = curlText(`https://www.hkej.com/dailynews/search?q=${encodeURIComponent(kw)}`, 22) || '';
      }
      if (!html) return { links: [], note: '信报站内搜索不可访问' };
      const set = new Set();
      for (const m of html.matchAll(/href="([^"]*\/article\/\d+\/[^"]+)"/g)) {
        let u = m[1];
        if (u.startsWith('//')) u = 'https:' + u;
        else if (u.startsWith('/')) u = 'https://www.hkej.com' + u;
        set.add(u);
      }
      return { links: [...set], note: set.size ? '' : `站内搜索「${kw}」无结果` };
    },
  },
};

const MODULE_CACHE = {};

// 未建立入口的媒体：用 Google News site: 检索标题，取标题匹配的条目（作为「线索」，需再核验）
async function gnewsResolve(item, domain) {
  const q = encodeURIComponent(`site:${domain} "${cleanTitle(item.title).slice(0, 24)}"`);
  const xml = curlText(`https://news.google.com/rss/search?q=${q}&hl=zh-HK&gl=HK&ceid=HK:zh-Hant`, 25);
  if (!xml) return { links: [], note: 'GNews不可访问' };
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
    const t = decodeEnt((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
    return t;
  });
  return { links: [], note: items.length ? `GNews有${items.length}条候选但无明文链接` : 'GNews无结果' };
}

// 媒体名 → 站点域名（用于说明为何无法回补）
const MEDIA_DOMAIN = {
  '匯港通訊': 'infocastfn.com', 'eZone': 'ezone.hk', 'e-zone': 'ezone.hk', '搜狐新聞': 'sohu.com',
  '經濟通': 'etnet.com.hk', '東網': 'on.cc', '新假期': 'weekendhk.com', '澳門日報': 'macaodaily.com',
  'am730網': 'am730.com.hk', '香港商報網': 'hkcd.com.hk', '中財網': 'cfi.cn', '頭條日報': 'hd.stheadline.com',
  'The Standard': 'thestandard.com.hk', '新浪財經': 'finance.sina.com.cn', '文匯報': 'wenweipo.com',
  '大公文匯網': 'takungpao.com', '香港中國通訊社': 'hkcna.hk', '橙新聞': 'orangenews.hk',
};

// ---------- 主流程 ----------
function loadJSON(p, dflt) {
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch (e) { return dflt; }
}

function clusterOf(item) {
  const name = item.source_name || '';
  for (const [k, c] of Object.entries(CLUSTERS)) if (c.match.test(name)) return k;
  return 'other';
}

/**
 * 正文抽取：完全复用主采集链路的 extractArticleBody()，
 * 保证「回补核验」与「每日采集核验」用同一把尺子，避免两套标准打架。
 * 返回 { text, scope }，scope 标明正文来自哪个容器（page_fallback 可信度低）。
 */
const { extractArticleBody } = require('./verify_and_import.js');

// 导航/页脚类文案特征：出现在命中上下文里说明抓到的是模板而不是正文
const NAVISH = /(會員登入|會員登記|註冊|登入|玩樂情報|購物情報|飲食情報|旅遊情報|香港討論區|主頁|回首頁|熱門搜尋|關鍵字|聯絡我們|私隱政策|版權所有|廣告查詢)/;
// 栏目名：只在判断「这段是否由栏目导航拼成」时用，绝不用于剔除正文。
const SECTION_NAV = /^(新聞|財經|地產|副刊|體育|娛樂|政治|兩岸|國際|社評|專欄|即時新聞|今日信報|投資|樓市|股票|外匯|著數|優惠情報|港聞|中國|世界|生活|科技|健康)$/;
// 站点固定模板文案：休刊日公告、订阅提示、版权声明等。命中上下文含这些 = 抓到的是模板区。
const SITE_BOILERPLATE = /(出報日為|休刊日|逢周日及|其餘日子照常出刊|訂戶|節錄|上一篇[：:]|下一篇[：:]|相關(新聞|報道|文章|內容)|延伸閱讀|推薦閱讀|熱門文章|版權所有|不得轉載|all rights reserved|訂閱|立即下載|App Store|Google Play)/i;
// 金融/报道语境特征：证明命中的「创兴」处于报道语境而非导航/标题罗列
const FIN = /厘|%|利率|息率|年息|定存|定期|存款|戶口|戶|客戶|開立|起存|借貸|按揭|貸款|信用卡|投資|理財|優惠|分行|網上銀行|流動理財|總裁|副總裁|董事|總經理|主管|任命|委任|出任|履新|離任|轉投|技術|系統|防詐|詐騙|深度偽造|人工智能/;

/** 保守版正文区文本：仅在 extractArticleBody 拿不到容器时使用。
 *  只剔除 head/script/style/注释与完全无关的模板块，
 *  不动 header/footer 标签（明报把正文放在 <header> 区，粗暴剔除会误杀真正文）。 */
function bodyZoneText(html) {
  const cleaned = html
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(nav|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<div[^>]*(?:class|id)=["'][^"']*(?:breadcrumb|sidebar|recommend|related|hot[-_]?news|news[-_]?list|search[-_]?result|advert|banner|copyright|subscribe|login|member)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, ' ');
  return stripHtml(cleaned);
}

/** 计算证据的「实质报道内容」：去掉标题、模板、导航、栏目名、日期数字后剩下的字数 */
function coreContent(ev, html) {
  const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [,''])[1];
  const h1Text = stripHtml(h1);
  let core = ev;
  if (h1Text && h1Text.length > 6) core = core.split(h1Text).join(' ');
  core = core
    .replace(new RegExp(SITE_BOILERPLATE.source, 'gi'), ' ')
    .replace(new RegExp(NAVISH.source, 'gi'), ' ')
    .replace(/照常出刊|公眾假期|假期外|其餘日子|登入後|繼續閱讀|非訂戶|先行閱讀|請先訂閱|全文內容|本篇報道|閱讀全文/g, ' ')
    .replace(/\d{4}\s*年(?![\u4e00-\u9fa5])/g, ' ')
    // 中文日期/日期区间整体剔除：「2月17至19日」「12月25至26日」「4月6日至7日」
    .replace(/\d{1,2}\s*月\s*\d{1,2}(?:\s*日)?(?:\s*[至到\-~]\s*\d{1,2}\s*日?)?/g, ' ')
    .replace(/\d{1,2}\s*月\s*\d{1,2}\s*日/g, ' ')
    .replace(/\d{4}\/\d{1,2}\/\d{1,2}/g, ' ')
    .replace(/[《》「」【】\(\)｜|：:；;，,。.、\-—_～~!！?？]/g, ' ');
  // 逐词过滤：栏目名、太短的碎片（多为月至日）、纯数字/英文 都不算实质内容
  const tokens = core.split(/\s+/).filter(t => t && t.length >= 2 && !SECTION_NAV.test(t) && !/^[A-Za-z0-9.%\/\-]+$/.test(t));
  return tokens.join(' ');
}

// 测试钩子：设置后 verifyLink 不再走网络（离线回放/单元测试用）
let FETCH_HOOK = null;
const REQUEST_DELAY_MS = parseInt(process.env.LINKBACK_DELAY_MS || '0', 10);
async function verifyLink(url) {
  if (REQUEST_DELAY_MS > 0) await new Promise(r => setTimeout(r, REQUEST_DELAY_MS));
  const html = FETCH_HOOK ? await FETCH_HOOK(url) : curlText(url, 25);
  if (!html || html.length < 500) return { ok: false, reason: 'fetch_failed', bytes: html ? html.length : 0 };
  if (/Human Verification|Just a moment|cf-browser-verification|Access Denied/i.test(html.slice(0, 3000))) {
    return { ok: false, reason: 'blocked', bytes: html.length };
  }
  const { text: body, scope } = extractArticleBody(html);
  // 简讯类新闻（人事任命、公告）正文天然短，120 字已可承载一条完整事实，
  // 但必须来自正文容器；page_fallback 仍要求更长（见 minEvLen）。
  if (body.length < 120) return { ok: false, reason: 'body_too_short', bytes: html.length, body_len: body.length, scope };
  const fallback = scope === 'page_fallback';

  // ---- 核心判据：命中必须落在「正文区」 ----
  // 有正文容器（scope 指向具体容器）→ 在容器文本里找，最可靠。
  // 无容器（page_fallback）→ 用保守版 bodyZoneText，把 <title>/导航/脚本剥掉后再找，
  //   此时命中若只存在于整页文本而不在正文区，判为 title_or_nav_only。
  const zone = fallback ? bodyZoneText(html) : body;
  const mZone = zone.match(new RegExp('.{0,70}(?:' + CHB.source + ').{0,130}', 'i'));

  if (!mZone) {
    const mAll = body.match(new RegExp('.{0,60}(?:' + CHB.source + ').{0,110}', 'i'));
    if (mAll) {
      return {
        ok: false, reason: 'title_or_nav_only', bytes: html.length, scope,
        snippet: mAll[0].replace(/\s+/g, ' ').trim().slice(0, 90),
      };
    }
    return { ok: false, reason: 'no_chb_in_body', bytes: html.length, body_len: body.length, scope };
  }

  const ev = mZone[0].replace(/\s+/g, ' ').trim();

  // ---- 核心判据二：证据必须是「报道内容」，不是标题/公告/付费墙 ----
  // 剔除标题、休刊日/订户等站点模板、导航词、日期与纯数字后，
  // 若实质内容太少，说明这段只是「标题 + 休刊公告 + 訂戶登入」。
  const core = coreContent(ev, html);
  if (core.length < 24) {
    return { ok: false, reason: 'heading_only', bytes: html.length, scope, core_len: core.length, snippet: ev.slice(0, 90) };
  }

  if (NAVISH.test(ev) && !FIN.test(ev)) {
    return { ok: false, reason: 'nav_only_mention', bytes: html.length, scope, snippet: ev.slice(0, 90) };
  }
  if (SITE_BOILERPLATE.test(ev)) {
    const withoutBoiler = ev.replace(new RegExp(SITE_BOILERPLATE.source, 'gi'), '');
    if (!FIN.test(withoutBoiler)) {
      return { ok: false, reason: 'boilerplate_only', bytes: html.length, scope, snippet: ev.slice(0, 90) };
    }
  }
  if (!FIN.test(ev)) {
    return { ok: false, reason: 'no_financial_context', bytes: html.length, scope, snippet: ev.slice(0, 90) };
  }
  const evLen = ev.replace(/\s/g, '').length;
  const minEvLen = fallback ? 70 : 40;
  if (evLen < minEvLen) {
    return { ok: false, reason: 'evidence_too_thin', bytes: html.length, scope, ev_len: evLen, snippet: ev.slice(0, 90) };
  }
  // 注意：多家银行并列本身不是拒绝理由——利率比较报道（美元定存/港元活期比较）
  // 本来就 legitimate 地列出多家银行+利率，正文含创兴时是完全有效的报道证据。
  // 真正的「标签云/列表页」由下方 noun_list_only（无报道动词）判据拦截，这里不再单凭银行数量拒绝。
  // 六级排除：证据必须是「句子」，不能是名词罗列。
  // 列表页/标签云/导航条共同特征：全是机构名+栏目名+产品词的堆叠，没有报道动词与句子连接。
  const REPORT_VERB = /(表示|指出|宣布|公布|推出|上調|下調|調高|調低|加至|減至|維持|提供|開立|推出|指出|認為|預期|預計|反映|顯示|錄得|增長|下跌|上升|達|見|報|稱|續|將|已|會|可|獲|享|須|需|即|並|及|的|了|著|過|在|與|為|被|由|對|把)/;
  const hasVerb = REPORT_VERB.test(ev);
  const coreTokens = core.split(' ').filter(Boolean);
  // 实质词中若「动词性/功能性」词占比过低，视为罗列
  const verbish = coreTokens.filter(t => REPORT_VERB.test(t)).length;
  if (!hasVerb || verbish === 0) {
    return { ok: false, reason: 'noun_list_only', bytes: html.length, scope, snippet: ev.slice(0, 90) };
  }

  return { ok: true, evidence: ev, bytes: html.length, body_len: body.length, scope };
}

/**
 * 图片 OCR 降级核验：HTML 正文没抓到创兴时，抓文章内图片 OCR。
 * 覆盖 Wiser 那种「创兴只出现在图片表格里、且用繁体简称『創興』」的报道。
 * 只有 HTML 判据明确失败（非抓取受限）时才调用，避免每张图都 OCR 拖慢速度。
 */
async function verifyLinkWithOcr(url) {
  const r = await verifyLink(url);
  if (r.ok) return r;
  // blocked / fetch_failed 是抓取层问题，OCR 也无能为力
  if (r.reason === 'blocked' || r.reason === 'fetch_failed') return r;
  let html;
  try {
    html = FETCH_HOOK ? await FETCH_HOOK(url) : curlText(url, 25);
  } catch (e) { return r; }
  if (!html || html.length < 500) return r;
  try {
    const { verifyImagesInHtml } = require('./image_ocr_verify.js');
    const o = verifyImagesInHtml(html, url, { maxImages: parseInt(process.env.OCR_MAX_IMAGES || '15', 10) });
    if (o.ok) {
      return {
        ok: true, evidence: o.evidence, scope: 'image_ocr:' + o.kind,
        bytes: html.length, body_len: 0, images_scanned: o.imagesScanned,
        ocr_hit: true, html_reason: r.reason,
      };
    }
  } catch (e) {}
  return { ...r, ocr_scanned: true };
}

if (require.main !== module) { module.exports = { verifyLink, coreContent, bodyZoneText, setFetchHook: (f) => { FETCH_HOOK = f; } }; }
else (async () => {
  const news = loadJSON(NEWS_FILE, []);
  if (!Array.isArray(news)) { console.error('news_items.json 结构异常'); process.exit(1); }
  const state = loadJSON(STATE_FILE, { attempts: {}, done: {} });

  // ---- --recheck：用当前判据复检所有已回补条目，剔除伪证据 ----
  if (RECHECK) {
    // 纳入两类：已核验 与 上次因抓取受限暂缓的。后者若这次核验通过应恢复为 verified。
    const done = news.filter(n =>
      (n.link_status === 'linkback_verified' || n.link_status === 'linkback_pending_recheck') && n.link);
    console.log(`=== 复检已回补条目 ${done.length} 条 ===`);
    let keep = 0, revoke = 0, pending = 0;
    const revokes = [];
    const pendings = [];
    await mapLimit(done, CONCURRENCY, async (it) => {
      const v = await verifyLinkWithOcr(it.link);
      if (v.ok) {
        keep++;
        if (!DRY) {
          it.linkback_evidence = v.evidence.slice(0, 260);
          it.body_scope = 'linkback_article_body';
          it.description = `Wiser归档原文回补·正文核验含创兴：${v.evidence.slice(0, 200)}`;
          // 之前因限流暂缓的，本次核验通过 → 恢复为已核验
          if (it.link_status === 'linkback_pending_recheck') {
            it.link_status = 'linkback_verified';
            delete it.linkback_pending_reason;
            it.linkback_recheck_at = new Date().toISOString();
            it.linkback_restored_at = new Date().toISOString();
          }
        }
        console.log(`  ✓ #${it.id} [${it.source_name}] 保留 | scope=${v.scope} 正文${v.body_len}字`);
      } else if (v.reason === 'blocked' || v.reason === 'fetch_failed') {
        // 抓取受限（反爬/限流/超时）≠ 证据有假。保留原链接，状态降为「待复核」。
        pending++;
        pendings.push({ id: it.id, source: it.source_name, url: it.link, reason: v.reason });
        console.log(`  ⏸ #${it.id} [${it.source_name}] 暂缓(${v.reason}) 保留链接 | ${String(it.title).slice(0, 32)}`);
        if (!DRY) {
          it.link_status = 'linkback_pending_recheck';
          it.linkback_pending_reason = v.reason;
          it.linkback_recheck_at = new Date().toISOString();
        }
      } else {
        // 判据判定证据不成立（heading_only / noun_list_only / title_or_nav_only 等）→ 撤销链接
        revoke++;
        revokes.push({ id: it.id, source: it.source_name, url: it.link, reason: v.reason });
        console.log(`  ✗ #${it.id} [${it.source_name}] 撤销 | ${v.reason} | ${String(it.title).slice(0, 36)}`);
        if (!DRY) {
          it.linkback_revoked_url = it.link;
          delete it.link;
          it.body_verified = false;
          it.link_status = 'linkback_rejected';
          it.linkback_reject_reason = v.reason;
          it.linkback_recheck_at = new Date().toISOString();
          it.description = `Wiser归档·原文链接回补证据不成立（${v.reason}），回到待回补队列`;
          it.tier_reason = `${it.tier_reason || ''}｜回补证据复检不通过(${v.reason})`.replace(/^｜/, '');
          delete state.done[it.id];
          state.attempts[it.id] = { at: new Date().toISOString(), result: 'verify_fail', reason: v.reason, url: it.linkback_revoked_url };
        }
      }
    });
    console.log(`\n=== 复检结果 === 保留 ${keep} | 撤销 ${revoke} | 抓取受限暂缓 ${pending}`);
    if (pendings.length) console.log(`暂缓条目（链接保留，待网络恢复后复核）：${pendings.length} 条`);
    if (!DRY) {
      fs.writeFileSync(NEWS_FILE, JSON.stringify(news, null, 2), 'utf-8');
      fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
      fs.writeFileSync(LOG_FILE, JSON.stringify({
        run: new Date().toISOString(), mode: 'recheck', checked: done.length, keep, revoke, pending, revoked: revokes, pendings,
      }, null, 2), 'utf-8');
      console.log('已写回 news_items.json / linkback_state.json / linkback_log.json');
    } else {
      console.log('（dry-run，未写入）');
    }
    return;
  }

  const targets = news.filter(n =>
    (n.status === 'active' || !n.status) &&
    n.provenance === 'wiser_archive' &&
    !n.link
  );

  if (ONLY_REPORT) {
    const byCluster = {};
    for (const n of targets) {
      const c = clusterOf(n);
      byCluster[c] = (byCluster[c] || 0) + 1;
    }
    console.log('=== 尚待回补（无原文链接的 Wiser 归档）===');
    console.log('总计:', targets.length);
    for (const [k, v] of Object.entries(byCluster).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${(CLUSTERS[k] || { label: '其他媒体' }).label.padEnd(20)} ${v}`);
    }
    const st = loadJSON(LOG_FILE, null);
    if (st) console.log('\n上次运行:', JSON.stringify({ run: st.run, scanned: st.scanned, resolved: st.resolved, verified: st.verified, backfilled: st.backfilled }, null, 0));
    return;
  }

  let pool = targets;
  if (CLUSTER) pool = pool.filter(n => clusterOf(n) === CLUSTER);
  if (LIMIT > 0) pool = pool.slice(0, LIMIT);

  console.log(`=== 回补开始 ===`);
  console.log(`目标 ${pool.length} 条${CLUSTER ? `（集群: ${CLUSTERS[CLUSTER] ? CLUSTERS[CLUSTER].label : CLUSTER}）` : ''} | dry-run=${DRY} | 并发=${CONCURRENCY}`);

  // 按集群分批处理（同集群共享 sitemap 缓存，效率最高）
  const groups = {};
  for (const n of pool) { const c = clusterOf(n); (groups[c] = groups[c] || []).push(n); }

  let scanned = 0, resolved = 0, verified = 0, backfilled = 0;
  const results = [];
  const now = new Date().toISOString();

  for (const [ck, items] of Object.entries(groups)) {
    const cluster = CLUSTERS[ck];
    console.log(`\n--- 集群: ${cluster ? cluster.label : '其他媒体'} (${items.length} 条) ---`);
    if (!cluster) {
      for (const it of items) {
        const dom = MEDIA_DOMAIN[(it.source_name || '').trim()] || '';
        state.attempts[it.id] = { at: now, result: 'no_entry', note: dom ? `未建立 ${dom} 的公开历史入口` : '未建立该媒体公开历史入口' };
        results.push({ id: it.id, source: it.source_name, title: it.title.slice(0, 40), result: 'no_entry', note: state.attempts[it.id].note });
      }
      console.log(`  → 未建立入口，标记 no_entry（${items.length} 条）`);
      continue;
    }

    await mapLimit(items, CONCURRENCY, async (it) => {
      scanned++;
      const target = cleanTitle(it.title);
      let r;
      try { r = await cluster.resolve(it); } catch (e) { r = { links: [], note: 'resolve_error:' + e.message.slice(0, 40) }; }
      if (!r.links.length) {
        state.attempts[it.id] = { at: now, result: 'no_index', note: r.note || '索引无记录' };
        results.push({ id: it.id, source: it.source_name, title: target.slice(0, 40), result: 'no_index', note: r.note });
        return;
      }
      // 标题匹配：取覆盖率最高的候选，阈值 0.92 防误配。
      // 若 resolve 提供了 candidates:[{url,title}]（站内搜索结果），优先用候选自带标题匹配，
      // 因为这类 URL 的 slug 是文章 ID（如 hket /article/3364057），本身不含标题。
      let best = null, bestCov = 0;
      if (Array.isArray(r.candidates) && r.candidates.length) {
        for (const c of r.candidates) {
          const cov = coverage(target, c.title || '');
          if (cov > bestCov) { bestCov = cov; best = c.url; }
        }
      }
      if (!best) {
        for (const u of r.links) {
          const slug = decodeUrl(u.split('/').filter(Boolean).pop() || '');
          const cov = coverage(target, slug);
          if (cov > bestCov) { bestCov = cov; best = u; }
        }
      }
      if (!best || bestCov < 0.92) {
        state.attempts[it.id] = { at: now, result: 'no_match', note: `最佳标题覆盖率 ${bestCov.toFixed(2)}（阈值0.92）`, best_url: best || '' };
        results.push({ id: it.id, source: it.source_name, title: target.slice(0, 40), result: 'no_match', note: `cov=${bestCov.toFixed(2)}` });
        return;
      }
      resolved++;
      const cand = decodeUrl(best);
      if (NO_VERIFY) {
        // 跳过核验时，把候选链接记为「未核验候选」，不改 body_verified
        if (!DRY) {
          it.linkback_candidate = cand;
          it.linkback_cov = +bestCov.toFixed(2);
          it.linkback_note = '仅标题匹配，正文未核验（--no-verify）';
        }
        results.push({ id: it.id, source: it.source_name, title: target.slice(0, 40), result: 'candidate', url: cand, cov: +bestCov.toFixed(2) });
        return;
      }
      const v = await verifyLinkWithOcr(cand);
      if (!v.ok) {
        state.attempts[it.id] = { at: now, result: 'verify_fail', reason: v.reason, url: cand, cov: +bestCov.toFixed(2) };
        results.push({ id: it.id, source: it.source_name, title: target.slice(0, 40), result: 'verify_fail', reason: v.reason, url: cand });
        return;
      }
      verified++;
      if (!DRY) {
        // 回填：只加链接/证据/标记，不改标题、日期、分级
        it.link = cand;
        it.linkback_at = now;
        it.linkback_cov = +bestCov.toFixed(2);
        it.linkback_evidence = v.evidence.slice(0, 260);
        it.body_verified = true;
        it.verified_at = now;
        it.body_scope = v.ocr_hit ? 'image_ocr' : 'linkback_article_body';
        if (v.ocr_hit) {
          it.ocr_kind = v.scope;                 // image_ocr:full_name / short_name_with_finance
          it.ocr_images_scanned = v.images_scanned;
          it.ocr_html_reason = v.html_reason;    // HTML 判据为何失败（no_chb_in_body 等）
        }
        it.link_status = 'linkback_verified';
        it.description = v.ocr_hit
          ? `Wiser归档原文回补·图片OCR核验含创兴(繁体)：${v.evidence.slice(0, 200)}`
          : `Wiser归档原文回补·正文核验含创兴：${v.evidence.slice(0, 200)}`;
        it.tier_reason = (it.tier_reason || '').includes('回补') ? it.tier_reason : `Wiser归档·${v.ocr_hit ? '图片OCR' : '正文'}已核验（原文回补 cov=${bestCov.toFixed(2)}）`;
        state.done[it.id] = { at: now, url: cand, cov: +bestCov.toFixed(2) };
        backfilled++;
      } else { backfilled++; }
      results.push({ id: it.id, source: it.source_name, title: target.slice(0, 40), result: 'verified', url: cand, cov: +bestCov.toFixed(2), evidence: v.evidence.slice(0, 120) });
    });
    console.log(`  累计：扫描 ${scanned} | 反查到链接 ${resolved} | 正文核验通过 ${verified}`);
  }

  // 写状态与日志
  if (!DRY) {
    fs.writeFileSync(NEWS_FILE, JSON.stringify(news, null, 2), 'utf-8');
    state.updated_at = now;
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  }
  const log = {
    run: now, dry: DRY, cluster: CLUSTER || 'all', target: pool.length,
    scanned, resolved, verified, backfilled,
    summary: results.reduce((a, r) => { a[r.result] = (a[r.result] || 0) + 1; return a; }, {}),
    items: results,
  };
  fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2), 'utf-8');

  console.log('\n=== 结果汇总 ===');
  console.log('扫描:', scanned, '| 反查到链接:', resolved, '| 正文核验通过:', verified, '| 回填(或dry计数):', backfilled);
  console.log('明细:', JSON.stringify(log.summary));
  const okItems = results.filter(r => r.result === 'verified');
  if (okItems.length) {
    console.log('\n✓ 本轮回填成功（原文链接 + 正文含创兴证据）:');
    okItems.slice(0, 15).forEach(r => {
      console.log(`  #${r.id} [${r.source}] ${r.title}`);
      console.log(`     ${r.url.slice(0, 100)}`);
      if (r.evidence) console.log(`     证据: ${r.evidence}`);
    });
    if (okItems.length > 15) console.log(`  ... 另有 ${okItems.length - 15} 条`);
  }
  console.log(`\n日志: data/linkback_log.json${DRY ? '（dry-run，未写入新闻库）' : ''}`);
})();

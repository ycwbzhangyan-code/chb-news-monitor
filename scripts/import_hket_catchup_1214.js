#!/usr/bin/env node
/**
 * 2026-12-14 补录：hket 站内搜索发现、正文核验通过、但落在自动流程
 * （daily_collect 的 hket 扫描默认只覆盖近 2 天）窗口之外的 4 条稿件。
 * 每条均已抓原文、用 extractArticleBody() 取正文、确认含「創興」并留存证据片段。
 * 幂等：按文章 ID 查重，可重复运行。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const NOW = new Date().toISOString();

const ITEMS = [
  {
    id: '4239551',
    url: 'https://wealth.hket.com/article/4239551/',
    title: '港元定存3個月排行榜　前十大3.3厘起　超低門檻3.5厘　現有資金3.4厘',
    pub_date: '2026-12-12',
    evidence: '創興銀行 3.3厘 50萬元 現有客戶網上開立（3個月港元定存排行榜）',
    reason: '排行榜正文点名创兴·hket搜索正文核验',
  },
  {
    id: '4239446',
    url: 'https://inews.hket.com/article/4239446/',
    title: '【港元定存2026】12月最新高息比較：富邦1年3.75厘稱冠 12間銀行加息、4大行及數字銀行利率一覽',
    pub_date: '2026-12-12',
    evidence: '本周共有13間銀行調整港元定存息，其中12間加息，包括富邦、大新、星展、信銀國際、建行亞洲、交銀香港、招商永隆及創興等',
    reason: '12月加息行名单含创兴·hket搜索正文核验',
  },
  {
    id: '4239257',
    url: 'https://wealth.hket.com/article/4239257/',
    title: '港元定存高息排行榜｜長息3.75厘　短息最高25厘　現有資金3.65厘',
    pub_date: '2026-12-11',
    evidence: '創興銀行全線加息，現有資金3個月至12個月一律加至3.3厘；新客戶3個月定存加至3.55厘',
    reason: '创兴全线加息·hket搜索正文核验',
  },
  {
    id: '4238177',
    url: 'https://inews.hket.com/article/4238177/',
    title: '【英鎊定存】外資「搶尾彩」壓軸加英鎊定存息至18厘 花旗料英倫銀行延至幾時再加息？',
    pub_date: '2026-12-09',
    evidence: '創興提高14天0.1厘至2.9厘，卻降低9個月0.1厘至3.4厘',
    reason: '英镑定存短加长减·hket搜索正文核验',
  },
];

const news = JSON.parse(fs.readFileSync(NEWS, 'utf8'));
let added = 0;
for (const it of ITEMS) {
  const exists = news.some(
    n => String(n.link || '').includes('/article/' + it.id) || n.title === it.title
  );
  if (exists) {
    console.log('跳过（已存在）', it.id, it.title.slice(0, 30));
    continue;
  }
  news.push({
    id: news.length + 1,
    hash: crypto.createHash('sha1').update(it.url).digest('hex'),
    title: it.title,
    link: it.url,
    description: 'hket原文正文核验：' + it.evidence,
    source_id: 's0160',
    source_name: '香港經濟日報·搜尋·創興',
    source_cat: 'hk_business',
    lang: 'CH',
    pub_date: it.pub_date,
    fetch_date: NOW,
    tier: 'C',
    tier_reason: it.reason,
    body_verified: true,
    body_scope: 'article',
    body_verified_at: NOW,
    verified_by: 'body',
    status: 'active',
    provenance: 'hket_search_catchup_1214',
    created_at: NOW,
  });
  added++;
  console.log('入库', it.id, it.pub_date, it.title.slice(0, 40));
}

news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
news.forEach((n, i) => { n.id = i + 1; });
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log(`新增 ${added} 条 | 主库 ${news.length} 条`);

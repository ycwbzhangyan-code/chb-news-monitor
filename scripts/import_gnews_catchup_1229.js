#!/usr/bin/env node
/**
 * 2026-12-29 补录：Google News 交叉核对（when:7d）发现的 3 条漏检，均已抓原文核验正文含创兴银行：
 *   1. 12/28 hket（即時新聞）【港元定存】港元定存期間限定激賞25厘倒數 年結在即點解中小行反手減息
 *      —— 标题不含「創興」，hket 站内搜索按标题匹配抓不到；正文含「創興3個月3.6厘」及「8行加（…創興…）」
 *   2. 12/28 hket（理財）港元定期存款利率比較2027｜28大銀行最高25厘（持續更新）
 *      —— 同一原因站内搜索漏检；正文「中資銀行專區」列出「創興銀行港元定存最高10厘、現有客戶3.4厘！2027年最新利率」
 *   3. 12/29 明報（經濟版）創興3個月美元定存年利率4.35厘
 *      —— 明報 RSS（pns/s00004）收录；摘要「創興銀行客戶經網上/手機銀行以1萬美元或以上開立3個月美元定存，可享4.35厘年利率」
 * 幂等：按链接 / 标题判重。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const NOW = new Date().toISOString();

const ITEMS = [
  {
    key: 'hket_4247246',
    url: 'https://inews.hket.com/article/4247246/',
    title: '【港元定存】港元定存期間限定激賞25厘倒數 年結在即點解中小行反手減息',
    pub_date: '2026-12-28',
    source_name: '香港經濟日報',
    source_id: 's0160',
    source_cat: 'hk_business',
    evidence: '創興3個月3.6厘；回顧上周共有10間港銀調整定存息，其中8行加（大眾財務一周兩連加、東亞、富邦、上商、創興、集友、大眾銀行、富融）。（發布時間 2026/12/28 21:42）',
    reason: '港元定存·创兴3个月3.6厘，列入上周8家加存息港银',
    scope: 'article',
  },
  {
    key: 'hket_4247329',
    url: 'https://wealth.hket.com/article/4247329/',
    title: '港元定期存款利率比較2027｜28大銀行最高25厘（持續更新）',
    pub_date: '2026-12-28',
    source_name: '香港經濟日報·理財',
    source_id: 's0160',
    source_cat: 'hk_business',
    evidence: '本文盤點全港28間銀行最新港元定存息率與起存門檻…中資銀行專區：創興銀行港元定存最高10厘、現有客戶3.4厘！2027年最新利率（發布時間 2026/12/28 17:50）',
    reason: '港元定存比较·创兴银行列入28大银行（最高10厘、现有客户3.4厘）',
    scope: 'index',
  },
  {
    key: 'mingpao_20261229_1798478669932',
    url: 'https://news.mingpao.com/pns/%e7%b6%93%e6%bf%9f/article/20261229/s00004/1798478669932/%e5%89%b5%e8%88%883%e5%80%8b%e6%9c%88%e7%be%8e%e5%85%83%e5%ae%9a%e5%ad%98%e5%b9%b4%e5%88%a9%e7%8e%874-35%e5%8e%98',
    title: '創興3個月美元定存年利率4.35厘',
    pub_date: '2026-12-29',
    source_name: '明報',
    source_id: 's_mingpao',
    source_cat: 'hk_print',
    evidence: '【明報專訊】創興銀行客戶經網上/手機銀行以1萬美元或以上開立3個月美元定存，可享4.35厘年利率。（明報 2026-12-29 經濟版）',
    reason: '美元定存·创兴银行3个月4.35厘（1万美元起、网上/手机银行）',
    scope: 'article',
  },
];

const news = JSON.parse(fs.readFileSync(NEWS, 'utf8'));
const norm = s => String(s || '').replace(/[\s，。：、｜|「」《》（）()【】\[\].,…*]/g, '').toLowerCase();
const existUrls = new Set(news.map(n => String(n.link || '').replace(/\/$/, '')));
const existTitles = new Set(news.map(n => norm(n.title)));
let added = 0;
for (const it of ITEMS) {
  const u = it.url.replace(/\/$/, '');
  if (existUrls.has(u) || existTitles.has(norm(it.title))) {
    console.log('跳过（已存在）', it.pub_date, it.key);
    continue;
  }
  news.push({
    id: news.length + 1,
    hash: crypto.createHash('sha1').update(it.url + '|' + it.pub_date).digest('hex'),
    title: it.title,
    link: it.url,
    description: '原文正文核验：' + it.evidence,
    source_id: it.source_id,
    source_name: it.source_name,
    source_cat: it.source_cat,
    lang: 'CH',
    pub_date: it.pub_date,
    fetch_date: NOW,
    tier: 'C',
    tier_reason: it.reason,
    body_verified: true,
    body_scope: it.scope,
    body_verified_at: NOW,
    verified_by: 'body',
    status: 'active',
    provenance: 'catchup_gnews_1229',
    created_at: NOW,
  });
  existUrls.add(u); existTitles.add(norm(it.title));
  added++;
  console.log('入库', it.pub_date, it.key, it.title.slice(0, 40));
}
news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
news.forEach((n, i) => { n.id = i + 1; });
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log(`新增 ${added} 条 | 主库 ${news.length} 条 | active ${news.filter(n => n.status === 'active').length}`);

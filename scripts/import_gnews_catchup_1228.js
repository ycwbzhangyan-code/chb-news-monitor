#!/usr/bin/env node
/**
 * 2026-12-28 补录：Google News 交叉核对（when:7d）发现的 4 条漏检，均已抓原文核验正文含创兴银行：
 *   1. 12/18 hket 港元定存 繼續加息（創興銀行列入 18 間加存息銀行）—— invest.hket.com 为 SPA 空壳，旧抓取逻辑漏检
 *   2. 12/21 hket 港元定存｜12個月最高3.78厘 18間銀行加息搶客（同上，創興銀行列入 18 間加存息銀行）
 *   3. 12/22 星島日報（加拿大）定存攻略｜美元定期存款大比拼 4間數字銀行齊加息搶客（創興雲利率 1個月4.1厘、3個月4.35厘）
 *   4. 12/24 香港01 定期存款｜澳元定存息最高4.8厘高於美元（創興澳元3個月4.7厘全新客戶、牌價4.5厘）
 * 另：財資快訊每日行情稿仅在最優惠利率样板表内出现「創興」，判为样板噪音不入库（已在 hket_search_scan 剔除该样板表）。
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
    key: 'hket_4243027',
    url: 'https://invest.hket.com/article/4243027/',
    title: '港元定存 繼續加息',
    pub_date: '2026-12-18',
    source_name: '香港經濟日報·搜尋·創興',
    source_id: 's0160',
    source_cat: 'hk_business',
    evidence: '18間銀行加存息 今周返來，有高達18間銀行加存息，包括東亞銀行、創興銀行、星展銀行、工銀（亞洲）、招商永隆銀行、大眾銀行…（發布時間 2026/12/18）',
    reason: '港元定存加息·创兴银行列入18间加存息银行',
    scope: 'article',
  },
  {
    key: 'hket_4243013',
    url: 'https://invest.hket.com/article/4243013/',
    title: '港元定存｜12個月最高3.78厘 18間銀行加息搶客',
    pub_date: '2026-12-21',
    source_name: '香港經濟日報·搜尋·創興銀行',
    source_id: 's0160',
    source_cat: 'hk_business',
    evidence: '18間銀行加存息 今周返來，有高達18間銀行加存息，包括東亞銀行、創興銀行、星展銀行、工銀（亞洲）、招商永隆銀行、大眾銀行…（發布時間 2026/12/21 14:47，12個月最高3.78厘）',
    reason: '港元定存加息·创兴银行列入18间加存息银行（12个月最高3.78厘）',
    scope: 'article',
  },
  {
    key: 'singtao_ca_7647875',
    url: 'https://www.singtao.ca/7647875/2026-12-22/news-%E5%AE%9A%E5%AD%98%E6%94%BB%E7%95%A5%EF%BD%9C%E7%BE%8E%E5%85%83%E5%AE%9A%E6%9C%9F%E5%AD%98%E6%AC%BE%E5%A4%A7%E6%AF%94%E6%8B%BC+4%E9%96%93%E6%95%B8%E5%AD%97%E9%8A%80%E8%A1%8C%E9%BD%8A%E5%8A%A0%E6%81%AF%E6%90%B6%E5%AE%A2/',
    title: '定存攻略｜美元定期存款大比拼 4間數字銀行齊加息搶客',
    pub_date: '2026-12-22',
    source_name: '星島日報（加拿大）',
    source_id: 's_singtao_ca',
    source_cat: 'hk_business',
    evidence: '以下13間銀行毋須做任務，1個月或3個月存款期亦提供高逾4厘息：創興銀行雲利率定存1萬至600萬美元1個月4.1厘、3個月4.35厘（加東時間 12/22 22:54 發布，即香港時間 12/23 下午）',
    reason: '美元定存比较·创兴银行云利率定存1个月4.1厘、3个月4.35厘',
    scope: 'article',
  },
  {
    key: 'hk01_60424806',
    url: 'https://www.hk01.com/%E8%B2%A1%E7%B6%93%E5%BF%AB%E8%A8%8A/60424806/%E5%AE%9A%E6%9C%9F%E5%AD%98%E6%AC%BE-%E6%BE%B3%E5%85%83%E5%AE%9A%E5%AD%98%E6%81%AF%E6%9C%80%E9%AB%984-8%E5%8E%98%E9%AB%98%E6%96%BC%E7%BE%8E%E5%85%83-%E5%B0%88%E5%AE%B6-%E6%9C%89%E6%9C%9B%E8%B3%BA%E6%81%AF%E5%8F%88%E8%B3%BA%E5%83%B9',
    title: '定期存款｜澳元定存息最高4.8厘高於美元 專家：有望賺息又賺價',
    pub_date: '2026-12-24',
    source_name: '香港01',
    source_id: 's0171',
    source_cat: 'hk_business',
    evidence: '而創興銀行也最新推出截至年尾的定存優惠，當中澳元3個月定存息達4.7厘，存款額為3800澳元至19萬澳元，需要為開立個人賬戶之「全新客戶」。而一般澳元定存牌價則顯示，2個月至1年期存期，也均有4.5厘，起存額為5萬澳元。',
    reason: '澳元定存比较·创兴银行3个月4.7厘（全新客户）、牌价4.5厘',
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
    provenance: 'catchup_gnews_1228',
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

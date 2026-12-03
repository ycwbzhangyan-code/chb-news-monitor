#!/usr/bin/env node
/**
 * 2026-12-03 缺口补采：人工逐篇核验通过的跨媒体条目入库
 *
 * 这些条目不是 hket 站内搜索通道能覆盖的（香港01 / StashAway），
 * 由 Google News `創興銀行 when:7d` 发现后，逐篇抓正文确认含
 * 「創興銀行 / Chong Hing Bank」字样，才登记入库。
 * 幂等：URL hash / 精确标题 / 链接任一重复即跳过。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('../src/services/store');

const NEWS = path.join(__dirname, '..', 'data', 'news_items.json');
const CHB = /(创兴银行|創興銀行|Chong\s*Hing\s*Bank|Chong\s*Hing|chbank)/i;

const VERIFIED = [
  {
    title: '創興銀行港元定存最高10厘！2026年12月最新利率',
    link: 'https://wealth.hket.com/article/4228217/?mtc=40001&srkw=%E5%89%B5%E8%88%88%E9%8A%80%E8%A1%8C',
    date: '2026-12-03',
    source_name: '香港經濟日報·理財',
    source_id: 's0160',
    evidence: '摘要：創興銀行出糧戶享1個月10厘定存；創興銀行港元定期存款年利率最高10厘，存款期限涵蓋1個月至12個月，存款額5000港元起',
    scope: 'article.print',
  },
  {
    title: '港元定期存款利率比較2026年12月│銀行最高25厘利息優惠/存款門檻',
    link: 'https://www.hk01.com/研數所/60417429/港元定期存款利率比較2026年12月-銀行最高25厘利息優惠-存款門檻',
    date: '2026-12-02',
    source_name: '香港01',
    source_id: 's0171',
    evidence: '創興銀行港元定期存款利率/存款期/最低金額；創興銀行提供1天至24個月定期存款，合資格的港幣定期存款由$5000起',
    scope: 'article',
  },
  {
    title: '美元定期存款利率大比拼【截至 2026 年 11 月 30 日】',
    link: 'https://www.stashaway.hk/r/best-usd-time-deposit-interest-rates-and-offers',
    date: '2026-11-30',
    source_name: 'StashAway Hong Kong',
    source_id: 'stashaway',
    evidence: 'USD 2,000 Chong Hing Bank 0.25% ... USD 10,000 Chong Hing Bank 0.25%',
    scope: 'page_fallback',
  },
  {
    title: '人民幣定期存款利率大比拼【截至 2026 年 11 月 30 日】',
    link: 'https://www.stashaway.hk/r/best-rmb-time-deposit-interest-rates-and-offers',
    date: '2026-11-30',
    source_name: 'StashAway Hong Kong',
    source_id: 'stashaway',
    evidence: 'RMB 10,000 Hang Seng Bank 1.10% ... RMB 5,000 Chong Hing Bank 0.35%',
    scope: 'page_fallback',
  },
];

function hashUrl(u) { return crypto.createHash('sha1').update(u).digest('hex'); }

const news = JSON.parse(fs.readFileSync(NEWS, 'utf-8'));
const existHashes = new Set(news.map(n => n.hash));
const existUrls = new Set(news.map(n => n.link));
const existTitles = new Set(news.map(n => store.normalizeTitle(n.title)));
let added = 0, skipped = 0;
for (const v of VERIFIED) {
  if (!CHB.test(v.evidence)) { console.log('证据不含创兴，拒绝: ' + v.title); continue; }
  const h = hashUrl(v.link);
  if (existHashes.has(h) || existUrls.has(v.link) || existTitles.has(store.normalizeTitle(v.title))) {
    console.log('重复跳过: ' + v.title); skipped++; continue;
  }
  news.push({
    id: news.length + 1,
    hash: h,
    title: v.title,
    link: v.link,
    description: '正文核验：' + v.evidence,
    source_id: v.source_id,
    source_name: v.source_name,
    source_cat: 'hk_business',
    lang: 'CH',
    pub_date: v.date,
    fetch_date: new Date().toISOString(),
    tier: CHB.test(v.title) ? 'B' : 'C',
    tier_reason: '正文含创兴·标题未点名（Google News 发现，逐篇正文核验）',
    body_verified: true,
    body_scope: v.scope,
    body_verified_at: new Date().toISOString(),
    verified_by: 'body',
    discovery: 'google_news_body_verified',
    status: 'active',
    provenance: 'catchup_1203',
    created_at: new Date().toISOString(),
  });
  existHashes.add(h); existUrls.add(v.link); existTitles.add(store.normalizeTitle(v.title));
  added++;
  console.log('★ 入库: [' + v.date + '] ' + v.title);
}
news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
news.forEach((n, i) => n.id = i + 1);
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log('\n入库 ' + added + ' 条 | 重复跳过 ' + skipped + ' 条 | 主库 ' + news.length + ' 条');

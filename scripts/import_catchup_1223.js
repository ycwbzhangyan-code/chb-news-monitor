#!/usr/bin/env node
/**
 * 2026-12-23 补录：hket 站内搜索在 Actions 运行机被 Cloudflare 拦截（12/14 起
 * 连续 10 天 scanned=0），改用本地 IP 跑 --days 12 --pages 4 捞回 11 条；
 * 另经 Google News 交叉发现、逐篇抓原文核验的 8 条（hket 5 新稿 + 1 更新稿 + StashAway 2 页）。
 * 每条均已 extractArticleBody() 取正文并留存命中证据片段。幂等：按文章 ID 判重。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const NOW = new Date().toISOString();

const ITEMS = [
  {
    id: '4245435', url: 'https://wealth.hket.com/article/4245435/',
    title: '港元定存｜6個月排行榜3.5厘起　4厘高息最後召集', pub_date: '2026-12-23',
    source_name: '香港經濟日報·搜尋·創興', source_id: 's0160',
    evidence: '1萬元起存---6個月港元定存：創興銀行 3.4厘 ✓（現有資金），與信銀國際、匯立、大眾同列3.4厘',
    reason: '6個月定存排行榜正文含創興銀行',
  },
  {
    id: '4244413', url: 'https://wealth.hket.com/article/4244413/',
    title: '美元定存高息榜｜3個月新資金4.6厘、長息4.5厘　短存高達20.6厘', pub_date: '2026-12-21',
    source_name: '香港經濟日報·搜尋·創興', source_id: 's0160',
    evidence: '美元定存高息榜：9個月 4.45厘（創興）、6個月 4.45厘（創興），為該期限最高息之一',
    reason: '美元定存高息榜含創興兩個期限最高息',
  },
  {
    id: '4243105', url: 'https://inews.hket.com/article/4243105/',
    title: '【2026稅貸戰】滙豐稅貸息「加時作賽」跟中銀齊於明年初到期　另邊間行回贈最多10萬元', pub_date: '2026-12-20',
    source_name: '香港經濟日報·搜尋·創興', source_id: 's0160',
    evidence: '稅貸現金獎賞：創興、AEON信貸財務2萬元（與恒生、信銀國際同列2萬元檔）',
    reason: '稅貸現金獎賞名單含創興',
  },
  {
    id: '4243338', url: 'https://wealth.hket.com/article/4243338/',
    title: '【港元定存】港元1年定存再爆頂3.78厘　滙豐突擊全周17銀行加息', pub_date: '2026-12-19',
    source_name: '香港經濟日報·搜尋·創興', source_id: 's0160',
    evidence: '一周加息榜：創興 3.6厘（+0.1），與東亞、匯立、工銀亞洲同列3.5–3.6厘檔',
    reason: '全周17銀行加息榜含創興加0.1厘',
  },
  {
    id: '4238665', url: 'https://wealth.hket.com/article/4238665/',
    title: '港元定存｜兩個月速賺$5,500　多款逾3厘短息　對沖加息風險、自製新年禮物', pub_date: '2026-12-17',
    source_name: '香港經濟日報·搜尋·創興', source_id: 's0160',
    evidence: '本文更新於2026年12月17日，新增建行亞洲、大眾銀行、創興銀行、南商等最新利率',
    reason: '12/17原地更新稿新增創興銀行最新利率',
    note: '同一URL已于12/10入库（id 19），本篇为12/17更新版本',
  },
  {
    id: '4240358', url: 'https://wealth.hket.com/article/4240358/',
    title: '【歐元定存】歐元定存息最高13.88厘　花旗料歐央行明年再加多少次息才收手？', pub_date: '2026-12-14',
    source_name: '香港經濟日報·搜尋·創興', source_id: 's0160',
    evidence: '大小港銀普遍休戰，僅創興逆市獨加歐元定期存款息；創興全綫加短中長息，7天/14天/1個月各加0.2厘至1.5/1.6/1.9厘，2個月至1年各加0.1厘齊報2厘',
    reason: '歐元定存專題：創興逆市獨加歐元定存息',
  },
  {
    id: 'stash-usd-1214', url: 'https://www.stashaway.hk/r/best-usd-time-deposit-interest-rates-and-offers',
    title: '美元定期存款利率大比拼【截至 2026 年 12 月 14 日】', pub_date: '2026-12-14',
    source_name: 'StashAway Hong Kong', source_id: 's_stashaway',
    evidence: '页面更新至「截至 2026 年 12 月 14 日」，美元定存利率表中列有創興銀行（USD 1,000 起存档 0.25%）',
    reason: 'Wisers外媒体·StashAway美元定存比较页更新含創興銀行',
  },
  {
    id: 'stash-hkd-1214', url: 'https://www.stashaway.hk/r/best-hkd-time-deposit-interest-rates-and-offers',
    title: '港元定期存款利率比較【截至 2026 年 12 月 14 日】', pub_date: '2026-12-14',
    source_name: 'StashAway Hong Kong', source_id: 's_stashaway',
    evidence: '页面更新至「截至 2026 年 12 月 14 日」，港元定存利率表中列有創興銀行（HKD 5,000 起存档）',
    reason: 'Wisers外媒体·StashAway港元定存比较页更新含創興銀行',
  },
];

const news = JSON.parse(fs.readFileSync(NEWS, 'utf8'));
let added = 0;
for (const it of ITEMS) {
  const dup = news.some(n => {
    if (it.id.startsWith('stash')) {
      const base = it.url.replace(/\/$/, '');
      return String(n.link || '').replace(/\/$/, '') === base && n.pub_date === it.pub_date;
    }
    return String(n.link || '').includes('/article/' + it.id) && n.pub_date === it.pub_date;
  });
  if (dup) { console.log('跳过（同文章同日期已存在）', it.id, it.pub_date); continue; }
  news.push({
    id: news.length + 1,
    hash: crypto.createHash('sha1').update(it.url + '|' + it.pub_date).digest('hex'),
    title: it.title,
    link: it.url,
    description: '原文正文核验：' + it.evidence + (it.note ? '（' + it.note + '）' : ''),
    source_id: it.source_id,
    source_name: it.source_name,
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
    provenance: 'catchup_1223',
    created_at: NOW,
  });
  added++;
  console.log('入库', it.pub_date, it.id, it.title.slice(0, 40));
}
news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
news.forEach((n, i) => { n.id = i + 1; });
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log(`新增 ${added} 条 | 主库 ${news.length} 条`);

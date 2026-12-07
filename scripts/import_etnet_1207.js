#!/usr/bin/env node
/**
 * 12/07 补录：etnet 經濟通 12/04 报道（标题点名「創興全線上調」，正文含
 * 「創興銀行亦全線上調港元存息…3個月最高達3.45厘」），经人工打开原文核验。
 * 该文由 GNews 发现，etnet 站内搜索页为 JS 渲染无法直接反查，
 * 最终通过相邻文章的「相關文章」列表定位真实 ID 419310。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');

const URL = 'https://www.etnet.com.hk/www/tc/wealth/feature_detail.php?source=news&id=419310&tagid=9823';
const TITLE = '港元定存大比拼！富邦連環加息12月高達3.65厘，創興全線上調最高3個月3.45厘（有片）';
const EVIDENCE = '創興銀行亦全線上調港元存息，以最少100萬起存，3個月最高達3.45厘，新客戶需透過分行成功開立網上銀行，並開立投資戶口，以新資金辦理。門檻較低的可以50萬元承造定存，3個月和6個月息率均有3.2厘。';
const NOW = new Date().toISOString();

const news = JSON.parse(fs.readFileSync(NEWS, 'utf8'));
if (news.some(i => (i.link || '') === URL || i.title === TITLE)) {
  console.log('已存在，跳过'); process.exit(0);
}
const hash = crypto.createHash('sha1').update(URL).digest('hex');
const item = {
  id: news.length + 1,
  hash,
  title: TITLE,
  link: URL,
  description: 'etnet原文正文核验：' + EVIDENCE,
  source_id: 's_etnet',
  source_name: 'etnet 經濟通',
  source_cat: 'hk_business',
  lang: 'CH',
  pub_date: '2026-12-04',
  fetch_date: NOW,
  tier: 'C',
  tier_reason: '标题点名创兴·etnet正文核验含创兴银行',
  body_verified: true,
  body_scope: 'article',
  body_verified_at: NOW,
  verified_by: 'body',
  status: 'active',
  provenance: 'manual_verified_1207',
  created_at: NOW,
};
news.push(item);
news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
news.forEach((n, i) => { n.id = i + 1; });
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log('入库新增 1 条 | 主库 ' + news.length + ' 条');

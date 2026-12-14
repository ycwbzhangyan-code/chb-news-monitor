#!/usr/bin/env node
/**
 * 2026-12-14 补录：hket 12/13「港元定存｜12個月高達3.75厘 兩年期3.6厘」。
 * 该文 HTML 正文不含创兴（利率表全部为图片），正文闸门按设计不通过；
 * 但文章为每家银行单独做了卡片图，第 13 张即「創興銀行 12個月 3.3厘 50萬元
 * 網上或手機銀行開立」，经 OCR + 目视复核确认，属图片通道命中，按硬规则入库。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const NOW = new Date().toISOString();

const URL = 'https://wealth.hket.com/article/4239583/';
const TITLE = '港元定存｜12個月高達3.75厘　兩年期3.6厘！美國連環加息　港銀爭長期存款';
const PUB = '2026-12-13';
const EVID = '文章内「創興銀行」专属利率卡片图（第13张）：12個月港元定存 3.3厘，起存50萬元，網上或手機銀行開立';

const news = JSON.parse(fs.readFileSync(NEWS, 'utf8'));
if (news.some(n => String(n.link || '').includes('/article/4239583') || n.title === TITLE)) {
  console.log('已存在，跳过');
  process.exit(0);
}

news.push({
  id: news.length + 1,
  hash: crypto.createHash('sha1').update(URL).digest('hex'),
  title: TITLE,
  link: URL,
  description: 'hket图片OCR核验：' + EVID,
  source_id: 's0160',
  source_name: '香港經濟日報·圖片OCR',
  source_cat: 'hk_business',
  lang: 'CH',
  pub_date: PUB,
  fetch_date: NOW,
  tier: 'C',
  tier_reason: '正文无创兴，图片表格含創興銀行·OCR+目视复核',
  body_verified: true,
  body_scope: 'image',
  body_verified_at: NOW,
  verified_by: 'ocr',
  status: 'active',
  provenance: 'hket_ocr_catchup_1214',
  created_at: NOW,
});

news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
news.forEach((n, i) => { n.id = i + 1; });
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log('入库 1 条 | 主库 ' + news.length + ' 条');

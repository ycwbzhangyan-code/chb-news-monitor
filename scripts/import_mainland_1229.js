#!/usr/bin/env node
/**
 * 2026-12-29 内地新闻补录：Google News 简中检索（创兴银行 近 45 天）+ 逐篇抓原文核验正文含「创兴银行」，
 * 发现 4 条内地媒体报道，此前系统均未入库（内地渠道缺口）：
 *   1. 12/21 21财经《从排队等床位到从容享晚年，大湾区接住港澳长者养老期待》—— 越秀集团旗下创兴银行、香港人寿两大香港金融平台
 *   2. 12/19 凤凰网房产广州《构建多层次养老服务体系，越秀康养打造高品质养老新标杆》—— 同上（同一稿件广州落地版）
 *   3. 11/30 凤凰网《越秀集团与广东省中医院签订战略合作协议 共建医康养融合服务生态》—— 创兴银行董事会主席李锋出席
 *   4. 12/23 每日印尼《印尼药监局赴广州洽谈设驻华代表机构》—— 与广州交易集团及创兴银行相关负责人会面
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
    key: '21jingji_20261221',
    url: 'https://m.21jingji.com/article/20261221/herald/e5284e1f8455f96ca13c74a936f5a312.html',
    title: '从排队等床位到从容享晚年，大湾区接住港澳长者养老期待',
    pub_date: '2026-12-21',
    source_name: '21财经',
    source_id: 's_21jingji',
    source_cat: 'cn_mainland',
    evidence: '同时，依托越秀集团旗下创兴银行、香港人寿两大香港金融平台，项目进一步打通跨境支付和保险权益兑换通道，让跨城养老在日常就医、出行和结算等环节更加顺畅。（21财经 2026-12-21 13:56）',
    reason: '大湾区跨境养老·越秀集团旗下创兴银行、香港人寿打通跨境支付与保险权益兑换',
    scope: 'article',
  },
  {
    key: 'ifeng_gz_20261219',
    url: 'https://gz.house.ifeng.com/news/2026_12_19-57560546_0.shtml',
    title: '构建多层次养老服务体系，越秀康养打造高品质养老新标杆',
    pub_date: '2026-12-19',
    source_name: '凤凰网房产广州',
    source_id: 's_ifeng_gz',
    source_cat: 'cn_mainland',
    evidence: '同时，依托越秀集团旗下创兴银行、香港人寿两大香港金融平台，项目进一步打通跨境支付和保险权益兑换通道。（凤凰网房产广州 2026-12-19 14:36）',
    reason: '越秀康养·依托创兴银行、香港人寿跨境金融平台',
    scope: 'article',
  },
  {
    key: 'ifeng_20261130',
    url: 'https://hainan.ifeng.com/c/8yT7dGFbSwA',
    title: '越秀集团与广东省中医院签订战略合作协议 共建医康养融合服务生态',
    pub_date: '2026-11-30',
    source_name: '凤凰网',
    source_id: 's_ifeng',
    source_cat: 'cn_mainland',
    evidence: '越秀集团党委书记、董事长陈强，越秀资本党委书记、董事长、创兴银行董事会主席、香港人寿董事局主席李锋，广州中医药大学副校长、广东省中医院院长张忠德等出席仪式并见证签约。（凤凰网 2026-11-30 12:39）',
    reason: '越秀集团战略合作签约·创兴银行董事会主席李锋出席',
    scope: 'article',
  },
  {
    key: 'indonesia_daily_20261223',
    url: 'https://www.indonesia-daily.com/page_53764.html',
    title: '印尼药监局赴广州洽谈设驻华代表机构',
    pub_date: '2026-12-23',
    source_name: '每日印尼',
    source_id: 'ext_38e4c8e4',
    source_cat: 'cn_mainland',
    evidence: '访问期间，他还与广州交易集团及创兴银行相关负责人会面。（每日印尼 2026-12-23 14:24）',
    reason: '印尼药监局访穗·与创兴银行相关负责人会面',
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
    provenance: 'catchup_mainland_1229',
    created_at: NOW,
  });
  existUrls.add(u); existTitles.add(norm(it.title));
  added++;
  console.log('入库', it.pub_date, it.key, it.title.slice(0, 36));
}
news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
news.forEach((n, i) => { n.id = i + 1; });
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log(`新增 ${added} 条 | 主库 ${news.length} 条 | active ${news.filter(n => n.status === 'active').length}`);

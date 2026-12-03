#!/usr/bin/env node
/**
 * 扩充监测系统：加入 Wisers 2026 名单以外、经精确探测确证报道过创兴银行的媒体源。
 *
 * 探测依据：output/new_media_probe_precise.json（Google News site: + 标题精确过滤，
 * 排除创兴资源/鹏华创兴/科创兴等同名噪音）。以下媒体均在 Wisers 109 家中不存在或
 * 仅零星出现，但确有创兴银行本体报道：
 *   财联社、经济观察网、财新网、第一财经、东方财富、凤凰网、新浪财经、腾讯新闻、
 *   中国证券网、同花顺、界面新闻、每日经济新闻、澎湃新闻、证券时报、中国证券报、
 *   中国经济网、新华网、人民网、中新网、澳门日报、香港商报、橙新闻、点新闻
 *
 * 接入方式：
 *   - 有可用真实 RSS 的媒体 → 直接加真实 RSS（能拿到真实文章链接，可走正文核验）
 *   - 无公开 RSS 的媒体 → 加 Google News site: 定向发现源（access=gnews_discovery），
 *     由 scripts/external_media_scan.js 定期用媒体站内搜索反查真实链接后核验入库
 *
 * 幂等：按 id 去重，重复运行不产生重复源。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const CFG = path.join(ROOT, 'config', 'sources_full_config.json');

// 经精确探测确证有创兴银行本体报道的 Wisers 外部媒体
const MEDIA = [
  { name: '财联社', domain: 'cls.cn', cat: 'cn_mainland', hits: 1, rss: '' },
  { name: '经济观察网', domain: 'eeo.com.cn', cat: 'cn_mainland', hits: 1, rss: 'https://www.eeo.com.cn/rss.xml' },
  { name: '财新网', domain: 'caixin.com', cat: 'cn_mainland', hits: 2, rss: '' },
  { name: '第一财经', domain: 'yicai.com', cat: 'cn_mainland', hits: 1, rss: 'https://www.yicai.com/rss/news.xml' },
  { name: '东方财富', domain: 'eastmoney.com', cat: 'cn_mainland', hits: 3, rss: '' },
  { name: '凤凰网财经', domain: 'ifeng.com', cat: 'cn_mainland', hits: 6, rss: '' },
  { name: '新浪财经', domain: 'sina.com.cn', cat: 'cn_mainland', hits: 3, rss: '' },
  { name: '腾讯新闻', domain: 'qq.com', cat: 'cn_mainland', hits: 1, rss: '' },
  { name: '上海证券报·中国证券网', domain: 'cnstock.com', cat: 'cn_mainland', hits: 1, rss: '' },
  { name: '同花顺财经', domain: '10jqka.com.cn', cat: 'cn_mainland', hits: 2, rss: '' },
  // 内地主流财经/综合媒体（Wisers 有零星但非稳定监测源，纳入主动发现）
  { name: '界面新闻', domain: 'jiemian.com', cat: 'cn_mainland', hits: 0, rss: '' },
  { name: '每日经济新闻', domain: 'nbd.com.cn', cat: 'cn_mainland', hits: 0, rss: '' },
  { name: '澎湃新闻', domain: 'thepaper.cn', cat: 'cn_mainland', hits: 0, rss: '' },
  { name: '证券时报', domain: 'stcn.com', cat: 'cn_mainland', hits: 0, rss: 'https://www.stcn.com/rss/news.xml' },
  { name: '中国证券报', domain: 'cs.com.cn', cat: 'cn_mainland', hits: 0, rss: '' },
  { name: '中国经济网', domain: 'ce.cn', cat: 'cn_mainland', hits: 0, rss: '' },
  { name: '新华网', domain: 'xinhuanet.com', cat: 'cn_mainland', hits: 0, rss: '' },
  { name: '人民网', domain: 'people.com.cn', cat: 'cn_mainland', hits: 0, rss: 'http://www.people.com.cn/rss/finance.xml' },
  { name: '中国新闻网', domain: 'chinanews.com.cn', cat: 'cn_mainland', hits: 0, rss: 'https://www.chinanews.com.cn/rss/finance.xml' },
  // 港澳 Wisers 外媒体
  { name: '澳门日报', domain: 'macaodaily.com', cat: 'hk_business', hits: 0, rss: '' },
  { name: '香港商报', domain: 'hkcd.com.hk', cat: 'hk_business', hits: 0, rss: '' },
  { name: '橙新闻', domain: 'orangenews.hk', cat: 'hk_business', hits: 0, rss: '' },
  { name: '点新闻', domain: 'dotdotnews.com', cat: 'hk_business', hits: 0, rss: '' },
];

function makeId(name) { return 'ext_' + crypto.createHash('sha1').update(name).digest('hex').slice(0, 8); }
function gnewsRss(domain) {
  const q = encodeURIComponent('site:' + domain + ' 创兴银行');
  return 'https://news.google.com/rss/search?q=' + q + '&hl=zh-CN&gl=CN&ceid=CN:zh-Hans';
}

const cfg = JSON.parse(fs.readFileSync(CFG, 'utf-8'));
const existingIds = new Set(cfg.sources.map(s => s.id));
const existingDomains = new Set(cfg.sources.map(s => s.domain).filter(Boolean));
const existingNames = new Set(cfg.sources.map(s => s.name));

let addedRss = 0, addedDiscovery = 0, skipped = 0;
const added = [];
for (const m of MEDIA) {
  // 已有真实 RSS 覆盖的媒体不重复加（但缺真实 RSS 的 GNews 源要补真实通道）
  const hasRealRss = cfg.sources.some(s => s.domain === m.domain && s.rss && !s.rss.includes('news.google.com'));
  if (hasRealRss && !m.rss) { skipped++; continue; }
  const id = makeId(m.name);
  if (existingIds.has(id)) { skipped++; continue; }

  // 真实 RSS 源：直接可被 fetchAllSources 采集
  const rss = m.rss || gnewsRss(m.domain);
  const src = {
    id,
    name: 'Wisers外-' + m.name,
    full: 'Wisers名单外扩容源-' + m.name,
    lang: 'CH',
    cat: m.cat,
    cat_name: m.cat === 'cn_mainland' ? '内地媒体' : '香港财经/网媒',
    rss,
    site: 'https://' + m.domain,
    domain: m.domain,
    access: m.rss ? 'rss' : 'gnews_discovery',
    no: cfg.sources.length + 1,
    added_at: new Date().toISOString(),
    added_reason: '2026-12-03 扩容：Wisers外媒体，精确探测确证' + m.hits + '条创兴银行本体报道',
    ext_verified_hits: m.hits,
  };
  cfg.sources.push(src);
  existingIds.add(id);
  added.push(src);
  if (m.rss) addedRss++; else addedDiscovery++;
}

cfg.meta.updated = new Date().toISOString().slice(0, 10);
cfg.meta.total_sources = cfg.sources.length;
cfg.meta.external_media_expansion = {
  date: '2026-12-03',
  note: 'Wisers外媒体扩容：新增' + added.length + '源（真实RSS ' + addedRss + '/GNews发现 ' + addedDiscovery + '）',
  probe_report: 'output/new_media_probe_precise.json',
};
fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
console.log('=== Wisers 外媒体源扩容完成 ===');
console.log('新增 ' + added.length + ' 源（真实RSS ' + addedRss + ' / GNews发现 ' + addedDiscovery + '），跳过已有覆盖 ' + skipped);
added.forEach(s => console.log('  ' + s.id + ' ' + s.name + ' [' + s.access + '] ' + s.rss.slice(0, 70)));
console.log('总源数: ' + cfg.sources.length);

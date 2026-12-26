#!/usr/bin/env node
/**
 * 2026-12-26 扩容：对照 Kimi 12 月清单的漏检渠道，补充此前未纳入的监测源。
 *   - 比较/优惠平台：MoneyHK101（真实 RSS）、SpendWiseHK、StashAway、10Life（已有）、MoneyHero（已有）
 *   - 按揭/数据：中原地產·中原按揭
 *   - 财经媒体：香港財經時報 HKBT、The Edge Malaysia、中誠信亞太
 *   - 公告/采购（无公开 RSS，登记为 crawl_only，由补录/人工核验通道覆盖）：
 *     城軌採購網、廣州公共資源交易中心、巨潮資訊網
 * 幂等：按 id / domain 去重。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const CFG = path.join(ROOT, 'config', 'sources_full_config.json');
const cfg = JSON.parse(fs.readFileSync(CFG, 'utf-8'));

const CAT = {
  hk_business: '香港财经/网媒',
  cn_mainland: '内地媒体',
  government: '政府/机构',
};

const MEDIA = [
  { name: 'MoneyHK101', domain: 'moneyhk101.com', cat: 'hk_business', rss: 'https://moneyhk101.com/feed/', access: 'rss', note: '美元/港元定存比较页，12/21 美元定存比较漏检' },
  { name: 'SpendWiseHK', domain: 'spendwisehk.com', cat: 'hk_business', rss: '', note: '信用卡/优惠比较，12/24 转载创兴新客定期优惠漏检' },
  { name: 'StashAway Hong Kong', domain: 'stashaway.hk', cat: 'hk_business', rss: '', note: '定存利率比较页（12/14 两条曾人工补录）' },
  { name: '中原地產·中原按揭', domain: 'centanet.com', cat: 'hk_business', rss: '', note: '11月转按登记数据原始来源（12/23 漏检）' },
  { name: '香港財經時報 HKBT', domain: 'businesstimes.com.hk', cat: 'hk_business', rss: '', note: '12/25 转按跟进报道来源' },
  { name: 'The Edge Malaysia', domain: 'theedgemalaysia.com', cat: 'cn_mainland', rss: '', note: '12/14 肯纳格与越秀合作报道（背景提及创兴）' },
  { name: '中誠信亞太', domain: 'ccxap.com', cat: 'cn_mainland', rss: '', note: '南向通双周报（回顾创兴人民币债券）' },
  { name: '城軌採購網', domain: 'mtrmart.com', cat: 'cn_mainland', rss: '', access: 'crawl_only', note: '广州地铁流贷比选公示（12/21、12/23、12/25 漏检）' },
  { name: '廣州公共資源交易中心', domain: 'ygcg.gzggzy.cn', cat: 'cn_mainland', rss: '', access: 'crawl_only', note: '广州地铁流贷中选公告（12/23、12/25 漏检）' },
  { name: '巨潮資訊網', domain: 'cninfo.com.cn', cat: 'cn_mainland', rss: '', access: 'crawl_only', note: 'A股上市公司公告（爱施德向创兴申请授信 12/22 漏检）' },
];

function gnewsRss(domain, hk) {
  const q = encodeURIComponent('site:' + domain + ' 创兴银行 OR 創興銀行');
  return hk
    ? 'https://news.google.com/rss/search?q=' + q + '&hl=zh-HK&gl=HK&ceid=HK:zh-Hant'
    : 'https://news.google.com/rss/search?q=' + q + '&hl=zh-CN&gl=CN&ceid=CN:zh-Hans';
}
function makeId(name) { return 'ext_' + crypto.createHash('sha1').update(name).digest('hex').slice(0, 8); }

const existingIds = new Set(cfg.sources.map(s => s.id));
const existingDomains = new Set(cfg.sources.map(s => s.domain).filter(Boolean));
let added = 0, skipped = 0;
let no = Math.max(0, ...cfg.sources.map(s => s.no || 0));

for (const m of MEDIA) {
  const id = makeId(m.name);
  if (existingIds.has(id) || existingDomains.has(m.domain)) { skipped++; continue; }
  const access = m.access || (m.rss ? 'rss' : 'gnews_discovery');
  const isHk = m.cat === 'hk_business';
  no++;
  cfg.sources.push({
    id,
    name: 'Wisers外-' + m.name,
    full: 'Wisers名单外扩容源-' + m.name,
    lang: 'CH',
    cat: m.cat,
    cat_name: CAT[m.cat] || m.cat,
    rss: m.rss || (access === 'gnews_discovery' ? gnewsRss(m.domain, isHk) : ''),
    site: 'https://' + m.domain,
    domain: m.domain,
    access,
    no,
    added_at: new Date().toISOString(),
    added_reason: '2026-12-26 对照 Kimi 清单扩容：' + m.note,
    ext_verified_hits: 0,
  });
  existingIds.add(id); existingDomains.add(m.domain); added++;
}
cfg.meta = cfg.meta || {};
cfg.meta.total_sources = cfg.sources.length;
cfg.meta.updated = '2026-12-26';
fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
console.log(`新增源 ${added} 个 | 跳过 ${skipped} 个 | 总源数 ${cfg.sources.length}`);

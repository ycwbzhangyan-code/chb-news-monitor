#!/usr/bin/env node
/**
 * 2026-12-29 内地扩容：新增内地媒体/机构源。
 *   - 央媒/全国财经：央广网、国际在线、环球网、光明网、观察者网、中国经营报、华夏时报、时代周报、
 *     北京商报、国际金融报、中国基金报、蓝鲸财经、钛媒体、36氪、虎嗅、亿欧、零壹财经、移动支付网、
 *     中国银行保险报、金融时报、中国经济周刊、财经杂志、中国企业家、和讯网、雪球、南方周末、新京报
 *   - 地方媒体（大湾区为主）：羊城晚报、信息时报、新快报、南方网、深圳新闻网、北京日报、文汇报（上海）
 *   - 海外华文：每日印尼
 *   - 机构（crawl_only）：国家金融监督管理总局、中国人民银行、国家外汇管理局、中国银行业协会、
 *     广东省国资委、广州市国资委、越秀集团
 * 真实 RSS 可用者用 rss（虎嗅、钛媒体），其余用 Google News site: feed（gnews_discovery）。
 * 幂等：按 id / domain 去重（同域名不同 id 的除外）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const CFG = path.join(ROOT, 'config', 'sources_full_config.json');
const cfg = JSON.parse(fs.readFileSync(CFG, 'utf-8'));

const MEDIA = [
  // name, domain, cat, realRss(optional), note
  ['央广网', 'cnr.cn', 'cn_mainland', '', '央媒·财经/产经'],
  ['国际在线', 'cri.cn', 'cn_mainland', '', '央媒·国际传播'],
  ['环球网', 'huanqiu.com', 'cn_mainland', '', '央媒·财经'],
  ['光明网', 'gmw.cn', 'cn_mainland', '', '央媒·经济'],
  ['观察者网', 'guancha.cn', 'cn_mainland', '', '财经时评'],
  ['中国经营报', 'cb.com.cn', 'cn_mainland', '', '全国财经报纸'],
  ['华夏时报', 'chinatimes.net', 'cn_mainland', '', '全国财经报纸'],
  ['时代周报', 'time-weekly.com', 'cn_mainland', '', '财经周报'],
  ['北京商报', 'bbtnews.com.cn', 'cn_mainland', '', '地方财经日报'],
  ['国际金融报', 'gif.com.cn', 'cn_mainland', '', '人民日报旗下财经报'],
  ['中国基金报', 'chnfund.com', 'cn_mainland', '', '基金/理财'],
  ['蓝鲸财经', 'lanjinger.com', 'cn_mainland', '', '金融财经新媒体'],
  ['钛媒体', 'tmtpost.com', 'cn_mainland', 'https://www.tmtpost.com/rss', '科技财经·真实RSS'],
  ['36氪', '36kr.com', 'cn_mainland', '', '科技财经'],
  ['虎嗅', 'huxiu.com', 'cn_mainland', 'https://www.huxiu.com/rss/0.xml', '商业财经·真实RSS'],
  ['亿欧', 'iyiou.com', 'cn_mainland', '', '产业财经'],
  ['零壹财经', '01caijing.com', 'cn_mainland', '', '金融科技'],
  ['移动支付网', 'mpaypass.com', 'cn_mainland', '', '支付/银行卡'],
  ['中国银行保险报', 'cbimc.cn', 'cn_mainland', '', '银行业监管口径媒体'],
  ['金融时报', 'financialnews.com.cn', 'cn_mainland', '', '央行主管金融时报'],
  ['中国经济周刊', 'ceweekly.cn', 'cn_mainland', '', '人民日报旗下周刊'],
  ['财经杂志', 'mycaijing.com', 'cn_mainland', '', '深度财经'],
  ['中国企业家', 'iceo.com.cn', 'cn_mainland', '', '商业财经'],
  ['和讯网', 'hexun.com', 'cn_mainland', '', '财经门户'],
  ['雪球', 'xueqiu.com', 'cn_mainland', '', '投资社区'],
  ['南方周末', 'infzm.com', 'cn_mainland', '', '深度财经'],
  ['新京报', 'bjnews.com.cn', 'cn_mainland', '', '北京都市报·财经'],
  ['羊城晚报', 'ycwb.com', 'cn_mainland', '', '广东省级晚报'],
  ['信息时报', 'xxsb.com', 'cn_mainland', '', '广州都市报'],
  ['新快报', 'xkb.com.cn', 'cn_mainland', '', '广州都市报'],
  ['南方网', 'southcn.com', 'cn_mainland', '', '广东省官方新闻网站'],
  ['深圳新闻网', 'sznews.com', 'cn_mainland', '', '深圳官方新闻网站'],
  ['北京日报', 'bjd.com.cn', 'cn_mainland', '', '北京市委机关报'],
  ['文汇报（上海）', 'whb.cn', 'cn_mainland', '', '上海文汇报'],
  ['每日印尼', 'indonesia-daily.com', 'cn_mainland', '', '印尼华文媒体（12/23 创兴银行会面报道）'],
];

const INST = [
  ['国家金融监督管理总局', 'nfra.gov.cn', 'government', '银行监管·行政处罚公示'],
  ['中国人民银行', 'pbc.gov.cn', 'government', '央行·政策与处罚'],
  ['国家外汇管理局', 'safe.gov.cn', 'government', '外汇管理'],
  ['中国银行业协会', 'china-cba.net', 'government', '行业协会'],
  ['广东省国资委', 'gdgzw.gov.cn', 'government', '省属国资（越秀集团出资人）'],
  ['广州市国资委', 'gzgz.gov.cn', 'government', '市属国资'],
  ['越秀集团', 'yuexiu.com', 'cn_mainland', '控股股东'],
];

function gnewsRss(domain) {
  const q = encodeURIComponent('site:' + domain + ' 创兴银行 OR 創興銀行');
  return 'https://news.google.com/rss/search?q=' + q + '&hl=zh-CN&gl=CN&ceid=CN:zh-Hans';
}
function makeId(name) { return 'ext_' + crypto.createHash('sha1').update('ml:' + name).digest('hex').slice(0, 8); }

const existingIds = new Set(cfg.sources.map(s => s.id));
const existingDomains = new Set(cfg.sources.map(s => (s.domain || '').toLowerCase()).filter(Boolean));
let added = 0, skipped = 0;
let no = Math.max(0, ...cfg.sources.map(s => s.no || 0));
const NOW = new Date().toISOString();

for (const [name, domain, cat, realRss, note] of MEDIA) {
  const id = makeId(name);
  if (existingIds.has(id)) { skipped++; continue; }
  no++;
  cfg.sources.push({
    id,
    name: '内地扩展-' + name,
    full: '内地网站扩容-' + name,
    lang: 'CH',
    cat,
    cat_name: '内地媒体',
    rss: realRss || gnewsRss(domain),
    site: 'https://' + domain,
    domain,
    access: realRss ? 'rss' : 'gnews_discovery',
    no,
    added_at: NOW,
    added_reason: '2026-12-29 内地网站/新闻扩容：' + note,
    ext_verified_hits: 0,
  });
  existingIds.add(id);
  added++;
  console.log('+', id, name, '|', domain, '|', realRss ? 'rss' : 'gnews');
}

for (const [name, domain, cat, note] of INST) {
  const id = makeId(name);
  if (existingIds.has(id) || existingDomains.has(domain)) { skipped++; continue; }
  no++;
  cfg.sources.push({
    id,
    name: '内地机构-' + name,
    full: '内地机构源-' + name,
    lang: 'CH',
    cat,
    cat_name: cat === 'government' ? '政府/机构' : '内地媒体',
    rss: '',
    site: 'https://' + domain,
    domain,
    access: 'crawl_only',
    no,
    added_at: NOW,
    added_reason: '2026-12-29 内地机构扩容：' + note,
    ext_verified_hits: 0,
  });
  existingIds.add(id);
  added++;
  console.log('+', id, name, '|', domain, '| crawl_only');
}

cfg.meta = cfg.meta || {};
cfg.meta.total_sources = cfg.sources.length;
cfg.meta.updated = NOW.slice(0, 10);
cfg.meta.mainland_expansion = {
  date: '2026-12-29',
  note: `内地网站/新闻扩容：新增 ${added} 源（媒体 ${MEDIA.length} 个：真实 RSS 2 + GNews site ${MEDIA.length - 2}；机构 ${INST.length} 个 crawl_only）`,
};
fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
console.log(`新增 ${added} 源 | 跳过 ${skipped} | 总源数 ${cfg.sources.length}`);

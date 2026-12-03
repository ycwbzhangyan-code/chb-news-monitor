#!/usr/bin/env node
/**
 * 精确探测：只认「创兴银行 / 創興銀行 / Chong Hing / 廖创兴企业」本体，
 * 排除创兴资源(*ST创兴)、鹏华创兴基金、「科创兴产业」等同名噪音。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const TARGETS = [
  { name: '财联社', domain: 'cls.cn' },
  { name: '界面新闻', domain: 'jiemian.com' },
  { name: '澎湃新闻', domain: 'thepaper.cn' },
  { name: '每日经济新闻', domain: 'nbd.com.cn' },
  { name: '经济观察报', domain: 'eeo.com.cn' },
  { name: '证券时报', domain: 'stcn.com' },
  { name: '中国证券报', domain: 'cs.com.cn' },
  { name: '财新网', domain: 'caixin.com' },
  { name: '第一财经', domain: 'yicai.com' },
  { name: '东方财富', domain: 'eastmoney.com' },
  { name: '同花顺财经', domain: '10jqka.com.cn' },
  { name: '上海证券报·中国证券网', domain: 'cnstock.com' },
  { name: '中国经济网', domain: 'ce.cn' },
  { name: '新华网', domain: 'xinhuanet.com' },
  { name: '人民网', domain: 'people.com.cn' },
  { name: '中国新闻网', domain: 'chinanews.com.cn' },
  { name: '凤凰网财经', domain: 'ifeng.com' },
  { name: '网易财经', domain: '163.com' },
  { name: '新浪财经', domain: 'sina.com.cn' },
  { name: '腾讯财经', domain: 'qq.com' },
  { name: '深圳新闻网', domain: 'sznews.com' },
  { name: '读特新闻', domain: 'dutenews.com' },
  { name: '广州日报', domain: 'dayoo.com' },
  { name: '南方都市报', domain: 'oeeee.com' },
  { name: '澳门日报', domain: 'macaodaily.com' },
  { name: '香港商报', domain: 'hkcd.com.hk' },
  { name: '橙新闻', domain: 'orangenews.hk' },
  { name: '点新闻', domain: 'dotdotnews.com' },
  { name: 'AM730', domain: 'am730.com.hk' },
  { name: '巴士的报', domain: 'bastillepost.com' },
];

// 真·创兴银行本体（含繁简、英文、廖创兴企业、越秀收购创兴）
const CHB = /(创兴银行|創興銀行|Chong\s*Hing|廖创兴|廖創興|越秀[^\s]{0,12}创兴|創興[^\s]{0,6}銀行)/i;
// 同名噪音
const NOISE = /(创兴资源|創興資源|ST创兴|ST創興|鹏华创兴|鵬華創興|科创兴|科創興|创兴增利|創興增利|创兴一周|創興一週)/i;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function fetchRss(url) {
  try { return execFileSync('curl', ['-sL', '--compressed', '-m', '25', '-A', 'Mozilla/5.0', url], { maxBuffer: 12 * 1024 * 1024 }).toString('utf8'); }
  catch (e) { return null; }
}
function parseItems(xml) {
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const t = /<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/.exec(b);
    const d = /<pubDate>([^<]+)<\/pubDate>/.exec(b);
    const l = /<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/.exec(b);
    if (!t) continue;
    out.push({ title: t[1].trim(), date: d ? new Date(d[1]).toISOString().slice(0, 10) : '', link: l ? l[1].trim() : '' });
  }
  return out;
}

async function main() {
  const out = [];
  for (const t of TARGETS) {
    const hits = new Map();
    for (const kw of ['创兴银行', '創興銀行', 'Chong Hing']) {
      const q = encodeURIComponent(kw + ' site:' + t.domain);
      const url = 'https://news.google.com/rss/search?q=' + q + '&hl=zh-CN&gl=CN&ceid=CN:zh-Hans';
      const xml = fetchRss(url);
      if (!xml) continue;
      for (const it of parseItems(xml)) {
        if (!CHB.test(it.title) || NOISE.test(it.title)) continue;
        hits.set(it.title, it);
      }
      await sleep(250);
    }
    const items = [...hits.values()].sort((a, b) => b.date.localeCompare(a.date));
    out.push({ ...t, count: items.length, items });
    console.log((items.length ? '★ ' : '  ') + t.name.padEnd(18) + t.domain.padEnd(20) + ' 真命中 ' + String(items.length).padStart(2));
    items.slice(0, 3).forEach(it => console.log('      ' + it.date + ' ' + it.title.slice(0, 68)));
  }
  const file = path.join(__dirname, '..', 'output/new_media_probe_precise.json');
  fs.writeFileSync(file, JSON.stringify({ run: new Date().toISOString(), targets: out }, null, 2));
  console.log('\n=== 精确命中 >0 的媒体 ===');
  out.filter(x => x.count > 0).forEach(x => console.log('  ' + x.name + '(' + x.domain + ') ' + x.count + ' 条'));
  console.log('结果: ' + file);
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });

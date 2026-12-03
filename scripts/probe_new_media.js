#!/usr/bin/env node
/**
 * 探测 Wisers 以外的媒体（尤其内地）是否真正报道过创兴银行。
 * 用 Google News RSS 的 site: 限定查询，直接拿到真实媒体名 + 标题 + 日期，
 * 只把「真有命中」的媒体接入配置，避免塞一堆无产出的源。
 *
 * 用法：node scripts/probe_new_media.js [--out output/new_media_probe.json]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// Wisers 2026 已覆盖的媒体（归一化关键词）；命中这些不算新增
const WISERS_HINT = /香港經濟日報|经济日报|信報|信报|U ?Lifestyle|港生活|明報|明报|星島|星岛|匯港|汇港|香港01|HK01|eZone|e-zone|搜狐|經濟通|经济通|東網|东网|新假期|香港商報|澳門日報|am730|文匯|文汇|大公|頭條日報|头条日报|華富|市民日報|今日頭條|今日头条|證券日報|证券日报|金融界|中財網|中财网|大河財|南方|中國網|中国网|深圳特區報|深圳特区報|深圳商報|上海證券報|读特|深圳新聞網|東方財經|新財網|21世紀|21世纪|同花順|同花顺|國際金融報|紅商網|大智慧|智通財經|智通财经|美通社|證券之星|证券之星|格隆匯|格隆汇|百度APP|快資訊|凤凰网深圳|CT GoodJobs|久期|巴士的報|看点时报|觀點網|观点网|中國金融商報|中国金融商报|BusinessFocus|NOW|onetv|雅虎/i;

// 目标媒体：Wisers 名单之外、或 Wisers 仅零星覆盖但值得主动监测的内地/大湾区财经媒体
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
  { name: '广州日报', domain: 'dayoo.com' },
  { name: '南方都市报', domain: 'oeeee.com' },
  { name: '澳门日报', domain: 'macaodaily.com' },
  { name: '香港商报', domain: 'hkcd.com.hk' },
  { name: '橙新闻', domain: 'orangenews.hk' },
  { name: '点新闻', domain: 'dotdotnews.com' },
  { name: '香港经济日报·内地版', domain: 'hket.com' },
];

const KW = ['创兴银行', '創興銀行'];
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function fetchRss(url) {
  try {
    return execFileSync('curl', ['-sL', '--compressed', '-m', '25', '-A', 'Mozilla/5.0', url],
      { maxBuffer: 12 * 1024 * 1024 }).toString('utf8');
  } catch (e) { return null; }
}
function parseItems(xml) {
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const t = /<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/.exec(b);
    const d = /<pubDate>([^<]+)<\/pubDate>/.exec(b);
    const l = /<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/.exec(b);
    if (!t) continue;
    out.push({
      title: t[1].trim(),
      date: d ? new Date(d[1]).toISOString().slice(0, 10) : '',
      link: l ? l[1].trim() : '',
    });
  }
  return out;
}

async function main() {
  const out = [];
  for (const t of TARGETS) {
    const hits = new Map();
    for (const kw of KW) {
      const q = encodeURIComponent(kw + ' site:' + t.domain);
      const url = 'https://news.google.com/rss/search?q=' + q + '&hl=zh-CN&gl=CN&ceid=CN:zh-Hans';
      const xml = fetchRss(url);
      if (!xml) continue;
      for (const it of parseItems(xml)) {
        // 标题必须带创兴/創興字样（Google News site: 可能返回弱相关）
        if (!/(创兴|創興)/.test(it.title)) continue;
        hits.set(it.title, it);
      }
      await sleep(350);
    }
    const items = [...hits.values()].sort((a, b) => b.date.localeCompare(a.date));
    const rec = { ...t, count: items.length, items: items.slice(0, 8), inWisers: WISERS_HINT.test(t.name) };
    out.push(rec);
    console.log((items.length ? '★ ' : '  ') + t.name.padEnd(16) + ' ' + t.domain.padEnd(20) + ' 命中 ' + items.length + (items.length ? '  最新 ' + items[0].date + ' ' + items[0].title.slice(0, 42) : ''));
  }
  const file = path.join(__dirname, '..', process.argv[process.argv.indexOf('--out') + 1] || 'output/new_media_probe.json');
  fs.writeFileSync(file, JSON.stringify({ run: new Date().toISOString(), targets: out }, null, 2));
  const real = out.filter(x => x.count > 0 && !x.inWisers);
  console.log('\n=== Wisers 以外且真有命中的媒体: ' + real.length + ' ===');
  real.forEach(x => console.log('  ' + x.name + '(' + x.domain + ') ' + x.count + ' 条'));
  console.log('\n结果: ' + file);
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });

#!/usr/bin/env node
/**
 * 修复 2026-12-03 补采条目的正文证据：
 * 部分报道用的是繁体简称「創興」（如「*創興昨微升3個月0.05厘至3.3厘」），
 * 首次入库时 evidence 取了正文前 200 字，没把命中的简称写进描述，审计时看不到依据。
 * 本脚本只对 provenance=hket_search/catchup_1203 且 body_verified 的条目重抓原文，
 * 在 article 容器内取命中词前后片段回填 description；抓不到则保持原样并记录。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const NEWS = path.join(__dirname, '..', 'data', 'news_items.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const HIT = /(创兴银行|創興銀行|Chong\s*Hing\s*Bank|Chong\s*Hing|chbank|創興|创兴)/i;

function curl(url) {
  // hket 对请求头敏感：缺 Accept-Language / Referer 时会返回 5KB 的 Cloudflare 壳页。
  // 短重试 3 次，避免偶发拦截造成「证据缺失」。
  for (let k = 0; k < 3; k++) {
    try {
      const t = execFileSync('curl', ['-sL', '--compressed', '-m', '25', '-A', UA,
        '-H', 'Accept-Language: zh-HK,zh-TW;q=0.9,zh;q=0.8',
        '-H', 'Referer: https://service.hket.com/', url], { maxBuffer: 16 * 1024 * 1024 }).toString('utf8');
      if (t.length > 50000) return t;
    } catch (e) {}
  }
  return null;
}
function articleZone(html) {
  const m = /<article[^>]*\bclass=["'][^"']*\bprint\b[^"']*["'][^>]*>([\s\S]*?)<\/article>/i.exec(html)
    || /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html);
  const zone = m && m[1] ? m[1] : html;
  return zone.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;|\s+/g, ' ').replace(/&amp;/g, '&').trim();
}

const news = JSON.parse(fs.readFileSync(NEWS, 'utf-8'));
const targets = news.filter(n => ['hket_search', 'catchup_1203'].includes(n.provenance)
  && n.body_verified && !HIT.test(n.description || ''));
console.log('待修复证据 ' + targets.length + ' 条');
let fixed = 0, failed = 0;
for (const n of targets) {
  const html = curl(n.link);
  if (!html) { failed++; continue; }
  const text = articleZone(html);
  const m = HIT.exec(text);
  if (!m) { failed++; continue; }
  const evidence = text.slice(Math.max(0, m.index - 60), m.index + 120);
  n.description = '正文核验：' + evidence;
  fixed++;
  console.log('  ✓ ' + n.title.slice(0, 45) + ' → ' + evidence.slice(0, 85));
}
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log('\n修复 ' + fixed + ' 条 | 未能重抓 ' + failed + ' 条');

// 只读探针：验证「用标题反查原文链接」各渠道的可用性
// 渠道：Google News RSS site: 限定 > 站内搜索 > 站内 sitemap 标题匹配
const fetch = require('node-fetch');
const { execFileSync } = require('child_process');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const HDR = { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*', 'Accept-Language': 'zh-HK,zh-TW;q=0.9,zh;q=0.8' };

function curlText(url, timeout = 20) {
  try {
    return execFileSync('curl', ['-sL', '--compressed', '--max-time', String(timeout), '-A', UA, url],
      { maxBuffer: 16 * 1024 * 1024 }).toString('utf8');
  } catch (e) { return null; }
}

async function getText(url, useCurl) {
  if (useCurl) { const t = curlText(url); if (t) return t; }
  try {
    const r = await fetch(url, { headers: HDR, timeout: 18000 });
    if (!r.ok) return null;
    const b = await r.buffer();
    let t = b.toString('utf8');
    if ((t.match(/\uFFFD/g) || []).length > 5) t = b.toString('gbk');
    return t;
  } catch (e) {
    return curlText(url);
  }
}

function norm(s) {
  return String(s || '').replace(/\s+/g, '').replace(/[，,。！!：:、｜|「」《》（）()【】\[\]\.\-_…*　"'"'']/g, '').toLowerCase();
}

async function gnewsSite(domain, title) {
  const q = encodeURIComponent(`site:${domain} "${title.slice(0, 20)}"`);
  const url = `https://news.google.com/rss/search?q=${q}&hl=zh-HK&gl=HK&ceid=HK:zh-Hant`;
  const xml = await getText(url);
  if (!xml) return [];
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
    const g = t => (t.match(new RegExp(`<${t}>([\\s\\S]*?)<\\/${t}>`)) || [])[1] || '';
    return { title: g('title'), link: g('link'), pubDate: g('pubDate'), source: g('source') };
  });
  return items;
}

module.exports = { getText, curlText, norm, gnewsSite, UA, HDR };

if (require.main === module) {
  (async () => {
    const cases = [
      { title: '股市波動 做高息美元定存分散投資', src: '明報', domains: ['news.mingpao.com', 'mingpao.com'] },
      { title: '股市波動 做高息美元定存分散投資', src: '香港經濟日報網', domains: ['hket.com', 'wealth.hket.com'] },
    ];
    for (const c of cases) {
      for (const d of c.domains) {
        const items = await gnewsSite(d, c.title);
        console.log(`[${c.src}] site:${d} → ${items.length} 条`);
        items.slice(0, 3).forEach(i => console.log('   ', i.title.slice(0, 55), '|', i.pubDate));
      }
    }
  })();
}

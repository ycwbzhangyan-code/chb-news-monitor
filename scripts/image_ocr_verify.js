/**
 * 图片 OCR 核验模块
 *
 * 背景：Wiser 能识别「图片表格里提到创兴」的报道（如明报 11-24「股市波動 做高息美元定存」，
 * 创兴以繁体简称「創興」出现在美元定存利率表格图片中，HTML 正文未必提及）。
 * 本模块作为「正文核验」的补充通道：当 HTML 正文无创兴时，抓文章内图片 OCR 再核验。
 *
 * 支持：
 *  - 繁体/简体/简称：創興銀行 / 创兴银行 / 創興 / 创兴 / 創興銀行(香港) / Chong Hing
 *  - 金融语境判定：简称「創興」需同时出现金融词（厘/利率/定存/美元/存款等），避免误伤「創興業」等
 *  - 图片来源：文章内 <img src/data-src/data-original/srcset> + 页面中 js/pns 域名图片链接
 *
 * 用法（命令行）：
 *   node scripts/image_ocr_verify.js <url>            # 抓 URL 并 OCR 全部图片
 *   node scripts/image_ocr_verify.js --file <html>    # 从本地 HTML 提取图片
 * 模块导出：
 *   { verifyImagesInHtml, ocrImage, CHB_OCR, detectChb }
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

// Tesseract 路径与语言包目录（语言包随项目发布在 tessdata/，无需系统安装）
const TESSERACT = process.env.TESSERACT_BIN ||
  (fs.existsSync('C:\\Program Files\\Tesseract-OCR\\tesseract.exe')
    ? 'C:\\Program Files\\Tesseract-OCR\\tesseract.exe' : 'tesseract');
const TESSDATA = path.join(__dirname, '..', 'tessdata');

// 完整行名：直接采信，不需金融语境
const CHB_FULL = /(創興銀行|创兴银行|创興銀行|創興|创兴|Chong\s*Hing\s*Bank|Chong\s*Hing|chbank)/i;
// 简称：需配合金融语境（用于排除「創興業」等非银行机构）
const CHB_SHORT = /(創興|创兴)/;
const FIN = /厘|%|利率|息率|年息|定存|定期|存款|戶口|戶|客戶|開立|起存|美元|港元|人民幣|澳元|外幣|銀行|金融|借貸|按揭|貸款|信用卡|投資|理財|優惠|分行|網上銀行|流動理財/;

/** 判断 OCR 文本是否含创兴（返回 { ok, evidence, kind }） */
function detectChb(text) {
  // OCR 表格输出常在字间插空格（如「創 興 12 個 月」），先做两种归一化：
  // compact 去全部空白用于匹配；clean 保留行结构用于语境判定。
  const raw = String(text || '');
  const compact = raw.replace(/\s+/g, '').trim();
  const clean = raw.replace(/[ \t]+/g, ' ').trim();
  // 完整行名（含 Chong Hing）
  let m = compact.match(new RegExp('.{0,40}(?:' + CHB_FULL.source + ').{0,90}', 'i'));
  if (m) {
    const ev = m[0].trim();
    return { ok: true, evidence: ev, kind: 'full_name' };
  }
  // 简称 + 金融语境（按行判定，避免跨行误配）
  for (const line of raw.split('\n')) {
    const cl = line.replace(/\s+/g, '');
    if (!CHB_SHORT.test(cl)) continue;
    if (FIN.test(cl)) {
      return { ok: true, evidence: cl.slice(0, 140), kind: 'short_name_with_finance' };
    }
  }
  return { ok: false, evidence: '', kind: '' };
}

/** OCR 单张图片，返回文本 */
function ocrImage(file, psm = 6) {
  try {
    return execFileSync(TESSERACT, [file, 'stdout', '--tessdata-dir', TESSDATA, '-l', 'chi_tra+eng', '--psm', String(psm)],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 60000 });
  } catch (e) {
    return '';
  }
}

/** 从 HTML 提取文章内图片 URL（排除 logo/icon/tracking） */
function extractImageUrls(html, baseUrl) {
  const urls = new Set();
  const add = (u) => {
    if (!u) return;
    try {
      // 处理 HTML 实体与相对路径
      const abs = new URL(u.replace(/&amp;/g, '&'), baseUrl || 'https://example.com/').href;
      if (!/\.(jpe?g|png|webp|gif)(\?|$)/i.test(abs)) return;
      if (/(logo|icon|avatar|tracking|facebook|grey\.gif|spacer|btn|banner_ad)/i.test(abs)) return;
      urls.add(abs);
    } catch (e) {}
  };
  // img 标签
  for (const m of String(html).matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    for (const attr of ['src', 'data-src', 'data-original', 'data-lazy-src', 'srcset']) {
      const a = tag.match(new RegExp(attr + '=["\']([^"\']+)["\']', 'i'));
      if (a) {
        if (attr === 'srcset') a[1].split(',').forEach(s => add(s.trim().split(/\s+/)[0]));
        else add(a[1]);
      }
    }
  }
  // CSS / JS 中出现的绝对图片链接（明报表格图片即此类）
  for (const m of String(html).matchAll(/https?:\/\/[^"'\s<>()]+\.(?:jpe?g|png|webp)/gi)) add(m[0]);
  return [...urls];
}

/** 下载图片到本地临时目录 */
function downloadImage(url, dest) {
  try {
    execFileSync('curl', ['-sL', '--compressed', '--max-time', '25',
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0 Safari/537.36',
      '-o', dest, url], { maxBuffer: 32 * 1024 * 1024, timeout: 40000 });
    const sz = fs.statSync(dest).size;
    return sz > 3000; // 过滤占位图
  } catch (e) { return false; }
}

/**
 * 核验 HTML 中的图片是否含创兴。
 * @param {string} html 文章页 HTML
 * @param {string} baseUrl 文章 URL（用于解析相对路径）
 * @param {object} opt { maxImages=20, minBytes=3000 }
 * @returns { ok, evidence, kind, ocrText, imagesScanned }
 */
function verifyImagesInHtml(html, baseUrl, opt = {}) {
  const maxImages = opt.maxImages || 20;
  const urls = extractImageUrls(html, baseUrl).slice(0, maxImages);
  if (!urls.length || !fs.existsSync(TESSDATA) || !fs.existsSync(path.join(TESSDATA, 'chi_tra.traineddata'))) {
    return { ok: false, evidence: '', kind: '', imagesScanned: 0, ocrText: '' };
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chb-ocr-'));
  let scanned = 0;
  const allText = [];
  try {
    for (let i = 0; i < urls.length; i++) {
      const file = path.join(tmpDir, `img${i}.jpg`);
      if (!downloadImage(urls[i], file)) continue;
      scanned++;
      // 先用 psm 6（表格/块文本），再用 psm 4（多列）兜底
      let text = ocrImage(file, 6) || '';
      const d = detectChb(text);
      if (!d.ok) {
        const text4 = ocrImage(file, 4) || '';
        text += '\n' + text4;
        const d4 = detectChb(text4);
        if (d4.ok) Object.assign(d, d4);
      }
      allText.push(text);
      if (d.ok) {
        return { ok: true, evidence: d.evidence, kind: d.kind, imagesScanned: scanned, ocrText: text.slice(0, 2000) };
      }
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
  return { ok: false, evidence: '', kind: '', imagesScanned: scanned, ocrText: allText.join('\n').slice(0, 2000) };
}

module.exports = { verifyImagesInHtml, ocrImage, detectChb, extractImageUrls, downloadImage, CHB_FULL, CHB_SHORT, FIN };

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--file') {
    const html = fs.readFileSync(argv[1], 'utf8');
    const r = verifyImagesInHtml(html, argv[2] || 'https://news.mingpao.com/');
    console.log(JSON.stringify({ ok: r.ok, kind: r.kind, evidence: r.evidence, imagesScanned: r.imagesScanned }, null, 2));
  } else {
    const url = argv[0];
    if (!url) { console.error('用法: node image_ocr_verify.js <url> | --file <html> [baseUrl]'); process.exit(1); }
    const html = execFileSync('curl', ['-sL', '--compressed', '--max-time', '30',
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0 Safari/537.36', url],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    const r = verifyImagesInHtml(html, url);
    console.log(JSON.stringify({ ok: r.ok, kind: r.kind, evidence: r.evidence, imagesScanned: r.imagesScanned, ocrText: r.ocrText.slice(0, 500) }, null, 2));
  }
}

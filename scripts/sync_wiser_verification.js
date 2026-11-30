/**
 * 同步「我方核验结果」回 Wiser 对标参考源文件。
 *
 * 背景：wiser_clippings_2026.json 是对标参考数据，导入时所有记录都标
 *   layer=wide_unverified / label=未核验 / in_official_monitoring=false。
 * 随着 linkback 引擎逐条回补原文链接并正文核验（含图片 OCR），
 * 源文件若不更新，会持续显示「未核验」，造成「明明核验过却还说未核验」的困惑。
 *
 * 本脚本按「规范化标题 + 日期」匹配，把我方已核验记录回写到 Wiser 源：
 *   - layer: wide_unverified → verified（保留原 layer 到 original_layer）
 *   - label: 改为「我方已核验·正文含创兴」并附核验方式
 *   - in_official_monitoring: true
 *   - verified_link / verified_evidence / verified_at / verified_by: 新增字段
 *
 * 只改标记字段，不改 no/date/source/title/original_title/starred/sentiment。
 * 默认 dry-run；加 --apply 才写入。
 */

const fs = require('fs');
const path = require('path');

const WISER_FILE = path.join(__dirname, '..', 'data', 'wiser_clippings_2026.json');
const NEWS_FILE = path.join(__dirname, '..', 'data', 'news_items.json');
const APPLY = process.argv.includes('--apply');

function normTitle(s) {
  return String(s || '')
    .replace(/^\*/, '')                       // Wiser 星标前缀
    .replace(/\s+/g, '')
    .replace(/[，,。！!？?：:、｜|「」『』《》〈〉（）()【】\[\]\.\-_…*·　"'"'']/g, '')
    .toLowerCase();
}

const wiser = JSON.parse(fs.readFileSync(WISER_FILE, 'utf8'));
const news = JSON.parse(fs.readFileSync(NEWS_FILE, 'utf8'));

// 我方已核验且有链接的归档记录，建索引：标题key → 记录（可能多条同题不同日期，取日期最接近的）
const verifiedByTitle = new Map();
for (const n of news) {
  if (n.provenance !== 'wiser_archive') continue;
  if (!n.link || n.body_verified !== true) continue;
  if (n.link_status !== 'linkback_verified') continue;
  const k = normTitle(n.title);
  if (!k) continue;
  if (!verifiedByTitle.has(k)) verifiedByTitle.set(k, []);
  verifiedByTitle.get(k).push(n);
}

let matched = 0, already = 0, unmatched = 0;
const updates = [];

for (const w of wiser) {
  // 已同步的跳过
  if (w.layer === 'verified' && w.verified_link) { already++; continue; }
  const k = normTitle(w.original_title || w.title);
  const cands = verifiedByTitle.get(k) || [];
  if (!cands.length) { unmatched++; continue; }

  // 日期匹配优先（Wiser date 与我方 pub_date）
  let hit = cands.find(n => String(n.pub_date || '').slice(0, 10) === String(w.date || '').slice(0, 10)) || cands[0];
  const by = hit.body_scope === 'image_ocr' ? '图片OCR' : '正文核验';

  if (APPLY) {
    w.original_layer = w.original_layer || w.layer;
    w.layer = 'verified';
    w.label = `我方已核验·${by}含创兴`;
    w.in_official_monitoring = true;
    w.verified_link = hit.link;
    w.verified_evidence = String(hit.linkback_evidence || '').slice(0, 260);
    w.verified_at = hit.verified_at || new Date().toISOString();
    w.verified_by = hit.body_scope || 'linkback_article_body';
    if (hit.ocr_kind) w.ocr_kind = hit.ocr_kind;
  }
  matched++;
  updates.push({ no: w.no, date: w.date, title: String(w.title).slice(0, 42), by, link: hit.link.slice(0, 80) });
}

console.log(`=== Wiser核验结果同步 ${APPLY ? '(写入)' : '(dry-run)'} ===`);
console.log(`匹配到我方已核验记录: ${matched} 条 | 已同步: ${already} | 未匹配: ${unmatched}`);
console.log('\n前 15 条:');
updates.slice(0, 15).forEach(u => console.log(`  #${u.no} ${u.date} [${u.by}] ${u.title}`));

if (APPLY) {
  const backup = path.join(__dirname, '..', 'backup_20261127_1609', `wiser_clippings_pre_sync_${Date.now()}.json`);
  fs.copyFileSync(WISER_FILE, backup);
  fs.writeFileSync(WISER_FILE, JSON.stringify(wiser, null, 2), 'utf8');
  console.log(`\n已写入 ${WISER_FILE}`);
  console.log(`备份: ${backup}`);
} else {
  console.log('\n(dry-run，未写入。加 --apply 生效)');
}

#!/usr/bin/env node
/**
 * 2026-12-29 聚焦监测（Focus Mode）
 *
 * 背景：Wisers 原库 4233 个源里，日常真正在抓的只有 717 个 RSS/GNews 源；
 * 其中 437 个抓了 20+ 次从未命中过创兴，另有 201 个源共用 22 个相同 RSS 地址
 * （如 126 个源都指向 chinanews scroll-news），属于重复抓取。
 *
 * 本脚本给每个源打上 monitor 标记：
 *   focus     —— 曾命中过创兴，或该媒体已在新闻库中有正文核验的报道（"已在报道我们的媒体"）→ 每日抓
 *   discovery —— Google News 关键词聚合雷达（GNews-創興銀行 等 24 个）→ 常开，用来发现新媒体
 *   paused    —— 抓了 >=20 次、0 命中、且该媒体从未报道过我们 → 暂停每日抓取（保留在库，90 天后可复检）
 *   alias     —— 与某个 focus/discovery 源共用同一 RSS 地址的重复条目 → 不单独抓（只抓规范源）
 *   library   —— 无 RSS 的 Wisers 原库条目（crawl_only/unknown 等）→ 仅存档，不主动采集
 *
 * 用法：
 *   node scripts/apply_focus_mode.js            # 只报告，不写文件
 *   node scripts/apply_focus_mode.js --apply    # 写入 config 与 data/focus_report.json
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CFG = path.join(ROOT, 'config', 'sources_full_config.json');
const SS = path.join(ROOT, 'data', 'source_status.json');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const REPORT = path.join(ROOT, 'data', 'focus_report.json');

const APPLY = process.argv.includes('--apply');
const TODAY = new Date().toISOString().slice(0, 10);
const TRIAL_DAYS = 60;      // 新源试用期：60 天内不暂停
const MIN_FETCHES = 20;     // 至少抓过 20 次仍 0 命中才暂停
const RECHECK_DAYS = 90;    // 暂停源建议复检周期

const cfg = JSON.parse(fs.readFileSync(CFG, 'utf8'));
const ss = JSON.parse(fs.readFileSync(SS, 'utf8'));
const news = JSON.parse(fs.readFileSync(NEWS, 'utf8'));

// 繁→简 字符映射（只覆盖媒体名常见字，用于名称匹配）
const T2S = { '網': '网', '報': '报', '鳳': '凤', '證': '证', '時': '时', '視': '视', '聞': '闻', '華': '华', '東': '东', '財': '财',
  '經': '经', '濟': '济', '銀': '银', '廣': '广', '際': '际', '國': '国', '門': '门', '灣': '湾', '臺': '台', '聯': '联', '週': '周',
  '資': '资', '場': '场', '紅': '红', '頭': '头', '條': '条', '亞': '亚', '歐': '欧', '記': '记', '觀': '观', '緯': '纬', '線': '线',
  '產': '产', '車': '车', '體': '体', '樂': '乐', '遊': '游', '飲': '饮', '醫': '医', '療': '疗', '數': '数', '碼': '码', '電': '电',
  '貿': '贸', '訊': '讯', '會': '会', '藝': '艺', '術': '术', '書': '书', '畫': '画', '險': '险', '託': '托', '賃': '赁', '樓': '楼',
  '團': '团', '業': '业', '貴': '贵', '屬': '属', '貨': '货', '匯': '汇', '兌': '兑', '換': '换', '貸': '贷', '稅': '税', '務': '务',
  '導': '导', '評': '评', '論': '论', '專': '专', '欄': '栏', '訪': '访', '問': '问', '調': '调', '據': '据', '統': '统', '計': '计',
  '學': '学', '師': '师', '園': '园', '區': '区', '縣': '县', '鎮': '镇', '鄉': '乡', '鐵': '铁', '機': '机', '輛': '辆', '運': '运',
  '輸': '输', '郵': '邮', '絡': '络', '寬': '宽', '頻': '频', '紙': '纸', '雜': '杂', '誌': '志', '發': '发', '傳': '传', '關': '关',
  '營': '营', '銷': '销', '裝': '装', '設': '设', '創': '创', '劃': '划', '動': '动', '覽': '览', '議': '议', '壇': '坛', '賽': '赛',
  '獎': '奖', '項': '项', '選': '选', '單': '单', '錄': '录', '標': '标', '準': '准', '爾': '尔', '見': '见', '題': '题', '別': '别',
  '獨': '独', '實': '实', '現': '现', '擊': '击', '圖': '图', '長': '长', '龍': '龙', '馬': '马', '黃': '黄', '齊': '齐', '歲': '岁',
  '萬': '万', '與': '与', '兩': '两', '個': '个', '為': '为', '這': '这', '來': '来', '從': '从', '們': '们', '啟': '启', '開': '开',
  '間': '间', '陽': '阳', '雙': '双', '對': '对', '錯': '错', '點': '点', '愛': '爱', '習': '习', '總': '总', '結': '结', '給': '给',
  '歷': '历', '達': '达', '遠': '远', '邊': '边', '進': '进', '連': '连', '過': '过', '還': '还', '適': '适', '遞': '递', '遲': '迟',
  '遺': '遗', '錢': '钱', '湯': '汤', '賀': '贺', '龔': '龚', '鄒': '邹', '陸': '陆', '顧': '顾', '喬': '乔', '葉': '叶', '蘇': '苏',
  '許': '许', '謝': '谢', '譚': '谭', '賴': '赖', '鍾': '钟', '蔣': '蒋', '賈': '贾', '閻': '阎', '陳': '陈', '張': '张', '劉': '刘',
  '楊': '杨', '趙': '赵', '吳': '吴', '鄭': '郑', '韓': '韩', '孫': '孙', '徐': '徐', '朱': '朱', '胡': '胡', '林': '林', '何': '何',
  '高': '高', '羅': '罗', '梁': '梁', '宋': '宋', '唐': '唐', '于': '于', '董': '董', '蕭': '萧', '程': '程', '曹': '曹', '袁': '袁',
  '鄧': '邓', '傅': '傅', '沈': '沈', '曾': '曾', '彭': '彭', '呂': '吕', '盧': '卢', '蔡': '蔡', '丁': '丁', '魏': '魏', '薛': '薛',
  '閩': '闽', '贛': '赣', '粵': '粤', '桂': '桂', '瓊': '琼', '陝': '陕', '遼': '辽', '寧': '宁', '晉': '晋', '冀': '冀', '豫': '豫',
  '魯': '鲁', '皖': '皖', '蘇': '苏', '浙': '浙', '湘': '湘', '鄂': '鄂', '川': '川', '渝': '渝', '滇': '滇', '黔': '黔', '隴': '陇',
  '青': '青', '蒙': '蒙', '藏': '藏', '新': '新', '疆': '疆', '港': '港', '澳': '澳', '滬': '沪', '京': '京', '津': '津',
  '證': '证', '評': '评', '級': '级', '債': '债', '券': '券', '股': '股', '票': '票', '基': '基', '金': '金', '融': '融',
  '銀': '银', '行': '行', '保': '保', '監': '监', '管': '管', '總': '总', '局': '局', '署': '署', '會': '会', '協': '协', '協': '协',
  '聯': '联', '合': '合', '國': '国', '際': '际', '貿': '贸', '易': '易', '促': '促', '進': '进', '委': '委', '員': '员',
  '機': '机', '構': '构', '組': '组', '織': '织', '協': '协', '學': '学', '研': '研', '究': '究', '院': '院', '所': '所',
  '電': '电', '視': '视', '台': '台', '廣': '广', '播': '播', '網': '网', '絡': '络', '平': '平', '台': '台', '客': '客',
  '戶': '户', '端': '端', '新': '新', '媒': '媒', '體': '体', '自': '自', '媒': '媒', '號': '号', '微': '微', '博': '博',
  '頭': '头', '條': '条', '百': '百', '度': '度', '搜': '搜', '狐': '狐', '網': '网', '易': '易', '鳳': '凤', '凰': '凰',
  '騰': '腾', '訊': '讯', '新': '新', '浪': '浪', '財': '财', '經': '经', '東': '东', '方': '方', '財': '财', '富': '富',
  '界': '界', '面': '面', '澎': '澎', '湃': '湃', '財': '财', '新': '新', '每': '每', '日': '日', '經': '经', '濟': '济', '聞': '闻',
  '第': '第', '一': '一', '財': '财', '經': '经', '觀': '观', '察': '察', '報': '报', '華': '华', '夏': '夏', '時': '时', '報': '报',
  '時': '时', '代': '代', '周': '周', '報': '报', '北': '北', '京': '京', '商': '商', '報': '报', '國': '国', '際': '际',
  '金': '金', '融': '融', '報': '报', '中': '中', '國': '国', '基': '基', '金': '金', '報': '报', '藍': '蓝', '鯨': '鲸',
  '財': '财', '經': '经', '鈦': '钛', '媒': '媒', '體': '体', '虎': '虎', '嗅': '嗅', '億': '亿', '歐': '欧', '零': '零',
  '壹': '壹', '移': '移', '動': '动', '支': '支', '付': '付', '網': '网', '銀': '银', '行': '行', '保': '保', '險': '险',
  '報': '报', '金': '金', '融': '融', '時': '时', '報': '报', '經': '经', '濟': '济', '周': '周', '刊': '刊', '雜': '杂',
  '誌': '志', '企': '企', '業': '业', '家': '家', '和': '和', '訊': '讯', '羊': '羊', '城': '城', '晚': '晚', '報': '报',
  '信': '信', '息': '息', '時': '时', '報': '报', '快': '快', '報': '报', '南': '南', '方': '方', '網': '网', '深': '深',
  '圳': '圳', '新': '新', '聞': '闻', '網': '网', '央': '央', '廣': '广', '網': '网', '在': '在', '線': '线', '環': '环',
  '球': '球', '網': '网', '光': '光', '明': '明', '網': '网', '青': '青', '年': '年', '網': '网', '雪': '雪', '球': '球' };

function toSimp(s) {
  return String(s || '').replace(/[\u4e00-\u9fff]/g, ch => T2S[ch] || ch);
}

// ---- 已报道过我们的媒体名（来自新闻库 source_name）----
const newsNames = [...new Set(news.map(x => String(x.source_name || '').trim()).filter(Boolean))].map(x => toSimp(x).toLowerCase());
const GENERIC = new Set(['中国', '香港', '澳门', '台湾', '国际', '财经', '新闻',
  '中文', '英文', '网', '报', '日报', '晚报', '周刊', '杂志', '频道',
  '电视', '电台', '媒体', '集团', '在线', '即时', '评论', '专栏',
  '博客', '官方', '网站', '网页', 'app', 'rss', '头条', '综合', '经', '社', '版',
  '市', '区', '地产', '财金', '财经网']);
const BRANDS = ['hk01', 'ezone', 'e-zone', 'hket', 'hkej', 'etnet', 'scmp', 'rthk', 'tvb', 'cable', 'aastocks', 'quam',
  'infocast', 'moneyhk101', 'singtao', 'mingpao', 'wenweipo', 'takungpao', 'oriental', 'stheadline', 'ulifestyle',
  'weekendhk', 'now', 'metroradio', '881903', 'am730', 'stnn', 'hkcd', 'exmoo', 'cyberctm', 'plataformamedia',
  'standard', 'newswire', 'huxiu', 'tmtpost', '36kr', 'jiemian', 'yicai', 'caixin', 'thepaper', 'cls', 'eastmoney'];

function tokens(name) {
  let s = String(name || '')
    .replace(/^(Wisers外-|Wisers-|Wiser-|目标媒体-|GNews-|GNewsSite-|WG-|Google News·|Wisers名单外扩容源-|目标媒体定向监测-|内地扩展-|内地机构-)/, '');
  s = s.replace(/[（(][^（()）]*[)）]/g, ' ').replace(/[（()）]/g, ' ');
  s = toSimp(s);
  const out = new Set();
  for (let p of s.split(/[\s\/·|\-,，、]+/).filter(Boolean)) {
    p = p.trim();
    if (p.length < 2) continue;
    if (/^[a-z0-9.\-_]+$/i.test(p)) { if (BRANDS.includes(p.toLowerCase())) out.add(p.toLowerCase()); continue; }
    if (GENERIC.has(p)) continue;
    out.add(p.toLowerCase());
  }
  return [...out];
}
function coveredBy(name) {
  for (const t of tokens(name)) {
    if (t.length < 2) continue;
    for (const n of newsNames) if (n.includes(t)) return t;
  }
  return null;
}
function daysSince(iso) {
  if (!iso) return Infinity;
  const t = Date.parse(iso);
  if (isNaN(t)) return Infinity;
  return (Date.now() - t) / 86400000;
}

// ---- 分类 ----
const rssSources = cfg.sources.filter(s => s.rss && String(s.rss).trim());
const byUrl = new Map();
for (const s of rssSources) {
  const u = String(s.rss).trim();
  if (!byUrl.has(u)) byUrl.set(u, []);
  byUrl.get(u).push(s);
}

const report = { generated_at: new Date().toISOString(), date: TODAY, params: { TRIAL_DAYS, MIN_FETCHES, RECHECK_DAYS }, groups: {}, sources: {} };
const stats = { focus: 0, discovery: 0, paused: 0, alias: 0, library: 0 };
const pausedList = [];

for (const s of cfg.sources) {
  if (!s.rss || !String(s.rss).trim()) {
    s.monitor = 'library';
    s.monitor_reason = 'no_rss_library_only';
    delete s.alias_of; delete s.paused_at;
    stats.library++;
    continue;
  }
}

for (const [u, arr] of byUrl) {
  const isAgg = arr.some(s => s.cat === 'aggregate_search');
  const hitSrc = arr.find(s => ss[s.id] && ss[s.id].total_hits > 0);
  let covSrc = null, covTok = null;
  for (const s of arr) { const t = coveredBy(s.name); if (t) { covSrc = s; covTok = t; break; } }

  // 新源试用期：该 URL 组内任一源在试用期内
  const fresh = arr.find(s => s.added_at && daysSince(s.added_at) < TRIAL_DAYS);
  const isCovered = !!covSrc;
  const anyHit = !!hitSrc;
  const maxFails = Math.max(...arr.map(s => (ss[s.id] && ss[s.id].consecutive_fails) || 0));
  const deadFeed = maxFails >= 20;            // 连续失败 20 次以上：死链，即便媒体有报道也改由 GNews 定向源覆盖

  let state, pauseReason;
  if (isAgg) state = 'discovery';
  else if (anyHit) state = 'focus';
  else if (deadFeed) { state = 'paused'; pauseReason = `dead_feed_${maxFails}_fails`; }
  else if (isCovered) state = 'focus';
  else if (fresh) state = 'focus';           // 新源试用
  else {
    const fetches = Math.max(...arr.map(s => (ss[s.id] && ss[s.id].total_fetches) || 0));
    if (fetches >= MIN_FETCHES) { state = 'paused'; pauseReason = `never_hit_after_${fetches}_fetches`; }
    else state = 'focus';   // 抓得还不够多，先留着
  }

  // 选规范源（canonical）：优先命中源 → 覆盖媒体源 → 试用新源 → 第一个
  const canonical = hitSrc || covSrc || fresh || arr[0];
  for (const s of arr) {
    if (state === 'paused') {
      s.monitor = 'paused';
      const f = (ss[s.id] && ss[s.id].total_fetches) || 0;
      s.monitor_reason = pauseReason || `never_hit_after_${f}_fetches`;
      s.paused_at = s.paused_at || TODAY;
      delete s.alias_of;
      stats.paused++;
      pausedList.push({ id: s.id, name: s.name, cat: s.cat, rss: u, fetches: f, domain: s.domain || '', reason: s.monitor_reason });
    } else if (s === canonical) {
      s.monitor = state;
      if (state === 'discovery') s.monitor_reason = 'gnews_keyword_radar';
      else if (anyHit) s.monitor_reason = `hits_${ss[hitSrc.id].total_hits}` + (isCovered ? `+covered:${covTok}` : '');
      else if (isCovered) s.monitor_reason = `covered_media:${covTok}`;
      else s.monitor_reason = 'trial_new_source';
      delete s.alias_of; delete s.paused_at;
      stats[state]++;
    } else {
      s.monitor = 'alias';
      s.alias_of = canonical.id;
      s.monitor_reason = `same_rss_as:${canonical.id}`;
      delete s.paused_at;
      stats.alias++;
    }
  }
  report.groups[u] = { state, canonical: canonical.id, size: arr.length };
}

const activeFeeds = new Set();
for (const s of cfg.sources) {
  if (s.monitor === 'focus' || s.monitor === 'discovery') activeFeeds.add(String(s.rss).trim());
}
const deadCount = pausedList.filter(p => String(p.reason || '').startsWith('dead_feed')).length;
const summary = {
  date: TODAY,
  total_sources: cfg.sources.length,
  monitor: stats,
  active_feeds: activeFeeds.size,
  before_feeds: byUrl.size,
  paused_sources: stats.paused,
  paused_dead_feeds: deadCount,
  paused_by_cat: pausedList.reduce((o, x) => { o[x.cat] = (o[x.cat] || 0) + 1; return o; }, {}),
  note: `聚焦监测：每日实际抓取 ${activeFeeds.size} 个唯一源（原 ${byUrl.size} 个，去重+暂停 ${byUrl.size - activeFeeds.size} 个）；暂停 ${stats.paused} 个（其中从未命中 ${stats.paused - deadCount}、死链 ${deadCount}），保留在库、${RECHECK_DAYS} 天后可复检；合并重复源 ${stats.alias} 个；无 RSS 原库条目 ${stats.library} 个仅存档。`,
};

console.log('=== 聚焦监测分类结果 ===');
console.log(JSON.stringify(summary, null, 2));
console.log('暂停源分类:', JSON.stringify(summary.paused_by_cat));
if (process.argv.includes('--list-paused')) {
  pausedList.sort((a, b) => b.fetches - a.fetches).forEach(p => console.log('  PAUSED', p.id, p.name.slice(0, 34), '|', p.cat, '| fetches', p.fetches, '|', p.domain));
}
if (process.argv.includes('--list-focus')) {
  cfg.sources.filter(s => s.monitor === 'focus').sort((a, b) => (b.monitor_reason || '').localeCompare(a.monitor_reason || '')).forEach(s => console.log('  FOCUS', s.id, s.name.slice(0, 34), '|', s.cat, '|', s.monitor_reason));
}

if (APPLY) {
  cfg.meta = cfg.meta || {};
  cfg.meta.focus = {
    date: TODAY,
    note: summary.note,
    monitor: stats,
    active_feeds: activeFeeds.size,
    before_feeds: byUrl.size,
    trial_days: TRIAL_DAYS,
    min_fetches: MIN_FETCHES,
    recheck_days: RECHECK_DAYS,
  };
  cfg.meta.total_sources = cfg.sources.length;
  cfg.meta.updated = TODAY;
  fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
  report.summary = summary;
  report.paused = pausedList;
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  console.log('已写入 config 与 data/focus_report.json');
} else {
  console.log('（未加 --apply，仅预览）');
}

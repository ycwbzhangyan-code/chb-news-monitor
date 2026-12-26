/**
 * 网民舆情「手动补录」服务
 *
 * 流程：校验提及创兴 -> 去重 -> DeepSeek 粤语打标（无 Key 回退规则版）
 *      -> 通过 GitHub Contents API 写回 data/sentiment_posts.json
 *      -> push 触发 Vercel 自动重新部署，线上即时可见
 *
 * 环境变量（在 Vercel Project Settings -> Environment Variables 配置）：
 *   GITHUB_TOKEN   必填，具备该仓库 Contents 读写权限的 PAT
 *   DEEPSEEK_API_KEY 选填，不填则用规则版打标
 *   GITHUB_REPO    选填，默认 ycwbzhangyan-code/chb-news-monitor
 *   GITHUB_BRANCH  选填，默认 main
 */
const crypto = require('crypto');

const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const GITHUB_REPO = process.env.GITHUB_REPO || 'ycwbzhangyan-code/chb-news-monitor';
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || 'main';
const DATA_PATH = 'data/sentiment_posts.json';
const DEEPSEEK_KEY = process.env.DEEPSEEK_API_KEY || '';
const DEEPSEEK_BASE = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';

// ---------- 关键词矩阵（与本地 common/analyze.py 保持一致）----------
const CORE = ['創興銀行', '创兴银行', 'Chong Hing Bank', 'chonghingbank', 'chonghing', '創興', '创兴'];
const CHB_CONTEXT = ['銀行', '银行', '定存', '按揭', '信用卡', '开户', '開戶', 'app', '分行', '客服', '利率'];
const EXCLUDE = ['創興廣場', '创兴广场', '創興大廈', '創興里', '創興路', '創興山村'];

function mentionsCHB(text) {
  if (!text) return false;
  const low = String(text).toLowerCase();
  if (CORE.some(c => low.includes(c.toLowerCase()))) {
    if (EXCLUDE.some(e => text.includes(e)) && !['銀行', '银行', 'Bank'].some(k => text.includes(k))) return false;
    return true;
  }
  if (/\bchb\b/.test(low) && CHB_CONTEXT.some(k => low.includes(k.toLowerCase()))) return true;
  return false;
}

function maskAuthor(name) {
  if (!name) return '匿名**';
  const n = String(name).trim();
  if (n.length <= 2) return (n[0] || '匿') + '**';
  return n[0] + '**' + (n.length > 3 ? n[n.length - 1] : '');
}

function makeHash(platform, externalId, url, content) {
  const key = externalId || url || String(content).trim().slice(0, 300);
  return crypto.createHash('sha256').update(`${platform}|${key}`).digest('hex');
}

function hkNow() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('Z', '+08:00');
}

// ---------- 规则兜底打标 ----------
const TAGS_CATALOG = [
  '網銀/App故障', '分行服務/排隊', '定存/利率/收費', '開戶/KYC門檻',
  '市場活動/廣告反饋', '詐騙/仿冒風險', '客服/投訴', '企業銀行/僱主品牌', '其他',
];
const RISK = ['投訴', '投诉', '扣錢', '扣钱', '呃人', '騙局', '骗局', '宕機', '宕机',
  '入唔到', '死機', '死机', '金管局', 'HKMA', '私隱', '私隐', '伏', '食水深',
  '超時', 'timeout', '唔得', '冇人', '等咗', '後悔', '中伏'];
const POSITIVE = ['推薦', '推荐', '好好', '滿意', '满意', '順利', '顺利', '抵用',
  '有禮貌', '有礼貌', '正', '讚', '赞', '方便', '快', '好好用', '貼心', '贴心'];
const TAG_MAP = [
  (['入唔到', '宕機', '宕机', '死機', '死机', 'timeout', '超時', '網銀', '网银', 'App', 'app', '轉數', '转数'], '網銀/App故障'),
  (['排隊', '排队', '等咗', '叫號', '叫号', '分行'], '分行服務/排隊'),
  (['定存', '定期存款', '利率', '手續費', '手续费', '扣錢', '扣钱', '收費', '收费'], '定存/利率/收費'),
  (['開戶', '开户', 'KYC', '文件'], '開戶/KYC門檻'),
  (['投訴', '投诉', '客服', '回覆', '覆'], '客服/投訴'),
  (['騙局', '骗局', '呃人', '仿冒', '釣魚', '钓鱼', 'SMS', '私隱', '私隐', '金管局', 'HKMA'], '詐騙/仿冒風險'),
  (['回贈', '回赠', '優惠', '优惠', '廣告', '广告', '信用卡'], '市場活動/廣告反饋'),
];

function ruleAnalyze(text) {
  const low = String(text).toLowerCase();
  const riskHits = RISK.filter(k => low.includes(k.toLowerCase())).length;
  const posHits = POSITIVE.filter(k => low.includes(k.toLowerCase())).length;
  let score = Math.min(100, riskHits * 22);
  let sentiment = 'neutral';
  if (posHits > riskHits && posHits > 0) { sentiment = 'positive'; score = Math.max(0, 10 - posHits * 3); }
  else if (score >= 80) sentiment = 'critical';
  else if (score > 0) sentiment = 'negative';
  const tags = TAG_MAP.filter(([keys]) => keys.some(k => low.includes(k.toLowerCase()))).map(([, label]) => label).slice(0, 3);
  return {
    is_ugc: true, sentiment, negative_score: score,
    tags: tags.length ? tags : ['其他'],
    one_liner: '', reply_suggestion: '', ai_model: 'rule_v0',
  };
}

// ---------- DeepSeek 粤语打标（与本地 common/ai_analyze.py 同一套提示词）----------
const SYSTEM_PROMPT = `你是創興銀行（香港）市場部與合規部的資深輿情分析師，精通香港粵語、繁體中文及本地網絡用語（如「伏到喊」「食水深」「唔系嘛」「算吧啦」「正」「入唔到」「呃人」）。

任務：分析一條公開網民點評，只輸出一個 JSON 對象，不要任何額外文字或 markdown 代碼塊。

字段規範：
- is_ugc: boolean，是否真實網民原創點評。官方新聞通稿、廣告、水軍刷屏、與銀行無關者為 false。
- sentiment: 四選一 "positive" / "neutral" / "negative" / "critical"（critical = 嚴重預警：涉及詐騙仿冒、金管局、私隱、大規模服務癱瘓、強烈愤怒或擴散風險）。
- negative_score: 0-100 整數，負面烈度。正面約 0-15，中性 16-35，負面 36-79，嚴重預警 ≥80。
- tags: 字符串數組，從以下標籤挑選（可多選，最多 3 個）：${TAGS_CATALOG.join('、')}
- one_liner: 一句話總結，讓高層 3 秒看懂（繁體中文，≤35 字）。
- reply_suggestion: 初步公關回應口徑建議，使用自然、地道香港商業繁體中文，勿用僵硬官話；若為正面/中性可留空字符串。

只返回 JSON。`;

async function aiAnalyze(text) {
  if (!DEEPSEEK_KEY) return null;
  try {
    const r = await fetch(`${DEEPSEEK_BASE}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${DEEPSEEK_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL, temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: String(text).slice(0, 2000) },
        ],
      }),
    });
    if (!r.ok) throw new Error(`DeepSeek HTTP ${r.status}`);
    const j = await r.json();
    const data = JSON.parse(j.choices[0].message.content);
    const sentiment = ['positive', 'neutral', 'negative', 'critical'].includes(data.sentiment) ? data.sentiment : 'neutral';
    return {
      is_ugc: data.is_ugc !== false,
      sentiment,
      negative_score: Math.max(0, Math.min(100, parseInt(data.negative_score, 10) || 0)),
      tags: (Array.isArray(data.tags) ? data.tags : []).filter(t => TAGS_CATALOG.includes(t)).slice(0, 3),
      one_liner: String(data.one_liner || '').slice(0, 120),
      reply_suggestion: String(data.reply_suggestion || '').slice(0, 500),
      ai_model: DEEPSEEK_MODEL,
    };
  } catch (e) {
    console.error('[sentimentManual] DeepSeek failed:', e.message);
    return null;
  }
}

// ---------- GitHub Contents API 读写 ----------
async function githubGetFile() {
  const url = `https://api.github.com/repos/${GITHUB_REPO}/contents/${DATA_PATH}?ref=${encodeURIComponent(GITHUB_BRANCH)}`;
  const r = await fetch(url, {
    headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'chb-sentiment-manual' },
  });
  if (!r.ok) throw new Error(`读取 GitHub 文件失败 HTTP ${r.status}`);
  const j = await r.json();
  const content = Buffer.from(j.content, 'base64').toString('utf-8');
  return { sha: j.sha, payload: JSON.parse(content) };
}

async function githubPutFile(sha, payload, message) {
  const url = `https://api.github.com/repos/${GITHUB_REPO}/contents/${DATA_PATH}`;
  const r = await fetch(url, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'chb-sentiment-manual', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, content: Buffer.from(JSON.stringify(payload, null, 2), 'utf-8').toString('base64'), sha, branch: GITHUB_BRANCH }),
  });
  if (!r.ok) throw new Error(`写回 GitHub 失败 HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

/**
 * 处理补录请求，返回 { ok, item, ... } 或抛错（含 status 字段）
 */
async function addManual(body = {}) {
  if (!GITHUB_TOKEN) {
    const e = new Error('未配置 GITHUB_TOKEN，请在 Vercel 环境变量中添加后重新部署');
    e.status = 503; throw e;
  }
  const content = String(body.content || '').trim();
  const url = String(body.url || '').trim() || null;
  const platform = String(body.platform || 'manual').trim() || 'manual';
  const author = body.author || null;

  if (content.length < 4) { const e = new Error('点评原文太短（至少 4 个字）'); e.status = 400; throw e; }
  if (!mentionsCHB(content)) { const e = new Error('未提及「創興/创兴/Chong Hing/CHB（银行语境）」，不予入库'); e.status = 400; throw e; }

  const { sha, payload } = await githubGetFile();
  const items = Array.isArray(payload.items) ? payload.items : [];
  const hash = makeHash(platform, null, url, content);
  if (items.some(x => x.dedup_hash === hash)) { const e = new Error('这条点评已存在（已去重）'); e.status = 409; throw e; }

  const ai = (await aiAnalyze(content)) || ruleAnalyze(content);
  const now = hkNow();
  const maxId = items.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0);
  const item = {
    id: maxId + 1,
    platform,
    external_id: null,
    dedup_hash: hash,
    author_masked: maskAuthor(author),
    content,
    url,
    lang: 'zh-HK',
    is_ugc: ai.is_ugc,
    posted_at: now,
    collected_at: now,
    sentiment: ai.sentiment,
    negative_score: ai.negative_score,
    tags: ai.tags && ai.tags.length ? ai.tags : ['其他'],
    one_liner: ai.one_liner || '',
    reply_suggestion: ai.reply_suggestion || '',
    ai_model: ai.ai_model,
    status: 'pending',
    assignee: null,
    department: null,
    updated_at: now,
  };

  items.unshift(item);
  payload.items = items;
  payload.meta = {
    ...(payload.meta || {}),
    generated_at: new Date().toISOString(),
    source_api: 'manual补录',
    count: items.length,
  };
  await githubPutFile(sha, payload, `manual: 补录 1 条网民舆情 (${ai.sentiment}) #${item.id}`);
  return { ok: true, item, ai_mode: ai.ai_model, note: '已写回 GitHub，Vercel 将在约 30-60 秒后自动重新部署上线' };
}

module.exports = { addManual, mentionsCHB, maskAuthor, makeHash, aiAnalyze, ruleAnalyze, hkNow, githubGetFile, githubPutFile };

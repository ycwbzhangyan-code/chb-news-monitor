#!/usr/bin/env node
/**
 * 2026-12-26 补录：对照 Kimi 搜索的 12 月创兴银行新闻清单，逐条核验原文后
 * 补入此前监测系统漏掉的 7 条（均已去掉创兴官网/官方自媒体内容）：
 *   1. 12/21 广州地铁 12 月第二次 1 年期流贷 中选候选人公示（创兴广州分行 4.00 亿元）
 *   2. 12/23 广州地铁 12 月第二次 1 年期流贷 中选公告（创兴广州分行 4.00 亿元）
 *   3. 12/25 广州地铁 12 月第一次 1 年期流贷 中选公告（创兴广州分行 6.00 亿元）
 *   4. 12/22 爱施德：2027 年预计为子公司融资额度提供担保（向创兴申请不超 1 亿元）
 *   5. 12/22 爱施德：关于 2027 年向银行申请综合授信额度的公告（向创兴申请 2 亿元）
 *   6. 12/10 香港金管局：創興銀行有限公司 欺詐網站及網上銀行登入畫面
 *   7. 12/23 中原按揭：11 月轉按登記（創興銀行 19 宗、市佔 1.3%，並列第 10）
 * 每条均已抓原文并留存命中证据；幂等：按链接 / 标题判重。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const NEWS = path.join(ROOT, 'data', 'news_items.json');
const NOW = new Date().toISOString();

const ITEMS = [
  {
    key: 'gzmtr_2nd_candidate_1221',
    url: 'https://www.mtrmart.com/Bids/BidsNotice/NewDetail?Id=251d2f88-0c5b-483f-b611-9d2104eaae5f',
    title: '广州地铁集团关于2026年12月第二次1年期流动资金贷款公开比选的中选候选人公示',
    pub_date: '2026-12-21',
    source_name: '城轨采购网',
    source_id: 's_mtrmart',
    source_cat: 'cn_mainland',
    evidence: '中选候选人：2 创兴银行有限公司广州分行 4.00亿元（公示时间 2026年12月21日至12月22日，广州地铁集团有限公司 2026年12月21日）',
    reason: '广州地铁流贷比选公示·创兴银行广州分行候选金额4.00亿元',
    scope: 'article',
  },
  {
    key: 'gzmtr_2nd_result_1223',
    url: 'http://ygcg.gzggzy.cn/p92/fw2/20261223/482874.html',
    title: '广州地铁集团2026年12月第二次1年期流动资金贷款比选项目中选公告',
    pub_date: '2026-12-23',
    source_name: '广州公共资源交易中心·城轨采购网',
    source_id: 's_gzggzy',
    source_cat: 'cn_mainland',
    evidence: '中选人名称及金额：星展银行（中国）广州分行 9.60亿元；创兴银行有限公司广州分行 4.00亿元；招商银行广州分行 13.32亿元…（广州地铁集团有限公司 2026年12月23日）',
    reason: '广州地铁流贷中选公告·创兴银行广州分行中选4.00亿元',
    scope: 'article',
  },
  {
    key: 'gzmtr_1st_result_1225',
    url: 'http://ygcg.gzggzy.cn/p92/fw2/20261225/484063.html',
    title: '广州地铁集团2026年12月1年期流动资金贷款比选项目中选公告',
    pub_date: '2026-12-25',
    source_name: '广州公共资源交易中心·城轨采购网',
    source_id: 's_gzggzy',
    source_cat: 'cn_mainland',
    evidence: '中选人名称及金额：创兴银行有限公司广州分行 6.00亿元；平安银行广州分行 24.90亿元；中国银行广州珠江支行 20.75亿元…（广州地铁集团有限公司 2026年12月25日）',
    reason: '广州地铁流贷中选公告·创兴银行广州分行中选6.00亿元',
    scope: 'article',
  },
  {
    key: 'aiside_guarantee_1222',
    url: 'https://stock.cfi.cn/p20261221001640.html',
    title: '[担保]爱施德(002416):2027年预计为子公司融资额度提供担保',
    pub_date: '2026-12-22',
    source_name: '中财网·上市公司公告',
    source_id: 's_cfi',
    source_cat: 'cn_mainland',
    evidence: '（30）向创兴银行有限公司申请综合授信额度不超过人民币1亿元整（或等值外币）提供质押担保及连带责任保证担保，最终担保金额以银行实际审批结果为准',
    reason: '爱施德为子公司向创兴银行申请综合授信不超过1亿元提供担保',
    scope: 'article',
  },
  {
    key: 'aiside_credit_1222',
    url: 'http://vip.stock.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?stockid=002416&id=12774406',
    title: '爱施德：关于2027年向银行申请综合授信额度的公告',
    pub_date: '2026-12-22',
    source_name: '新浪财经·公司公告',
    source_id: 's_sina_ann',
    source_cat: 'cn_mainland',
    evidence: '33、拟向创兴银行有限公司申请综合授信额度折合人民币贰亿（2亿元）元整，最终以授信银行实际审批的授信额度为准',
    reason: '爱施德2027年拟向创兴银行申请综合授信2亿元',
    scope: 'article',
  },
  {
    key: 'hkma_fraud_1210',
    url: 'https://www.hkma.gov.hk/chi/smart-consumers/beware-of-fraudsters/',
    title: '香港金融管理局：創興銀行有限公司 欺詐網站及網上銀行登入畫面',
    pub_date: '2026-12-10',
    source_name: '香港金融管理局',
    source_id: 's_hkma',
    source_cat: 'government',
    evidence: '2026年12月10日 創興銀行有限公司 欺詐網站及網上銀行登入畫面 hxxps://boc[.]toidcvsaw[.]us[.]cc/chonghing',
    reason: '金管局公众警示·创兴银行涉及欺诈网站及伪冒网上银行登入画面',
    scope: 'article',
  },
  {
    key: 'hket_ps_4245823',
    url: 'https://ps.hket.com/article/4245823/',
    title: '中原按揭：轉按登記創近3年新高 11月登記量連升6個月錄1469宗',
    pub_date: '2026-12-23',
    source_name: '香港經濟日報·地產站',
    source_id: 's0160',
    source_cat: 'hk_business',
    evidence: '交通銀行(香港)及創興銀行並列第十位（詳見附表）；附表「2026年11月份本港銀行轉按市場佔有率排名」：創興銀行 11月 19宗、市佔1.3%、並列第10（10月16宗、1.1%）。資料來源：中原按揭研究部及土地註冊處',
    reason: '11月转按登记·创兴银行19宗、市占1.3%（原文正文+附表图片核验）',
    scope: 'article+image',
    verified_by: 'body+image',
  },
  {
    key: 'moneyhk101_usd_1221',
    url: 'https://www.moneyhk101.com/us-fixed-deposit/',
    title: '美元定期存款利率比較：即睇10間銀行1個月/3個月/12個月定存利率＋最新優惠（12月22日更新）',
    pub_date: '2026-12-21',
    source_name: 'MoneyHK101',
    source_id: 's_moneyhk101',
    source_cat: 'hk_business',
    evidence: '美元定存比較表：創興銀行 1個月 4.10%、3個月 4.35%、12個月 4.35%，「雲利率」須經網上／App開立（US$10,000至US$600萬）',
    reason: '美元定存比较·创兴银行1个月4.10%、3及12个月4.35%',
    scope: 'article',
  },
  {
    key: 'xinhua_nansha_1211',
    url: 'http://www.xinhuanet.com/house/20261211/aec3e4e34c3b4f6685d8e26bb178a91e/c.html',
    title: '从“好小区”到“好社区” 越秀地产以持续改善助力南沙“四好”建设',
    pub_date: '2026-12-11',
    source_name: '新华网',
    source_id: 's_xinhua',
    source_cat: 'cn_mainland',
    evidence: '南沙IFC集聚企业93家；创兴银行累计投放融资49.3亿元。2026年以来，越秀在南沙的投资已超61亿元。',
    reason: '越秀地产南沙稿件附带提及创兴银行累计投放融资49.3亿元（非创兴独立业务新闻）',
    scope: 'page_fallback',
  },
];

const news = JSON.parse(fs.readFileSync(NEWS, 'utf8'));
const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
const existUrls = new Set(news.map(n => String(n.link || '').replace(/\/$/, '')));
const existTitles = new Set(news.map(n => norm(n.title)));
let added = 0;
for (const it of ITEMS) {
  const u = it.url.replace(/\/$/, '');
  if (existUrls.has(u) || existTitles.has(norm(it.title))) {
    console.log('跳过（已存在）', it.pub_date, it.key);
    continue;
  }
  news.push({
    id: news.length + 1,
    hash: crypto.createHash('sha1').update(it.url + '|' + it.pub_date).digest('hex'),
    title: it.title,
    link: it.url,
    description: '原文正文核验：' + it.evidence,
    source_id: it.source_id,
    source_name: it.source_name,
    source_cat: it.source_cat,
    lang: 'CH',
    pub_date: it.pub_date,
    fetch_date: NOW,
    tier: 'C',
    tier_reason: it.reason,
    body_verified: true,
    body_scope: it.scope,
    body_verified_at: NOW,
    verified_by: it.verified_by || 'body',
    status: 'active',
    provenance: 'catchup_kimi_1226',
    created_at: NOW,
  });
  existUrls.add(u); existTitles.add(norm(it.title));
  added++;
  console.log('入库', it.pub_date, it.key, it.title.slice(0, 40));
}
news.sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''));
news.forEach((n, i) => { n.id = i + 1; });
fs.writeFileSync(NEWS, JSON.stringify(news, null, 2));
console.log(`新增 ${added} 条 | 主库 ${news.length} 条 | active ${news.filter(n => n.status === 'active').length}`);

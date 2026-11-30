// 离线回放：用真实 verifyLink 判据 + 注入样本 HTML，验证「真页面通过 / 伪证据拒绝」
const fs = require('fs');
const path = require('path');
const { verifyLink, setFetchHook } = require('./linkback_wiser_archive.js');

const SAMPLES = {};
for (const f of ['ul_article.html', 'mp_article.html']) {
  const fp = path.join(__dirname, 'fixtures', f);
  if (fs.existsSync(fp)) SAMPLES[f] = fs.readFileSync(fp, 'utf8');
}

// ---- 伪证据样本 1：信报付费墙（标题+休刊公告+订户登入）----
const boiler = '《信報》印刷版出報日為星期一至六。除以下公眾假期外，其餘日子照常出刊：休刊日：逢周日及2026年2月17至19日、4月6日至7日、12月25至26日。除公眾假期外其餘日子照常出刊，訂戶可於登入後繼續閱讀全文內容，非訂戶請先訂閱後再行閱讀本篇報道全文。';
const relatedLinks = Array.from({ length: 12 }, (_, i) => '<a>創興銀行相關報道 ' + (i + 1) + '</a>').join(' ');
SAMPLES['f1'] = '<html><head><title>信報 - 創興銀行引入反深度偽造技術 - hkej.com</title></head><body>'
  + '<div class="topnav">主頁 新聞 財經 地產 副刊 會員登入 訂閱</div>'
  + '<div class="main-content"><h1>創興銀行引入反深度偽造技術 助客戶防範詐騙風險</h1>'
  + '<p>創興銀行引入反深度偽造技術 助客戶防範詐騙風險</p>'
  + '<p>' + boiler + boiler + '</p>'
  + '<p>訂戶 登入 繼續閱讀</p><p>上一篇：順豐房託物色收購內地項目 下一篇：蘋果摺機256GB版</p>'
  + '<div class="related">' + relatedLinks + '</div>'
  + '<div class="footer">版權所有 不得轉載 聯絡我們 私隱政策 廣告查詢</div></div></body></html>';

// ---- 伪证据样本 2：栏目导航罗列（标题+一堆栏目名+机构名）----
const navItems = Array.from({ length: 25 }, (_, i) => '<a>新聞 財經 地產 副刊 體育 娛樂 第' + (i + 1) + '條</a>').join(' ');
SAMPLES['f2'] = '<html><head><title>創興銀行 - 信報</title></head><body>'
  + '<div class="nav">新聞 財經 地產 副刊 體育 娛樂 政治 兩岸 國際 社評 專欄 即時新聞 今日信報 投資 樓市 股票 外匯 主頁 會員登入</div>'
  + '<h1>創興銀行</h1>'
  + '<div class="tags">創興銀行 創興銀行 創興銀行 銀行 金融 存款 利率 港元 美元 人民幣 定期 活期 儲蓄 貸款 按揭 信用卡 理財 投資 保險 基金 債券 外匯 黃金 股票</div>'
  + '<div class="navlist">' + navItems + '</div>'
  + '<p>創興銀行有限公司（股份代號 01111）為越秀集團成員，於 1948 年成立，是本港註冊銀行。本行提供存款、貸款、按揭、信用卡、投資理財等服務，分行遍佈香港各區。如欲查詢最新利率、產品詳情及優惠資訊，歡迎聯絡客戶服務熱線或親臨任何一間分行。</p>'
  + '<p>本網站內容僅供參考，實際利率以銀行公佈為準。相關新聞、財經分析、樓市動向、股票外匯行情請瀏覽各頻道。</p>'
  + '<div class="hotlist">' + Array.from({length:20},(_,i)=>'<a>熱門 創興銀行 第'+(i+1)+'條</a>').join(' ') + '</div></body></html>';

// ---- 伪证据样本 3：U Lifestyle 列表页（早期错误抓取的形态）----
const listItems = Array.from({ length: 30 }, (_, i) => '<li>第' + (i + 1) + '篇 創興銀行港元定存利率 每日更新</li>').join('');
SAMPLES['f3'] = '<html><head><title>理財 | UHK 港生活</title></head><body>'
  + '<div class="menu">繁 简 HK Travel Food Beauty Blog e-zone 港玩港食 會員登入 玩樂情報 購物情報 飲食情報 旅遊情報</div>'
  + '<h1>理財</h1>'
  + '<div class="list">港元定期存款利率2026每日更新｜全港17大銀行利率比較 創興銀行港元定存 大眾銀行港元定存 東亞銀行 恒生銀行 中銀香港 渣打銀行</div>'
  + '<ul>' + listItems + '</ul></body></html>';


// ---- 真样本 3：人事简讯（短、无利率，但是真正文）----
SAMPLES['t1'] = '<html><head><title>朱兆荃任創興銀行獨立非執董 - 今日信報</title></head><body>'
  + '<div class="topnav">主頁 新聞 財經 會員登入</div>'
  + '<div class="nav">' + Array.from({length:18},(_,i)=>'<a>欄目'+(i+1)+'</a>').join(' ') + '</div>'
  + '<article><h1>朱兆荃任創興銀行獨立非執董</h1>'
  + '<p>【本報訊】創興銀行（01111）宣布，委任朱兆荃為該行獨立非執行董事，自本月一日起生效。朱兆荃現為多家上市公司董事，具逾二十年財務及審計經驗。</p>'
  + '<p>該行表示，是次委任已獲監管機構批准，董事會相信其專業背景有助提升企業管治水平。</p></article>'
  + '<footer>版權所有 不得轉載 聯絡我們 私隱政策 廣告查詢 關於我們 招聘 網站地圖</footer></body></html>';

// ---- 真样本 4：科技新闻（无利率，含技术动作）----
SAMPLES['t2'] = '<html><head><title>創興銀行引入反深度偽造技術 - 信報</title></head><body>'
  + '<div class="nav">' + Array.from({length:18},(_,i)=>'<a>欄目'+(i+1)+'</a>').join(' ') + '</div>'
  + '<article><h1>創興銀行引入反深度偽造技術 助客戶防範詐騙風險</h1>'
  + '<p>創興銀行宣布，於手機銀行應用程式引入反深度偽造（anti-deepfake）偵測技術，客戶進行視像開戶及高風險交易時，系統會即時分析畫面是否經過人工智能合成。</p>'
  + '<p>該行資訊科技主管指出，今年上半年涉及人臉合成的詐騙嘗試較去年同期上升三成，新技術可於兩秒內完成判斷並攔截可疑交易。</p></article>'
  + '<footer>版權所有 不得轉載 聯絡我們 私隱政策 廣告查詢 關於我們 招聘 網站地圖</footer></body></html>';

setFetchHook(async (url) => SAMPLES[url] || null);

(async () => {
  const cases = [
    ['U Lifestyle 真页面（3.10% 港元定存利率表）', 'ul_article.html', true],
    ['明报 真页面（4.15厘云利率）', 'mp_article.html', true],
    ['信报 付费墙伪证据', 'f1', false],
    ['信报 栏目导航罗列', 'f2', false],
    ['U Lifestyle 列表页（早期错误抓取）', 'f3', false],
    ['创兴 人事简讯（短但真）', 't1', true],
    ['创兴 科技新闻（无利率但真）', 't2', true],
  ];
  let pass = 0, n = 0;
  for (const [name, key, expect] of cases) {
    if (!(key in SAMPLES)) { console.log('跳过 ' + name); continue; }
    n++;
    const r = await verifyLink(key);
    const good = r.ok === expect;
    if (good) pass++;
    console.log('');
    console.log((good ? '✓' : '✗') + '【' + name + '】期望' + (expect ? '通过' : '拒绝') + ' → 实际 ' + (r.ok ? '通过' : '拒绝(' + r.reason + ')') + ' | scope=' + r.scope);
    if (r.evidence) console.log('   证据: ' + r.evidence.slice(0, 150));
    if (r.core_len !== undefined) console.log('   core长度: ' + r.core_len);
  }
  console.log('');
  console.log('=== ' + pass + '/' + n + ' ' + (pass === n ? '全部通过' : '存在偏差') + ' ===');
})();

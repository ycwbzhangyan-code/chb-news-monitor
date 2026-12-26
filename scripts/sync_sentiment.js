#!/usr/bin/env node
/**
 * 把本地舆情雷达（localhost:8000）的网民舆情数据同步到新闻站 data/sentiment_posts.json。
 * 传统新闻（platform=news）由新闻站自身监测，这里一律剔除，避免重复劳动。
 */
const fs = require('fs');
const path = require('path');

const API = process.env.CHB_API || 'http://localhost:8000';
const OUT = path.join(__dirname, '..', 'data', 'sentiment_posts.json');

async function main() {
  const url = `${API}/api/posts?limit=300`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`舆情 API ${resp.status}: ${await resp.text()}`);
  const posts = await resp.json();

  const excludedNews = posts.filter(p => p.platform === 'news').length;
  const kept = posts.filter(p => p.platform !== 'news');

  const payload = {
    meta: {
      generated_at: new Date().toISOString(),
      source_api: url,
      total_fetched: posts.length,
      excluded_news: excludedNews,
      count: kept.length,
      note: '仅同步自媒体/网民舆情；传统新闻由新闻监测系统单独采集',
    },
    items: kept,
  };
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2), 'utf-8');
  console.log(`已同步 ${kept.length} 条舆情（剔除 ${excludedNews} 条传统新闻）→ ${OUT}`);
}

main().catch(e => { console.error('同步失败:', e.message); process.exit(1); });

# -*- coding: utf-8 -*-
"""
外部网友真实评价（UGC）自动采集器。

为什么需要它：
  原图片/关键词管线只抓官方 IG/FB 配图 OCR + Google News RSS/Bing RSS，
  结果是官方宣传和新闻稿，而「网民舆情」要求的是外部网友评价，因此长期空窗。

本采集器：
  1. 通过 r.jina.ai 读取外部论坛版块与帖子、分行 Google Maps 评价页；
  2. 从版块页发现标题提及创兴银行的新帖；
  3. 抽取提及创兴银行的原帖/回复原文，过滤导航与广告样板文字；
  4. 通过线上 /api/sentiment/manual 入库（SHA256 去重 + DeepSeek 粤语打标 + GitHub 写回）；
  5. 只采集外部 UGC，绝不抓银行官方号或新闻稿。

用法：python scripts/collect_ugc.py
环境变量：SENTIMENT_API（默认 https://chb-news-monitor.vercel.app）
"""
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG_PATH = os.path.join(ROOT, 'config', 'ugc_sources.json')
LOG_PATH = os.path.join(ROOT, 'data', 'ugc_collect_log.json')
API = os.environ.get('SENTIMENT_API', 'https://chb-news-monitor.vercel.app').rstrip('/') + '/api/sentiment/manual'
UA = 'Mozilla/5.0 (compatible; CHB-UGC-Collector/1.0)'


def fetch(url, timeout=50):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/plain, text/markdown'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode('utf-8', errors='replace')


def repair_mojibake(text):
    """r.jina.ai 偶发把 UTF-8 页面按 GBK 解码，尝试还原。"""
    if any(m in text for m in ('鐢', '鎵', '鍒涘', '棣欐腐', '閾惰', '寮€鎴')):
        try:
            fixed = text.encode('gbk', errors='replace').decode('utf-8', errors='replace')
            if fixed.count('创兴') + fixed.count('創興') > text.count('创兴') + text.count('創興'):
                return fixed
        except Exception:
            pass
    return text


def mentions_chb(text, keywords):
    low = str(text).lower()
    return any(k.lower() in low for k in keywords)


def clean_line(line, boilerplate):
    s = re.sub(r'!\[[^\]]*\]\([^)]*\)', '', line).strip()
    s = re.sub(r'^[\*_#>\-\s]+', '', s).strip()
    s = re.sub(r'\[([^\]]+)\]\([^)]*\)', r'\1', s)
    if len(s) < 14 or len(s) > 1200:
        return ''
    if s.startswith(('http', '|')) or 'http' in s[:60]:
        return ''
    if any(b in s for b in boilerplate):
        return ''
    return s


def discover_threads(cfg, seen_urls):
    """从版块列表页发现标题提及创兴银行的新帖。"""
    found = []
    jina = cfg['jina_prefix']
    for listing in cfg.get('listings', []):
        try:
            md = repair_mojibake(fetch(jina + listing['url']))
        except Exception as e:
            print('[discover] failed', listing['url'], e, flush=True)
            continue
        for title, url in re.findall(r'\[([^\]]{6,160})\]\((https?://[^)\s]+)\)', md):
            if not mentions_chb(title, cfg['keywords']):
                continue
            if any(skip in url for skip in ('javascript:', 'member.php', 'home.php', 'plugin.php', 'javascript:;')):
                continue
            url = url.replace('&amp;', '&')
            if url in seen_urls:
                continue
            seen_urls.add(url)
            found.append({'platform': listing['platform'], 'url': url, 'title': title})
            if len(found) >= cfg.get('max_threads_per_listing', 15) * len(cfg.get('listings', [])):
                return found
    return found


def candidates_from_page(cfg, source):
    """从单个帖子/评价页抽取提及创兴银行的候选原文。"""
    try:
        md = repair_mojibake(fetch(cfg['jina_prefix'] + source['url']))
    except Exception as e:
        print('[fetch] failed', source['url'], e, flush=True)
        return []
    out = []
    seen = set()
    for line in md.splitlines():
        s = clean_line(line, cfg['boilerplate'])
        if not s or not mentions_chb(s, cfg['keywords']):
            continue
        h = hashlib.sha256(s.encode('utf-8')).hexdigest()
        if h in seen:
            continue
        seen.add(h)
        # 同一 URL 下多条评论用内容哈希区分，保证 dedup_hash 唯一且稳定
        post_url = source['url'] + '#ugc-' + h[:12]
        out.append({'platform': source['platform'], 'url': post_url, 'content': s, 'author': None})
    return out


def main():
    with open(CFG_PATH, 'r', encoding='utf-8') as f:
        cfg = json.load(f)

    seen_urls = {s['url'] for s in cfg.get('threads', [])}
    sources = list(cfg.get('threads', []))
    discovered = discover_threads(cfg, seen_urls)
    print('[discover] new threads:', len(discovered), flush=True)
    sources.extend(discovered)

    candidates = []
    for src in sources:
        candidates.extend(candidates_from_page(cfg, src))
    print('[extract] candidate paragraphs:', len(candidates), flush=True)

    limit = int(cfg.get('max_new_items_per_run', 40))
    inserted, duplicate, failed = 0, 0, 0
    for c in candidates[:limit]:
        body = {'content': c['content'], 'url': c['url'], 'platform': c['platform']}
        if c.get('author'):
            body['author'] = c['author']
        try:
            req = urllib.request.Request(
                API,
                data=json.dumps(body, ensure_ascii=False).encode('utf-8'),
                headers={'Content-Type': 'application/json', 'User-Agent': UA},
                method='POST',
            )
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.loads(r.read().decode('utf-8'))
                inserted += 1
                print('[insert]', d.get('item', {}).get('id'), c['platform'], c['content'][:60], flush=True)
        except urllib.error.HTTPError as e:
            txt = e.read().decode('utf-8', errors='replace')
            if e.code in (400, 409) and ('已存在' in txt or 'duplicate' in txt.lower()):
                duplicate += 1
            else:
                failed += 1
                print('[fail]', e.code, txt[:180], flush=True)
        except Exception as e:
            failed += 1
            print('[fail]', e, flush=True)
        time.sleep(0.2)

    log = {
        'run_at': (datetime.now(timezone(timedelta(hours=8)))).isoformat(),
        'sources_scanned': len(sources),
        'new_threads_discovered': len(discovered),
        'candidates': len(candidates),
        'inserted': inserted,
        'duplicate': duplicate,
        'failed': failed,
    }
    os.makedirs(os.path.dirname(LOG_PATH), exist_ok=True)
    with open(LOG_PATH, 'w', encoding='utf-8') as f:
        json.dump(log, f, ensure_ascii=False, indent=2)
    print('[summary]', json.dumps(log, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()

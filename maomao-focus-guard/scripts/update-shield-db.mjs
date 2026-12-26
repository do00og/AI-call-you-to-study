#!/usr/bin/env node
/**
 * 从开源公共安全拦截清单拉取成人/不良域名列表，
 * 在本地转换为截断 SHA-256（16 hex / 64-bit）单向哈希索引文件。
 * 磁盘上不保存任何明文域名，仅用于本地离线 O(1) 护盾查表。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(PLUGIN_ROOT, 'data', 'shield-hashes.txt');

const SOURCES = [
  {
    name: 'StevenBlack porn-only hosts',
    url: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/porn-only/hosts',
    format: 'hosts'
  },
  {
    name: 'HaGeZi NSFW domains',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/domains/nsfw.txt',
    format: 'domains'
  }
];

// 防止上游清单偶发误收主流学习/开发/社交基础域名
const SAFE_ALLOWLIST = new Set([
  'localhost', 'github.com', 'githubusercontent.com', 'google.com', 'googleapis.com',
  'bilibili.com', 'zhihu.com', 'baidu.com', 'bing.com', 'microsoft.com', 'apple.com',
  'wikipedia.org', 'stackoverflow.com', 'arxiv.org', 'openai.com', 'anthropic.com',
  'claude.ai', 'chatgpt.com', 'gemini.google.com', 'cloudflare.com', 'jsdelivr.net',
  'npmjs.com', 'pypi.org', 'python.org', 'nodejs.org', 'ubuntu.com', 'debian.org',
  'ros.org', 'opencv.org', 'pytorch.org', 'huggingface.co', 'modelscope.cn',
  'colab.research.google.com', 'drive.google.com', 'notion.so', 'feishu.cn', 'yuque.com'
]);

function normalizeDomain(input) {
  let s = String(input || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split(':')[0];
  if (!s || !s.includes('.') || s.startsWith('.') || s.endsWith('.')) return '';
  if (!/^[a-z0-9.-]+$/.test(s)) return '';
  return s;
}

function shortHash(domain) {
  return crypto
    .createHash('sha256')
    .update(`maomao-shield::${domain}`)
    .digest('hex')
    .slice(0, 16);
}

function isSafeDomain(domain) {
  if (SAFE_ALLOWLIST.has(domain)) return true;
  for (const safe of SAFE_ALLOWLIST) {
    if (domain.endsWith(`.${safe}`)) return true;
  }
  return false;
}

function parseDomains(text, format) {
  const result = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    let domain = '';
    if (format === 'hosts') {
      const parts = line.split(/\s+/);
      if (parts.length >= 2 && (parts[0] === '0.0.0.0' || parts[0] === '127.0.0.1')) {
        domain = normalizeDomain(parts[1]);
      }
    } else {
      domain = normalizeDomain(line);
    }
    if (domain && !isSafeDomain(domain)) {
      result.push(domain);
    }
  }
  return result;
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'maomao-focus-guard-shield-updater/1.0' },
    signal: AbortSignal.timeout(45_000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function main() {
  const hashes = new Set();
  const sourceStats = [];

  for (const src of SOURCES) {
    try {
      const text = await fetchText(src.url);
      const domains = parseDomains(text, src.format);
      let added = 0;
      for (const d of domains) {
        const h = shortHash(d);
        if (!hashes.has(h)) {
          hashes.add(h);
          added += 1;
        }
      }
      sourceStats.push(`${src.name}: +${added} (${domains.length} entries)`);
    } catch (err) {
      sourceStats.push(`${src.name}: FAILED (${err.message})`);
    }
  }

  if (hashes.size === 0) {
    throw new Error('未能从任何开源清单拉取到护盾哈希数据');
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  const sorted = Array.from(hashes).sort();
  const header = [
    `# maomao-focus-guard offline shield hash index`,
    `# updated_at=${new Date().toISOString()}`,
    `# count=${sorted.length}`,
    ''
  ].join('\n');
  fs.writeFileSync(OUT_FILE, header + sorted.join('\n') + '\n', 'utf8');

  console.log(`Shield hash DB updated: ${OUT_FILE}`);
  console.log(`Total unique domain hashes: ${sorted.length}`);
  for (const line of sourceStats) console.log(`  - ${line}`);
}

main().catch((err) => {
  console.error('Update failed:', err.message);
  process.exit(1);
});

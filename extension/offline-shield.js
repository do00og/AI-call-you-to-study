import { domainCandidates, domainHashInput, extractDomainFromUrl, matchesBasicShield } from './shield-rules.js';

let index;
async function loadIndex() {
  // 仅访问扩展安装目录，不发起外网请求。
  const response = await fetch(chrome.runtime.getURL('shield-hashes.txt'));
  if (!response.ok) throw Error('missing_index');
  const lines = (await response.text()).split(/\r?\n/);
  return new Set(lines.map(s => s.trim()).filter(s => /^[0-9a-f]{16}$/.test(s)));
}

async function shortHash(domain) {
  const bytes = new TextEncoder().encode(domainHashInput(domain));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest, 0, 8), b => b.toString(16).padStart(2, '0')).join('');
}

export async function offlineVerdict(payload) {
  const { rules } = await chrome.storage.local.get('rules').catch(() => ({}));
  if (rules?.nsfw24hShieldEnabled === false) return { decision: 'allow', offline: true };
  if (matchesBasicShield(payload)) return { decision: 'shield_block', offline: true };
  const domain = extractDomainFromUrl(payload.url);
  if (domain) {
    index ??= loadIndex().catch(() => new Set());
    const hashes = await index;
    if (hashes.size) {
      for (const candidate of domainCandidates(domain)) {
        if (hashes.has(await shortHash(candidate))) return { decision: 'shield_block', offline: true };
      }
    }
  }
  return { decision: 'allow', offline: true };
}

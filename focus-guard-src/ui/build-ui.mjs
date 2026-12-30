import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const DIST_DIR = path.join(PLUGIN_ROOT, 'dist');
fs.mkdirSync(DIST_DIR, { recursive: true });

const built = await esbuild.build({
  stdin: { contents: fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'), sourcefile: 'app.js' },
  // Use the SDK's browser bundle without scanning parent directories for node_modules.
  plugins: [{
    name: 'mcp-apps-browser',
    setup(build) {
      build.onResolve({ filter: /^@modelcontextprotocol\/ext-apps$/ }, () => ({
        path: 'app-with-deps', namespace: 'sdk'
      }));
      build.onLoad({ filter: /.*/, namespace: 'sdk' }, () => ({
        contents: fs.readFileSync(fileURLToPath(import.meta.resolve('@modelcontextprotocol/ext-apps/app-with-deps')), 'utf8')
      }));
    }
  }],
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
  target: ['chrome120']
});

const jsCode = built.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');

const cssCode = `
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 14px;
  background: var(--color-background-primary, #0f111a);
  color: var(--color-text-primary, #eef2ff);
  font-family: var(--font-sans, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif);
  font-size: 13px;
  line-height: 1.5;
}
.wrap { max-width: 720px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
.loading { padding: 32px; text-align: center; color: var(--color-text-secondary, #a5b4fc); }
.hero {
  background: linear-gradient(135deg, rgba(76,29,149,0.28), rgba(124,58,237,0.16));
  border: 1px solid var(--color-border-primary, rgba(167,139,250,0.35));
  border-radius: 14px;
  padding: 14px;
}
.hero-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
.title { font-size: 16px; font-weight: 700; }
.subtitle { font-size: 12px; color: var(--color-text-secondary, #cbd5e1); margin-top: 2px; }
.pill {
  font-size: 11px; padding: 3px 10px; border-radius: 999px; white-space: nowrap;
  background: var(--color-background-secondary, rgba(148,163,184,0.18));
  border: 1px solid var(--color-border-primary, rgba(148,163,184,0.3));
}
.pill.live { background: rgba(139,92,246,0.25); border-color: #a78bfa; color: #ddd6fe; }
.timer-box { margin-top: 12px; padding-top: 10px; border-top: 1px dashed rgba(167,139,250,0.3); }
.timer-subject { font-size: 12px; font-weight: 600; color: #c4b5fd; }
.timer-digits { font-size: 34px; font-weight: 800; letter-spacing: 2px; margin: 4px 0 8px; font-variant-numeric: tabular-nums; }
.card {
  background: var(--color-background-secondary, rgba(30,33,48,0.65));
  border: 1px solid var(--color-border-primary, rgba(148,163,184,0.22));
  border-radius: 12px;
  padding: 12px;
}
.warn-card { border-color: rgba(245,158,11,0.55); background: rgba(245,158,11,0.08); }
.card-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.card-head h3 { margin: 0; font-size: 13px; font-weight: 700; }
.banner {
  padding: 9px 12px; border-radius: 10px; font-size: 12px;
  background: rgba(139,92,246,0.16); border: 1px solid rgba(167,139,250,0.45);
}
.grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.stat-tile, .kpi {
  background: var(--color-background-tertiary, rgba(15,17,26,0.45));
  border: 1px solid var(--color-border-secondary, rgba(148,163,184,0.15));
  border-radius: 10px;
  padding: 8px;
}
.tile-k { font-size: 11px; color: var(--color-text-secondary, #94a3b8); }
.tile-v { font-size: 12px; font-weight: 600; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dot { width: 8px; height: 8px; border-radius: 50%; float: right; margin-top: 3px; }
.dot.green { background: #22c55e; }
.dot.amber { background: #f59e0b; }
.dot.red { background: #ef4444; }
.dot.gray { background: #64748b; }
.kpi { text-align: center; }
.kpi-n { font-size: 18px; font-weight: 800; }
.kpi-l { font-size: 11px; color: var(--color-text-secondary, #94a3b8); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip {
  padding: 4px 10px; border-radius: 999px; font-size: 12px; cursor: pointer;
  background: var(--color-background-tertiary, rgba(255,255,255,0.06));
  color: var(--color-text-primary, #eef2ff);
  border: 1px solid var(--color-border-primary, rgba(148,163,184,0.28));
}
.chip.active { background: #7c3aed; border-color: #a78bfa; color: #ffffff; }
.row { display: flex; align-items: center; }
.wrap-row { flex-wrap: wrap; }
.gap-sm { gap: 8px; }
.mt-xs { margin-top: 6px; }
.mt-sm { margin-top: 10px; }
.input, .select {
  flex: 1; padding: 7px 10px; border-radius: 8px; font-size: 12px;
  background: var(--color-background-primary, #0f111a);
  color: var(--color-text-primary, #eef2ff);
  border: 1px solid var(--color-border-primary, rgba(148,163,184,0.3));
}
.select { flex: 0 0 110px; }
.checks { display: flex; flex-direction: column; gap: 5px; font-size: 12px; }
.check { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.btn {
  padding: 7px 12px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; border: 1px solid transparent;
}
.btn.sm { padding: 5px 9px; font-size: 11px; }
.btn.full { width: 100%; }
.btn.primary { background: #7c3aed; color: #fff; }
.btn.primary:hover { background: #6d28d9; }
.btn.ghost { background: transparent; color: var(--color-text-primary, #eef2ff); border-color: var(--color-border-primary, rgba(148,163,184,0.35)); }
.btn.danger { background: #dc2626; color: #fff; }
.btn.danger:disabled { opacity: 0.45; cursor: not-allowed; }
.btn.danger-outline { background: transparent; color: #fca5a5; border-color: rgba(239,68,68,0.45); }
.badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; font-weight: 600; }
.badge.ok { background: rgba(34,197,94,0.18); color: #86efac; }
.badge.warn { background: rgba(245,158,11,0.2); color: #fde68a; }
.pending-item {
  padding: 8px 10px; border-radius: 9px; margin-bottom: 6px;
  background: var(--color-background-tertiary, rgba(15,17,26,0.5));
  border: 1px solid rgba(245,158,11,0.28);
}
.pending-title { font-weight: 600; font-size: 12px; }
.quiz-box, .pledge-box { margin-top: 8px; padding: 8px; border-radius: 8px; background: rgba(0,0,0,0.16); }
.quiz-q { font-size: 12px; font-weight: 600; margin-bottom: 6px; }
.quiz-opts { display: flex; flex-wrap: wrap; gap: 6px; }
.pledge-target { margin: 6px 0; padding: 6px 8px; border-radius: 6px; background: rgba(124,58,237,0.15); font-weight: 600; user-select: none; }
.muted { color: var(--color-text-secondary, #94a3b8); }
.small { font-size: 12px; }
.tiny { font-size: 11px; }
@media (max-width: 480px) {
  .grid-3 { grid-template-columns: 1fr; }
  .grid-4 { grid-template-columns: repeat(2, 1fr); }
}
`;

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>猫猫专注守护台</title>
  <style>${cssCode}</style>
</head>
<body>
  <div id="app"></div>
  <script>${jsCode}</script>
</body>
</html>
`;

const outPath = path.join(DIST_DIR, 'app.html');
fs.writeFileSync(outPath, html.replace(/[ \t]+$/gm, ''), 'utf-8');
console.log(`Built single-file MCP App UI: ${outPath} (${Buffer.byteLength(html)} bytes)`);

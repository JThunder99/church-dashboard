// Bundles the web app + in-browser fake server into one HTML file (demo/index.html).
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

execSync('npx vite build --config vite.demo.config.ts', { cwd: 'web', stdio: 'inherit' });
const js = readFileSync('web/dist-demo/demo.js', 'utf8').replace(/<\/script/gi, '<\\/script');
const css = readFileSync('web/dist-demo/demo.css', 'utf8');
const html = `<title>Church Dashboard Demo</title>
<meta name="description" content="Try the self-hosted church production dashboard with simulated devices.">
<style>${css}
:root { color-scheme: dark; }
.demo-bar { position: fixed; left: 0; right: 0; bottom: 0; display: flex; gap: 12px; align-items: center; justify-content: center; flex-wrap: wrap;
  padding: 8px max(16px, env(safe-area-inset-right, 0px)) calc(8px + env(safe-area-inset-bottom, 0px)) max(16px, env(safe-area-inset-left, 0px));
  background: var(--card); border-top: 1px solid var(--border); color: var(--muted); font-size: .85rem; z-index: 5; }
.demo-bar strong { color: var(--warn); }
main { padding-bottom: 64px; }
</style>
<div id="root"></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js"></script>
<script>${js}</script>
`;
mkdir('demo', { recursive: true }) ?? null;
writeFileSync('demo/index.html', html);
console.log(`demo/index.html written (${(html.length / 1024).toFixed(0)} KB)`);
function mkdir(p, o) { mkdirSync(p, o); }

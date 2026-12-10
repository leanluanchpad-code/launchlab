// Builds dist/leanlaunch-demo.html: the whole site in one file, forced into demo
// mode. Handy for sharing a clickable preview without running the server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = (f) => fs.readFileSync(path.join(root, 'web', f), 'utf8');
const favicon = Buffer.from(web('assets/favicon.svg')).toString('base64');

let html = web('index.html')
  .replace(/<link rel="icon"[^>]*>/, `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${favicon}">`)
  .replace('<link rel="stylesheet" href="/styles.css">', () => `<style>\n${web('styles.css')}\n</style>`)
  .replace(/<script src="https:\/\/cdn\.jsdelivr[^>]*><\/script>\n?/, '')
  .replace(/<!-- web3\.js[^>]*-->\n?/, '')
  .replace(/<meta property="og:image"[^>]*>\n?/, '')
  .replace('</title>', '</title>\n<meta name="claude:search" content="A clickable demo of leanlaunch, a Solana token launchpad with no bonding curve. Browse simulated coins, launch one with a pretend wallet, and buy or sell on its coin page. Dark black and lime design, like a pump.fun-style launchpad.">')
  .replace('<script src="/app.js" defer></script>', () => `<script>window.LL_FORCE_DEMO = true;</script>\n<script>\n${web('app.js').replace(/<\/script/g, '<\\/script')}\n</script>`);

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'leanlaunch-demo.html'), html);
console.log('wrote dist/leanlaunch-demo.html', (html.length / 1024).toFixed(0) + ' KB');

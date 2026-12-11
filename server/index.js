// leanlaunch server: static site + a small JSON API. No framework.
//   DEMO=1            -> serves the site in demo mode (no Solana deps needed)
//   otherwise         -> live mode; needs RPC_URL and PUBLIC_URL
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeStore } from './store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile?.(path.join(ROOT, '.env')); } catch {}

const PORT = Number(process.env.PORT || 3000);
const DEMO = process.env.DEMO === '1';
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const CLUSTER = process.env.CLUSTER || (String(process.env.RPC_URL).includes('devnet') ? 'devnet' : 'mainnet');
const PLATFORM_FEE_SOL = Number(process.env.PLATFORM_FEE_SOL || 0);
const WEB = path.join(ROOT, 'web');

const store = makeStore(process.env.DATA_DIR || path.join(ROOT, 'data'));
let chain = null; let market = null;
if (!DEMO) {
  if (!process.env.RPC_URL) { console.error('Set RPC_URL (or DEMO=1).'); process.exit(1); }
  const { makeChain } = await import('./chain.js');
  const { makeMarket } = await import('./market.js');
  chain = makeChain({ rpcUrl: process.env.RPC_URL, platformWallet: process.env.PLATFORM_WALLET, platformFeeSol: PLATFORM_FEE_SOL });
  market = makeMarket(store);
}

// ---------- validation ----------
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MCAPS = [15, 30, 60, 120]; const START_FEES = [100, 500, 1000, 2500]; const DECAYS = [15, 30, 60];
const VENUES = ['meteora', 'pumpswap']; const SEEDS = [0.1, 0.25, 0.5, 1, 5, 10, 30];
const URL_OK = (u) => !u || (/^https:\/\/[^\s<>"']{3,200}$/.test(u));
function cleanLaunch(b) {
  const name = String(b.name || '').trim(); const symbol = String(b.symbol || '').trim().toUpperCase();
  const description = String(b.description || '').trim().slice(0, 280);
  if (!name || name.length > 32) throw httpErr(400, 'Name must be 1-32 characters.');
  if (!/^[A-Z0-9]{2,10}$/.test(symbol)) throw httpErr(400, 'Ticker must be 2-10 letters or numbers.');
  if (!B58.test(b.creator || '') || !B58.test(b.mint || '')) throw httpErr(400, 'Bad creator or mint address.');
  const venue = b.venue || 'meteora';
  if (!VENUES.includes(venue)) throw httpErr(400, 'Unknown venue.');
  const f = b.fees || {};
  if (venue === 'meteora') {
    { const m = Number(b.startMcapSol); if (!Number.isInteger(m) || m < 5 || m > 1000) throw httpErr(400, 'Starting market cap must be 5 to 1000 SOL.'); }
    if (!START_FEES.includes(Number(f.startBps)) || !DECAYS.includes(Number(f.seconds))) throw httpErr(400, 'Unsupported fee settings.');
  } else if (!SEEDS.includes(Number(b.seedSol))) throw httpErr(400, 'Unsupported SOL amount for the pool.');
  for (const k of ['twitter', 'telegram', 'website']) if (!URL_OK(b[k])) throw httpErr(400, `${k} must be an https:// link.`);
  if (store.coin(b.mint)) throw httpErr(409, 'Mint already used.');
  const ps = venue === 'pumpswap';
  return { name, symbol, description, creator: b.creator, mint: b.mint, venue, seedSol: ps ? Number(b.seedSol) : 0,
    startMcapSol: ps ? Number(b.seedSol) : Number(b.startMcapSol),
    fees: ps ? null : { startBps: Number(f.startBps), endBps: 100, seconds: Number(f.seconds), periods: Number(f.startBps) <= 100 ? 1 : Math.min(Number(f.seconds), 30) },
    twitter: b.twitter || '', telegram: b.telegram || '', website: b.website || '' };
}
function saveImage(dataUrl, mint) {
  if (!dataUrl) return null;
  const m = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw httpErr(400, 'Image must be PNG, JPG, GIF or WebP.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 1_000_000) throw httpErr(400, 'Image must be under 1 MB.');
  const name = `${mint}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  fs.writeFileSync(store.imagePath(name), buf);
  return `${PUBLIC_URL}/img/${name}`;
}

// ---------- tiny helpers ----------
function httpErr(status, msg) { const e = new Error(msg); e.status = status; return e; }
const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 2_000_000) throw httpErr(413, 'Request too large.'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw httpErr(400, 'Bad JSON.'); }
}
const hits = new Map(); // naive per-IP rate limit for launch prep
function limit(req, max = 12) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;
  const now = Date.now(); const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000); arr.push(now); hits.set(ip, arr);
  if (arr.length > max) throw httpErr(429, 'Slow down a little.');
}
const publicCoin = (c) => ({ ...c, imagePath: undefined });

// ---------- API ----------
async function api(req, res, url) {
  const p = url.pathname; const m = req.method;
  if (p === '/api/config') return send(res, 200, DEMO ? { mode: 'demo', solUsd: 180, platformFeeSol: PLATFORM_FEE_SOL }
    : { mode: 'live', cluster: CLUSTER, rpc: process.env.PUBLIC_RPC_URL || process.env.RPC_URL, solUsd: market.solUsd(), platformFeeSol: PLATFORM_FEE_SOL });
  if (DEMO) throw httpErr(404, 'Demo mode has no live API.');

  if (p === '/api/coins' && m === 'GET') {
    const coins = store.coins().filter((c) => c.status === 'live').sort((a, b) => b.createdAt - a.createdAt).slice(0, 500);
    return send(res, 200, { coins: coins.map(publicCoin) }, { 'cache-control': 'public, max-age=5' });
  }
  let mm;
  if ((mm = p.match(/^\/api\/coins\/([1-9A-HJ-NP-Za-km-z]{32,44})$/)) && m === 'GET') {
    const c = store.coin(mm[1]); if (!c || c.status !== 'live') throw httpErr(404, 'Not found.');
    return send(res, 200, { coin: publicCoin(c) });
  }
  if ((mm = p.match(/^\/api\/coins\/([1-9A-HJ-NP-Za-km-z]{32,44})\/claim$/)) && m === 'POST') {
    const c = store.coin(mm[1]); const { owner } = await readJson(req);
    if (!c || owner !== c.creator) throw httpErr(403, 'Only the creator can claim fees.');
    if (c.venue === 'pumpswap') throw httpErr(400, 'PumpSwap launches burn the LP, so there are no creator fees to claim.');
    return send(res, 200, { tx: await chain.buildClaimTx({ owner, pool: c.pool, position: c.position }) });
  }

  // Launch flow: prepare -> (wallet signs tx 1) -> pool -> (wallet signs tx 2) -> confirm
  if (p === '/api/launch/prepare' && m === 'POST') {
    limit(req);
    const body = await readJson(req); const f = cleanLaunch(body);
    const image = saveImage(body.image, f.mint);
    const uri = `${PUBLIC_URL}/meta/${f.mint}.json`;
    const tokenTx = await chain.venue(f.venue).buildTokenTx({ creator: f.creator, mint: f.mint, name: f.name, symbol: f.symbol, uri });
    const id = crypto.randomUUID();
    store.putLaunch({ id, ...f, image, uri, stage: 'token', createdAt: Date.now() });
    return send(res, 200, { launchId: id, tokenTx });
  }
  if (p === '/api/launch/pool' && m === 'POST') {
    const { launchId, positionNft } = await readJson(req); const l = store.launch(launchId);
    if (!l) throw httpErr(404, 'Unknown launch.');
    if (l.venue !== 'pumpswap' && !B58.test(positionNft || '')) throw httpErr(400, 'Bad position NFT address.');
    const v = chain.venue(l.venue);
    await v.verifyMint(l);
    const { poolTx, pool, position } = await v.buildPoolTx({ ...l, positionNft });
    store.putLaunch({ ...l, stage: 'pool', pool, position, positionNft });
    return send(res, 200, { poolTx, pool, position });
  }
  if (p === '/api/launch/confirm' && m === 'POST') {
    const { launchId } = await readJson(req); const l = store.launch(launchId);
    if (!l || !l.pool) throw httpErr(404, 'Unknown launch.');
    if (store.coin(l.mint)) return send(res, 200, { coin: publicCoin(store.coin(l.mint)) });
    const chk = await chain.venue(l.venue).checkPool(l);
    if (!chk.locked) return send(res, 200, { lockTx: chk.lockTx });
    return send(res, 200, { coin: publicCoin(finishLaunch(l)) });
  }
  throw httpErr(404, 'Not found.');
}


// Register a launch whose pool exists and whose LP is locked or burned.
function finishLaunch(l) {
  const coin = { mint: l.mint, name: l.name, symbol: l.symbol, description: l.description, image: l.image,
    creator: l.creator, pool: l.pool, position: l.position, venue: l.venue, seedSol: l.seedSol, startMcapSol: l.startMcapSol, fees: l.fees,
    twitter: l.twitter, telegram: l.telegram, website: l.website, createdAt: Date.now(), status: 'live' };
  store.putCoin(coin); store.putLaunch({ ...l, stage: 'done' }); market.refreshCoins();
  return coin;
}
// Safety net: if a browser closed (or an RPC lagged) after the pool tx, finish the launch here.
async function sweepLaunches() {
  for (const l of store.launches()) {
    if (l.stage !== 'pool' || !l.pool || store.coin(l.mint) || Date.now() - l.createdAt > 7 * 864e5) continue;
    try { const chk = await chain.venue(l.venue).checkPool(l); if (chk.locked) { finishLaunch({ ...l, createdAt: l.createdAt }); console.log('recovered launch', l.mint); } }
    catch { /* pool not there (yet); try again next sweep */ }
  }
}
setTimeout(() => sweepLaunches().catch(() => {}), 5000); setInterval(() => sweepLaunches().catch(() => {}), 60000);
// ---------- static ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.json': 'application/json', '.ico': 'image/x-icon' };
function serveFile(res, file, cache = 'public, max-age=300') {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': cache });
    fs.createReadStream(file).pipe(res);
  });
}
const SECURITY = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy': "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https: wss:; frame-src https://dexscreener.com",
};

http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let mm;
    if ((mm = url.pathname.match(/^\/meta\/([1-9A-HJ-NP-Za-km-z]{32,44})\.json$/))) {
      const l = store.coin(mm[1]) || store.launchByMint(mm[1]); // must resolve mid-launch too
      if (!l) { res.writeHead(404); return res.end('Not found'); }
      return send(res, 200, { name: l.name, symbol: l.symbol, description: l.description, image: l.image || `${PUBLIC_URL}/assets/token-default.png`,
        external_url: l.website || `${PUBLIC_URL}/#/coin/${l.mint}`, extensions: { twitter: l.twitter, telegram: l.telegram, website: l.website } },
        { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' });
    }
    if ((mm = url.pathname.match(/^\/img\/([1-9A-HJ-NP-Za-km-z]{32,44}\.(png|jpg|gif|webp))$/))) return serveFile(res, store.imagePath(mm[1]), 'public, max-age=86400');
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(WEB, rel);
    if (!file.startsWith(WEB + path.sep)) { res.writeHead(403); return res.end(); }
    return serveFile(res, file);
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.status ? e.message : 'Server error. Try again.' });
  }
}).listen(PORT, () => console.log(`leanlaunch on ${PUBLIC_URL} (${DEMO ? 'DEMO' : CLUSTER})`));


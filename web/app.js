/* leanlaunch frontend. No framework, no build step.
 * Two backends with the same interface:
 *   LiveApi  -> talks to /api (server builds txs, the user's wallet signs)
 *   DemoApi  -> in-memory simulation for previews, screenshots and videos
 */
(() => {
'use strict';

// ---------- constants ----------
const SUPPLY = 1_000_000_000;               // whole tokens, 6 decimals on-chain
const DEFAULT_FEES = { startBps: 1000, endBps: 100, seconds: 30, periods: 30 };
const feePeriods = (startBps, seconds) => (startBps <= 100 ? 1 : Math.min(seconds, 30));
const secLabel = (s) => (s < 60 ? `${s}s` : `${s / 60} min`);
const X_URL = 'https://x.com/leanlaunchsol';
const PUMPSWAP_FEE_PCT = 0.25;            // shown in demo quotes; live quotes come from Jupiter
const VENUES = { meteora: 'Meteora', pumpswap: 'PumpSwap' };
const MARK = (size = 30, accent = 'var(--accent)') => `
<svg width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">
  <line x1="16" y1="80" x2="84" y2="80" stroke="#F4F6F2" stroke-opacity=".35" stroke-width="8" stroke-linecap="round"/>
  <path d="M16 80 C 48 80, 64 66, 74 34" fill="none" stroke="${accent}" stroke-width="10" stroke-linecap="round"/>
  <circle cx="79" cy="19" r="9" fill="${accent}"/>
</svg>`;
const ICON = {
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  lock: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  image: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
  x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.3-8.3L2 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z"/></svg>',
  ext: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M14 4h6v6M20 4 10 14M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>',
};

// ---------- utils ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (a, n = 4) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : '');
function compact(n, d = 1) {
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(d) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(d) + 'M';
  if (a >= 1e3) return (n / 1e3).toFixed(d) + 'K';
  return n.toFixed(a < 10 ? 2 : 0);
}
const usd = (sol) => '$' + compact(sol * state.solUsd);
const sol = (n, d = 2) => `${n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d })} SOL`;
// tiny prices: 0.0000000312 -> 0.0₇312
function price(p) {
  if (!(p > 0)) return '0';
  if (p >= 0.001) return p.toPrecision(4);
  const s = p.toFixed(20); const m = s.match(/^0\.(0+)(\d{3})/);
  if (!m) return p.toExponential(2);
  const sub = String(m[1].length).split('').map((d) => '₀₁₂₃₄₅₆₇₈₉'[d]).join('');
  return `0.0${sub}${m[2]}`;
}
function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
function hash(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let s = seed >>> 0; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909)), ((s ^= s >>> 16) >>> 0) / 4294967296); }
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const fakeAddr = (r) => Array.from({ length: 44 }, () => B58[Math.floor(r() * 58)]).join('');

function toast(msg) {
  $('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
}

// Generated avatar for coins without an image: flat shapes, no gradients.
function avatar(seed, label) {
  const r = rng(hash(seed));
  const bgs = ['#1E2A12', '#2A1E12', '#12232A', '#22122A', '#2A1218', '#14261F', '#26240F'];
  const fgs = ['#C6F432', '#F4F6F2', '#FFB547', '#5CF2C4', '#FF7A6B', '#9D9BFF'];
  const bg = bgs[Math.floor(r() * bgs.length)], fg = fgs[Math.floor(r() * fgs.length)];
  const kind = Math.floor(r() * 3);
  const shape = kind === 0 ? `<circle cx="70" cy="30" r="${18 + r() * 10}" fill="${fg}" opacity=".9"/>`
    : kind === 1 ? `<rect x="${50 + r() * 15}" y="10" width="34" height="34" rx="8" fill="${fg}" opacity=".9" transform="rotate(${r() * 30} 70 27)"/>`
    : `<path d="M10 90 L50 ${30 + r() * 20} L90 90 Z" fill="${fg}" opacity=".85"/>`;
  return `<svg viewBox="0 0 100 100" role="img" aria-label="${esc(label)} logo"><rect width="100" height="100" fill="${bg}"/>${shape}
  <text x="14" y="86" font-family="Space Grotesk, Inter, sans-serif" font-weight="700" font-size="34" fill="#F4F6F2">${esc(label.slice(0, 2).toUpperCase())}</text></svg>`;
}
const coinAv = (c, cls = '') => `<div class="av ${cls}">${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.symbol)} logo">` : avatar(c.mint, c.symbol)}</div>`;

// ---------- pool math (DAMM v2 one-sided range [P0, max)) ----------
// L = tokens * sqrt(P0); buying y SOL moves sqrtP up by y / L.
const P = {
  p0: (mcapSol) => mcapSol / SUPPLY,
  L: (p0) => SUPPLY * Math.sqrt(p0),
  priceAfter: (p0, solIn) => (Math.sqrt(p0) + solIn / P.L(p0)) ** 2,
  buyOut(p0, solIn, y) { const L = P.L(p0); const a = Math.sqrt(p0) + solIn / L; const b = a + y / L; return L * (1 / a - 1 / b); },
  sellOut(p0, solIn, t) { const L = P.L(p0); const a = Math.sqrt(p0) + solIn / L; const b = 1 / (1 / a + t / L); return Math.min(solIn, L * (a - b)); },
  solFor(p0, mult) { return P.L(p0) * (Math.sqrt(p0 * mult) - Math.sqrt(p0)); },
};
// One interface for both venues. solIn = net SOL buyers have added since launch.
//   meteora : one-sided concentrated range [P0, max), 0 SOL seeded, price never below P0
//   pumpswap: constant product x*y=k with the creator's SOL seeded, price can fall below launch
function pool(c) {
  if (c.venue === 'pumpswap') {
    const S = c.seedSol, k = S * SUPPLY, r = (s) => S + s;
    return {
      price: (s) => r(s) ** 2 / k,
      buyOut: (s, y) => k / r(s) - k / (r(s) + y),
      sellOut: (s, t) => r(s) - k / (k / r(s) + t),
      minSolIn: -S * 0.98,
    };
  }
  return { price: (s) => P.priceAfter(c.p0, s), buyOut: (s, y) => P.buyOut(c.p0, s, y), sellOut: (s, t) => P.sellOut(c.p0, s, t), minSolIn: 0 };
}
function feeAt(c, now = Date.now()) {
  if (c.venue === 'pumpswap') return PUMPSWAP_FEE_PCT;
  const f = c.fees || DEFAULT_FEES; const age = (now - c.createdAt) / 1000;
  if (age >= f.seconds) return f.endBps / 100;
  const step = Math.floor(age / (f.seconds / f.periods));
  return (f.startBps * (f.endBps / f.startBps) ** (step / f.periods)) / 100;
}

// ---------- state ----------
const OFFICIAL = { symbol: 'LLP', mint: 'DVpbK55mLVfgG3tGfm81S79RbFXbPokLFL2mLUsvpump' };
document.addEventListener('click', (e) => { const b = e.target.closest('[data-copy-ca]'); if (!b) return; navigator.clipboard?.writeText(b.dataset.copyCa); toast('Contract address copied'); });
const state = { mode: 'demo', solUsd: 180, wallet: null, coins: [], api: null, cfg: {}, view: null, tab: 'new', q: '' };

// ---------- demo backend ----------
// [name, symbol, description, hours ago, SOL bought in, venue]
const SEED = [
  ['Floor Is Lava', 'LAVA', 'Started at the floor. Never going back under it.', 95, 410],
  ['Zero Curve', 'ZERO', 'Zero bonding curves were harmed in the making of this coin.', 70, 260, 'pumpswap'],
  ['Quiet Quokka', 'QOKA', 'Smiles through every red candle.', 52, 190],
  ['Night Bus', 'NBUS', 'Last bus out of the trenches. All aboard.', 38, 140, 'pumpswap'],
  ['Copper Kettle', 'KTL', 'Slow boil. Long hold.', 22, 95],
  ['Hyperbagel', 'BAGL', 'Everything bagel, everything chain.', 18, 60],
  ['Tidepool', 'TIDE', 'Liquidity comes in waves.', 12, 44, 'pumpswap'],
  ['Spark Plug', 'SPRK', 'Ignition for the whole timeline.', 9, 30],
  ['Moth Lamp', 'MOTH', 'Drawn to the green candle.', 6, 18],
  ['Slow Snail', 'SNAIL', 'Patience is a position.', 3, 9],
  ['Pixel Goat', 'PGOAT', 'Eight bits of greatness.', 1.4, 4, 'pumpswap'],
  ['Rain Check', 'RAIN', 'Come back later. Price will be higher. Maybe.', 0.4, 1],
];

class PreviewApi {
  constructor() { this.listeners = new Set(); }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  async config() { return { mode: 'preview', cluster: 'mainnet-beta', solUsd: 180, platformFeeSol: 0 }; }
  async listCoins() { return []; }
  async getCoin() { return null; }
  async connect() { throw new Error('Launches open soon. Follow @leanlaunchsol for the date.'); }
  async balanceOf() { return 0; }
  holding() { return 0; }
  async launch() { throw new Error('Launches open soon. Follow @leanlaunchsol for the date.'); }
}

class DemoApi {
  constructor() {
    const r = rng(42);
    const now = Date.now();
    this.balance = 12.5; this.holdings = {}; this.listeners = new Set();
    this.walletAddr = fakeAddr(rng(7));
    this.coins = SEED.map(([name, symbol, description, hoursAgo, solIn, venue = 'meteora'], i) => {
      const mint = fakeAddr(rng(1000 + i)).slice(0, 40) + 'lean';
      const c = { mint, name, symbol, description, image: null, creator: fakeAddr(rng(2000 + i)),
        pool: fakeAddr(rng(3000 + i)), createdAt: now - hoursAgo * 3600e3, venue, seedSol: venue === 'pumpswap' ? 10 : 0,
        startMcapSol: venue === 'pumpswap' ? 10 : 30,
        fees: DEFAULT_FEES, solIn: 0, vol24: 0, holders: 1, trades: [], history: [], twitter: '', telegram: '', website: '' };
      c.p0 = P.p0(c.startMcapSol); c.history.push({ ts: c.createdAt, price: c.p0 });
      // replay a plausible trade history from launch to now
      const n = 140; let t = c.createdAt;
      for (let k = 0; k < n; k++) {
        t += ((now - c.createdAt) / n) * (0.5 + r());
        if (t > now) break;
        // walk toward a noisy target curve; never overshoot
        const target = solIn * Math.sqrt(k / n) * (0.88 + r() * 0.24);
        const diff = target - c.solIn;
        if (diff > 0) this._trade(c, 'buy', t, fakeAddr(r), Math.max(0.05, diff));
        else this._trade(c, 'sell', t, fakeAddr(r), Math.min(c.solIn * 0.25, -diff + 0.05));
      }
      c.holders = Math.round(12 + solIn * 2.3 + r() * 40);
      return c;
    });
    this.timer = setInterval(() => this._tick(), 2200);
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(ev) { this.listeners.forEach((f) => f(ev)); }
  // records one trade; amount in SOL (buy: SOL in; sell: SOL-equivalent out)
  _trade(c, side, ts, who, solAmt) {
    if (!(solAmt > 0)) return null;
    const fee = feeAt(c, ts) / 100;
    let tokens;
    const pm = pool(c);
    if (side === 'buy') { const net = solAmt * (1 - fee); tokens = pm.buyOut(c.solIn, net); c.solIn += net; }
    else {
      const pNow = pm.price(c.solIn); tokens = solAmt / pNow;
      const out = Math.min(pm.sellOut(c.solIn, tokens), c.solIn - pm.minSolIn); c.solIn -= out; solAmt = out * (1 - fee);
    }
    c.creatorFees = (c.creatorFees || 0) + solAmt * fee;
    const p = pm.price(c.solIn);
    if (Date.now() - ts < 86400e3) c.vol24 += solAmt;
    const tr = { ts, side, sol: solAmt, tokens, who, price: p };
    c.trades.unshift(tr); if (c.trades.length > 40) c.trades.pop();
    c.history.push({ ts, price: p }); if (c.history.length > 400) c.history.shift();
    return tr;
  }
  _tick() {
    const r = Math.random;
    const pool = this.coins.slice().sort((a, b) => b.createdAt - a.createdAt);
    // newer coins trade more
    const c = pool[Math.min(pool.length - 1, Math.floor(r() ** 2 * pool.length))];
    const buy = r() < 0.62;
    const amt = buy ? 0.05 + r() ** 2 * 3 : Math.min(c.solIn * 0.15, 0.05 + r() * 1.5);
    if (amt <= 0.01) return;
    this._trade(c, buy ? 'buy' : 'sell', Date.now(), fakeAddr(r), amt);
    if (buy && r() < 0.3) c.holders++;
    this._emit({ type: 'trade', mint: c.mint });
  }
  async config() { return { mode: 'demo', cluster: 'demo', solUsd: 180, platformFeeSol: 0.02 }; }
  async listCoins() { return this.coins.map(view); }
  async getCoin(mint) { const c = this.coins.find((x) => x.mint === mint); return c ? view(c) : null; }
  async connect() { return { address: this.walletAddr, balance: this.balance }; }
  async balanceOf() { return this.balance; }
  holding(mint) { return this.holdings[mint] || 0; }
  async launch(f, step) {
    const need = 0.05 + (f.venue === 'pumpswap' ? f.seedSol : 0);
    if (this.balance < need) throw new Error(`You need about ${need.toFixed(2)} SOL. The demo wallet has ${this.balance.toFixed(2)}.`);
    step(0); await sleep(900); step(1); await sleep(1100); step(2); await sleep(900); step(3); await sleep(1300);
    const mint = fakeAddr(rng(Date.now())).slice(0, 40) + 'lean';
    const c = { mint, name: f.name, symbol: f.symbol, description: f.description, image: f.image, creator: this.walletAddr,
      pool: fakeAddr(rng(Date.now() + 1)), createdAt: Date.now(), venue: f.venue, seedSol: f.venue === 'pumpswap' ? f.seedSol : 0,
      startMcapSol: f.venue === 'pumpswap' ? f.seedSol : f.startMcapSol, fees: f.fees,
      solIn: 0, vol24: 0, holders: 1, trades: [], history: [], twitter: f.twitter, telegram: f.telegram, website: f.website, creatorFees: 0 };
    c.p0 = P.p0(c.startMcapSol); c.history.push({ ts: c.createdAt, price: c.p0 });
    this.coins.unshift(c); this.balance -= 0.035 + c.seedSol;
    step(4); this._emit({ type: 'launch', mint });
    // a few early buyers so the page comes alive
    [1800, 3800, 6500].forEach((ms) => setTimeout(() => { this._trade(c, 'buy', Date.now(), fakeAddr(Math.random), 0.4 + Math.random() * 1.6); c.holders++; this._emit({ type: 'trade', mint }); }, ms));
    return { mint };
  }
  async quote(mint, side, amount) {
    const c = this.coins.find((x) => x.mint === mint); const fee = feeAt(c) / 100;
    if (side === 'buy') return { out: pool(c).buyOut(c.solIn, amount * (1 - fee)), fee };
    return { out: pool(c).sellOut(c.solIn, amount) * (1 - fee), fee };
  }
  async trade(mint, side, amount) {
    const c = this.coins.find((x) => x.mint === mint);
    if (side === 'buy') {
      if (amount > this.balance) throw new Error('Not enough SOL in the demo wallet.');
      const tr = this._trade(c, 'buy', Date.now(), this.walletAddr, amount);
      this.balance -= amount; this.holdings[mint] = (this.holdings[mint] || 0) + tr.tokens; c.holders++;
      this._emit({ type: 'trade', mint }); return tr;
    }
    const have = this.holdings[mint] || 0; if (amount > have + 1e-6) throw new Error(`You only hold ${compact(have)} ${c.symbol}.`);
    const pNow = pool(c).price(c.solIn);
    const tr = this._trade(c, 'sell', Date.now(), this.walletAddr, amount * pNow);
    this.balance += tr.sol; this.holdings[mint] = have - amount; this._emit({ type: 'trade', mint }); return tr;
  }
  async claim(mint) {
    const c = this.coins.find((x) => x.mint === mint); const amt = c.creatorFees || 0;
    await sleep(700); this.balance += amt; c.creatorFees = 0; return { amount: amt };
  }
}
function view(c) {
  const priceSol = pool(c).price(c.solIn);
  const dayAgo = Date.now() - 86400e3;
  const ref = c.history.find((h) => h.ts >= dayAgo) || c.history[0] || { price: c.p0 };
  return { ...c, priceSol, mcapSol: priceSol * SUPPLY, change24: ((priceSol / ref.price) - 1) * 100, feePct: feeAt(c) };
}

// ---------- live backend ----------
class LiveApi {
  constructor(cfg) { this.cfg = cfg; this.listeners = new Set(); this.holdings = {}; }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  get web3() { if (!window.solanaWeb3) throw new Error('web3.js failed to load. Check your connection.'); return window.solanaWeb3; }
  get conn() { return (this._conn ||= new this.web3.Connection(this.cfg.rpc, 'confirmed')); }
  provider() {
    const p = window.phantom?.solana || window.solflare || window.backpack?.solana || window.solana;
    if (!p) { const e = new Error('No Solana wallet found. Install Phantom, Solflare or Backpack.'); e.noWallet = true; throw e; }
    return p;
  }
  async api(path, body) {
    const res = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `Request failed (${res.status})`);
    return j;
  }
  async config() { return this.cfg; }
  async listCoins() { return (await this.api('/api/coins')).coins.map(liveView); }
  async getCoin(mint) { const j = await this.api(`/api/coins/${mint}`).catch(() => null); return j ? liveView(j.coin) : null; }
  async connect() {
    const p = this.provider(); const r = await p.connect();
    this.addr = (r?.publicKey || p.publicKey).toString();
    return { address: this.addr, balance: await this.balanceOf() };
  }
  async balanceOf() { return (await this.conn.getBalance(new this.web3.PublicKey(this.addr))) / 1e9; }
  holding(mint) { return this.holdings[mint] || 0; }
  async loadHolding(mint) {
    if (!this.addr) return 0;
    const r = await this.conn.getParsedTokenAccountsByOwner(new this.web3.PublicKey(this.addr), { mint: new this.web3.PublicKey(mint) });
    this.holdings[mint] = r.value.reduce((a, x) => a + (x.account.data.parsed.info.tokenAmount.uiAmount || 0), 0);
    return this.holdings[mint];
  }
  // Wallet signs first, then the extra keypair (Phantom's recommended order), then we send.
  async signSend(b64, extra = []) {
    const { Transaction } = this.web3;
    const tx = Transaction.from(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const signed = await this.provider().signTransaction(tx);
    if (extra.length) signed.partialSign(...extra);
    const sig = await this.conn.sendRawTransaction(signed.serialize(), { skipPreflight: false });
    const bh = await this.conn.getLatestBlockhash();
    const res = await this.conn.confirmTransaction({ signature: sig, ...bh }, 'confirmed');
    if (res.value.err) throw new Error(`Transaction failed: ${JSON.stringify(res.value.err)}`);
    return sig;
  }
  async launch(f, step) {
    const { Keypair } = this.web3;
    const mintKp = Keypair.generate(); const nftKp = Keypair.generate();
    step(0);
    const prep = await this.api('/api/launch/prepare', { ...f, creator: this.addr, mint: mintKp.publicKey.toBase58() });
    step(1); await this.signSend(prep.tokenTx, [mintKp]);
    step(2);
    const pool = await this.api('/api/launch/pool', { launchId: prep.launchId, positionNft: nftKp.publicKey.toBase58() });
    step(3); await this.signSend(pool.poolTx, f.venue === 'pumpswap' ? [] : [nftKp]);
    // RPC nodes can lag a few seconds behind the wallet, so keep asking instead of failing.
    const confirm = async () => { for (let i = 0; i < 15; i++) {
      try { const d = await this.api('/api/launch/confirm', { launchId: prep.launchId }); if (d.coin || d.lockTx) return d; } catch (e) { if (i === 14) throw e; }
      await new Promise((r) => setTimeout(r, 2000)); } return {}; };
    let done = await confirm();
    if (done.lockTx) {
      await this.signSend(done.lockTx);
      for (let i = 0; i < 15 && !done.coin; i++) { await new Promise((r) => setTimeout(r, 2000)); done = await confirm(); }
    }
    if (!done.coin) throw new Error('Your pool is live, but the listing is still catching up. It will appear on the site within a minute or two.');
    step(4);
    return { mint: done.coin.mint };
  }
  async _jupQuote(mint, side, amount, decimals = 6) {
    const SOL = 'So11111111111111111111111111111111111111112';
    const [inM, outM, raw] = side === 'buy' ? [SOL, mint, Math.floor(amount * 1e9)] : [mint, SOL, Math.floor(amount * 10 ** decimals)];
    const u = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${inM}&outputMint=${outM}&amount=${raw}&slippageBps=300`;
    const q = await (await fetch(u)).json();
    if (q.error || !q.outAmount) {
      if (side === 'sell') throw new Error('Too small to sell: this amount is worth less than 0.000001 SOL (leftover dust from an earlier sell).');
      throw new Error('No route yet. New pools can take a minute to show up on Jupiter.');
    }
    return q;
  }
  async quote(mint, side, amount) {
    const q = await this._jupQuote(mint, side, amount);
    return { out: side === 'buy' ? q.outAmount / 1e6 : q.outAmount / 1e9, fee: null, raw: q };
  }
  async trade(mint, side, amount) {
    const q = await this._jupQuote(mint, side, amount);
    const { swapTransaction } = await (await fetch('https://lite-api.jup.ag/swap/v1/swap', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteResponse: q, userPublicKey: this.addr, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }),
    })).json();
    const vtx = this.web3.VersionedTransaction.deserialize(Uint8Array.from(atob(swapTransaction), (c) => c.charCodeAt(0)));
    const { signature } = await this.provider().signAndSendTransaction(vtx);
    return { sig: signature, sol: side === 'buy' ? amount : q.outAmount / 1e9, tokens: side === 'buy' ? q.outAmount / 1e6 : amount };
  }
  async claim(mint) {
    const j = await this.api(`/api/coins/${mint}/claim`, { owner: this.addr });
    const sig = await this.signSend(j.tx); return { sig, amount: null };
  }
}
function liveView(c) {
  const d = c.market || {};
  const p0 = P.p0(c.startMcapSol);
  return { ...c, venue: c.venue || 'meteora', p0, trades: [], history: [], priceSol: d.priceSol ?? p0, mcapSol: (d.priceSol ?? p0) * SUPPLY,
    change24: d.change24 ?? 0, vol24: d.vol24Sol ?? 0, solIn: d.liquiditySol ?? 0, holders: d.holders ?? null, feePct: feeAt(c) };
}

// ---------- shell ----------
function header() {
  const route = location.hash.split('/')[1] || '';
  const w = state.wallet;
  const O = OFFICIAL;
  return `<div class="official"><div class="wrap"><span>Official token <b>$${O.symbol}</b></span>
    <span class="mono ca-full">${O.mint}</span><span class="mono ca-short">${short(O.mint, 6)}</span>
    <button class="copy" data-copy-ca="${O.mint}">Copy CA</button>
    <a href="https://dexscreener.com/solana/${O.mint}" target="_blank" rel="noopener">Chart</a>
    <a href="https://pump.fun/coin/${O.mint}" target="_blank" rel="noopener">pump.fun</a></div></div>
  <header class="top"><div class="wrap">
    <a class="brand" href="#/" aria-label="leanlaunch home">${MARK(30)}<span class="word">lean<b>launch</b></span></a>
    <nav class="nav" aria-label="Main">
      <a href="#/" class="${route === '' || route === 'coin' ? 'on' : ''}">Coins</a>
      <a href="#/create" class="keep ${route === 'create' ? 'on' : ''}">Launch</a>
      <a href="#/how" class="${route === 'how' ? 'on' : ''}">How it works</a>
    </nav>
    <a class="icon-btn" href="${X_URL}" target="_blank" rel="noopener" aria-label="leanlaunch on X">${ICON.x}</a>
    ${state.mode === 'demo' ? '<span class="demo-pill" title="Simulated coins and wallet. Nothing touches the chain.">Demo</span>' : ''}
    ${state.mode === 'preview' ? '<span class="demo-pill" title="Launches are not open yet.">Coming soon</span>' : `<button class="btn ${w ? '' : 'primary'}" id="walletBtn">${w ? `<span class="mono">${short(w.address)}</span><span class="muted">${w.balance.toFixed(2)} SOL</span>` : 'Connect wallet'}</button>`}
  </div></header>`;
}
function footer() {
  return `<footer class="foot"><div class="wrap">
    <span>leanlaunch · launch on Meteora or PumpSwap · no curve, no migration · <a class="up" href="${X_URL}" target="_blank" rel="noopener">@leanlaunchsol</a></span>
    <span>Not financial advice. Memecoins are risky; only use money you can lose.</span>
  </div></footer>`;
}
async function connectWallet() {
  try { state.wallet = await state.api.connect(); paintHeader(); toast(state.mode === 'demo' ? 'Demo wallet connected' : 'Wallet connected'); }
  catch (e) { if (e.noWallet) getWalletModal(); else toast(e.message); }
}
function getWalletModal() {
  const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  const here = encodeURIComponent(location.href);
  const links = mobile
    ? [['Open in Phantom', `https://phantom.app/ul/browse/${here}?ref=${encodeURIComponent(location.origin)}`], ['Open in Solflare', `https://solflare.com/ul/v1/browse/${here}?ref=${encodeURIComponent(location.origin)}`]]
    : [['Get Phantom', 'https://phantom.com/download'], ['Get Solflare', 'https://solflare.com/download']];
  const m = modal(`<h2>You need a Solana wallet</h2>
    <p class="muted" style="margin:0 0 16px">${mobile ? 'Open leanlaunch inside a wallet app to connect.' : 'Install a wallet extension, create a wallet, then come back and press Connect wallet.'} Your keys stay in your wallet. leanlaunch never sees them.</p>
    <div style="display:grid;gap:10px">${links.map(([l, u]) => `<a class="btn primary big block" href="${u}" target="_blank" rel="noopener">${l}</a>`).join('')}
    <button class="btn block" id="gwClose">Close</button></div>`);
  $('#gwClose', m).onclick = () => m.remove();
}
async function refreshBalance() { if (state.wallet) { state.wallet.balance = await state.api.balanceOf(); paintHeader(); } }
function paintHeader() {
  const h = $('header.top'); if (!h) return;
  h.outerHTML = header(); if ($('#walletBtn')) $('#walletBtn').onclick = () => (state.wallet ? null : connectWallet());
}

// ---------- views ----------
async function viewHome(root) {
  const coins = await state.api.listCoins(); state.coins = coins;
  const totalVol = coins.reduce((a, c) => a + (c.vol24 || 0), 0);
  root.innerHTML = `<main class="wrap">
    <section class="hero">
      <div>
        <h1>Launch straight<br>to the <em>DEX</em>.</h1>
        <p>No bonding curve. No migration. Your coin goes straight into a real DEX pool, on Meteora or on pump.fun's PumpSwap, and it's tradable from the first block.</p>
        <div class="ctas"><a class="btn primary big" href="#/create">Launch a coin</a><a class="btn big" href="#coins">Browse coins</a></div>
      </div>
      <div class="compare" aria-label="How leanlaunch differs from bonding-curve launchpads">
        <div class="row"><span class="lbl">Bonding curve</span><div class="flow"><span>Mint</span><i>→</i><span>Curve</span><i>→</i><span>Fill</span><i>→</i><span>Migrate</span><i>→</i><span>DEX</span></div></div>
        <div class="row"><span class="lbl">leanlaunch</span><div class="flow good"><span>Mint</span><i>→</i><span>DEX</span></div></div>
        <div class="row"><span class="lbl">Trades on</span><div class="flow"><span>Meteora</span><span>PumpSwap</span></div></div>
        <div class="row"><span class="lbl">Liquidity</span><div class="badge-lock">${ICON.lock} LP locked or burned at launch. Nobody can pull it.</div></div>
      </div>
    </section>
    ${state.mode === 'preview' ? `<section class="stats" aria-label="What to expect">
      <div class="stat"><div class="k">Status</div><div class="v">Coming soon</div></div>
      <div class="stat"><div class="k">Pools</div><div class="v">Meteora · PumpSwap</div></div>
      <div class="stat"><div class="k">LP at launch</div><div class="v">Locked or burned</div></div>
      <div class="stat"><div class="k">Migrations needed</div><div class="v">0</div></div>
    </section>` : `<section class="stats" aria-label="Platform stats">
      <div class="stat"><div class="k">Coins launched</div><div class="v" id="stCoins">${coins.length}</div></div>
      <div class="stat"><div class="k">24h volume</div><div class="v" id="stVol">${usd(totalVol)}</div></div>
      <div class="stat"><div class="k">LP locked or burned</div><div class="v">100%</div></div>
      <div class="stat"><div class="k">Migrations needed</div><div class="v">0</div></div>
    </section>`}
    <section id="coins">
      <div class="bar">
        <div class="tabs" role="tablist" aria-label="Sort coins">
          ${[['new', 'New'], ['trending', 'Trending'], ['top', 'Top mcap']].map(([k, l]) => `<button role="tab" aria-selected="${state.tab === k}" class="${state.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}
        </div>
        <label class="search">${ICON.search}<span class="sr">Search coins</span><input id="q" placeholder="Search name, ticker or address" value="${esc(state.q)}"></label>
      </div>
      <div class="grid" id="grid"></div>
    </section>
  </main>${footer()}`;
  $$('[data-tab]').forEach((b) => (b.onclick = () => { state.tab = b.dataset.tab; $$('[data-tab]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); }); paintGrid(); }));
  $('#q').oninput = (e) => { state.q = e.target.value; paintGrid(); };
  paintGrid();
  return { async refresh() { state.coins = await state.api.listCoins(); paintGrid(); if (!$('#stCoins')) return; $('#stCoins').textContent = state.coins.length; $('#stVol').textContent = usd(state.coins.reduce((a, c) => a + (c.vol24 || 0), 0)); } };
}
function paintGrid() {
  const g = $('#grid'); if (!g) return;
  const q = state.q.trim().toLowerCase();
  let list = state.coins.filter((c) => !q || c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q) || c.mint.toLowerCase().includes(q));
  list.sort(state.tab === 'new' ? (a, b) => b.createdAt - a.createdAt : state.tab === 'top' ? (a, b) => b.mcapSol - a.mcapSol : (a, b) => b.vol24 - a.vol24);
  if (!list.length) { g.innerHTML = `<div class="empty">${q ? 'No coins match that search.' : (state.mode === 'preview' ? `No coins yet. Launches open soon. <a class="up" href="${X_URL}" target="_blank" rel="noopener">Follow @leanlaunchsol</a> for the date.` : 'No coins yet. <a class="up" href="#/create">Launch the first one.</a>')}</div>`; return; }
  g.innerHTML = list.map((c) => {
    const isNew = Date.now() - c.createdAt < 15 * 60e3;
    return `<a class="card" href="#/coin/${c.mint}">
      <div class="head">${coinAv(c)}<div style="min-width:0"><div class="name">${esc(c.name)}</div><div class="tick">$${esc(c.symbol)} · ${ago(c.createdAt)}</div></div></div>
      <p class="desc">${esc(c.description || '')}</p>
      <div class="tags">${isNew ? '<span class="tag new">New</span>' : ''}<span class="tag live">${VENUES[c.venue] || 'On DEX'}</span><span class="tag">${c.venue === 'pumpswap' ? 'LP burned' : 'LP locked'}</span>${c.venue !== 'pumpswap' && c.feePct > 1.01 ? `<span class="tag">Fee ${c.feePct.toFixed(1)}%</span>` : ''}</div>
      <div class="nums"><div><div class="dim" style="font-size:12px">Market cap</div><div class="mc">${usd(c.mcapSol)}</div></div>
      <div class="${c.change24 >= 0 ? 'up' : 'down'}" style="font-weight:700">${c.change24 >= 0 ? '+' : ''}${c.change24.toFixed(1)}%</div></div>
    </a>`;
  }).join('');
}

function viewCreate(root) {
  const f = { name: '', symbol: '', description: '', image: null, twitter: '', telegram: '', website: '', venue: 'meteora', startMcapSol: 30, seedSol: 1, fees: { ...DEFAULT_FEES }, ack: false };
  root.innerHTML = `<main class="wrap">
    <h1 class="page-h">Launch a coin</h1>
    <p class="page-sub">Two wallet approvals and your coin is live on a real DEX pool. No curve to fill, nothing to migrate.</p>
    ${state.mode === 'preview' ? `<div class="notice" role="status">Launches aren't open yet. You can look around the form, but nothing can be launched. <a class="up" href="${X_URL}" target="_blank" rel="noopener">Follow @leanlaunchsol</a> for the date.</div>` : ''}
    <div class="two">
      <form class="panel" id="form" novalidate>
        <div class="field"><label for="img">Image</label>
          <label class="drop" for="img"><div class="av" id="imgPrev">${ICON.image}</div><div><div style="font-weight:600">Upload an image</div><div class="hint">PNG, JPG, GIF or WebP · square · up to 1 MB</div></div></label>
          <input type="file" id="img" accept="image/png,image/jpeg,image/gif,image/webp" class="sr">
        </div>
        <div class="row2">
          <div class="field"><label for="name">Name</label><input id="name" maxlength="32" placeholder="Floor Is Lava" required></div>
          <div class="field"><label for="symbol">Ticker</label><input id="symbol" maxlength="10" placeholder="LAVA" required style="text-transform:uppercase"></div>
        </div>
        <div class="field"><label for="desc">Description</label><textarea id="desc" maxlength="280" placeholder="What's the story?"></textarea></div>
        <div class="row3">
          <div class="field"><label for="tw">X / Twitter</label><input id="tw" placeholder="https://x.com/…"></div>
          <div class="field"><label for="tg">Telegram</label><input id="tg" placeholder="https://t.me/…"></div>
          <div class="field"><label for="web">Website</label><input id="web" placeholder="https://…"></div>
        </div>
        <div class="field"><label id="vLbl">Where it trades</label>
          <div class="venues" role="radiogroup" aria-labelledby="vLbl">
            <button type="button" role="radio" aria-checked="true" class="venue on" data-venue="meteora"><b>Meteora</b><span>0 SOL needed · price floor · anti-snipe fee · creator earns fees</span></button>
            <button type="button" role="radio" aria-checked="false" class="venue" data-venue="pumpswap"><b>PumpSwap</b><span>pump.fun's DEX · you add the SOL side · LP burned</span></button>
          </div>
        </div>
        <div id="metOpts">
        <div class="field"><label id="mcLbl">Starting market cap</label>
          <div class="chips" role="radiogroup" aria-labelledby="mcLbl">${[15, 30, 60, 120].map((v) => `<button type="button" role="radio" aria-checked="${v === 30}" class="chip ${v === 30 ? 'on' : ''}" data-mc="${v}">${v} SOL</button>`).join('')}<label class="chip custom"><input id="mcCustom" type="number" inputmode="decimal" min="5" max="1000" step="1" placeholder="Custom" aria-label="Custom starting market cap in SOL"> SOL</label></div>
          <span class="hint">Sets the launch price and the floor. Higher = deeper, slower-moving launch.</span>
        </div>
        <details class="adv"><summary>Anti-snipe settings</summary>
          <div class="field"><label id="fLbl">Fee at launch</label><div class="chips" role="radiogroup" aria-labelledby="fLbl">${[[1, 'Off'], [5, '5%'], [10, '10%'], [25, '25%']].map(([v, l]) => `<button type="button" role="radio" aria-checked="${v === 10}" class="chip ${v === 10 ? 'on' : ''}" data-fee="${v}">${l}</button>`).join('')}</div></div>
          <div class="field"><label id="dLbl">Decays to 1% over</label><div class="chips" role="radiogroup" aria-labelledby="dLbl">${[[15, '15s'], [30, '30s'], [60, '60s']].map(([v, l]) => `<button type="button" role="radio" aria-checked="${v === 30}" class="chip ${v === 30 ? 'on' : ''}" data-decay="${v}">${l}</button>`).join('')}</div></div>
        </details>
        </div>
        <div id="psOpts" hidden>
          <div class="field"><label id="sLbl">Your SOL in the pool</label>
            <div class="chips" role="radiogroup" aria-labelledby="sLbl">${[0.1, 0.25, 0.5, 1, 5, 10, 30].map((v) => `<button type="button" role="radio" aria-checked="${v === 1}" class="chip ${v === 1 ? 'on' : ''}" data-seed="${v}">${v} SOL</button>`).join('')}</div>
            <span class="hint">PumpSwap pools need both sides. With your whole supply in the pool, the starting market cap equals the SOL you put in. Under 1 SOL is cheap to launch but thin: early buys and sells move the price a lot.</span>
          </div>
        </div>
        <label class="check"><input type="checkbox" id="ack"> <span id="ackTxt"></span></label>
        <button class="btn primary big block" id="go" type="submit" disabled>Launch coin</button>
      </form>
      <aside style="display:flex;flex-direction:column;gap:16px">
        <div class="panel"><h3>Preview</h3><div id="pv"></div></div>
        <div class="panel"><h3>Launch summary</h3><div id="sum"></div>
          <p class="note" style="margin:14px 0 0" id="sumNote"></p>
        </div>
      </aside>
    </div></main>${footer()}`;

  const paint = () => {
    const ps = f.venue === 'pumpswap';
    const mcap = ps ? f.seedSol : f.startMcapSol; const p0 = P.p0(mcap);
    const fee = (0.03 + (state.cfg.platformFeeSol || 0));
    $('#metOpts').hidden = ps; $('#psOpts').hidden = !ps;
    $('#ackTxt').textContent = ps
      ? `I understand my ${f.seedSol} SOL goes into the pool, the LP is burned so it can never be withdrawn, and the price can fall below launch.`
      : 'I understand the liquidity is locked forever and can never be withdrawn. Trading fees from it are still paid to me.';
    $('#sumNote').textContent = ps
      ? "Your whole supply and your SOL go into a PumpSwap pool, pump.fun's own DEX, and the LP tokens are burned. It trades like a graduated pump.fun coin from the first block, with no curve and no migration."
      : "Your whole supply goes into a one-sided Meteora DAMM v2 pool that starts at your launch price. There's no SOL in it for anyone to dump into below that price, so the launch price is the floor.";
    const c = { mint: f.symbol || 'preview', name: f.name || 'Your coin', symbol: (f.symbol || 'TICKER').toUpperCase(), description: f.description || 'Your description shows here.', image: f.image, createdAt: Date.now(), mcapSol: mcap, change24: 0 };
    $('#pv').innerHTML = `<div class="card" style="pointer-events:none"><div class="head">${coinAv(c)}<div><div class="name">${esc(c.name)}</div><div class="tick">$${esc(c.symbol)} · just now</div></div></div>
      <p class="desc">${esc(c.description)}</p><div class="tags"><span class="tag new">New</span><span class="tag live">${VENUES[f.venue]}</span><span class="tag">${ps ? 'LP burned' : 'LP locked'}</span></div>
      <div class="nums"><div><div class="dim" style="font-size:12px">Market cap</div><div class="mc">${usd(c.mcapSol)}</div></div></div></div>`;
    const solTo10x = ps ? f.seedSol * (Math.sqrt(10) - 1) : P.solFor(p0, 10);
    $('#sum').innerHTML = (ps ? [
      ['Supply', '1,000,000,000 (fixed, mint revoked)'],
      ['Launch price', `${price(p0)} SOL`],
      ['Starting market cap', `${f.seedSol} SOL · ${usd(f.seedSol)}`],
      ['SOL of buys to 10x', `≈ ${solTo10x.toFixed(1)} SOL`],
      ['Pool', "PumpSwap (pump.fun's DEX)"],
      ['Liquidity', 'LP burned forever'],
      ['Price floor', 'None: can trade below launch'],
      ['Creator fees', 'None (LP fees deepen the pool)'],
      ['Your cost', `≈ ${(f.seedSol + fee).toFixed(3)} SOL (your liquidity + rent${state.cfg.platformFeeSol ? ' + platform fee' : ''})`],
    ] : [
      ['Supply', '1,000,000,000 (fixed, mint revoked)'],
      ['Launch price', `${price(p0)} SOL`],
      ['Starting market cap', `${f.startMcapSol} SOL · ${usd(f.startMcapSol)}`],
      ['SOL of buys to 10x', `≈ ${solTo10x.toFixed(1)} SOL`],
      ['Anti-snipe fee', f.fees.startBps <= 100 ? 'Off (1% from the first block)' : `${f.fees.startBps / 100}% → 1% over ${secLabel(f.fees.seconds)}`],
      ['Pool', 'Meteora DAMM v2, one-sided'],
      ['Liquidity', 'Locked forever'],
      ['Your cost', `≈ ${fee.toFixed(3)} SOL (rent${state.cfg.platformFeeSol ? ' + platform fee' : ''})`],
    ]).map(([k, v]) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`).join('');
    const ok = f.name.trim() && /^[A-Z0-9]{2,10}$/.test(f.symbol) && f.ack;
    $('#go').disabled = !ok || state.mode === 'preview';
    if (state.mode === 'preview') $('#go').textContent = 'Launches open soon';
  };
  const bind = (id, key, fn = (v) => v) => ($('#' + id).oninput = (e) => { f[key] = fn(e.target.value); paint(); });
  bind('name', 'name'); bind('symbol', 'symbol', (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')); bind('desc', 'description');
  bind('tw', 'twitter'); bind('tg', 'telegram'); bind('web', 'website');
  $('#symbol').addEventListener('input', (e) => (e.target.value = f.symbol));
  $('#ack').onchange = (e) => { f.ack = e.target.checked; paint(); };
  const radio = (attr, set) => $$(`[data-${attr}]`).forEach((b) => (b.onclick = () => { $$(`[data-${attr}]`).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); }); set(Number(b.dataset[attr])); paint(); }));
  $$('[data-venue]').forEach((b) => (b.onclick = () => {
    f.venue = b.dataset.venue; f.ack = false; $('#ack').checked = false;
    $$('[data-venue]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); }); paint();
  }));
  radio('seed', (v) => { f.seedSol = v; f.ack = false; $('#ack').checked = false; });
  radio('mc', (v) => { f.startMcapSol = v; $('#mcCustom').value = ''; });
  $('#mcCustom').oninput = (e) => {
    const v = Math.round(Number(e.target.value));
    if (v >= 5 && v <= 1000) { f.startMcapSol = v; $$('[data-mc]').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-checked', 'false'); }); paint(); }
  }; radio('fee', (v) => { f.fees.startBps = v * 100; f.fees.periods = feePeriods(f.fees.startBps, f.fees.seconds); }); radio('decay', (v) => { f.fees.seconds = v; f.fees.periods = feePeriods(f.fees.startBps, f.fees.seconds); });
  $('#img').onchange = (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (file.size > 1_000_000) { toast('Image must be under 1 MB'); return; }
    const rd = new FileReader(); rd.onload = () => { f.image = rd.result; $('#imgPrev').innerHTML = `<img src="${f.image}" alt="Uploaded image">`; paint(); }; rd.readAsDataURL(file);
  };
  $('#form').onsubmit = async (e) => {
    e.preventDefault();
    if (!state.wallet) { await connectWallet(); if (!state.wallet) return; }
    const steps = ['Preparing your token', 'Approve: create token & fix supply', 'Preparing your pool',
      f.venue === 'pumpswap' ? 'Approve: open PumpSwap pool & burn LP' : 'Approve: open pool & lock liquidity', `Live on ${VENUES[f.venue]}`];
    const m = modal(`<h2>Launching $${esc(f.symbol)}</h2><p class="muted" style="margin:0">Keep this tab open. Your wallet will ask you to approve two or three times.</p>
      <ol class="prog">${steps.map((s, i) => `<li data-s="${i}"><span class="dot">${i + 1}</span>${s}</li>`).join('')}</ol><div id="mEnd"></div>`);
    const step = (i) => $$('.prog li', m).forEach((li, k) => { li.className = k < i ? 'done' : k === i ? 'active' : ''; if (k < i) li.querySelector('.dot').textContent = '✓'; });
    try {
      const { mint } = await state.api.launch({ ...f, name: f.name.trim(), description: f.description.trim() }, step);
      step(5); await refreshBalance();
      $('#mEnd', m).innerHTML = `<a class="btn primary big block" href="#/coin/${mint}">Open your coin</a>`;
      $('#mEnd a', m).onclick = () => m.remove();
    } catch (err) {
      $('#mEnd', m).innerHTML = `<p class="down" style="margin:0 0 12px">${esc(err.message)}</p><button class="btn block">Close</button>`;
      $('#mEnd button', m).onclick = () => m.remove();
    }
  };
  paint();
  return {};
}
function modal(html) {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(bg); return bg;
}

async function viewCoin(root, mint) {
  let c = await state.api.getCoin(mint);
  if (!c) { root.innerHTML = `<main class="wrap"><div class="empty" style="margin:60px 0">Coin not found. <a class="up" href="#/">Back to coins</a></div></main>`; return {}; }
  let side = 'buy';
  const links = [['X', c.twitter], ['Telegram', c.telegram], ['Website', c.website]].filter(([, u]) => /^https?:\/\//.test(u || ''));
  const scan = state.mode === 'live' ? `https://solscan.io/token/${c.mint}${state.cfg.cluster === 'devnet' ? '?cluster=devnet' : ''}` : null;
  root.innerHTML = `<main class="wrap">
    <div class="coin-top">${coinAv(c, 'lg')}
      <div style="flex:1;min-width:240px"><h1>${esc(c.name)} <span class="muted" style="font-weight:600">$${esc(c.symbol)}</span></h1>
        <div class="ca"><span class="mono dim">${short(c.mint, 6)}</span><button class="copy" id="cp">Copy CA</button>
        ${scan ? `<a class="copy" href="${scan}" target="_blank" rel="noopener">Solscan ${ICON.ext}</a>` : ''}
        ${links.map(([l, u]) => `<a class="copy" href="${esc(u)}" target="_blank" rel="noopener nofollow">${l} ${ICON.ext}</a>`).join('')}</div>
      </div>
      <div class="tags"><span class="tag live">${VENUES[c.venue] || 'On DEX'}</span><span class="tag">${c.venue === 'pumpswap' ? 'LP burned' : 'LP locked'}</span><span class="tag">No curve</span></div>
    </div>
    <div class="coin-grid">
      <section>
        <div class="kpis" id="kpis"></div>
        <div class="chart" id="chart"></div>
        <div class="panel trades" id="tradesWrap"><h3>Recent trades</h3><div id="trades"></div></div>
        ${c.description ? `<div class="panel" style="margin-top:16px"><h3>About</h3><p class="muted" style="margin:0">${esc(c.description)}</p></div>` : ''}
      </section>
      <aside style="display:flex;flex-direction:column;gap:16px">
        <div class="panel">
          <div class="side" role="tablist" aria-label="Buy or sell"><button role="tab" class="buy on" data-side="buy" aria-selected="true">Buy</button><button role="tab" class="sell" data-side="sell" aria-selected="false">Sell</button></div>
          <label class="amt"><span class="sr" id="amtLbl">Amount</span><input id="amt" inputmode="decimal" value="0.5" aria-labelledby="amtLbl"><span class="muted" id="unit" style="font-weight:600">SOL</span></label>
          <div class="quick" id="quick"></div>
          <div class="kv"><span>You receive</span><span id="out">…</span></div>
          <div class="kv"><span>Fee right now</span><span id="feeNow"></span></div>
          <div class="fee-meter" aria-hidden="true"><div id="feeBar"></div></div>
          <button class="btn primary big block" id="tradeBtn" style="margin-top:16px">Buy $${esc(c.symbol)}</button>
          <p class="dim" style="font-size:12px;margin:10px 0 0" id="held"></p>
        </div>
        <div class="panel"><h3>Pool</h3><div id="poolInfo"></div></div>
        <div id="creatorBox"></div>
      </aside>
    </div></main>${footer()}`;

  $('#cp').onclick = () => { navigator.clipboard?.writeText(c.mint); toast('Contract address copied'); };
  const unitFor = () => (side === 'buy' ? 'SOL' : c.symbol);
  const paintQuick = () => {
    $('#quick').innerHTML = side === 'buy' ? [0.1, 0.5, 1, 5].map((v) => `<button data-q="${v}">${v}</button>`).join('')
      : [25, 50, 100].map((v) => `<button data-pct="${v}">${v}%</button>`).join('');
    $$('#quick [data-q]').forEach((b) => (b.onclick = () => { $('#amt').value = b.dataset.q; quote(); }));
    $$('#quick [data-pct]').forEach((b) => (b.onclick = () => { const h = state.api.holding(c.mint); $('#amt').value = +(h * b.dataset.pct / 100).toFixed(2); quote(); }));
  };
  $$('[data-side]').forEach((b) => (b.onclick = () => {
    side = b.dataset.side;
    $$('[data-side]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); });
    $('#unit').textContent = unitFor(); $('#tradeBtn').textContent = `${side === 'buy' ? 'Buy' : 'Sell'} $${c.symbol}`;
    $('#amt').value = side === 'buy' ? '0.5' : ''; paintQuick(); quote();
  }));
  let qid = 0;
  async function quote() {
    const amt = parseFloat($('#amt').value); const id = ++qid;
    if (!(amt > 0)) { $('#out').textContent = '—'; return; }
    try {
      const q = await state.api.quote(c.mint, side, amt); if (id !== qid) return;
      $('#out').textContent = side === 'buy' ? `${compact(q.out)} ${c.symbol}` : sol(q.out, 4);
    } catch (e) { if (id === qid) $('#out').textContent = e.message; }
  }
  $('#amt').oninput = quote;
  $('#tradeBtn').onclick = async () => {
    if (!state.wallet) { await connectWallet(); if (!state.wallet) return; }
    const amt = parseFloat($('#amt').value); if (!(amt > 0)) return toast('Enter an amount');
    const btn = $('#tradeBtn'); btn.disabled = true; const label = btn.textContent; btn.textContent = 'Confirm in wallet…';
    try {
      const tr = await state.api.trade(c.mint, side, amt);
      toast(side === 'buy' ? `Bought ${compact(tr.tokens)} ${c.symbol}` : `Sold for ${sol(tr.sol, 3)}`);
      await refreshBalance(); await refresh();
    } catch (e) { toast(e.message); }
    btn.disabled = false; btn.textContent = label;
  };

  function paintChart() {
    const el = $('#chart');
    if (state.mode === 'live') {
      if (!el.querySelector('iframe')) el.innerHTML = c.pool ? `<iframe title="${esc(c.symbol)} price chart" src="https://dexscreener.com/solana/${c.pool}?embed=1&theme=dark&trades=0&info=0"></iframe>` : '';
      return;
    }
    const h = c.history.length ? c.history : [{ ts: c.createdAt, price: c.p0 }];
    const pts = h.length === 1 ? [h[0], { ts: Date.now(), price: h[0].price }] : h.concat([{ ts: Date.now(), price: c.priceSol }]);
    const W = 800, H = 380, pad = 28;
    const t0 = pts[0].ts, t1 = pts[pts.length - 1].ts || t0 + 1;
    const maxP = Math.max(...pts.map((p) => p.price)) * 1.08, minP = Math.min(c.p0, ...pts.map((p) => p.price)) * 0.92;
    const x = (t) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (W - pad * 2);
    const y = (p) => H - pad - ((p - minP) / (maxP - minP)) * (H - pad * 2);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.ts).toFixed(1)} ${y(p.price).toFixed(1)}`).join(' ');
    const area = `${line} L${x(t1).toFixed(1)} ${H - pad} L${x(t0).toFixed(1)} ${H - pad} Z`;
    const fy = y(c.p0);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Price chart. Launch price ${price(c.p0)} SOL, now ${price(c.priceSol)} SOL">
      <path d="${area}" fill="#C6F432" fill-opacity=".08"/>
      <line x1="${pad}" x2="${W - pad}" y1="${fy}" y2="${fy}" stroke="#F4F6F2" stroke-opacity=".35" stroke-dasharray="6 6" vector-effect="non-scaling-stroke"/>
      <path d="${line}" fill="none" stroke="#C6F432" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
      <circle cx="${x(t1)}" cy="${y(c.priceSol)}" r="5" fill="#C6F432"/></svg>
      <span class="floor-lbl" style="top:calc(${(fy / H) * 100}% + 8px)">${c.venue === 'pumpswap' ? 'Launch price' : 'Launch floor'} · ${price(c.p0)} SOL</span>
      <span class="floor-lbl" style="top:12px;right:14px;left:auto;color:var(--accent)">${price(c.priceSol)} SOL</span>`;
  }
  function paintTrades() {
    if (state.mode === 'live') { $('#tradesWrap').innerHTML = `<h3>Trades</h3><p class="muted" style="margin:0">Live trades and holders are on <a class="up" href="https://dexscreener.com/solana/${c.pool}" target="_blank" rel="noopener">DexScreener</a> and <a class="up" href="${scan}" target="_blank" rel="noopener">Solscan</a>.</p>`; return; }
    if (!c.trades.length) { $('#trades').innerHTML = '<p class="muted" style="margin:0">No trades yet. Be the first.</p>'; return; }
    const first = $('#trades tbody tr')?.dataset.ts;
    $('#trades').innerHTML = `<table><thead><tr><th>Trader</th><th>Side</th><th>SOL</th><th>${esc(c.symbol)}</th><th>When</th></tr></thead><tbody>
      ${c.trades.slice(0, 10).map((t) => `<tr data-ts="${t.ts}" class="${first && t.ts > +first ? 'flash' : ''}"><td class="mono">${t.who === state.wallet?.address ? '<b class="up">you</b>' : short(t.who)}</td><td class="${t.side === 'buy' ? 'up' : 'down'}" style="font-weight:700">${t.side}</td><td>${t.sol.toFixed(3)}</td><td>${compact(t.tokens)}</td><td class="dim">${ago(t.ts)}</td></tr>`).join('')}</tbody></table>`;
  }
  function paintFee() {
    if (c.venue === 'pumpswap') { $('#feeNow').textContent = state.mode === 'demo' ? `${PUMPSWAP_FEE_PCT}% (PumpSwap)` : 'PumpSwap standard'; $('#feeBar').parentElement.hidden = true; return; }
    const f = c.fees || DEFAULT_FEES; const fee = feeAt(c);
    $('#feeNow').textContent = `${fee.toFixed(fee < 10 ? 2 : 1)}%${fee > f.endBps / 100 + 0.01 ? ' · decaying' : ''}`;
    $('#feeBar').style.width = `${Math.min(100, (fee / (f.startBps / 100)) * 100)}%`;
  }
  function paintSide() {
    paintFee();
    $('#kpis').innerHTML = [['Price', `${price(c.priceSol)} SOL`], ['Market cap', usd(c.mcapSol)], ['SOL in pool', `${compact(c.solIn)} SOL`], ['24h volume', usd(c.vol24)]]
      .map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
    const h0 = state.api.holding(c.mint); const h = h0 * (c.priceSol || 0) < 1e-6 ? 0 : h0;
    $('#held').textContent = h > 0 ? `You hold ${compact(h)} ${c.symbol}` : '';
    const ps = c.venue === 'pumpswap';
    $('#poolInfo').innerHTML = [['DEX', ps ? "PumpSwap (pump.fun's DEX)" : 'Meteora DAMM v2'], ['Bonding curve', 'None'], ['Migration', 'Not needed'],
      ['Liquidity', ps ? `LP burned · creator seeded ${c.seedSol} SOL` : 'Locked forever'],
      [ps ? 'Launch price' : 'Launch price (floor)', `${price(c.p0)} SOL`], ['Created', ago(c.createdAt)], ['Creator', `<span class="mono">${short(c.creator)}</span>`]]
      .map(([k, v]) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`).join('');
    const mine = state.wallet && state.wallet.address === c.creator && c.venue !== 'pumpswap';
    $('#creatorBox').innerHTML = mine ? `<div class="panel"><h3>Creator fees</h3>
      <div class="kv"><span>Unclaimed</span><span>${state.mode === 'demo' ? sol(c.creatorFees || 0, 4) : 'Check on claim'}</span></div>
      <button class="btn block" id="claim" style="margin-top:12px">Claim fees</button></div>` : '';
    $('#claim') && ($('#claim').onclick = async () => {
      try { const r = await state.api.claim(c.mint); toast(r.amount != null ? `Claimed ${sol(r.amount, 4)}` : 'Fees claimed'); await refreshBalance(); await refresh(); }
      catch (e) { toast(e.message); }
    });
  }
  async function refresh() {
    c = (await state.api.getCoin(mint)) || c;
    if (state.api.loadHolding && state.wallet) await state.api.loadHolding(c.mint).catch(() => {});
    paintSide(); paintChart(); paintTrades(); quote();
  }
  paintQuick(); paintSide(); paintChart(); paintTrades(); quote();
  if (state.api.loadHolding && state.wallet) state.api.loadHolding(c.mint).then(paintSide).catch(() => {});
  return { refresh, every: setInterval(paintFee, 1000) };
}

function viewHow(root) {
  root.innerHTML = `<main class="wrap">
    <h1 class="page-h">How it works</h1>
    <p class="page-sub">Bonding curves were a workaround for DEX pools that needed a price on day one. leanlaunch skips the curve and puts your coin straight into a real pool on Meteora or on pump.fun's PumpSwap.</p>
    <div class="steps">
      <div class="step"><div class="n">1</div><h3>Mint with a fixed supply</h3><p>1 billion tokens are minted to you and the mint authority is revoked in the same transaction. No freeze authority, ever.</p></div>
      <div class="step"><div class="n">2</div><h3>Pick where it trades</h3><p><b>Meteora:</b> the whole supply goes into a one-sided pool starting at your launch price, with zero SOL from you. <b>PumpSwap:</b> your supply plus the SOL you choose go into a pool on pump.fun's DEX.</p></div>
      <div class="step"><div class="n">3</div><h3>Lock or burn the LP</h3><p>On Meteora the LP is permanently locked and its fees go to you in SOL. On PumpSwap the LP tokens are burned. Either way, nobody can ever pull the liquidity.</p></div>
    </div>
    <section class="faq">
      <details open><summary>Meteora or PumpSwap?</summary><p>Meteora needs no SOL from you, has a hard price floor at launch, starts with a short anti-snipe fee and pays you trading fees. PumpSwap puts your coin on pump.fun's own DEX, where pump.fun traders already are, but you seed the SOL side yourself, there's no floor, and there are no creator fees.</p></details>
      <details><summary>Why is the Meteora launch price a floor?</summary><p>At launch the pool holds only your token and no SOL. Price can only rise as people buy, and sellers can only sell back into SOL that buyers put in. It can never trade below where it started.</p></details>
      <details><summary>What about snipers?</summary><p>On Meteora, each pool can start with a higher swap fee (10% by default) that fades to 1% within 15 to 60 seconds. Bots that buy the first block pay for it, and those fees go to the creator. Trackers show it as tax only until it fades. You can also turn it off.</p></details>
      <details><summary>Where can my coin be traded?</summary><p>Here, on Jupiter, in wallets with built-in swaps, and anywhere else that routes to Meteora or PumpSwap. It shows up on DexScreener and Birdeye like any other pool.</p></details>
      <details><summary>Who holds the keys?</summary><p>You do. Your browser creates the new token's keypair and your wallet signs every transaction. The leanlaunch server only builds unsigned transactions and never holds funds or keys.</p></details>
      <details><summary>What does it cost?</summary><p>About 0.03 SOL in rent for the token and pool accounts, plus network fees. PumpSwap launches also need the SOL you put in the pool${state.cfg.platformFeeSol ? ` and a ${state.cfg.platformFeeSol} SOL platform fee` : ''}.</p></details>
    </section>
  </main>${footer()}`;
  return {};
}

// ---------- router ----------
async function route() {
  if (state.view?.every) clearInterval(state.view.every);
  const [, page, arg] = location.hash.split('/');
  if (location.hash === '#coins') { $('#coins')?.scrollIntoView({ behavior: 'smooth' }); return; }
  const app = $('#app');
  app.innerHTML = header() + '<div id="view"></div>';
  if ($('#walletBtn')) $('#walletBtn').onclick = () => (state.wallet ? null : connectWallet());
  const root = $('#view');
  try {
    state.view = page === 'create' ? viewCreate(root) : page === 'coin' ? await viewCoin(root, arg) : page === 'how' ? viewHow(root) : await viewHome(root);
  } catch (e) { root.innerHTML = `<main class="wrap"><div class="empty" style="margin:60px 0">Something went wrong: ${esc(e.message)}</div></main>`; }
  window.scrollTo(0, 0);
}

async function boot() {
  const forceDemo = window.LL_FORCE_DEMO || /[?&]demo=1/.test(location.search);
  let cfg = null;
  if (!forceDemo) {
    try { const r = await fetch('/api/config', { signal: AbortSignal.timeout(3000) }); if (r.ok) cfg = await r.json(); } catch {}
  }
  if (cfg && cfg.mode === 'live') { state.mode = 'live'; state.api = new LiveApi(cfg); }
  else if (forceDemo) { state.mode = 'demo'; state.api = new DemoApi(); cfg = await state.api.config(); }
  else { state.mode = 'preview'; state.api = new PreviewApi(); cfg = await state.api.config(); }
  state.cfg = cfg; state.solUsd = cfg.solUsd || 180;
  state.api.on(async (ev) => {
    if (!state.view?.refresh) return;
    const p = location.hash.split('/');
    if (p[1] === 'coin' && p[2] !== ev.mint) return;
    await state.view.refresh();
  });
  if (state.mode === 'live') setInterval(() => state.view?.refresh?.(), 20000);
  window.addEventListener('hashchange', route);
  route();
}
boot();
})();

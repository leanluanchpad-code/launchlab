# Deploy

leanlaunch is one Node process with no build step. Anything that runs `node server/index.js` works.

## Render / Railway / Fly

- Build command: `npm install`
- Start command: `npm start`
- Env: `RPC_URL`, `PUBLIC_URL`, optionally `PUBLIC_RPC_URL`, `PLATFORM_WALLET`, `PLATFORM_FEE_SOL`
- **Attach a persistent disk** at `/app/data` and set `DATA_DIR=/app/data`. Coins, launches and images live there.

## VPS

```bash
git clone https://github.com/<you>/leanlaunch && cd leanlaunch
npm ci && cp .env.example .env && $EDITOR .env
npx pm2 start server/index.js --name leanlaunch
```

Put Caddy or nginx in front for HTTPS. `PUBLIC_URL` must be the https URL, since token metadata links to it.

## Static demo only (Netlify / GitHub Pages / Vercel)

```bash
npm run build:demo     # -> dist/leanlaunch-demo.html
```

Upload that one file as `index.html`. It runs entirely in the browser with simulated data.

## Checklist before mainnet

- [ ] One full launch on devnet: token, pool, listing, trade, claim fees
- [ ] Paid RPC in `RPC_URL`
- [ ] `PUBLIC_URL` over https and reachable
- [ ] Disk backups for `DATA_DIR`
- [ ] Terms of use and a risk notice on the site

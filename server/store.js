// Tiny JSON-file store. Fine for thousands of coins; swap for Postgres/SQLite when you outgrow it.
import fs from 'node:fs';
import path from 'node:path';

export function makeStore(dir) {
  fs.mkdirSync(path.join(dir, 'img'), { recursive: true });
  const file = path.join(dir, 'db.json');
  const db = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { coins: {}, launches: {} };
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, file); // atomic replace
    }, 200);
  };
  return {
    dir,
    coins: () => Object.values(db.coins),
    coin: (mint) => db.coins[mint],
    putCoin(c) { db.coins[c.mint] = c; save(); },
    launch: (id) => db.launches[id],
    launches: () => Object.values(db.launches),
    launchByMint: (mint) => Object.values(db.launches).find((l) => l.mint === mint),
    putLaunch(l) { db.launches[l.id] = l; save(); },
    imagePath: (name) => path.join(dir, 'img', name),
  };
}

#!/usr/bin/env node
/* BasketWise price refresher.
   Reads the live price from every product page we are allowed to open,
   then writes live/prices.json for the app to read.
   It finds the product list by itself and works whether this file sits
   at the top of the repo or inside tools/. Uses curl (preinstalled). */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const HERE = __dirname;
/* the repo root is this file's folder if index.html is beside it,
   otherwise one level up (the tools/ case) */
const ROOT = fs.existsSync(path.join(HERE, 'index.html')) ? HERE : path.join(HERE, '..');
const OUT  = path.join(ROOT, 'prices.json');   /* top of the repo, where the app looks */
const UA   = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/* ---- 1. pull the product list out of the app itself ---- */
function readProducts() {
  const idx = path.join(ROOT, 'index.html');
  if (fs.existsSync(idx)) {
    const html = fs.readFileSync(idx, 'utf8');
    const start = html.indexOf('var CATALOG = [');
    if (start >= 0) {
      const from = html.indexOf('[', start);
      const to   = html.indexOf('\n];', from);
      const catalog = JSON.parse(html.slice(from, to + 2));
      const rows = [];
      for (const p of catalog) {
        for (const [store, url] of Object.entries(p.links || {})) {
          if ((store === 'lulu' || store === 'noonminutes') && /\/(p|now-product)\//.test(url)) {
            rows.push({ id: p.id, name: p.name, store, url });
          }
        }
      }
      if (rows.length) return rows;
    }
  }
  /* fallback: a plain products.json in the repo root */
  const list = path.join(ROOT, 'products.json');
  if (fs.existsSync(list)) return JSON.parse(fs.readFileSync(list, 'utf8'));
  throw new Error('No product list found (index.html or products.json).');
}

/* ---- 2. fetch a page with curl ---- */
function grab(url) {
  try {
    const body = execFileSync('curl', [
      '-sS', '-L', '--max-time', '25', '--compressed',
      '-A', UA, '-H', 'Accept-Language: en-AE,en;q=0.9', url
    ], { maxBuffer: 40 * 1024 * 1024, encoding: 'utf8' });
    return (body && body.length > 2000) ? body : null;
  } catch (e) { return null; }
}

/* ---- 3. the price lives in a schema.org offer block on both stores ---- */
function parsePrice(html) {
  for (const re of [/"price"\s*:\s*"?(\d+(?:\.\d{1,2})?)"?/,
                    /"lowPrice"\s*:\s*"?(\d+(?:\.\d{1,2})?)"?/]) {
    const m = html.match(re);
    if (m) { const v = parseFloat(m[1]); if (v > 0 && v < 100000) return v; }
  }
  return null;
}

(async () => {
  const products = readProducts();
  console.log(`checking ${products.length} product pages`);

  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(OUT, 'utf8')).prices || {}; } catch (e) {}

  const prices = {};
  let ok = 0, kept = 0;

  for (const p of products) {
    const key = p.id + '|' + p.store;
    const html = grab(p.url);
    const price = html ? parsePrice(html) : null;

    if (price != null) {
      prices[key] = { price, name: p.name, store: p.store, url: p.url };
      ok++;
      console.log(`  ok   ${p.id.padEnd(16)} ${p.store.padEnd(12)} AED ${price}`);
    } else if (previous[key]) {
      prices[key] = Object.assign({}, previous[key], { carried: true });
      kept++;
      console.log(`  keep ${p.id.padEnd(16)} ${p.store.padEnd(12)} (unreadable — last value kept)`);
    } else {
      kept++;
      console.log(`  MISS ${p.id.padEnd(16)} ${p.store}`);
    }
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({
    updated: new Date().toISOString(),
    note: 'Live prices read from each store product page.',
    prices
  }, null, 1));

  console.log(`\n${ok} fresh · ${kept} carried or missed · ${products.length} pages`);
  if (ok === 0 && Object.keys(previous).length) {
    console.error('Nothing could be read — leaving the previous file alone.');
    process.exit(1);
  }
})();

#!/usr/bin/env node
/* BasketWise price refresher
   Reads the live price off each product page we can actually open
   and writes live/prices.json for the app to pick up.
   Uses curl because the stores' servers reject Node's own fetch fingerprint.
   No npm packages needed. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const HERE = __dirname;
const OUT  = path.join(HERE, '..', 'live', 'prices.json');
const UA   = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function grab(url) {
  try {
    const body = execFileSync('curl', [
      '-sS', '-L', '--max-time', '25', '--compressed',
      '-A', UA,
      '-H', 'Accept-Language: en-AE,en;q=0.9',
      '-H', 'Accept: text/html,application/xhtml+xml,*/*',
      url
    ], { maxBuffer: 40 * 1024 * 1024, encoding: 'utf8' });
    return (body && body.length > 2000) ? body : null;
  } catch (e) { return null; }
}

/* both stores publish the number in a schema.org Offer block */
function parsePrice(html) {
  for (const re of [/"price"\s*:\s*"?(\d+(?:\.\d{1,2})?)"?/, /"lowPrice"\s*:\s*"?(\d+(?:\.\d{1,2})?)"?/]) {
    const m = html.match(re);
    if (m) { const v = parseFloat(m[1]); if (v > 0 && v < 100000) return v; }
  }
  return null;
}

(async () => {
  const products = JSON.parse(fs.readFileSync(path.join(HERE, 'products.json'), 'utf8'));
  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(OUT, 'utf8')).prices || {}; } catch (e) {}

  const prices = {};
  let ok = 0, miss = 0;

  for (const p of products) {
    const key = p.id + '|' + p.store;
    const html = grab(p.url);
    const price = html ? parsePrice(html) : null;

    if (price != null) {
      prices[key] = { price, name: p.name, store: p.store, url: p.url };
      ok++;
      console.log(`  ok   ${p.id.padEnd(16)} ${p.store.padEnd(12)} AED ${price}`);
    } else if (previous[key]) {
      prices[key] = Object.assign({}, previous[key], { carried: true });   // keep last good number
      miss++;
      console.log(`  keep ${p.id.padEnd(16)} ${p.store.padEnd(12)} (could not read, carrying last value)`);
    } else {
      miss++;
      console.log(`  MISS ${p.id.padEnd(16)} ${p.store}`);
    }
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({
    updated: new Date().toISOString(),
    note: 'Live prices read straight from each store product page.',
    prices
  }, null, 1));

  console.log(`\n${ok} fresh · ${miss} carried/missed · ${products.length} pages checked`);
  if (ok === 0 && Object.keys(previous).length) {
    console.error('Nothing new could be read — leaving the previous file untouched.');
    process.exit(1);
  }
})();

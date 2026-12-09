import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = 'C:/Users/Owner/Downloads/re-corp-map';
const DIR = 'C:/Users/Owner/Downloads/re-corp-map-work/office-gc';
const CACHE = join(DIR, 'cache');
const LIMIT = Number(process.argv[2] ?? 50);
const HOSTS = new Set([
  'www.masuoka-g.co.jp', 'naito-csc.jp', 'www.magara.co.jp', 'shimamura-k.co.jp',
  'www.kokubagumi.co.jp', 'saitamakenko.co.jp', 'www.yoshidagumi.co.jp',
  'www.oono.gr.jp', 'moriya-recruit.jp', 'www.mzec.co.jp', 'www.kyutetsu.co.jp',
  'www.daitetsu.co.jp', 'www.sonec-const.co.jp', 'www.jken.co.jp', 'www.nagadenkensetu.com',
  'www.toray-tcc.co.jp', 'www.daiichi-kensetsu.co.jp', 'www.aaconst.co.jp',
  'www.keikyu-const.jp', 'www.hokushinn.co.jp', 'www.ishi-ken.co.jp',
  'www.takenaka.co.jp', 'www.kajima.co.jp', 'www.shimz.co.jp',
  'www.obayashi.co.jp', 'www.taisei.co.jp', 'www.toda.co.jp',
  'www.nishimatsu.co.jp', 'www.fujita.co.jp', 'www.maeda.co.jp',
  // 2026-11-24 追加：環境変数 ADDR_HOSTS（カンマ区切り）で読む会社を足せる
  ...(process.env.ADDR_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
]);
const works = JSON.parse(readFileSync(join(DIR, 'works.json'), 'utf8'));
const triedPath = join(DIR, 'address-pages-tried.json');
const errorsPath = join(DIR, 'address-pages-errors.json');
const tried = new Set(existsSync(triedPath) ? JSON.parse(readFileSync(triedPath, 'utf8')) : []);
const errors = existsSync(errorsPath) ? JSON.parse(readFileSync(errorsPath, 'utf8')) : [];
const list = new Map();
for (const [key, data] of Object.entries(works)) {
  if (!data || !Array.isArray(data.items) || key === 'userCsv' || key === 'andoDairiseki') continue;
  for (const it of data.csvItems ?? data.items) {
    if (it.loc || !it.url) continue;
    try {
      const u = new URL(it.url);
      if (!HOSTS.has(u.host) || u.hash) continue;
      list.set(it.url, { url: it.url, host: u.host });
    } catch {}
  }
}
const todo = [...list.values()].filter(x => !tried.has(x.url));
const byHost = new Map();
for (const item of todo) { if (!byHost.has(item.host)) byHost.set(item.host, []); byHost.get(item.host).push(item); }
const activeHosts = [...byHost.entries()].slice(0, 5);
console.log(`eligible=${list.size} remaining=${todo.length} hosts=${activeHosts.length} batch=${activeHosts.reduce((n, [, items]) => n + Math.min(LIMIT, items.length), 0)}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const robotsCache = new Map();
async function robots(host) {
  if (robotsCache.has(host)) return robotsCache.get(host);
  const f = join(DIR, 'robots', `${host}.txt`);
  let text = '';
  if (existsSync(f)) text = readFileSync(f, 'utf8');
  else {
    try {
      const r = await fetch(`https://${host}/robots.txt`, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 're-corp-map-research/0.1' } });
      if (r.status === 404) text = '';
      else if (!r.ok) { robotsCache.set(host, null); return null; }
      else text = await r.text();
      mkdirSync(join(DIR, 'robots'), { recursive: true });
      writeFileSync(f, text, 'utf8');
    } catch { robotsCache.set(host, null); return null; }
  }
  const groups = []; let group = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim(); if (!line) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const name = line.slice(0, i).trim().toLowerCase(), value = line.slice(i + 1).trim();
    if (name === 'user-agent') {
      if (!group || group.hasRule) { group = { agents: [], rules: [], delay: 1500, hasRule: false }; groups.push(group); }
      group.agents.push(value.toLowerCase());
    } else if (group && (name === 'disallow' || name === 'crawl-delay')) {
      group.hasRule = true;
      if (name === 'disallow' && value) group.rules.push(value);
      if (name === 'crawl-delay' && Number.isFinite(Number(value))) group.delay = Math.max(group.delay, Number(value) * 1000);
    }
  }
  const specific = groups.filter(g => g.agents.includes('re-corp-map-research'));
  const selected = specific.length ? specific : groups.filter(g => g.agents.includes('*'));
  const result = { delay: Math.max(1500, ...selected.map(g => g.delay)), rules: selected.flatMap(g => g.rules) };
  robotsCache.set(host, result); return result;
}
const blocked = (pathname, rules) => rules.some(rule => {
  const re = new RegExp('^' + rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$$/, '$'));
  return re.test(pathname);
});
let fetched = 0, skipped = 0;
await Promise.all(activeHosts.map(async ([host, items]) => {
  let lastAt = 0;
  for (const item of items.slice(0, LIMIT)) {
    const u = new URL(item.url);
    const dest = join(CACHE, host, createHash('sha1').update(item.url).digest('hex') + '.html');
    if (existsSync(dest)) { tried.add(item.url); writeFileSync(triedPath, JSON.stringify([...tried])); continue; }
    const rule = await robots(host);
    if (!rule || blocked(u.pathname, rule.rules)) {
      skipped++;
      errors.push({ url: item.url, reason: !rule ? 'robots.txt unavailable' : 'disallowed by robots.txt' });
      tried.add(item.url); writeFileSync(triedPath, JSON.stringify([...tried])); writeFileSync(errorsPath, JSON.stringify(errors, null, 1));
      continue;
    }
    const wait = lastAt + rule.delay - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      const r = await fetch(item.url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 're-corp-map-research/0.1' } });
      const type = r.headers.get('content-type') ?? '';
      if (!r.ok || !/text\/html|application\/xhtml/i.test(type)) throw new Error(`HTTP ${r.status} ${type}`);
      const html = await r.text();
      mkdirSync(join(CACHE, host), { recursive: true });
      writeFileSync(dest, html, 'utf8'); fetched++;
    } catch (e) { errors.push({ url: item.url, reason: String(e).slice(0, 200) }); }
    lastAt = Date.now();
    tried.add(item.url);
    writeFileSync(triedPath, JSON.stringify([...tried]));
    writeFileSync(errorsPath, JSON.stringify(errors, null, 1));
  }
}));
writeFileSync(triedPath, JSON.stringify([...tried]));
writeFileSync(errorsPath, JSON.stringify(errors, null, 1));
console.log(JSON.stringify({ fetched, skipped, tried: tried.size, remaining: [...list.keys()].filter(u => !tried.has(u)).length }));

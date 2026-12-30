// i18n-check.mjs — garante que toda chave usada existe nos 3 idiomas
// Uso: node test/i18n-check.mjs

import { readFileSync, readdirSync } from 'node:fs';
import { DICT } from '../js/i18n.js';

const LANGS = ['pt', 'en', 'es'];
const missing = [];
const check = (key, where) => {
  for (const l of LANGS) {
    if (!DICT[l][key]) missing.push(`${key} [${l}] (${where})`);
  }
};

// 1) chamadas t('chave') nos módulos JS (exceto dinâmicas como t('bm_' + k))
const jsDir = new URL('../js/', import.meta.url);
for (const f of readdirSync(jsDir)) {
  if (f === 'i18n.js') continue;
  const src = readFileSync(new URL(f, jsDir), 'utf8');
  for (const m of src.matchAll(/\bt\('([a-z0-9_]+)'(?!\s*\+)/g)) {
    check(m[1], f);
  }
}

// 2) chaves data-i18n / data-i18n-html / data-i18n-ph no index.html
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
for (const m of html.matchAll(/data-i18n(?:-html|-ph)?="([^"]+)"/g)) {
  check(m[1], 'index.html');
}

// 3) chaves de zonas geradas dinamicamente (zone_{label|short}_{tipo})
for (const type of ['flood', 'landslide', 'weather', 'crime', 'accident']) {
  for (const which of ['label', 'short']) {
    check(`zone_${which}_${type}`, 'zoneText dinâmico');
  }
}

if (missing.length) {
  console.error('❌ Chaves de i18n ausentes:');
  for (const m of [...new Set(missing)]) console.error('  - ' + m);
  process.exit(1);
}
const total = Object.keys(DICT.pt).length;
console.log(`✅ i18n: ${total} chaves × ${LANGS.length} idiomas consistentes`);

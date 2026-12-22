'use strict';
// Issue #91: På smalle skærme (≤ 860 px) i terminalvisning skal der stadig være adgang til at starte ny session i repoet.
// .repohead .actions må ikke skjules, .wtbar må ikke skjules (ellers forsvinder "⑂ Worktree…" fra menuen), men .repohead .sub skal fortsat skjules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const STYLES_CSS = fs.readFileSync(path.join(ROOT, 'public', 'styles.css'), 'utf8');

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function findMatchingBrace(str, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === '{') depth++;
    else if (str[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// Returnerer top-niveau-blokke (både @media og almindelige regler) med header og body.
function parseBlocks(cssText) {
  const blocks = [];
  let i = 0;
  while (i < cssText.length) {
    const open = cssText.indexOf('{', i);
    if (open === -1) break;
    const header = cssText.slice(i, open).trim();
    const close = findMatchingBrace(cssText, open);
    assert.notEqual(close, -1, `Uafsluttet CSS-blok ved: ${header}`);
    blocks.push({ header, body: cssText.slice(open + 1, close) });
    i = close + 1;
  }
  return blocks;
}

// Parser deklarationer i en regelbody til et objekt, fx { display: 'none' }.
function parseRuleList(body) {
  const rules = [];
  let i = 0;
  while (i < body.length) {
    const open = body.indexOf('{', i);
    if (open === -1) break;
    const header = body.slice(i, open).trim();
    const close = findMatchingBrace(body, open);
    assert.notEqual(close, -1, `Uafsluttet CSS-regel ved: ${header}`);
    const decls = {};
    for (const part of body.slice(open + 1, close).split(';')) {
      const colon = part.indexOf(':');
      if (colon === -1) continue;
      const prop = part.slice(0, colon).trim().toLowerCase();
      if (prop) decls[prop] = part.slice(colon + 1).trim().toLowerCase();
    }
    const selectors = header.split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
    rules.push({ selectors, decls });
    i = close + 1;
  }
  return rules;
}

const css = stripComments(STYLES_CSS);
const narrowBlock = parseBlocks(css).find((b) => /^@media\s*\(\s*max-width\s*:\s*860px\s*\)$/.test(b.header.replace(/\s+/g, ' ')));
const narrowRules = narrowBlock ? parseRuleList(narrowBlock.body) : [];

function hidesSelector(target) {
  return narrowRules.some((r) => r.decls.display === 'none' && r.selectors.includes(target));
}

test('styles.css har en @media (max-width: 860px)-blok', () => {
  assert.ok(narrowBlock, 'Forventede @media (max-width: 860px) i styles.css');
});

test('i @media (max-width: 860px) skjules .termview .repohead .actions ikke (ny session skal kunne startes i terminalvisning)', () => {
  assert.equal(
    hidesSelector('.termview .repohead .actions'),
    false,
    '.termview .repohead .actions må ikke have display: none ved max-width: 860px',
  );
});

test('i @media (max-width: 860px) skjules .termview .wtbar ikke (worktree-linjen skal vises når brugeren åbner den)', () => {
  assert.equal(
    hidesSelector('.termview .wtbar'),
    false,
    '.termview .wtbar må ikke have display: none ved max-width: 860px',
  );
});

test('i @media (max-width: 860px) er .termview .repohead .sub stadig skjult', () => {
  assert.equal(
    hidesSelector('.termview .repohead .sub'),
    true,
    '.termview .repohead .sub skal have display: none ved max-width: 860px',
  );
});

test('i @media (max-width: 860px) står headeren på én række, og et langt repo-navn forkortes', () => {
  const css = stripComments(STYLES_CSS);
  const start = css.indexOf('@media (max-width: 860px)');
  const open = css.indexOf('{', start);
  const block = css.slice(open, findMatchingBrace(css, open) + 1);
  assert.ok(start !== -1 && block.length > 2, 'media query for 860px findes');
  assert.match(block, /\.termview \.repohead\s*\{[^}]*flex-wrap:\s*nowrap/, 'headeren må ikke bryde om på flere rækker');
  assert.match(block, /\.termview \.repohead h2\s*\{[^}]*text-overflow:\s*ellipsis/, 'langt repo-navn skal forkortes med …');
});

'use strict';
// Issue #47: Alle klikbare kontroller og <select>-menuer skal have mindst 44×44 px trykflade ved @media (pointer: coarse).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const STYLES_CSS = fs.readFileSync(path.join(ROOT, 'public', 'styles.css'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const APP_JS = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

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

function parseRules(cssText) {
  const rules = [];
  let i = 0;
  while (i < cssText.length) {
    const open = cssText.indexOf('{', i);
    if (open === -1) break;
    const header = cssText.slice(i, open).trim();
    const close = findMatchingBrace(cssText, open);
    assert.notEqual(close, -1, `Uafsluttet CSS-blok ved: ${header}`);
    const body = cssText.slice(open + 1, close);
    if (header.startsWith('@')) {
      rules.push({ atRule: header, body, start: i, end: close + 1 });
    } else {
      const decls = {};
      for (const part of body.split(';')) {
        const colon = part.indexOf(':');
        if (colon === -1) continue;
        const prop = part.slice(0, colon).trim().toLowerCase();
        const val = part.slice(colon + 1).trim();
        if (prop) decls[prop] = val;
      }
      const selectors = header.split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
      rules.push({ selectors, decls, start: i, end: close + 1 });
    }
    i = close + 1;
  }
  return rules;
}

function pxValue(val) {
  if (!val) return null;
  const m = String(val).match(/^(\d+(?:\.\d+)?)px$/i);
  return m ? Number(m[1]) : null;
}

// Matcher en simpel CSS-vælger mod et sæt af dækkende vælgere (fx `select` matcher `.picker select`, `.btn` matcher `.btn.small`).
function selectorApplies(ruleSel, targetSel) {
  if (ruleSel === targetSel) return true;
  if (ruleSel === 'select' && /(?:^|\s)select$/.test(targetSel)) return true;
  if (ruleSel === '.btn' && targetSel === '.btn.small') return true;
  if (ruleSel === '.btn' && /\.btn\b/.test(targetSel)) return true;
  if (ruleSel === 'input[type="text"]' && /^#(skillname|skillwhen|wtbranch|rolewtbranch)$/.test(targetSel)) return true;
  if (ruleSel === 'input[type="search"]' && /^#(filter|palette-input)$/.test(targetSel)) return true;
  return false;
}

function getCoarseBlocks(css) {
  const clean = stripComments(css);
  const topRules = parseRules(clean);
  const coarse = topRules.filter((r) => r.atRule && /^@media\s*\(\s*pointer\s*:\s*coarse\s*\)$/.test(r.atRule.replace(/\s+/g, ' ')));
  return { clean, topRules, coarse };
}

test('styles.css har @media (pointer: coarse) med min-height >= 44px på alle klikbare kontroller og <select>-menuer', () => {
  const { topRules, coarse } = getCoarseBlocks(STYLES_CSS);
  assert.ok(coarse.length > 0, 'styles.css skal have en @media (pointer: coarse)-blok');

  const coarseRules = coarse.flatMap((block) => parseRules(block.body).map((r) => ({ ...r, blockEnd: block.end })));
  const lastCoarseEnd = Math.max(...coarse.map((b) => b.end));

  const requiredSelectors = [
    '.btn',
    '.btn.small',
    '.sortbtn',
    '.tab',
    '.navhome',
    '.repo',
    '.skillform .radio',
    '.summarybtn',
    '.sumtoggle',
    '.linkbtn',
    '.brainfiles button',
    '.palette-item',
    '.prrow',
    '.skillrow',
    '.sumbox > summary',
    '.reviewhead label',
    '.commitrow',
    '.wtcheck',
    'select',
    '.picker select',
    '.splitpicker select',
    '.sendbox select',
    '.rolepick select',
    '.wtbar select',
  ];

  for (const target of requiredSelectors) {
    const matching = coarseRules.filter((r) => r.selectors && r.selectors.some((s) => selectorApplies(s, target)));
    const heights = matching.map((r) => pxValue(r.decls['min-height'])).filter((n) => n != null);
    assert.ok(
      heights.some((h) => h >= 44),
      `Forventede min-height >= 44px for "${target}" i @media (pointer: coarse), fandt: ${JSON.stringify(heights)}`,
    );

    // Sikr at ingen senere basisregel uden for @media (pointer: coarse) overskriver min-height tilbage til < 44px.
    const laterOverrides = topRules.filter((r) => (
      !r.atRule
      && r.start > lastCoarseEnd
      && r.selectors.some((s) => selectorApplies(s, target))
      && pxValue(r.decls['min-height']) != null
      && pxValue(r.decls['min-height']) < 44
    ));
    assert.equal(
      laterOverrides.length,
      0,
      `Regel efter @media (pointer: coarse) overskriver min-height for "${target}" til < 44px`,
    );
  }
});

test('inline-knapper og kompakte knapper i @media (pointer: coarse) har min-width >= 44px og display der respekterer min-height', () => {
  const { coarse } = getCoarseBlocks(STYLES_CSS);
  assert.ok(coarse.length > 0);
  const coarseRules = coarse.flatMap((block) => parseRules(block.body));

  for (const target of ['.btn', '.btn.small', '.sortbtn', '.summarybtn', '.linkbtn']) {
    const matching = coarseRules.filter((r) => r.selectors && r.selectors.some((s) => selectorApplies(s, target)));
    const widths = matching.map((r) => pxValue(r.decls['min-width'])).filter((n) => n != null);
    assert.ok(
      widths.some((w) => w >= 44),
      `Forventede min-width >= 44px for "${target}" i @media (pointer: coarse)`,
    );
  }

  const linkbtnRules = coarseRules.filter((r) => r.selectors && r.selectors.includes('.linkbtn'));
  const linkbtnDisplay = linkbtnRules.map((r) => r.decls.display).filter(Boolean);
  assert.ok(
    linkbtnDisplay.some((d) => /^(inline-flex|flex|inline-block|block|inline-grid|grid)$/.test(d)),
    `Forventede ikke-inline display på .linkbtn i @media (pointer: coarse), fandt: ${JSON.stringify(linkbtnDisplay)}`,
  );
});

test('desktop-stilarter uden for @media (pointer: coarse) er uændrede', () => {
  const clean = stripComments(STYLES_CSS);
  const topRules = parseRules(clean);
  const desktopRule = (sel) => topRules.find((r) => !r.atRule && r.selectors.includes(sel));

  assert.equal(desktopRule('.btn').decls['min-height'], '36px');
  assert.equal(desktopRule('.btn.small').decls['min-height'], '30px');
  assert.equal(desktopRule('.skillform .radio').decls['min-height'], '28px');
  assert.ok(topRules.some((r) => r.atRule && /max-width:\s*860px/.test(r.atRule)), '860px-media-query skal bevares');
});

test('alle faste knapper i index.html er dækket af klasser med 44px touch-target', () => {
  const buttons = [...INDEX_HTML.matchAll(/<button\b([^>]*)>/g)].map((m) => m[1]);
  assert.ok(buttons.length >= 8);
  const coveredClasses = ['btn', 'sortbtn', 'navhome'];
  for (const attrs of buttons) {
    const clsMatch = attrs.match(/class="([^"]+)"/);
    assert.ok(clsMatch, `Knap i index.html mangler class: <button ${attrs}>`);
    const classes = clsMatch[1].split(/\s+/);
    assert.ok(
      classes.some((c) => coveredClasses.includes(c)),
      `Knap i index.html (${clsMatch[1]}) er ikke dækket af en touch-target-klasse`,
    );
  }
});

// Hjælper for issue #86: finder de @media (pointer: coarse)-regler der dækker et mål, og tjekker min-height/min-width.
function coarseRulesFor(target) {
  const { coarse } = getCoarseBlocks(STYLES_CSS);
  return coarse
    .flatMap((block) => parseRules(block.body))
    .filter((r) => r.selectors && r.selectors.some((s) => selectorApplies(s, target)));
}

test('tekstfelter og søgefelter i app.js/index.html har mindst 44px min-height ved @media (pointer: coarse)', () => {
  // Hvert felt tjekkes mod kildekoden, så typen i testen er den der faktisk bruges i appen.
  const textFields = [
    { target: '#filter', source: INDEX_HTML, re: /<input id="filter" type="search"/ },
    { target: '#palette-input', source: APP_JS, re: /id: 'palette-input'[\s\S]{0,120}?type: 'search'/ },
    { target: '#skillname', source: APP_JS, re: /id: 'skillname', type: 'text'/ },
    { target: '#skillwhen', source: APP_JS, re: /id: 'skillwhen', type: 'text'/ },
    { target: '#wtbranch', source: APP_JS, re: /id: 'wtbranch'[^\n]*type: 'text'/ },
    { target: '#rolewtbranch', source: APP_JS, re: /id: 'rolewtbranch', type: 'text'/ },
  ];

  for (const field of textFields) {
    assert.ok(field.re.test(field.source), `Forventede at ${field.target} findes med den type testen antager`);
    const heights = coarseRulesFor(field.target).map((r) => pxValue(r.decls['min-height'])).filter((n) => n != null);
    assert.ok(
      heights.some((h) => h >= 44),
      `Forventede min-height >= 44px for "${field.target}" i @media (pointer: coarse), fandt: ${JSON.stringify(heights)}`,
    );
  }
});

test('standalone handlingslinks i app.js (Åbn på GitHub) har mindst 44px min-height og blok-/flex-display ved @media (pointer: coarse)', () => {
  // Inline-elementer ignorerer min-height, så linket skal være inline-flex/inline-block/block.
  const actionLinks = APP_JS.match(/h\('a', \{ href: [^}]*target: '_blank'/g) || [];
  assert.equal(actionLinks.length, 2, 'Forventede to handlingslinks (issue- og PR-visning) i app.js');

  const rules = coarseRulesFor('a[target="_blank"]');
  const heights = rules.map((r) => pxValue(r.decls['min-height'])).filter((n) => n != null);
  assert.ok(
    heights.some((h) => h >= 44),
    `Forventede min-height >= 44px for "a[target=_blank]" i @media (pointer: coarse), fandt: ${JSON.stringify(heights)}`,
  );
  const displays = rules.map((r) => r.decls.display).filter(Boolean);
  assert.ok(
    displays.some((d) => /^(inline-flex|flex|inline-block|block)$/.test(d)),
    `Forventede ikke-inline display på handlingslinks i @media (pointer: coarse), fandt: ${JSON.stringify(displays)}`,
  );
});

test('alle tjekbokse i app.js er dækket af en indpakkende label med 44×44 px trykflade ved @media (pointer: coarse)', () => {
  // Tre tjekbokse: worktree-valg, commit-valg og review-valg. Ny checkbox skal give en ny gennemgang.
  const checkboxCount = (APP_JS.match(/type: 'checkbox'/g) || []).length;
  assert.equal(checkboxCount, 3, 'Antal tjekbokse i app.js er ændret – tjek at hver ny checkbox har en dækket label');

  for (const target of ['.wtcheck', '.commitrow', '.reviewhead label']) {
    const rules = coarseRulesFor(target);
    const heights = rules.map((r) => pxValue(r.decls['min-height'])).filter((n) => n != null);
    const widths = rules.map((r) => pxValue(r.decls['min-width'])).filter((n) => n != null);
    assert.ok(heights.some((h) => h >= 44), `Forventede min-height >= 44px for "${target}", fandt: ${JSON.stringify(heights)}`);
    assert.ok(widths.some((w) => w >= 44), `Forventede min-width >= 44px for "${target}", fandt: ${JSON.stringify(widths)}`);
  }
});

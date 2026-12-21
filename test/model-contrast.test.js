'use strict';
// Issue #46: alle fire modelmærker (.modelchip og .robot .modelmark text) skal opfylde WCAG 2.1 (mindst 4,5:1).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const STYLES_CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
const APP_JS = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

const EXPECTED_MODELS = [
  { key: 'claude', id: 'claude', name: 'Claude Code', letter: 'C' },
  { key: 'gemini', id: 'gemini', name: 'Gemini', letter: 'G' },
  { key: 'mistral', id: 'mistral', name: 'Mistral', letter: 'M' },
  { key: 'openai', id: 'codex', name: 'OpenAI Codex', letter: 'O' },
];

// --- Minimal CSS-parser og kaskade-opløser til public/styles.css ---

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function splitTopLevelCommas(str) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of str) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseDeclarations(block) {
  const decls = [];
  for (const part of block.split(';')) {
    const colon = part.indexOf(':');
    if (colon === -1) continue;
    const prop = part.slice(0, colon).trim();
    const val = part.slice(colon + 1).trim();
    if (prop && val) decls.push({ prop, val });
  }
  return decls;
}

function parseCss(css) {
  const clean = stripCssComments(css);
  const rules = [];
  let order = 0;

  function parseBlock(src, media = null) {
    let i = 0;
    while (i < src.length) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (i >= src.length) break;
      const open = src.indexOf('{', i);
      if (open === -1) break;
      const prelude = src.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < src.length && depth > 0) {
        if (src[j] === '{') depth++;
        else if (src[j] === '}') depth--;
        j++;
      }
      const body = src.slice(open + 1, j - 1);
      if (prelude.startsWith('@media')) {
        parseBlock(body, prelude);
      } else if (!prelude.startsWith('@')) {
        const decls = parseDeclarations(body);
        for (const selector of splitTopLevelCommas(prelude)) {
          rules.push({ selector, decls, order: order++, media });
        }
      }
      i = j;
    }
  }

  parseBlock(clean);
  return rules;
}

function splitCompound(part) {
  const tokens = [];
  let i = 0;
  while (i < part.length) {
    if (part[i] === ':' && part.slice(i, i + 5) === ':not(') {
      let depth = 1;
      let j = i + 5;
      while (j < part.length && depth > 0) {
        if (part[j] === '(') depth++;
        else if (part[j] === ')') depth--;
        j++;
      }
      tokens.push(part.slice(i, j));
      i = j;
    } else if (part[i] === '[') {
      const end = part.indexOf(']', i);
      if (end === -1) break;
      tokens.push(part.slice(i, end + 1));
      i = end + 1;
    } else {
      const m = part.slice(i).match(/^(?:#[\w-]+|\.[\w-]+|::?[\w-]+|[\w-]+|\*)/);
      if (!m) { i++; continue; }
      tokens.push(m[0]);
      i += m[0].length;
    }
  }
  return tokens;
}

function matchesCompound(el, compound) {
  if (!el || el.tagName === undefined) return false;
  const tokens = splitCompound(compound);
  if (!tokens.length) return false;
  for (const tok of tokens) {
    if (tok === '*') continue;
    if (tok === ':root') {
      if (el.tagName !== 'HTML') return false;
    } else if (tok.startsWith(':not(')) {
      const inner = tok.slice(5, -1).trim();
      if (matchesCompound(el, inner)) return false;
    } else if (tok.startsWith('#')) {
      if (el.id !== tok.slice(1)) return false;
    } else if (tok.startsWith('.')) {
      if (!el.classList.contains(tok.slice(1))) return false;
    } else if (tok.startsWith('[')) {
      const inner = tok.slice(1, -1);
      const eq = inner.indexOf('=');
      if (eq === -1) {
        if (!el.hasAttribute(inner)) return false;
      } else {
        const k = inner.slice(0, eq).trim();
        const v = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (el.getAttribute(k) !== v) return false;
      }
    } else if (tok.startsWith(':')) {
      return false;
    } else if (el.tagName !== tok.toUpperCase()) {
      return false;
    }
  }
  return true;
}

function parseSelectorChain(selector) {
  const normalized = selector.replace(/\s*>\s*/g, ' > ').trim();
  const parts = normalized.split(/\s+/);
  const chain = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === '>') {
      if (chain.length) chain[chain.length - 1].child = true;
    } else {
      chain.push({ compound: parts[i], child: false });
    }
  }
  return chain;
}

function matchesSelector(el, selector) {
  const chain = parseSelectorChain(selector);
  if (!chain.length) return false;
  const last = chain[chain.length - 1];
  if (!matchesCompound(el, last.compound)) return false;

  let cur = el;
  for (let idx = chain.length - 2; idx >= 0; idx--) {
    const req = chain[idx];
    if (req.child) {
      cur = cur.parentNode;
      if (!cur || !matchesCompound(cur, req.compound)) return false;
    } else {
      let anc = cur.parentNode;
      while (anc && !matchesCompound(anc, req.compound)) anc = anc.parentNode;
      if (!anc) return false;
      cur = anc;
    }
  }
  return true;
}

function specificity(selector) {
  let a = 0; let b = 0; let c = 0;
  for (const seg of parseSelectorChain(selector)) {
    for (const tok of splitCompound(seg.compound)) {
      if (tok === '*' || tok.startsWith('::')) continue;
      if (tok.startsWith(':not(')) {
        const sub = specificity(tok.slice(5, -1));
        a += sub[0]; b += sub[1]; c += sub[2];
      } else if (tok.startsWith('#')) a++;
      else if (tok.startsWith('.') || tok.startsWith('[') || tok.startsWith(':')) b++;
      else c++;
    }
  }
  return [a, b, c];
}

function compareSpec(s1, s2) {
  for (let i = 0; i < 3; i++) if (s1[i] !== s2[i]) return s1[i] - s2[i];
  return 0;
}

function resolveStyles(el, rules, mediaFilter = null) {
  // Saml arvede CSS custom properties fra forfædre først, og anvend matchende regler i kaskade-rækkefølge.
  const ancestors = [];
  for (let cur = el; cur && cur.tagName; cur = cur.parentNode) ancestors.unshift(cur);

  const customProps = {};
  for (const node of ancestors) {
    const matched = rules
      .filter((r) => (r.media === null || r.media === mediaFilter) && matchesSelector(node, r.selector))
      .map((r) => ({ ...r, spec: specificity(r.selector) }))
      .sort((x, y) => compareSpec(x.spec, y.spec) || x.order - y.order);
    for (const r of matched) {
      for (const d of r.decls) {
        if (d.prop.startsWith('--')) customProps[d.prop] = d.val;
      }
    }
  }

  const matchedEl = rules
    .filter((r) => (r.media === null || r.media === mediaFilter) && matchesSelector(el, r.selector))
    .map((r) => ({ ...r, spec: specificity(r.selector) }))
    .sort((x, y) => compareSpec(x.spec, y.spec) || x.order - y.order);

  const props = {};
  for (const r of matchedEl) {
    for (const d of r.decls) props[d.prop] = d.val;
  }
  if (el.style) {
    for (const [k, v] of Object.entries(el.style)) {
      if (v != null && v !== '') props[k] = String(v);
    }
  }

  const resolveVars = (val, depth = 0) => {
    if (!val || depth > 8) return val;
    return String(val).replace(/var\((--[\w-]+)(?:\s*,\s*([^)]+))?\)/g, (_, name, fallback) => {
      if (customProps[name] !== undefined) return resolveVars(customProps[name], depth + 1);
      return fallback !== undefined ? resolveVars(fallback.trim(), depth + 1) : '';
    });
  };

  const resolved = {};
  for (const [k, v] of Object.entries(props)) resolved[k] = resolveVars(v);
  return resolved;
}

// --- WCAG 2.1 relativ luminans og kontrast ---

function parseColor(raw) {
  const s = String(raw || '').trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgb) {
    if (rgb[4] !== undefined && Number(rgb[4]) < 1) throw new Error(`Halvgennemsigtig farve understøttes ikke direkte: ${s}`);
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  throw new Error(`Kunne ikke fortolke farve: "${s}"`);
}

function srgbToLinear(c8) {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color) {
  const [r, g, b] = parseColor(color);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function makeAllModelsState() {
  const now = Date.now();
  const st = baseState();
  st.agents = EXPECTED_MODELS.map((m) => ({ id: m.id, name: m.name, command: m.id }));
  st.sessions = EXPECTED_MODELS.map((m, idx) => ({
    id: `sess000${idx + 1}`,
    name: m.name,
    kind: 'agent',
    agentId: m.id,
    repo: idx % 2 === 0 ? 'alpha' : 'beta',
    status: 'arbejder',
    startedAt: now - 5000,
    lastOutputAt: now - 500,
    exitCode: null,
  }));
  return st;
}

test('alle fire modelmærker (.modelchip og .robot .modelmark text) har mindst 4,5:1 WCAG 2.1 kontrast', async () => {
  const rules = parseCss(STYLES_CSS);
  const h = createHarness(makeAllModelsState());
  try {
    await h.flush();

    const chips = h.doc.querySelectorAll('.modelchip');
    const robots = h.doc.querySelectorAll('.robot');
    assert.ok(chips.length >= EXPECTED_MODELS.length, 'Alle 4 modeller skal rendre .modelchip i overblikket');
    assert.ok(robots.length >= EXPECTED_MODELS.length, 'Alle 4 modeller skal rendre .robot med .modelmark');

    const failures = [];
    for (const m of EXPECTED_MODELS) {
      const chip = chips.find((el) => el.classList.contains(`m-${m.key}`));
      assert.ok(chip, `.modelchip.m-${m.key} skal findes i DOM`);
      assert.equal(chip.textContent, m.letter, `.modelchip.m-${m.key} skal vise "${m.letter}"`);

      const chipStyles = resolveStyles(chip, rules);
      const chipFg = chipStyles.color;
      const chipBg = chipStyles['background-color'] || chipStyles.background;
      const chipContrast = contrastRatio(chipFg, chipBg);
      if (chipContrast < 4.5) {
        failures.push(`.modelchip.m-${m.key}: ${chipContrast.toFixed(2)}:1 (${chipFg} på ${chipBg})`);
      }

      const mark = robots
        .map((r) => r.querySelector(`.modelmark.m-${m.key}`))
        .find(Boolean);
      assert.ok(mark, `.robot .modelmark.m-${m.key} skal findes i SVG`);

      const circle = mark.querySelector('circle');
      const text = mark.querySelector('text');
      assert.ok(circle && text, `.modelmark.m-${m.key} skal indeholde både circle og text`);
      assert.equal(text.textContent, m.letter, `.modelmark.m-${m.key} text skal vise "${m.letter}"`);

      const circleStyles = resolveStyles(circle, rules);
      const textStyles = resolveStyles(text, rules);
      const markBg = circle.getAttribute('fill') || circleStyles.fill;
      const markFg = text.getAttribute('fill') || textStyles.fill;
      const markContrast = contrastRatio(markFg, markBg);
      if (markContrast < 4.5) {
        failures.push(`.robot .modelmark.m-${m.key} text: ${markContrast.toFixed(2)}:1 (${markFg} på ${markBg})`);
      }
    }
    assert.deepEqual(failures, [], `Modelmærker under 4.5:1 kontrast:\n${failures.join('\n')}`);
  } finally {
    h.cleanup();
  }
});

test('public/app.js og @media-regler ændrer ikke modelmærkernes kontrast', async () => {
  const rules = parseCss(STYLES_CSS);
  const h = createHarness(makeAllModelsState());
  try {
    await h.flush();

    const chips = h.doc.querySelectorAll('.modelchip');
    const robots = h.doc.querySelectorAll('.robot');
    const mediaBlocks = [...new Set(rules.map((r) => r.media).filter(Boolean))];
    for (const media of mediaBlocks) {
      for (const m of EXPECTED_MODELS) {
        const chip = chips.find((el) => el.classList.contains(`m-${m.key}`));
        const chipStyles = resolveStyles(chip, rules, media);
        const chipContrast = contrastRatio(chipStyles.color, chipStyles['background-color'] || chipStyles.background);
        assert.ok(chipContrast >= 4.5, `Under ${media}: .modelchip.m-${m.key} kontrast ${chipContrast.toFixed(2)}:1 < 4.5:1`);

        const mark = robots.map((r) => r.querySelector(`.modelmark.m-${m.key}`)).find(Boolean);
        const circleStyles = resolveStyles(mark.querySelector('circle'), rules, media);
        const textStyles = resolveStyles(mark.querySelector('text'), rules, media);
        const markContrast = contrastRatio(textStyles.fill, circleStyles.fill);
        assert.ok(markContrast >= 4.5, `Under ${media}: .modelmark.m-${m.key} kontrast ${markContrast.toFixed(2)}:1 < 4.5:1`);
      }
    }

    // Bekræft at public/app.js ikke sætter inline farver på modelChip eller modelMark, der omgår CSS
    const chipFn = APP_JS.match(/function modelChip[\s\S]*?\n\s{2}\}/);
    const markFn = APP_JS.match(/function modelMark[\s\S]*?\n\s{2}\}/);
    assert.ok(chipFn && markFn, 'modelChip og modelMark skal findes i public/app.js');
    assert.doesNotMatch(chipFn[0], /\b(color|background|style)\b\s*:/, 'modelChip må ikke sætte inline farve i app.js');
    assert.doesNotMatch(markFn[0], /\b(fill|color|style)\b\s*:/, 'modelMark må ikke sætte inline fill/color i app.js');
  } finally {
    h.cleanup();
  }
});

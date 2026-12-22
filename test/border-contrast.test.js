'use strict';
// Issue #84: kanter, statuskanter og grafik skal opfylde WCAG 2.1 (mindst 3:1) mod både --panel og --bg.
// Farverne læses direkte fra public/styles.css (variable og selectors), så testen også fanger fremtidige regressioner.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const STYLES_CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
const CSS = STYLES_CSS.replace(/\/\*[\s\S]*?\*\//g, '');

// Finder deklarationerne i den (sidste) regel med præcis denne selector.
function declarationsFor(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, 'g');
  let merged = null;
  let m;
  while ((m = re.exec(CSS))) {
    merged = merged || {};
    for (const part of m[1].split(';')) {
      const colon = part.indexOf(':');
      if (colon === -1) continue;
      merged[part.slice(0, colon).trim()] = part.slice(colon + 1).trim();
    }
  }
  if (!merged) throw new Error(`Selector ikke fundet i styles.css: ${selector}`);
  return merged;
}

const ROOT = declarationsFor(':root');

// Slår var(--navn) op i :root (rekursivt) og returnerer den rå farveværdi.
function resolveValue(raw) {
  let v = String(raw).trim();
  for (let i = 0; i < 10; i++) {
    const m = v.match(/^var\((--[\w-]+)\)$/);
    if (!m) break;
    if (!(m[1] in ROOT)) throw new Error(`Variabel ikke fundet i :root: ${m[1]}`);
    v = ROOT[m[1]].trim();
  }
  return v;
}

// Første token i en værdi (fx "#4a555e transparent" → "#4a555e").
function firstToken(value) {
  return String(value).trim().split(/\s+/)[0];
}

function parseColor(raw) {
  const s = String(raw || '').trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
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

const PANEL = resolveValue(ROOT['--panel']);
const BG = resolveValue(ROOT['--bg']);

// Hver post: en beskrivelse, og hvordan farven hentes ud af CSS.
const TARGETS = [
  { name: '--line (kant og skiller)', color: () => resolveValue(ROOT['--line']) },
  { name: '--line2 (kant på badges og kort)', color: () => resolveValue(ROOT['--line2']) },
  { name: '.next.fail kant', color: () => resolveValue(declarationsFor('.next.fail')['border-color']) },
  { name: '.next.extwait kant', color: () => resolveValue(declarationsFor('.next.extwait')['border-color']) },
  { name: '.next.work kant', color: () => resolveValue(declarationsFor('.next.work')['border-color']) },
  { name: '.next.wait kant', color: () => resolveValue(declarationsFor('.next.wait')['border-color']) },
  { name: '.next.quota kant', color: () => resolveValue(declarationsFor('.next.quota')['border-color']) },
  { name: '.wtchip kant', color: () => resolveValue(declarationsFor('.wtchip')['border-color']) },
  { name: '.robot .lapbase fyld', color: () => resolveValue(declarationsFor('.robot .lapbase').fill) },
  { name: '.robot .screen stroke', color: () => resolveValue(declarationsFor('.robot .screen').stroke) },
  { name: 'html scrollbar-color (thumb)', color: () => resolveValue(firstToken(declarationsFor('html')['scrollbar-color'])) },
];

for (const target of TARGETS) {
  test(`${target.name} har mindst 3:1 kontrast mod --panel og --bg (WCAG 2.1)`, () => {
    const color = target.color();
    const againstPanel = contrastRatio(color, PANEL);
    const againstBg = contrastRatio(color, BG);
    const worst = Math.min(againstPanel, againstBg);
    assert.ok(
      worst >= 3,
      `${target.name} = ${color}: ${worst.toFixed(2)}:1 (panel ${againstPanel.toFixed(2)}:1, bg ${againstBg.toFixed(2)}:1), krav 3:1`,
    );
  });
}

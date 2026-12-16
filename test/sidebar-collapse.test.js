'use strict';
// Issue #56: på smalle skærme foldes sidebaren sammen, når en terminal (eller split) er åben.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');
const STYLES_CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

function state() {
  const st = baseState();
  st.sessions[0].id = 'a1a1';
  st.sessions[1].id = 'b2b2';
  st.sessions[1].repo = 'alpha';
  return st;
}
const click = (el) => el.click();
const tab = (h, id) => h.doc.querySelector(`[data-key="tab:${id}"]`);

test('sidebaren foldes kun sammen i terminal og split, ikke i overblik, repo eller Mission Control', async () => {
  const h = createHarness(state());
  try {
    await h.flush();
    const body = h.doc.body;
    assert.equal(body.classList.contains('termview'), false, 'overblik');
    click(h.doc.querySelector('[data-key="repo:alpha"]'));
    assert.equal(body.classList.contains('termview'), false, 'repo-visning');
    click(tab(h, 'term:a1a1'));
    assert.equal(body.classList.contains('termview'), true, 'terminal');
    click(tab(h, 'overview'));
    assert.equal(body.classList.contains('termview'), false, 'tilbage til repo');
    h.location.hash = '#repo=alpha&view=term:a1a1&split=b2b2';
    h.win.listeners.get('hashchange').forEach((fn) => fn({}));
    assert.equal(body.classList.contains('termview'), true, 'split');
    click(h.doc.getElementById('missionnav'));
    assert.equal(body.classList.contains('termview'), false, 'Mission Control');
    assert.equal(body.classList.contains('sideopen'), false);
  } finally { h.cleanup(); }
});

test('knappen viser og skjuler repos: aria-expanded følger, fokus bliver på knappen, og valget nulstilles ved navigation', async () => {
  const h = createHarness(state());
  try {
    await h.flush();
    click(h.doc.querySelector('[data-key="repo:alpha"]'));
    click(tab(h, 'term:a1a1'));
    const btn = h.doc.getElementById('sidetoggle');
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    assert.equal(btn.textContent, 'Vis repos');
    assert.equal(h.doc.getElementById('sidecur').textContent, 'alpha', 'viser det aktuelle repo');
    btn.focus();
    click(btn);
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
    assert.equal(btn.textContent, 'Skjul repos');
    assert.equal(h.doc.body.classList.contains('sideopen'), true);
    assert.equal(h.doc.activeElement, btn, 'fokus må ikke flytte sig');
    // Vælges et andet repo i den åbne liste, foldes den sammen igen næste gang en terminal åbnes.
    click(h.doc.querySelector('[data-key="repo:beta"]'));
    assert.equal(h.doc.body.classList.contains('sideopen'), false);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    click(btn);
    click(btn);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
  } finally { h.cleanup(); }
});

test('index.html har en rigtig button med aria-expanded, og CSS foldes kun under 860 px uden animation', () => {
  const tag = INDEX_HTML.match(/<button[^>]*id="sidetoggle"[^>]*>/);
  assert.ok(tag, 'knappen findes i index.html');
  assert.match(tag[0], /type="button"/);
  assert.match(tag[0], /aria-expanded="false"/);
  assert.match(tag[0], /aria-controls="sidelist"/);
  assert.match(INDEX_HTML, /id="sidelist"/);
  const mq = STYLES_CSS.indexOf('@media (max-width: 860px)');
  const close = STYLES_CSS.indexOf('\n}\n', mq);
  const outside = STYLES_CSS.slice(0, mq) + STYLES_CSS.slice(close);
  assert.ok(/\.termview/.test(STYLES_CSS.slice(mq, close)), 'termview-regler skal ligge i 860px-blokken');
  assert.ok(!/termview|sideopen|sidebarbar/.test(outside.replace(/\.sidebarbar \{ display: none; \}/, '')), 'ingen foldning uden for media query');
  const bar = STYLES_CSS.slice(mq, close).split('\n').filter((l) => /termview|sidebarbar|sidecur|sidewait/.test(l));
  assert.ok(bar.length > 0 && bar.every((l) => !/transition|animation/.test(l)), 'foldningen animeres ikke');
});

test('"venter på dig" vises ved siden af knappen i terminalvisning og skjules ved 0', async () => {
  const st = state();
  const h = createHarness(st);
  try {
    await h.flush();
    click(h.doc.querySelector('[data-key="repo:alpha"]'));
    click(tab(h, 'term:a1a1'));
    const sw = h.doc.getElementById('sidewait');
    assert.equal(sw.hidden, false);
    assert.equal(sw.textContent, '1 venter på dig');
  } finally { h.cleanup(); }
  const st0 = state();
  st0.sessions[1].status = 'arbejder';
  const h0 = createHarness(st0);
  try {
    await h0.flush();
    click(h0.doc.querySelector('[data-key="repo:alpha"]'));
    click(tab(h0, 'term:a1a1'));
    assert.equal(h0.doc.getElementById('sidewait').hidden, true);
    assert.equal(h0.doc.getElementById('sidewait').textContent, '');
  } finally { h0.cleanup(); }
});

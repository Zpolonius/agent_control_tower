'use strict';
// Issue #82: terminal-værktøjslinjen viser kun primære handlinger; sekundære værktøjer ligger i "Handlinger ▾".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const STYLES_CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
let live = null;
const opts = { fetch: async (url, o, cur) => { live = cur; return /\/(paste|approve)$/.test(url) ? { ok: true, status: 200, json: async () => ({}), text: async () => '{}' } : null; } };

function state(mutate) {
  const st = baseState();
  st.sessions[0].id = 'a1a1';
  st.sessions[1].id = 'b2b2';
  st.sessions[1].repo = 'alpha';
  if (mutate) mutate(st);
  return st;
}
async function openTerm(st, id = 'a1a1') {
  const h = createHarness(st, opts);
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  h.doc.querySelector(`[data-key="tab:term:${id}"]`).click();
  await h.flush();
  return h;
}
const bar = (h) => h.doc.querySelector('.panelbar');
const menuBtn = (h) => bar(h).querySelector('[data-key="term-menu"]');
const panel = (h) => h.doc.getElementById('menu-term-menu');
const items = (h) => panel(h).querySelectorAll('button');
const byText = (h, re) => items(h).find((b) => re.test(b.textContent));
const direct = (h) => bar(h).querySelectorAll('button').filter((b) => !b.closest('.menupanel'));
const refresh = async (h) => { h.doc.dispatchEvent(h.makeEvent('visibilitychange', { bubbles: false })); await h.flush(); };

test('.termbuttons har 6px mellemrum mellem knapperne (#82)', () => {
  const m = /\.termbuttons\s*\{([^}]*)\}/.exec(STYLES_CSS);
  assert.ok(m && /gap:\s*6px/.test(m[1]));
});

test('værktøjslinjen indeholder hverken #termhint eller /compact og Bed om resumé direkte', async () => {
  const h = await openTerm(state());
  try {
    assert.ok(!bar(h).querySelector('#termhint'));
    assert.ok(!direct(h).some((b) => /\/compact|Bed om resumé/.test(b.textContent)));
  } finally { h.cleanup(); }
});

test('der er en "Handlinger"-menu med /compact, Bed om resumé og del skærm for en kørende agent', async () => {
  const h = await openTerm(state());
  try {
    assert.match(menuBtn(h).textContent, /Handlinger/);
    assert.ok(byText(h, /^\/compact$/));
    assert.ok(byText(h, /Bed om resumé/));
    assert.ok(byText(h, /Del skærm med Gemini/));
  } finally { h.cleanup(); }
});

test('punkterne sender de samme forespørgsler som før', async () => {
  const h = await openTerm(state());
  try {
    const posts = () => h.requests.filter((r) => /\/api\/sessions\/a1a1\/(paste|approve)$/.test(r.url));
    menuBtn(h).click();
    byText(h, /Bed om resumé/).click();
    await h.flush();
    assert.equal(posts().length, 1);
    assert.match(posts()[0].body.text, /resumé på dansk/);
    menuBtn(h).click();
    byText(h, /^\/compact$/).click();
    await new Promise((r) => setTimeout(r, 150));
    await h.flush();
    assert.deepEqual(posts().slice(1).map((r) => [r.url, r.body]), [
      ['/api/sessions/a1a1/paste', { text: '/compact' }], ['/api/sessions/a1a1/approve', { key: 'enter' }]]);
  } finally { h.cleanup(); }
});

test('"Del skærm med …" åbner split', async () => {
  const h = await openTerm(state());
  try {
    menuBtn(h).click();
    byText(h, /Del skærm med Gemini/).click();
    await h.flush();
    assert.ok(h.doc.querySelector('.termsplit'));
  } finally { h.cleanup(); }
});

test('ingen menu for en shell uden andre sessioner', async () => {
  const h = await openTerm(state((st) => { st.sessions = [{ id: 'sh01', name: 'Terminal', kind: 'shell', repo: 'alpha', status: 'arbejder', startedAt: Date.now(), exitCode: null }]; }), 'sh01');
  try {
    assert.ok(!menuBtn(h));
  } finally { h.cleanup(); }
});

test('en afsluttet agent har ikke /compact og Bed om resumé i menuen', async () => {
  const h = await openTerm(state((st) => { st.sessions[0].exitCode = 0; st.sessions[0].status = 'afsluttet'; }));
  try {
    assert.ok(!byText(h, /compact|resumé/));
  } finally { h.cleanup(); }
});

test('#termhint står under terminalen som lille, dæmpet tekst', async () => {
  const h = await openTerm(state());
  try {
    const hint = h.doc.getElementById('termhint');
    assert.ok(hint && !bar(h).contains(hint));
    assert.match(hint.textContent, /F6 forlader terminalen/);
    const kids = h.doc.getElementById('panel').children;
    assert.ok(kids[kids.length - 1] === hint || kids[kids.length - 1].contains(hint));
    assert.ok(/\.termhint\s*\{[^}]*font-size/.test(STYLES_CSS) || /#termhint\s*\{[^}]*font-size/.test(STYLES_CSS) || /\.hint\s*\{[^}]*color:\s*var\(--muted\)/.test(STYLES_CSS));
  } finally { h.cleanup(); }
});

test('menuen forbliver åben med samme fokuserede punkt efter en live-opdatering', async () => {
  const h = await openTerm(state());
  try {
    menuBtn(h).click();
    byText(h, /Bed om resumé/).focus();
    live.sessions.push({ id: 'c3c3', name: 'Ny', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'arbejder', startedAt: Date.now(), exitCode: null });
    await refresh(h);
    assert.equal(menuBtn(h).getAttribute('aria-expanded'), 'true');
    assert.ok(!panel(h).hasAttribute('hidden'));
    assert.ok(byText(h, /Del skærm med Ny/), 'menuen er opdateret');
    assert.ok(h.doc.activeElement === byText(h, /Bed om resumé/));
  } finally { h.cleanup(); }
});

test('med aktiv split ligger Byt side og Luk delt skærm direkte i værktøjslinjen', async () => {
  const h = await openTerm(state());
  try {
    menuBtn(h).click();
    byText(h, /Del skærm med Gemini/).click();
    await h.flush();
    assert.ok(direct(h).some((b) => /Byt side/.test(b.textContent)));
    assert.ok(direct(h).some((b) => /Luk delt skærm/.test(b.textContent)));
    assert.ok(!byText(h, /Del skærm med/), 'ingen del-skærm-punkter mens split er aktiv');
  } finally { h.cleanup(); }
});

test('#82: menupanelet kan rulle, så mange "Del skærm med …"-punkter ikke løber ud af skærmen', () => {
  const m = STYLES_CSS.match(/\.menupanel\s*\{([^}]*)\}/);
  assert.ok(m, '.menupanel-regel findes');
  assert.match(m[1], /max-height:/);
  assert.match(m[1], /overflow-y:\s*auto/);
});

test('#82: forsvinder sessionen for det fokuserede menupunkt, bliver fokus i menuen (ikke på body)', async () => {
  const h = await openTerm(state((st) => st.sessions.push({ id: 'c3c3', name: 'Tre', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'arbejder', startedAt: Date.now(), exitCode: null })));
  try {
    menuBtn(h).click();
    h.doc.querySelector('[data-key="term-split:c3c3"]').focus();
    live.sessions = live.sessions.filter((x) => x.id !== 'c3c3');
    h.doc.dispatchEvent(h.makeEvent('visibilitychange', { bubbles: false }));
    await h.flush();
    const a = h.doc.activeElement;
    assert.ok(a && a !== h.doc.body && a.isConnected, 'fokus må ikke falde til body');
    assert.ok(h.doc.getElementById('askbox').contains(a), 'fokus bliver i Handlinger-menuen');
  } finally { h.cleanup(); }
});

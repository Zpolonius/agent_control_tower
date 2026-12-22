'use strict';
// Issue #83: faste repo-visninger og live terminal-sessioner ligger i to adskilte fanelinjer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const STYLES_CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

function sess(id, name, status, extra) {
  const now = Date.now();
  return Object.assign({ id, name, kind: 'agent', agentId: 'claude', repo: 'alpha', status, startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null }, extra || {});
}
async function openRepo(sessions) {
  const st = baseState();
  st.sessions = sessions;
  const ok = (d) => ({ ok: true, status: 200, json: async () => structuredClone(d), text: async () => JSON.stringify(d) });
  const h = createHarness(st, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) return ok(st);
      if (url.startsWith('/api/roles')) return ok({ stacks: [], roles: [], reports: [] });
      return null;
    },
  });
  h.cur = st;
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  await h.flush();
  return h;
}
const fixedNav = (h) => h.doc.getElementById('tabs');
const sessNav = (h) => h.doc.getElementById('sessiontabs');
const key = (h, k) => h.doc.querySelector(`[data-key="${k}"]`);
const fixedLabels = (h) => fixedNav(h).querySelectorAll('.tab').filter((b) => !b.closest('.menupanel')).map((b) => b.textContent);
const live = (h) => { h.doc.dispatchEvent(h.makeEvent('visibilitychange', { bubbles: false })); return h.flush(); };

test('to adskilte navs med aria-labels (#83)', async () => {
  const h = await openRepo([sess('s1', 'Claude Code', 'arbejder')]);
  try {
    assert.equal(fixedNav(h).getAttribute('aria-label'), 'Visninger i repoet');
    assert.ok(sessNav(h), 'sessionsnav findes');
    assert.equal(sessNav(h).getAttribute('aria-label'), 'Sessioner i repoet');
    const kids = fixedNav(h).parentNode.children || fixedNav(h).parentNode.childNodes;
    assert.ok(kids[0] === fixedNav(h) && kids[1] === sessNav(h), 'sessionsnav ligger lige under');
    assert.ok(!fixedNav(h).querySelector('[data-key="tab:term:s1"]'));
    assert.ok(sessNav(h).querySelector('[data-key="tab:term:s1"]'));
  } finally { h.cleanup(); }
});

test('fast linje: Overblik, Issues, Pull requests, Hjerne + Mere med Roller/Rapporter/Skills', async () => {
  const h = await openRepo([]);
  try {
    const labels = fixedLabels(h);
    assert.deepEqual(labels.slice(0, 4), ['Overblik', 'Issues', 'Pull requests', 'Hjerne']);
    assert.equal(labels.length, 5);
    assert.match(labels[4], /^Mere/);
    const panel = fixedNav(h).querySelector('.menupanel');
    assert.deepEqual(panel.querySelectorAll('button').map((b) => b.textContent), ['Roller', 'Rapporter', 'Skills']);
    for (const id of ['roles', 'reports', 'skills']) assert.ok(panel.querySelector(`[data-key="tab:${id}"]`));
  } finally { h.cleanup(); }
});

test('punkter i Mere skifter visning og URL', async () => {
  const h = await openRepo([]);
  try {
    for (const id of ['roles', 'reports', 'skills']) {
      key(h, `tab:${id}`).click();
      await h.flush();
      assert.equal(key(h, `tab:${id}`).getAttribute('aria-current'), 'page');
      assert.match(h.location.hash, new RegExp(`view=${id}`));
    }
  } finally { h.cleanup(); }
});

test('Mere-knappen viser den aktuelle visning, og kun den er aria-current', async () => {
  const h = await openRepo([]);
  try {
    assert.equal(key(h, 'tab-more').textContent, 'Mere ▾');
    assert.equal(key(h, 'tab-more').getAttribute('aria-current'), null);
    key(h, 'tab:roles').click();
    await h.flush();
    assert.equal(key(h, 'tab-more').textContent, 'Mere: Roller ▾');
    assert.equal(key(h, 'tab-more').getAttribute('aria-current'), 'page');
    assert.equal(key(h, 'tab:overview').getAttribute('aria-current'), null);
    key(h, 'tab:issues').click();
    await h.flush();
    assert.equal(key(h, 'tab-more').textContent, 'Mere ▾');
  } finally { h.cleanup(); }
});

test('sessionsnav findes kun når repoet har sessioner, og Del skærm kun ved ≥2', async () => {
  let h = await openRepo([]);
  try { assert.equal(sessNav(h), null); } finally { h.cleanup(); }
  h = await openRepo([sess('s1', 'Claude Code', 'arbejder')]);
  try {
    assert.ok(sessNav(h));
    assert.equal(key(h, 'tab:grid'), null);
  } finally { h.cleanup(); }
  h = await openRepo([sess('s1', 'Claude Code', 'arbejder'), sess('s2', 'Gemini', 'arbejder')]);
  try {
    assert.ok(sessNav(h).querySelector('[data-key="tab:grid"]'));
    assert.match(key(h, 'tab:grid').textContent, /Del skærm \(2\)/);
    assert.equal(fixedNav(h).querySelector('[data-key="tab:grid"]'), null);
  } finally { h.cleanup(); }
});

test('flere sessioner tilføjer intet til den faste linje', async () => {
  const h0 = await openRepo([]);
  const before = fixedNav(h0).querySelectorAll('button').length;
  h0.cleanup();
  const h = await openRepo([sess('s1', 'A', 'arbejder'), sess('s2', 'B', 'venter'), sess('s3', 'C', 'arbejder')]);
  try { assert.equal(fixedNav(h).querySelectorAll('button').length, before); } finally { h.cleanup(); }
});

test('ventende session får fremhævning, og rækkefølgen bevares', async () => {
  const h = await openRepo([sess('s1', 'A', 'arbejder'), sess('s2', 'B', 'venter'), sess('s3', 'C', 'afventer', { waitingFor: 'agent' })]);
  try {
    assert.ok(!key(h, 'tab:term:s1').classList.contains('waiting'));
    assert.ok(key(h, 'tab:term:s2').classList.contains('waiting'));
    assert.ok(!key(h, 'tab:term:s3').classList.contains('waiting'));
    const order = sessNav(h).querySelectorAll('.tab').map((b) => b.getAttribute('data-key'));
    assert.deepEqual(order, ['tab:grid', 'tab:term:s1', 'tab:term:s2', 'tab:term:s3']);
    assert.match(STYLES_CSS, /\.tab\.waiting\s*\{/);
  } finally { h.cleanup(); }
});

test('F6 fra session-terminal fokuserer aktuel sessionsfane i sessionslinjen', async () => {
  const h = await openRepo([sess('s1', 'A', 'arbejder'), sess('s2', 'B', 'venter')]);
  try {
    key(h, 'tab:term:s1').click();
    await h.flush();
    const term = h.terminalInstances[0];
    term.focus();
    assert.equal(term.customKeyHandler(h.makeEvent('keydown', { key: 'F6' })), false);
    assert.ok(h.doc.activeElement === sessNav(h).querySelector('[aria-current="page"]'));
    assert.ok(sessNav(h).contains(h.doc.activeElement));
  } finally { h.cleanup(); }
});

test('Mere-menuen forbliver åben og beholder fokus ved live-opdatering', async () => {
  const h = await openRepo([sess('s1', 'A', 'arbejder')]);
  try {
    key(h, 'tab-more').click();
    assert.equal(key(h, 'tab-more').getAttribute('aria-expanded'), 'true');
    key(h, 'tab:reports').focus();
    h.cur.sessions[0].status = 'venter';
    await live(h);
    assert.equal(key(h, 'tab-more').getAttribute('aria-expanded'), 'true');
    assert.ok(!fixedNav(h).querySelector('.menupanel').hasAttribute('hidden'));
    assert.ok(h.doc.activeElement === key(h, 'tab:reports'));
    assert.ok(key(h, 'tab:term:s1').classList.contains('waiting'), 'sessionsfanen er opdateret');
  } finally { h.cleanup(); }
});

test('fast linje ruller ikke vandret (ombrydes), sessionslinjen må rulle', () => {
  const rule = (sel) => (STYLES_CSS.match(new RegExp(`(?:^|\\n)${sel.replace(/[.#]/g, '\\$&')}\\s*\\{([^}]*)\\}`)) || [])[1] || '';
  const fixed = rule('.tabs');
  assert.ok(/flex-wrap:\s*wrap/.test(fixed), '.tabs ombrydes');
  assert.ok(!/overflow-x:\s*auto/.test(fixed), '.tabs ruller ikke');
  assert.ok(/overflow-x:\s*auto/.test(rule('.tabs.sessiontabs')), '.sessiontabs må rulle');
});

test('Mere-knapperne har forskellige tilgængelige navne (#83)', async () => {
  const h = await openRepo([]);
  try {
    const name = (el) => el.getAttribute('aria-label') || el.textContent;
    const head = key(h, 'head-menu');
    assert.notEqual(name(head), name(key(h, 'tab-more')));
    key(h, 'tab:roles').click();
    await h.flush();
    assert.match(name(key(h, 'tab-more')), /^Mere: Roller/, 'synlig tekst indgår i navnet (WCAG 2.5.3)');
  } finally { h.cleanup(); }
});

test('live statusændring flytter/afkobler aldrig nav#tabs eller nav#sessiontabs', async () => {
  const h = await openRepo([sess('s1', 'A', 'arbejder')]);
  try {
    const f = fixedNav(h); const s = sessNav(h);
    let detached = 0;
    for (const n of [f, s]) { const r = n.remove.bind(n); n.remove = () => { detached++; r(); }; }
    const layers = f.parentNode; const rc = layers.replaceChildren.bind(layers);
    layers.replaceChildren = (...a) => { detached++; rc(...a); };
    h.cur.sessions[0].status = 'venter';
    await live(h);
    assert.ok(fixedNav(h) === f && sessNav(h) === s, 'samme elementer');
    assert.equal(detached, 0, 'ingen afkobling');
    assert.ok(f.isConnected && s.isConnected);
  } finally { h.cleanup(); }
});

'use strict';
// QA (#83): ekstra adversarielle tjek af de to fanelinjer.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

function sess(id, name, status, extra) {
  const now = Date.now();
  return Object.assign({ id, name, kind: 'agent', agentId: 'claude', repo: 'alpha', status, startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null }, extra || {});
}
async function boot(sessions, hash) {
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
  if (hash) { h.location.hash = hash; h.win.listeners.get('hashchange').forEach((fn) => fn({})); }
  await h.flush();
  if (!hash) { h.doc.querySelector('[data-key="repo:alpha"]').click(); await h.flush(); }
  return h;
}
const key = (h, k) => h.doc.querySelector(`[data-key="${k}"]`);
const live = (h) => { h.doc.dispatchEvent(h.makeEvent('visibilitychange', { bubbles: false })); return h.flush(); };
const fireHash = async (h, hash) => { h.location.hash = hash; h.win.listeners.get('hashchange').forEach((fn) => fn({})); await h.flush(); };

test('QA a: view=roles → første .tab[aria-current] er Mere-knappen, ikke det skjulte menupunkt', async () => {
  const h = await boot([sess('s1', 'A', 'arbejder')]);
  try {
    key(h, 'tab:roles').click();
    await h.flush();
    const cur = h.doc.querySelector('.tab[aria-current="page"]');
    assert.ok(cur === key(h, 'tab-more'));
    assert.ok(!key(h, 'tab:roles').classList.contains('tab'), 'menupunktet er ikke .tab');
  } finally { h.cleanup(); }
});

test('QA a: view=term → intet .tab[aria-current] før sessionsfanen', async () => {
  const h = await boot([sess('s1', 'A', 'arbejder'), sess('s2', 'B', 'venter')]);
  try {
    key(h, 'tab:term:s2').click();
    await h.flush();
    assert.ok(h.doc.querySelector('.tab[aria-current="page"]') === key(h, 'tab:term:s2'));
  } finally { h.cleanup(); }
});

test('QA b: fokus på Issues overlever live-opdatering med statusskift', async () => {
  const h = await boot([sess('s1', 'A', 'arbejder')]);
  try {
    key(h, 'tab:overview').click();
    await h.flush();
    key(h, 'tab:issues').focus();
    const navBefore = h.doc.getElementById('tabs');
    const snavBefore = h.doc.getElementById('sessiontabs');
    h.cur.sessions[0].status = 'venter';
    await live(h);
    assert.ok(key(h, 'tab:term:s1').classList.contains('waiting'));
    assert.equal(h.doc.activeElement.dataset.key, 'tab:issues');
    assert.ok(h.doc.getElementById('tabs') === navBefore, 'samme nav#tabs');
    assert.ok(h.doc.getElementById('sessiontabs') === snavBefore, 'samme nav#sessiontabs');
  } finally { h.cleanup(); }
});

test('QA b: sessionslinjen forsvinder når sidste session forsvinder', async () => {
  const h = await boot([sess('s1', 'A', 'arbejder')]);
  try {
    assert.ok(h.doc.getElementById('sessiontabs'));
    h.cur.sessions = [];
    await live(h);
    assert.equal(h.doc.getElementById('sessiontabs'), null);
  } finally { h.cleanup(); }
});

test('QA c: åben Mere i fanelinjen lukkes ved Tilbage/ændret adresse (uden klik)', async () => {
  const h = await boot([]);
  try {
    key(h, 'tab-more').click();
    assert.equal(key(h, 'tab-more').getAttribute('aria-expanded'), 'true');
    await fireHash(h, '#repo=beta&view=overview');
    assert.equal(key(h, 'tab-more').getAttribute('aria-expanded'), 'false', 'Mere-menuen lækker til andet repo');
  } finally { h.cleanup(); }
});

test('QA d: to Mere-menuer har forskellige nøgler; åbning af den ene lukker den anden', async () => {
  const h = await boot([]);
  try {
    const head = key(h, 'head-menu');
    assert.ok(head && key(h, 'tab-more') && head !== key(h, 'tab-more'));
    head.click();
    assert.equal(key(h, 'head-menu').getAttribute('aria-expanded'), 'true');
    key(h, 'tab-more').click();
    assert.equal(key(h, 'tab-more').getAttribute('aria-expanded'), 'true');
    assert.equal(key(h, 'head-menu').getAttribute('aria-expanded'), 'false');
  } finally { h.cleanup(); }
});

for (const [hash, k] of [['#repo=alpha&view=roles', 'tab-more'], ['#repo=alpha&view=grid', 'tab:grid'], ['#repo=alpha&view=term:b2b2', 'tab:term:b2b2']]) {
  test(`QA f: ${hash} ved indlæsning giver korrekt aktuel fane`, async () => {
    const h = await boot([sess('a1a1', 'A', 'arbejder'), sess('b2b2', 'B', 'venter')], hash);
    try {
      assert.ok(h.doc.querySelector('.tab[aria-current="page"]') === key(h, k));
      if (k === 'tab-more') {
        assert.equal(key(h, 'tab-more').textContent, 'Mere: Roller ▾');
        assert.equal(key(h, 'tab:roles').getAttribute('aria-current'), 'page');
      }
    } finally { h.cleanup(); }
  });
}

test('QA r2: sidste session slutter og ny starter → #sessiontabs igen lige under #tabs med aria-label', async () => {
  const h = await boot([sess('s1', 'A', 'arbejder')]);
  try {
    h.cur.sessions = [];
    await live(h);
    assert.equal(h.doc.getElementById('sessiontabs'), null);
    h.cur.sessions = [sess('s9', 'Z', 'arbejder')];
    await live(h);
    const tabs = h.doc.getElementById('tabs');
    const kids = tabs.parentNode.children;
    assert.equal(kids.length, 2);
    assert.ok(kids[0] === tabs && kids[1] === h.doc.getElementById('sessiontabs'));
    assert.equal(h.doc.getElementById('sessiontabs').getAttribute('aria-label'), 'Sessioner i repoet');
    assert.ok(h.doc.getElementById('sessiontabs').querySelector('[data-key="tab:term:s9"]'));
  } finally { h.cleanup(); }
});

test('QA r2: head-menu og tab-more lukkes begge ved ændret adresse', async () => {
  const h = await boot([]);
  try {
    key(h, 'head-menu').click();
    key(h, 'tab-more').click(); // lukker head-menu via klik-udenfor; åbn den igen uden klik:
    await fireHash(h, '#repo=beta&view=overview');
    await fireHash(h, '#repo=alpha&view=overview');
    assert.equal(key(h, 'head-menu').getAttribute('aria-expanded'), 'false');
    assert.equal(key(h, 'tab-more').getAttribute('aria-expanded'), 'false');
  } finally { h.cleanup(); }
});

test('QA r2: WCAG 2.5.3 label-in-name – synlig tekst "Mere" indgår i tilgængeligt navn', async () => {
  const h = await boot([]);
  try {
    const name = (el) => el.getAttribute('aria-label') || el.textContent;
    for (const k of ['head-menu', 'tab-more']) assert.match(name(key(h, k)), /Mere/i, `${k}: "${name(key(h, k))}"`);
  } finally { h.cleanup(); }
});

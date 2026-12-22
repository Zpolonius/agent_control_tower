'use strict';
// Issue #85: fejlbesked og "Prøv igen" når worktrees eller sessions-resumé fejler.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const fail = (msg = 'Serverfejl 500') => ({ ok: false, status: 500, json: async () => ({ error: msg }), text: async () => JSON.stringify({ error: msg }) });
const ok = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
const wtData = { currentBranch: 'main', detached: false, branches: [{ name: 'main', current: true, checkedOut: true }, { name: 'feat/old', current: false, checkedOut: false }], worktrees: [] };
const summary = { available: true, fileCount: 2, added: 3, removed: 1, commits: [], files: [], uncommitted: false, startedAt: Date.now() - 60000, lastOutputAt: Date.now() };

function state(status = 'venter') {
  const st = baseState();
  st.sessions[0].id = 'a1a1';
  st.sessions[0].status = status;
  st.sessions[1].id = 'b2b2';
  st.sessions[1].repo = 'alpha';
  return st;
}
const tab = (h, id) => h.doc.querySelector(`[data-key="tab:${id}"]`);
const count = (h, re) => h.requests.filter((r) => re.test(r.url)).length;
const retryBtn = (root) => root.querySelectorAll('button').find((b) => b.textContent === 'Prøv igen') || null;
const errbox = (root) => root.querySelector('.errbox');
const text = (el) => el.textContent;
const isOpen = (det) => !!(det.open || det.hasAttribute('open'));
function userToggle(h, det, open) {
  det.open = open;
  if (open) det.setAttribute('open', ''); else det.removeAttribute('open');
  det.dispatchEvent(h.makeEvent('toggle', { bubbles: false }));
  return h.flush();
}
async function toRepo(h) {
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  await h.flush();
}

test('1: /api/worktrees fejler: fejlbesked og Prøv igen i værktøjslinjen, ikke tavs "Ingen branches fundet"', async () => {
  const h = createHarness(state(), { fetch: async (url) => (url.startsWith('/api/worktrees') ? fail('Worktrees utilgængelige') : null) });
  try {
    await toRepo(h);
    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    const bar = h.doc.getElementById('worktreebar');
    assert.match(text(bar), /Worktrees utilgængelige/);
    assert.ok(bar.querySelector('.alert'), 'role=alert');
    assert.ok(retryBtn(bar), 'Prøv igen-knap');
    assert.doesNotMatch(text(bar), /Ingen branches fundet/);
  } finally { h.cleanup(); }
});

test('2: Prøv igen på worktrees henter igen og viser branches ved succes; fokus tabes ikke', async () => {
  let failing = true;
  const h = createHarness(state(), { fetch: async (url) => (url.startsWith('/api/worktrees') ? (failing ? fail() : ok(wtData)) : null) });
  try {
    await toRepo(h);
    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    failing = false;
    const before = count(h, /^\/api\/worktrees/);
    retryBtn(h.doc.getElementById('worktreebar')).click();
    await h.flush();
    assert.equal(count(h, /^\/api\/worktrees/), before + 1);
    const bar = h.doc.getElementById('worktreebar');
    assert.equal(errbox(bar), null, 'fejlen er væk');
    assert.ok(h.doc.activeElement !== h.doc.body, 'fokus er ikke faldet til body');
    h.doc.getElementById('wtmode').value = 'existing';
    h.doc.getElementById('wtmode').dispatchEvent(h.makeEvent('change', { target: h.doc.getElementById('wtmode') }));
    await h.flush();
    assert.match(text(h.doc.getElementById('wtexisting')), /feat\/old/);
  } finally { h.cleanup(); }
});

test('3: Prøv igen på worktrees fejler igen: ny brugbar knap og fokus på den', async () => {
  const h = createHarness(state(), { fetch: async (url) => (url.startsWith('/api/worktrees') ? fail('Stadig fejl') : null) });
  try {
    await toRepo(h);
    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    const first = retryBtn(h.doc.getElementById('worktreebar'));
    first.click();
    assert.ok(first.hasAttribute('disabled'), 'knappen låses under hentning');
    await h.flush();
    const second = retryBtn(h.doc.getElementById('worktreebar'));
    assert.ok(second && !second.hasAttribute('disabled'), 'frisk, aktiv knap');
    assert.ok(h.doc.activeElement === second, 'fokus på den nye knap');
    assert.match(text(h.doc.getElementById('worktreebar')), /Stadig fejl/);
  } finally { h.cleanup(); }
});

test('4: "Ingen branches fundet" vises stadig når worktrees lykkes med tom liste', async () => {
  const h = createHarness(state(), { fetch: async (url) => (url.startsWith('/api/worktrees') ? ok({ currentBranch: 'main', detached: false, branches: [], worktrees: [] }) : null) });
  try {
    await toRepo(h);
    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    const mode = h.doc.getElementById('wtmode');
    mode.value = 'existing';
    mode.dispatchEvent(h.makeEvent('change', { target: mode }));
    await h.flush();
    const bar = h.doc.getElementById('worktreebar');
    assert.equal(errbox(bar), null);
    assert.match(text(bar), /Ingen branches fundet/);
  } finally { h.cleanup(); }
});

test('5: et sent fejlsvar fra worktrees efter lukning/ny åbning males ikke ind i nyere visning', async () => {
  const pending = [];
  const h = createHarness(state(), { fetch: (url) => (url.startsWith('/api/worktrees') ? new Promise((res) => pending.push(res)) : null) });
  try {
    await toRepo(h);
    const toggle = () => h.doc.querySelector('[data-key="wt-toggle"]').click();
    toggle(); await h.flush(); // forespørgsel 1
    toggle(); toggle(); await h.flush(); // luk og åbn: forespørgsel 2
    assert.equal(pending.length, 2);
    pending[1](ok(wtData)); await h.flush();
    pending[0](fail('Gammel fejl')); await h.flush();
    const bar = h.doc.getElementById('worktreebar');
    assert.equal(errbox(bar), null, 'den gamle fejl vises ikke');
    assert.doesNotMatch(text(bar), /Gammel fejl/);
  } finally { h.cleanup(); }
});

async function openSummary(h) {
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  tab(h, 'term:a1a1').click();
  await h.flush();
  const det = h.doc.getElementById('sumdetails');
  await userToggle(h, det, true);
  return det;
}
const sumFetch = (fn) => async (url) => (/\/api\/sessions\/a1a1\/summary$/.test(url) ? fn() : null);

test('6: resumé fejler: fejl og Prøv igen i #sumdetails, ikke evig "Henter resumé…"', async () => {
  const h = createHarness(state(), { fetch: sumFetch(() => fail('Resumé fejlede')) });
  try {
    const det = await openSummary(h);
    assert.match(text(det), /Resumé fejlede/);
    assert.ok(retryBtn(det));
    assert.doesNotMatch(text(det), /Henter resumé…/);
  } finally { h.cleanup(); }
});

test('7: Prøv igen på resumé henter igen og viser resuméet; en ny fejl giver en brugbar knap med fokus', async () => {
  let mode = 'fail';
  const h = createHarness(state(), { fetch: sumFetch(() => (mode === 'fail' ? fail('Resumé fejlede') : ok(summary))) });
  try {
    const det = await openSummary(h);
    const before = count(h, /a1a1\/summary$/);
    const btn = retryBtn(det);
    btn.focus(); // som ved et museklik/Enter: knappen har fokus, når den erstattes
    btn.click();
    await h.flush();
    assert.equal(count(h, /a1a1\/summary$/), before + 1);
    const again = retryBtn(h.doc.getElementById('sumdetails'));
    assert.ok(again && !again.hasAttribute('disabled'), 'frisk knap efter ny fejl');
    assert.ok(h.doc.activeElement === again, 'fokus på ny knap');
    mode = 'ok';
    again.focus();
    again.click();
    await h.flush();
    const d = h.doc.getElementById('sumdetails');
    assert.equal(errbox(d), null);
    assert.match(text(d), /2 filer ændret/);
    assert.ok(h.doc.activeElement !== h.doc.body, "fokus er ikke faldet til body");
  } finally { h.cleanup(); }
});

test('8: en fejlet resumé-hentning gentages ikke ved hver opdatering, men ved næste statusskift', async () => {
  const h = createHarness(state('venter'), { fetch: sumFetch(() => fail()) });
  try {
    await h.flush();
    await h.flush();
    const base = count(h, /a1a1\/summary$/);
    assert.ok(base >= 1);
    for (let i = 0; i < 4; i++) { h.doc.dispatchEvent(h.makeEvent('visibilitychange', { bubbles: false })); await h.flush(); }
    assert.equal(count(h, /a1a1\/summary$/), base, 'ingen anmodningsstorm');
  } finally { h.cleanup(); }
});

test('9: en vellykket hentning efter en fejl caches normalt og er ikke markeret som fejl', async () => {
  let mode = 'fail';
  const h = createHarness(state(), { fetch: sumFetch(() => (mode === 'fail' ? fail() : ok(summary))) });
  try {
    const det = await openSummary(h);
    mode = 'ok';
    retryBtn(det).click();
    await h.flush();
    // væk og tilbage: det cachede resumé vises straks, uden fejl
    tab(h, 'overview').click();
    tab(h, 'term:a1a1').click();
    await h.flush();
    const d = h.doc.getElementById('sumdetails');
    assert.equal(errbox(d), null);
    assert.match(text(d), /2 filer ændret/);
  } finally { h.cleanup(); }
});

test('10: et sent fejlsvar for en gammel hentning overskriver ikke et nyere vellykket resumé', async () => {
  const pending = [];
  const h = createHarness(state(), { fetch: sumFetch(() => new Promise((res) => pending.push(res))) });
  try {
    const det = await openSummary(h);
    const n = pending.length; // baggrundshentning + åbning; den sidste hører til åbningen
    assert.ok(n >= 1);
    await userToggle(h, det, false);
    await userToggle(h, h.doc.getElementById('sumdetails'), true); // ny hentning
    assert.equal(pending.length, n + 1);
    pending[n](ok(summary)); await h.flush();
    pending[n - 1](fail('Gammel fejl')); await h.flush();
    const d = h.doc.getElementById('sumdetails');
    assert.equal(errbox(d), null);
    assert.match(text(d), /2 filer ændret/);
  } finally { h.cleanup(); }
});

test('11: resumé-fejl vises i detaljevisningen (ikke på kortet), når hentningen fejler uden et tidligere resumé', async () => {
  const h = createHarness(state('venter'), { fetch: sumFetch(() => fail()) });
  try {
    await h.flush();
    await h.flush();
    assert.equal(h.doc.querySelector('[data-sum="a1a1"]'), null, 'kortet har ikke længere en resumé-linje (#88)');
    h.doc.querySelector('[data-key="desk:a1a1"]').click();
    await h.flush();
    const d = h.doc.getElementById('sumdetails');
    assert.ok(d, 'detaljevisningen har resumé-boksen');
    assert.ok(errbox(d), 'fejlen vises i resumé-boksen');
    assert.match(errbox(d).textContent, /Serverfejl 500/, 'fejlteksten fra serveren vises');
    assert.ok(retryBtn(d), 'Prøv igen-knap i detaljevisningen');
  } finally { h.cleanup(); }
});

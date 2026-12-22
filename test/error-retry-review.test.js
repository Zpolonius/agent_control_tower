'use strict';
// Issue #85, testerens ekstra kanttilfælde: forældede svar efter navigation og fokus der ikke stjæles.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const fail = (msg = 'Serverfejl') => ({ ok: false, status: 500, json: async () => ({ error: msg }), text: async () => JSON.stringify({ error: msg }) });
const ok = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
const wtData = { currentBranch: 'main', detached: false, branches: [{ name: 'main', current: true, checkedOut: true }], worktrees: [] };
function state() {
  const st = baseState();
  st.sessions[0].id = 'a1a1'; st.sessions[0].status = 'venter';
  st.sessions[1].id = 'b2b2';
  return st;
}
const retryBtn = (root) => root.querySelectorAll('button').find((b) => b.textContent === 'Prøv igen') || null;

test('worktrees: repo skiftes mens hentningen kører – ingen fejl males ind i det andet repo, og fejlen står klar ved retur', async () => {
  const pending = [];
  const h = createHarness(state(), { fetch: (url) => (url.startsWith('/api/worktrees') ? new Promise((r) => pending.push(r)) : null) });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click(); await h.flush();
    h.doc.querySelector('[data-key="wt-toggle"]').click(); await h.flush();
    h.doc.querySelector('[data-key="repo:beta"]').click(); await h.flush();
    pending[0](fail('Alpha fejl')); await h.flush();
    assert.doesNotMatch(h.doc.body.textContent, /Alpha fejl/);
    h.doc.querySelector('[data-key="repo:alpha"]').click(); await h.flush();
    const bar = h.doc.getElementById('worktreebar');
    assert.ok(bar, 'baren er stadig åben for alpha');
    assert.match(bar.textContent, /Alpha fejl/);
    assert.ok(retryBtn(bar));
  } finally { h.cleanup(); }
});

test('worktrees: brugeren skriver i branchfeltet mens Prøv igen kører – fokus flyttes ikke til knappen', async () => {
  const pending = [];
  let first = true;
  const h = createHarness(state(), { fetch: (url) => (url.startsWith('/api/worktrees') ? (first ? (first = false, Promise.resolve(fail())) : new Promise((r) => pending.push(r))) : null) });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click(); await h.flush();
    h.doc.querySelector('[data-key="wt-toggle"]').click(); await h.flush();
    retryBtn(h.doc.getElementById('worktreebar')).click(); await h.flush();
    h.doc.getElementById('wtbranch').focus();
    pending[0](fail('Igen')); await h.flush();
    assert.ok(h.doc.activeElement === h.doc.getElementById('wtbranch'), 'fokus bliver i branchfeltet');
  } finally { h.cleanup(); }
});

test('resumé: brugeren forlader sessionen mens hentningen kører – ingen undtagelse, intet males forkert', async () => {
  const pending = [];
  const h = createHarness(state(), { fetch: (url) => (/\/api\/sessions\/a1a1\/summary$/.test(url) ? new Promise((r) => pending.push(r)) : null) });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    h.doc.querySelector('[data-key="tab:term:a1a1"]').click(); await h.flush();
    const det = h.doc.getElementById('sumdetails');
    det.open = true; det.setAttribute('open', ''); det.dispatchEvent(h.makeEvent('toggle', { bubbles: false })); await h.flush();
    h.doc.querySelector('[data-key="repo:beta"]').click(); await h.flush();
    for (const p of pending) p(fail('Sen fejl'));
    await h.flush();
    assert.doesNotMatch(h.doc.body.textContent, /Sen fejl/);
  } finally { h.cleanup(); }
});

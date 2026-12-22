'use strict';
// Issue #87: Prøv igen-knap ved offline-fejl på forsiden og i dashboard.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

function netControl(initiallyOnline) {
  const net = { online: initiallyOnline };
  net.fetch = async (url) => {
    if (url.startsWith('/api/state') && !net.online) throw new TypeError('Failed to fetch');
    return null;
  };
  return net;
}

const retryBtn = (h) => h.doc.querySelectorAll('button').find((b) => b.textContent.trim() === 'Prøv igen') || null;
const stateReqs = (h) => h.requests.filter((r) => r.url.startsWith('/api/state'));

test('#87: forsiden viser Prøv igen-knap ved start uden forbindelse', async (t) => {
  const net = netControl(false);
  const h = createHarness(baseState(), { fetch: net.fetch });
  t.after(h.cleanup);
  await h.flush();
  assert.match(h.doc.getElementById('main').textContent, /Kan ikke få forbindelse til Control Tower\./);
  assert.ok(retryBtn(h), 'Prøv igen-knap mangler');
});

test('#87: dashboard viser Prøv igen-knap efter tabt forbindelse', async (t) => {
  const net = netControl(true);
  const h = createHarness(baseState(), { fetch: net.fetch });
  t.after(h.cleanup);
  await h.flush();
  assert.equal(retryBtn(h), null);
  net.online = false;
  h.doc.getElementById('refresh').click();
  await h.flush();
  assert.match(h.doc.getElementById('dash').textContent, /Mistede forbindelsen til Control Tower/);
  assert.ok(h.doc.getElementById('dash').querySelectorAll('button').some((b) => b.textContent.trim() === 'Prøv igen'));
});

test('#87: klik på Prøv igen henter /api/state?fresh=1', async (t) => {
  const net = netControl(false);
  const h = createHarness(baseState(), { fetch: net.fetch });
  t.after(h.cleanup);
  await h.flush();
  const before = stateReqs(h).length;
  retryBtn(h).click();
  await h.flush();
  const after = stateReqs(h).slice(before);
  assert.ok(after.some((r) => r.url === '/api/state?fresh=1'), 'ingen fresh-hentning');
});

test('#87: efter mislykket forsøg kan brugeren prøve igen, og fokus bevares', async (t) => {
  const net = netControl(false);
  const h = createHarness(baseState(), { fetch: net.fetch });
  t.after(h.cleanup);
  await h.flush();
  retryBtn(h).focus();
  retryBtn(h).click();
  await h.flush();
  const btn = retryBtn(h);
  assert.ok(btn, 'knappen forsvandt');
  assert.equal(btn.hasAttribute('disabled'), false, 'knappen er stadig deaktiveret');
  assert.equal(h.doc.activeElement, btn, 'fokus faldt af knappen');
  const before = stateReqs(h).length;
  btn.click();
  await h.flush();
  assert.ok(stateReqs(h).length > before, 'andet klik gjorde ingenting');
});

test('#87: efter vellykket forsøg forsvinder beskeden og overblikket tegnes', async (t) => {
  const net = netControl(false);
  const h = createHarness(baseState(), { fetch: net.fetch });
  t.after(h.cleanup);
  await h.flush();
  net.online = true;
  retryBtn(h).click();
  await h.flush();
  assert.equal(retryBtn(h), null);
  assert.doesNotMatch(h.doc.getElementById('main').textContent, /Kan ikke få forbindelse/);
  assert.ok(h.doc.getElementById('dash'));
});

test('#87: låst tilstand (401) har ingen Prøv igen-knap', async (t) => {
  const h = createHarness(baseState(), {
    fetch: async (url) => (url.startsWith('/api/state') ? { ok: false, status: 401, json: async () => ({ error: 'x' }), text: async () => '{"error":"x"}' } : null),
  });
  t.after(h.cleanup);
  await h.flush();
  assert.match(h.doc.getElementById('main').textContent, /låst/);
  assert.equal(retryBtn(h), null);
});

test('#87: fokus kommer tilbage til Prøv igen, selv om browseren flytter fokus til body, når knappen deaktiveres', async (t) => {
  const net = netControl(false);
  const h = createHarness(baseState(), { fetch: net.fetch });
  t.after(h.cleanup);
  await h.flush();
  const btn = retryBtn(h);
  // Som i en rigtig browser: en fokuseret knap, der bliver disabled, mister fokus.
  const orig = btn.setAttribute.bind(btn);
  btn.setAttribute = (name, value) => { orig(name, value); if (name === 'disabled') h.doc.activeElement = h.doc.body; };
  btn.focus();
  btn.click();
  assert.notEqual(h.doc.activeElement, btn, 'forudsætning: fokus er faldet af knappen');
  await h.flush();
  assert.equal(retryBtn(h), btn);
  assert.equal(h.doc.activeElement, btn, 'fokus skal tilbage på Prøv igen');
});

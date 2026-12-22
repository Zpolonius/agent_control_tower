'use strict';
// QA-tests for #93: kanttilfælde i ☰ Menu (tastatur, klik udenfor, statuslinjen ved skift locked → ok → offline).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

async function setup(opts) {
  const h = createHarness(baseState(), opts);
  await h.flush();
  const $ = (id) => h.doc.getElementById(id);
  return { h, $, btn: $('burgerbtn'), panel: $('burgerpanel') };
}

test('Escape på lukket menu bliver ikke slugt (defaultPrevented=false)', async () => {
  const { h, btn, panel } = await setup();
  try {
    btn.focus();
    const ev = h.pressKey({ key: 'Escape' }, btn);
    assert.equal(ev.defaultPrevented, false);
    assert.ok(panel.hidden);
  } finally { h.cleanup(); }
});

test('Piletaster: ArrowDown på knappen åbner og fokuserer første punkt, ArrowUp fra første går til sidste, Tab lukker', async () => {
  const { h, $, btn, panel } = await setup();
  try {
    btn.focus();
    h.pressKey({ key: 'ArrowDown' }, btn);
    assert.ok(!panel.hidden);
    assert.ok(h.doc.activeElement === $('notifybtn'));
    h.pressKey({ key: 'ArrowUp' }, $('notifybtn'));
    assert.ok(h.doc.activeElement === $('tokensnav'));
    h.pressKey({ key: 'ArrowDown' }, $('tokensnav'));
    assert.ok(h.doc.activeElement === $('notifybtn'));
    h.pressKey({ key: 'ArrowDown' }, $('notifybtn'));
    assert.ok(h.doc.activeElement === $('soundbtn'));
    h.pressKey({ key: 'Tab' }, $('soundbtn'));
    assert.ok(panel.hidden);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
  } finally { h.cleanup(); }
});

test('Klik udenfor lukker menuen uden at flytte fokus til knappen', async () => {
  const { h, $, btn, panel } = await setup();
  try {
    btn.click();
    assert.ok(!panel.hidden);
    const before = h.doc.activeElement;
    $('summary').click();
    assert.ok(panel.hidden);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    assert.ok(h.doc.activeElement === before);
  } finally { h.cleanup(); }
});

test('Beskeder-klik lukker ikke menuen', async () => {
  const { h, $, panel } = await setup();
  try {
    $('burgerbtn').click();
    $('notifybtn').click();
    await h.flush();
    assert.ok(!panel.hidden);
  } finally { h.cleanup(); }
});

test('#root: locked → ok → offline (uden data) viser korrekt status, skjult når data', async () => {
  let mode = 'locked';
  const h = createHarness(baseState(), {
    fetch: async (url) => {
      if (!url.startsWith('/api/state')) return null;
      if (mode === 'locked') return { status: 401, ok: false, json: async () => ({ error: 'locked' }) };
      if (mode === 'offline') throw new TypeError('network');
      return null;
    },
  });
  const $ = (id) => h.doc.getElementById(id);
  try {
    await h.flush();
    assert.equal($('root').textContent, 'Låst');
    assert.ok(!$('root').hidden);
    assert.equal($('rootpath').textContent, '');
    mode = 'ok';
    await $('refresh').listeners.get('click')[0]();
    await h.flush();
    assert.ok($('root').hidden);
    assert.equal($('rootpath').textContent, '/tmp/projects');
    assert.equal($('rootpath').title, '/tmp/projects');
    mode = 'offline';
    await $('refresh').listeners.get('click')[0]();
    await h.flush();
    // Med data i hånden forbliver statuslinjen skjult; offline-status bæres af #banner (role=alert).
    assert.ok($('banner').textContent.includes('Mistede forbindelsen'));
    assert.ok(!$('banner').hidden);
  } finally { h.cleanup(); }
});

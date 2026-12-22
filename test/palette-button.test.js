'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const INDEX_HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

const { createHarness, baseState } = require('../test-fixtures/ui-harness');

test('index.html har en synlig palette-knap FØRST i .topactions med type="button"', () => {
  const topactions = INDEX_HTML.match(/<div class="topactions">([\s\S]*?)<\/div>/);
  assert.ok(topactions, '.topactions skal findes i index.html');
  const firstButton = topactions[1].match(/<button\b[^>]*>/);
  assert.ok(firstButton, '.topactions skal indeholde en knap');
  assert.match(firstButton[0], /id="palettebtn"/, 'palette-knappen skal være den første knap i .topactions');
  assert.match(firstButton[0], /type="button"/);
  assert.match(firstButton[0], /class="[^"]*\bbtn\b[^"]*"/, 'palette-knappen skal have .btn så touch-reglerne dækker den');
  assert.match(firstButton[0], /aria-keyshortcuts="Alt\+K"/, 'standard aria-keyshortcuts er Alt+K før JS har kørt');
  assert.match(INDEX_HTML, /<button[^>]*id="palettebtn"[^>]*>[\s\S]*?<kbd>[\s\S]*?<\/kbd>[\s\S]*?<\/button>/, 'knappen skal indeholde en <kbd>');
});

test('Palette-knap åbner Command Palette med fokus i søgefeltet og gendanner fokus til knappen ved Escape', async () => {
  const h = createHarness(baseState());
  try {
    await h.flush();
    const btn = h.doc.getElementById('palettebtn');
    assert.ok(btn, 'palettebtn skal findes i DOM');
    // Fokus er et andet sted end knappen før klik (fx Safari, hvor klik ikke giver fokus)
    h.doc.getElementById('home').focus();

    btn.dispatchEvent(h.makeEvent('click', { target: btn, bubbles: true }));
    const dialog = h.doc.querySelector('[role="dialog"]');
    assert.ok(dialog && !dialog.hidden, 'klik på palette-knappen skal åbne dialogen');
    const input = dialog.querySelector('input');
    assert.ok(h.doc.activeElement === input, 'søgefeltet skal have fokus efter åbning');

    h.pressKey({ key: 'Escape' }, input);
    assert.ok(dialog.hidden || !dialog.isConnected, 'Escape skal lukke dialogen');
    assert.ok(h.doc.activeElement === btn, 'fokus skal gendannes til palette-knappen');
  } finally {
    h.cleanup();
  }
});

test('Palette-knap viser Alt+K og aria-keyshortcuts Alt+K på ikke-Mac, med Alt+N-hint i tooltip', async () => {
  const h = createHarness(baseState(), { platform: 'Win32' });
  try {
    await h.flush();
    const btn = h.doc.getElementById('palettebtn');
    const kbd = btn.querySelector('kbd');
    assert.ok(kbd, 'knappen skal have en <kbd>');
    assert.equal(kbd.textContent, 'Alt+K');
    assert.equal(btn.getAttribute('aria-keyshortcuts'), 'Alt+K');
    assert.match(btn.getAttribute('title') || '', /Alt\+N: næste agent der venter/);
  } finally {
    h.cleanup();
  }
});

test('Palette-knap viser ⌘K og aria-keyshortcuts Meta+K på Mac', async () => {
  const h = createHarness(baseState(), { platform: 'MacIntel' });
  try {
    await h.flush();
    const btn = h.doc.getElementById('palettebtn');
    const kbd = btn.querySelector('kbd');
    assert.ok(kbd, 'knappen skal have en <kbd>');
    assert.equal(kbd.textContent, '⌘K');
    assert.equal(btn.getAttribute('aria-keyshortcuts'), 'Meta+K');
  } finally {
    h.cleanup();
  }
});

test('Palette-knap åbner paletten uden fejl når state.data mangler (locked)', async () => {
  const h = createHarness({ repos: [], agents: [], sessions: [] }, {
    fetch: async (url) => {
      if (url === '/api/state') return { status: 401, ok: false, json: async () => ({ error: 'locked' }) };
      return { status: 404, ok: false, json: async () => ({}) };
    },
  });
  try {
    await h.flush();
    const btn = h.doc.getElementById('palettebtn');
    btn.dispatchEvent(h.makeEvent('click', { target: btn, bubbles: true }));
    const dialog = h.doc.querySelector('[role="dialog"]');
    assert.ok(dialog && !dialog.hidden, 'palette skal åbne også når appen er låst');
  } finally {
    h.cleanup();
  }
});

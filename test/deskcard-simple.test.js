'use strict';
// Issue #88: arbejdspladskortet viser kun det vigtigste. Worktree og resumé bor i detaljevisningen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const noSummary = (url) => (url.includes('/summary')
  ? { ok: true, status: 200, json: async () => ({ available: false }), text: async () => '{"available":false}' } : null);

function mkState(extra = {}) {
  const now = Date.now();
  const st = baseState();
  st.sessions = [{
    id: 'd881', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'afsluttet',
    startedAt: now - 20000, lastOutputAt: now - 10000, endedAt: now - 9000, exitCode: 0,
    tokens: { total: 1234, input: 1000, output: 234, contextTokens: 50000, model: 'claude-opus-4', effort: 'high' },
    worktree: { branch: 'feat/x', baseBranch: 'main', mode: 'new', cleaned: false },
    ...extra,
  }];
  return st;
}

test('#88: kortet har højst 8 synlige indholdselementer og ingen worktree/resumé', async () => {
  const h = createHarness(mkState(), { fetch: async (url) => noSummary(url) });
  try {
    await h.flush();
    const card = h.doc.querySelector('.deskcard');
    assert.ok(card);
    const info = card.querySelector('.deskinfo');
    const visible = [...card.children.filter((c) => c !== info), ...info.children].filter((c) => !c.hidden);
    assert.ok(visible.length <= 8, `kortet har ${visible.length} elementer`);
    assert.ok(card.querySelector('.robot'));
    assert.ok(card.querySelector('.deskname'));
    assert.ok(card.querySelector('.deskstatus'));
    assert.ok(card.querySelector('[data-key="desk:d881"]'));
    assert.ok(card.querySelector('[data-time="d881"]'));
    assert.ok(card.querySelector('[data-line="d881"]'));
    assert.ok(card.querySelector('.deskcard button.btn') || card.querySelector('[data-key="desk:d881"]'));
    // Fjernet fra kortet
    assert.ok(card.querySelector('.deskwt') === null, 'ingen worktree-chip på kortet');
    assert.ok(card.querySelector('.desksum') === null && card.querySelector('[data-sum]') === null, 'ingen resumélinje på kortet');
    assert.ok(card.querySelector('[data-key="wtmerge:d881"]') === null);
    assert.ok(card.querySelector('[data-key="wtclean:d881"]') === null);
    assert.ok(card.querySelector('[data-key="wtdelete:d881"]') === null);
    assert.doesNotMatch(card.textContent, /feat\/x/);
  } finally { h.cleanup(); }
});

test('#88: tokens, model/effort og kontekst ligger i ÉN sekundærlinje, og live-opdatering virker på stedet', async () => {
  const st = mkState();
  const cur = structuredClone(st);
  const h = createHarness(st, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) return { ok: true, status: 200, json: async () => structuredClone(cur), text: async () => JSON.stringify(cur) };
      return noSummary(url);
    },
  });
  try {
    await h.flush();
    const card = h.doc.querySelector('.deskcard');
    const metas = card.querySelectorAll('.deskmeta');
    assert.equal(metas.length, 1, 'præcis én sekundærlinje');
    const meta = metas[0];
    const tokens = meta.querySelector('[data-tokens="d881"]');
    const model = meta.querySelector('[data-model="d881"]');
    const ctx = meta.querySelector('[data-ctx="d881"]');
    assert.ok(tokens && model && ctx, 'tokens, model/effort og kontekst er i sekundærlinjen');
    assert.match(meta.textContent, /1[.,]?2.*tokens/);
    assert.match(meta.textContent, /Kontekst/);
    assert.ok(card.querySelector('.deskstatus').querySelector('[data-model]') === null, 'ikke i statuslinjen');
    assert.ok(card.querySelector('.deskstatus').querySelector('[data-ctx]') === null);

    const modelBefore = model.textContent;
    cur.sessions[0].tokens = { ...cur.sessions[0].tokens, total: 9000, input: 8000, output: 1000, contextTokens: 170000, effort: 'low' };
    h.doc.dispatchEvent(h.makeEvent('visibilitychange'));
    await h.flush();
    assert.ok(h.doc.querySelector('.deskcard') === card, 'kortet er ikke genopbygget');
    assert.ok(card.querySelector('[data-tokens="d881"]') === tokens, 'samme element opdateret på stedet');
    assert.match(tokens.textContent, /9/);
    assert.match(ctx.textContent, /Kontekst/);
    assert.match(ctx.className, /fail/);
    assert.ok(card.querySelector('[data-model="d881"]') === model, 'model/effort opdateres på samme element');
    assert.notEqual(model.textContent, modelBefore, 'model/effort-teksten følger med ved live-opdatering');
  } finally { h.cleanup(); }
});

test('#88: hurtig-godkend er stadig ét klik væk, når agenten venter på godkendelse', async () => {
  const st = mkState({ status: 'venter', exitCode: null, endedAt: null, needsApproval: true, approvalKey: 'enter', worktree: null });
  const h = createHarness(st, { fetch: async (url) => noSummary(url) });
  try {
    await h.flush();
    const card = h.doc.querySelector('.deskcard');
    assert.ok(card.querySelector('[data-key="qenter:d881"]'), 'Godkend-knap på kortet');
    assert.ok(card.querySelector('[data-key="qesc:d881"]'));
    const info = card.querySelector('.deskinfo');
    const visible = [...card.children.filter((c) => c !== info), ...info.children].filter((c) => !c.hidden);
    assert.ok(visible.length <= 8);
  } finally { h.cleanup(); }
});

test('#88: detaljevisningen har worktree-oprydning, worktree-chip og resumé', async () => {
  const h = createHarness(mkState(), { fetch: async (url) => noSummary(url) });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="desk:d881"]').click();
    await h.flush();
    for (const k of ['termwtmerge', 'termwtclean', 'termwtdelete']) {
      assert.ok(h.doc.querySelector(`[data-key="${k}:d881"]`), `${k} findes i detaljevisningen`);
    }
    assert.match(h.doc.querySelector('.termtitle').textContent, /feat\/x/, 'worktree-chip i titellinjen');
    assert.ok(h.doc.getElementById('sumdetails'), 'resumé findes i detaljevisningen');
  } finally { h.cleanup(); }
});

test('#88: fetchSummary fejler ikke, når kortet ingen resumélinje har', async () => {
  const h = createHarness(mkState(), { fetch: async (url) => noSummary(url) });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="desk:d881"]').click();
    await h.flush();
    const sd = h.doc.getElementById('sumdetails');
    assert.ok(sd);
    sd.open = true;
    sd.dispatchEvent(h.makeEvent('toggle', { target: sd }));
    await h.flush();
    assert.ok(h.doc.getElementById('sumdetails'));
  } finally { h.cleanup(); }
});

test('#88: CSS gør robotten mini på små skærme (≤ 860 px) uden at røre desktop', () => {
  const m = CSS.match(/@media \(max-width: 860px\)\s*\{/);
  assert.ok(m, 'media-regel findes');
  let depth = 0; let i = m.index + m[0].length - 1; let end = -1;
  for (; i < CSS.length; i++) { if (CSS[i] === '{') depth++; else if (CSS[i] === '}' && --depth === 0) { end = i; break; } }
  const body = CSS.slice(m.index, end);
  assert.match(body, /\.deskcard \.robot\s*\{[^}]*width:\s*48px[^}]*height:\s*34px/);
  assert.match(body, /\.deskcard \.robot \.modelmark\s*\{[^}]*display:\s*none/);
  const outside = CSS.slice(0, m.index) + CSS.slice(end);
  assert.doesNotMatch(outside, /\.deskcard \.robot\s*\{[^}]*48px/, 'desktop uændret');
});

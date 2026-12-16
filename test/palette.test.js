'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_JS = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const STYLES_CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

const { createHarness, baseState } = require('../test-fixtures/ui-harness');

test('Alt+K og Cmd+K åbner/lukker semantisk Command Palette, fokuserer søgefeltet og gendanner fokus ved Escape/backdrop', async () => {
  const h = createHarness(baseState());
  try {
    await h.flush();
    const homeBtn = h.doc.getElementById('home');
    homeBtn.focus();
    assert.equal(h.doc.activeElement, homeBtn);

    // Alt+K åbner dialogen og fokuserer input
    h.pressKey({ key: 'k', altKey: true });
    const dialog = h.doc.querySelector('[role="dialog"]');
    assert.ok(dialog, 'Command Palette dialog skal findes i DOM');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(dialog.hidden, false);
    const input = dialog.querySelector('input');
    assert.ok(input, 'Dialog skal indeholde et søgefelt');
    assert.equal(h.doc.activeElement, input, 'Søgefeltet skal have fokus');

    // Escape lukker dialogen og gendanner fokus
    h.pressKey({ key: 'Escape' }, input);
    assert.ok(dialog.hidden || !dialog.isConnected, 'Escape skal lukke dialogen');
    assert.equal(h.doc.activeElement, homeBtn, 'Fokus skal gendannes til forrige element');

    // Cmd+K (metaKey) åbner igen, og klik på backdrop lukker og gendanner fokus
    h.pressKey({ key: 'k', metaKey: true });
    assert.equal(dialog.hidden, false);
    assert.equal(h.doc.activeElement, input);

    const backdrop = dialog.parentNode;
    assert.ok(backdrop, 'Dialog skal have en backdrop');
    backdrop.dispatchEvent(h.makeEvent('click', { target: backdrop, bubbles: true }));
    assert.ok(dialog.hidden || !dialog.isConnected, 'Backdrop-klik skal lukke dialogen');
    assert.equal(h.doc.activeElement, homeBtn, 'Fokus skal gendannes efter backdrop-klik');

    // Alt+K når åben lukker den (toggle)
    h.pressKey({ key: 'k', altKey: true });
    assert.equal(dialog.hidden, false);
    h.pressKey({ key: 'k', altKey: true }, input);
    assert.ok(dialog.hidden || !dialog.isConnected, 'Alt+K igen skal toggle/lukke dialogen');
  } finally {
    h.cleanup();
  }
});

test('Command Palette filtrerer og udfører skift til repo, start af agent, navigation samt issues/PRs med piletaster og Enter', async () => {
  const h = createHarness(baseState(), {
    issues: [{ number: 42, title: 'Fix login crash', author: 'alice', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] }],
    prs: [{ number: 7, title: 'Add keyboard palette', author: 'bob', branch: 'feat/palette', decision: null, draft: false, updatedAt: new Date().toISOString() }],
  });
  try {
    await h.flush();

    const openAndSearch = (q) => {
      h.pressKey({ key: 'k', altKey: true });
      const dialog = h.doc.querySelector('[role="dialog"]');
      const input = dialog.querySelector('input');
      input.value = q;
      input.dispatchEvent(h.makeEvent('input', { target: input, bubbles: true }));
      return { dialog, input, options: () => dialog.querySelectorAll('[role="option"]') };
    };

    // 1. Skift til repo med ArrowDown + Enter
    let p = openAndSearch('beta');
    assert.ok(p.options().length >= 1, 'Skal matche repo beta');
    h.pressKey({ key: 'ArrowDown' }, p.input);
    h.pressKey({ key: 'ArrowUp' }, p.input);
    h.pressKey({ key: 'Enter' }, p.input);
    await h.flush();
    assert.equal(h.location.hash, '#repo=beta');

    // 2. Start konfigureret agent (fx Claude Code) i valgt repo (beta)
    p = openAndSearch('start claude');
    assert.ok(p.options().some((o) => /claude/i.test(o.textContent) && /beta/i.test(o.textContent)));
    h.pressKey({ key: 'Enter' }, p.input);
    await h.flush();
    const postSession = h.requests.find((r) => r.url === '/api/sessions' && r.method === 'POST');
    assert.ok(postSession, 'Skal kalde POST /api/sessions');
    assert.deepEqual(postSession.body, { repo: 'beta', kind: 'agent', agentId: 'claude' });
    assert.equal(h.location.hash, '#repo=beta&view=term%3Anew001');

    // 3. Hop til Regnskab, Skills, Mission Control, Overblik
    for (const [query, expectedHash] of [
      ['regnskab', '#page=tokens'],
      ['skills', '#page=skills'],
      ['mission', '#page=mission'],
      ['overblik', ''],
    ]) {
      p = openAndSearch(query);
      assert.ok(p.options().length >= 1, `Skal matche "${query}"`);
      h.pressKey({ key: 'Enter' }, p.input);
      await h.flush();
      assert.equal(h.location.hash, expectedHash, `Skal navigere til ${expectedHash} for "${query}"`);
    }

    // 4. Hop til åbne Issues og Pull requests for repo (inkl. hentede/cachede issues & PRs)
    p = openAndSearch('issues alpha');
    assert.ok(p.options().length >= 1);
    h.pressKey({ key: 'Enter' }, p.input);
    await h.flush();
    assert.equal(h.location.hash, '#repo=alpha&view=issues');

    // Nu er issues for alpha cachet – søg direkte efter #42 i paletten
    p = openAndSearch('#42');
    assert.ok(p.options().some((o) => o.textContent.includes('42') && o.textContent.includes('Fix login crash')));
    h.pressKey({ key: 'Enter' }, p.input);
    await h.flush();
    assert.equal(h.location.hash, '#repo=alpha&view=issues&issue=42');

    // Pull requests for alpha
    p = openAndSearch('pull requests alpha');
    assert.ok(p.options().length >= 1);
    h.pressKey({ key: 'Enter' }, p.input);
    await h.flush();
    assert.equal(h.location.hash, '#repo=alpha&view=prs');

    // Cachet PR #7
    p = openAndSearch('#7');
    assert.ok(p.options().some((o) => o.textContent.includes('7') && o.textContent.includes('Add keyboard palette')));
    h.pressKey({ key: 'Enter' }, p.input);
    await h.flush();
    assert.equal(h.location.hash, '#repo=alpha&view=prs&pr=7');
  } finally {
    h.cleanup();
  }
});

test('Alt+N hopper direkte til første ventende agent og viser venlig besked når ingen venter', async () => {
  const st = baseState();
  const h = createHarness(st);
  try {
    await h.flush();

    // Global Alt+N hopper direkte til waiting[0] (sess2222 i beta)
    h.pressKey({ key: 'n', altKey: true });
    await h.flush();
    assert.equal(h.location.hash, '#repo=beta&view=term%3Asess2222');

    // Også inde i xterm terminalen (Option+N på Mac kan give code='KeyN' og non-ASCII ev.key)
    assert.ok(h.terminalInstances.length >= 1);
    const term = h.terminalInstances[0];
    assert.equal(typeof term.customKeyHandler, 'function');

    // Skift væk først og test Alt+N inde fra xterm
    h.doc.getElementById('home').click();
    await h.flush();
    assert.equal(h.location.hash, '');

    const res = term.customKeyHandler(h.makeEvent('keydown', { key: '˜', code: 'KeyN', altKey: true }));
    assert.equal(res, false, 'Alt+N i xterm skal opsnappes (returnere false)');
    await h.flush();
    assert.equal(h.location.hash, '#repo=beta&view=term%3Asess2222');

    // Når ingen agent venter, vises toast uden fejl-klasse
    const stNoWait = baseState();
    stNoWait.sessions = stNoWait.sessions.filter((s) => s.status !== 'venter');
    const h2 = createHarness(stNoWait);
    try {
      await h2.flush();
      h2.pressKey({ key: 'n', altKey: true });
      await h2.flush();
      const toast = h2.doc.getElementById('toast');
      assert.ok(toast.classList.contains('show'), 'Skal vise toast når ingen venter');
      assert.equal(toast.classList.contains('bad'), false, 'Toast må ikke være markeret som fejl');
      assert.equal(h2.location.hash, '', 'Skal ikke navigere når ingen venter');
    } finally {
      h2.cleanup();
    }
  } finally {
    h.cleanup();
  }
});

test('xterm Alt+K toggler paletten, F6 forlader terminalen, og Gemini Godkend (Ctrl+K) knap virker stadig', async () => {
  const h = createHarness(baseState());
  try {
    await h.flush();

    // Gemini's "Godkend (Ctrl+K)" quick-approve knap på overblikket
    const approveBtn = h.doc.querySelector('[data-key="qctrlk:sess2222"]');
    assert.ok(approveBtn, 'Godkend (Ctrl+K) knap skal findes');
    assert.equal(approveBtn.textContent, 'Godkend (Ctrl+K)');
    approveBtn.click();
    await h.flush();
    const approveReq = h.requests.find((r) => r.url === '/api/sessions/sess2222/approve' && r.method === 'POST');
    assert.ok(approveReq, 'Godkend (Ctrl+K) skal sende approve request');
    assert.deepEqual(approveReq.body, { key: 'ctrl-k' });

    // Åbn terminalen for sess1111
    h.pressKey({ key: 'k', altKey: true });
    const dialog = h.doc.querySelector('[role="dialog"]');
    assert.ok(dialog && !dialog.hidden);
    h.pressKey({ key: 'Escape' }, dialog.querySelector('input'));

    // Gå til terminal via Godkend/Vis eller Alt+N
    h.pressKey({ key: 'n', altKey: true });
    await h.flush();
    const term = h.terminalInstances[0];
    assert.ok(term && term.customKeyHandler);

    // F6 inde fra xterm skal stadig fokusere aktiv fane og returnere false
    const activeTab = h.doc.querySelector('.tab[aria-current="page"]');
    assert.ok(activeTab);
    const f6Res = term.customKeyHandler(h.makeEvent('keydown', { key: 'F6' }));
    assert.equal(f6Res, false);
    assert.equal(h.doc.activeElement, activeTab);

    // Alt+K inde fra xterm skal åbne Command Palette og returnere false
    const altKRes = term.customKeyHandler(h.makeEvent('keydown', { key: 'k', altKey: true }));
    assert.equal(altKRes, false);
    assert.equal(dialog.hidden, false);
    assert.equal(h.doc.activeElement, dialog.querySelector('input'));
  } finally {
    h.cleanup();
  }
});

test('Ctrl+K når frem til terminalen (Gemini godkender subagenter med den), mens Alt+K og Cmd+K åbner paletten', async () => {
  const h = createHarness(baseState());
  try {
    await h.flush();

    // Ctrl+K uden for terminalen åbner ikke længere paletten
    h.pressKey({ key: 'k', ctrlKey: true, code: 'KeyK' });
    assert.equal(h.doc.querySelector('[role="dialog"]') === null, true, 'Ctrl+K må ikke åbne paletten');

    // Alt+K åbner paletten (Windows/Linux)
    h.pressKey({ key: 'k', altKey: true, code: 'KeyK' });
    const dialog = h.doc.querySelector('[role="dialog"]');
    assert.ok(dialog && !dialog.hidden, 'Alt+K skal åbne paletten');
    const input = dialog.querySelector('input');
    assert.match(input.getAttribute('placeholder') || '', /Alt\+K/, 'Søgefeltet skal nævne den nye genvej');
    h.pressKey({ key: 'Escape' }, input);
    assert.equal(dialog.hidden, true);

    // macOS Option+K giver key='˚' men code='KeyK'
    h.pressKey({ key: '˚', altKey: true, code: 'KeyK' });
    assert.equal(dialog.hidden, false, 'Option+K på Mac skal åbne paletten');
    h.pressKey({ key: 'Escape' }, input);

    // Gå til en terminal
    h.pressKey({ key: 'n', altKey: true, code: 'KeyN' });
    await h.flush();
    const term = h.terminalInstances[0];
    assert.ok(term && term.customKeyHandler);

    // Ctrl+K inde i xterm skal sendes videre til agenten
    assert.equal(term.customKeyHandler(h.makeEvent('keydown', { key: 'k', ctrlKey: true, code: 'KeyK' })), true,
      'Ctrl+K skal sendes til terminalen');
    assert.equal(term.customKeyHandler(h.makeEvent('keypress', { key: 'k', ctrlKey: true, code: 'KeyK' })), true);
    assert.equal(dialog.hidden, true, 'Ctrl+K i terminalen må ikke åbne paletten');

    // Alt+K og Cmd+K inde i xterm åbner paletten og sendes ikke videre
    assert.equal(term.customKeyHandler(h.makeEvent('keydown', { key: 'k', altKey: true, code: 'KeyK' })), false);
    assert.equal(dialog.hidden, false);
    h.pressKey({ key: 'Escape' }, input);
    assert.equal(term.customKeyHandler(h.makeEvent('keydown', { key: 'k', metaKey: true, code: 'KeyK' })), false);
    assert.equal(dialog.hidden, false);
  } finally {
    h.cleanup();
  }
});

test('AltGr (ctrlKey+altKey+k) åbner hverken paletten uden for eller inde i terminalen', async () => {
  const h = createHarness(baseState());
  try {
    await h.flush();

    // AltGr giver både ctrlKey og altKey (fx æ/ø/@ på danske tastaturer) og må ikke åbne paletten
    h.pressKey({ key: 'k', ctrlKey: true, altKey: true, code: 'KeyK' });
    assert.equal(h.doc.querySelector('[role="dialog"]') === null, true, 'AltGr+K må ikke åbne paletten uden for terminalen');

    h.pressKey({ key: 'n', altKey: true, code: 'KeyN' });
    await h.flush();
    const term = h.terminalInstances[0];
    assert.ok(term && term.customKeyHandler);
    assert.equal(term.customKeyHandler(h.makeEvent('keydown', { key: 'k', ctrlKey: true, altKey: true, code: 'KeyK' })), true,
      'AltGr+K skal sendes videre til terminalen');
    assert.equal(h.doc.querySelector('[role="dialog"]') === null, true, 'AltGr+K må ikke åbne paletten inde i terminalen');
  } finally {
    h.cleanup();
  }
});

test('styles.css respekterer prefers-reduced-motion og app.js bruger aldrig innerHTML', () => {
  assert.doesNotMatch(APP_JS, /\.innerHTML\b/, 'app.js må aldrig bruge innerHTML');
  assert.match(STYLES_CSS, /\.palette\b/, 'styles.css skal style command palette');
  assert.match(STYLES_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)[^}]*palette/s, 'palette transition/animation skal respektere prefers-reduced-motion');
});

test('macOS Option+N (Dead/˜ via code KeyN), modifier-isolation og Tab-fokustrap i paletten', async () => {
  const h = createHarness(baseState());
  try {
    await h.flush();

    // Ctrl+Alt+K, Ctrl+Shift+K og Alt+Shift+N må ikke udløse palette eller hop
    h.pressKey({ key: 'k', ctrlKey: true, altKey: true });
    assert.equal(h.doc.querySelector('[role="dialog"]') === null, true);
    h.pressKey({ key: 'k', ctrlKey: true, shiftKey: true });
    assert.equal(h.doc.querySelector('[role="dialog"]') === null, true);
    h.pressKey({ key: 'n', altKey: true, shiftKey: true, code: 'KeyN' });
    assert.equal(h.win.location.hash, '');

    // Tab-fokustrap i åben palette cykler mellem input og luk-knap
    h.pressKey({ key: 'k', altKey: true });
    const dialog = h.doc.querySelector('[role="dialog"]');
    const input = dialog.querySelector('input');
    const closeBtn = dialog.querySelector('.palette-close');
    assert.equal(h.doc.activeElement, input);
    h.pressKey({ key: 'Tab' }, input);
    assert.equal(h.doc.activeElement, closeBtn);
    h.pressKey({ key: 'Tab' }, closeBtn);
    assert.equal(h.doc.activeElement, input);

    // macOS Option+N sender ofte key='Dead' eller '˜' med code='KeyN'
    h.pressKey({ key: 'Dead', code: 'KeyN', altKey: true });
    await h.flush();
    assert.equal(dialog.hidden, true);
    assert.equal(h.win.location.hash, '#repo=beta&view=term%3Asess2222');
  } finally {
    h.cleanup();
  }
});

test('Command Palette og Alt+N fejler ikke når state.data mangler (locked) eller repos/agenter er tomme', async () => {
  const h = createHarness({ repos: [], agents: [], sessions: [] }, {
    fetch: async (url) => {
      if (url === '/api/state') return { status: 401, ok: false, json: async () => ({ error: 'locked' }) };
      return { status: 404, ok: false, json: async () => ({}) };
    },
  });
  try {
    await h.flush();
    h.pressKey({ key: 'n', altKey: true, code: 'KeyN' });
    assert.match(h.doc.getElementById('toast').textContent, /Ingen agenter venter/i);

    h.pressKey({ key: 'k', metaKey: true });
    const dialog = h.doc.querySelector('[role="dialog"]');
    assert.ok(dialog && !dialog.hidden);
    const opts = dialog.querySelectorAll('[role="option"]');
    assert.equal(opts.length, 4, 'Kun de 4 navigationspunkter vises når data mangler');
  } finally {
    h.cleanup();
  }
});

test('Agentkort og terminal-status viser model og effort tydeligt', async () => {
  const now = Date.now();
  const h = createHarness({
    root: '/tmp/projects',
    repos: [{ name: 'alpha', branch: 'main', dirty: 0, ahead: 0, behind: 0 }],
    agents: [
      { id: 'claude', name: 'Claude Code', command: 'claude' },
      { id: 'gemini', name: 'Gemini', command: 'agy' },
    ],
    sessions: [
      {
        id: 'sess-claude',
        repo: 'alpha',
        kind: 'agent',
        agentId: 'claude',
        name: 'Claude Code',
        status: 'arbejder',
        startedAt: now - 5000,
        lastOutputAt: now - 1000,
        model: 'claude-opus-4-6',
        effort: 'high',
        tokens: { total: 1200, input: 1000, output: 200, cacheRead: 0, cacheWrite: 0, contextTokens: 1000, model: 'claude-opus-4-6', effort: 'high' },
      },
      {
        id: 'sess-gemini',
        repo: 'alpha',
        kind: 'agent',
        agentId: 'gemini',
        name: 'Gemini',
        status: 'venter',
        startedAt: now - 4000,
        lastOutputAt: now - 2000,
        tokens: { total: 500, input: 400, output: 100, cacheRead: 0, cacheWrite: 0, contextTokens: 400, model: 'gemini-4-hydrogen-medium', effort: null },
      },
      {
        id: 'sess-plain',
        repo: 'alpha',
        kind: 'agent',
        agentId: 'claude',
        name: 'Claude Code 2',
        status: 'arbejder',
        startedAt: now - 3000,
        lastOutputAt: now - 500,
      },
    ],
  });
  try {
    await h.flush();
    const claudeChip = h.doc.querySelector('[data-model="sess-claude"]');
    assert.ok(claudeChip, 'Claude-sessionen skal vise et model/effort-mærke');
    assert.match(claudeChip.textContent, /Opus 4\.6/i);
    assert.match(claudeChip.textContent, /high/i);

    const geminiChip = h.doc.querySelector('[data-model="sess-gemini"]');
    assert.ok(geminiChip, 'Gemini-sessionen skal vise model og effort udtrukket fra modelnavn');
    assert.match(geminiChip.textContent, /Gemini 4 Hydrogen/i);
    assert.match(geminiChip.textContent, /medium/i);

    const plainChip = h.doc.querySelector('[data-model="sess-plain"]');
    assert.ok(!plainChip || plainChip.hidden, 'Session uden kendt model/effort skal ikke vise et tomt mærke');
  } finally {
    h.cleanup();
  }
});

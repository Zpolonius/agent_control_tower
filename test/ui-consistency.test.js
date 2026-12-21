'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_JS = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

const { createHarness, baseState } = require('../test-fixtures/ui-harness');

test('F8: kvote-status, topbar, titel, banner, arbejdsplads og annoncering bruger ensartet dansk tekst', async () => {
  const now = Date.now();
  const st = baseState();
  st.sessions = [
    {
      id: 'q111',
      name: 'Claude Code',
      kind: 'agent',
      agentId: 'claude',
      repo: 'alpha',
      status: 'kvote',
      startedAt: now - 10000,
      lastOutputAt: now - 2000,
      exitCode: null,
    },
  ];
  let nextState = structuredClone(st);
  const h = createHarness(st, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(nextState), text: async () => JSON.stringify(nextState) };
      }
      return null;
    },
  });
  try {
    await h.flush();

    // Topbar
    const topQuota = h.doc.getElementById('summary').querySelector('.quota');
    assert.ok(topQuota, 'Topbar skal vise kvote-punkt');
    assert.match(topQuota.textContent, /kvote brugt – venter på nulstilling/i);
    assert.doesNotMatch(topQuota.textContent, /quota used|waiting for reset/i);

    // Document title (1 kvote-agent)
    assert.match(h.doc.title, /Kvote brugt – venter på nulstilling/);
    assert.doesNotMatch(h.doc.title, /Limit reached|venter på reset|quota reset/i);

    // Banner (nextStep)
    const nextBanner = h.doc.getElementById('dash').querySelector('.next.quota').querySelector('.nexttitle');
    assert.ok(nextBanner, 'Next-step banner for kvote skal vises');
    assert.equal(nextBanner.textContent, 'Kvote brugt – venter på nulstilling');

    // Deskcard: badge, tid og fallback-taleboble
    const card = h.doc.querySelector('.deskcard.quota');
    assert.ok(card, 'Arbejdsplads-kort skal have quota-klasse');
    assert.equal(card.querySelector('.badge.quota').textContent, '◴Kvote brugt – venter på nulstilling');
    assert.match(card.querySelector('.stime').textContent, /venter på nulstilling/);
    assert.doesNotMatch(card.querySelector('.stime').textContent, /reset/i);
    assert.equal(card.querySelector('.bubble').textContent, 'Kvote brugt – venter på nulstilling');

    // 2 agenter i kvote + overgang fra arbejder -> kvote (announce & toast)
    nextState.sessions = [
      { ...st.sessions[0], id: 'q222', repo: 'beta', status: 'arbejder' },
      st.sessions[0],
    ];
    h.doc.getElementById('refresh').click();
    await h.flush();

    nextState.sessions[0].status = 'kvote';
    h.doc.dispatchEvent(h.makeEvent('visibilitychange'));
    await h.flush();

    assert.match(h.doc.title, /nulstilling/i);
    assert.doesNotMatch(h.doc.title, /Limit reached|quota reset/i);
    assert.equal(h.doc.getElementById('dash').querySelector('.next.quota').querySelector('.nexttitle').textContent, '2 agenter: Kvote brugt – venter på nulstilling');
    assert.match(h.doc.getElementById('announce').textContent, /nulstilling/);
    assert.doesNotMatch(h.doc.getElementById('announce').textContent, /\breset\b/i);
    assert.match(h.doc.getElementById('toast').textContent, /nulstilling/i);
    assert.doesNotMatch(h.doc.getElementById('toast').textContent, /Limit reached|venter på reset/i);

    // Ingen blandet dansk/engelsk kvote-tekst tilbage i public/app.js
    assert.doesNotMatch(APP_JS, /Limit reached|quota used|waiting for reset|quota reset|venter på reset/);
  } finally {
    h.cleanup();
  }
});

test('F11: branchText og Regnskab er ensartede på tværs af visninger', async () => {
  const st = baseState();
  st.repos = [
    { name: 'detached-repo', branch: '', oid: 'abc1234', detached: true, changed: 0, untracked: 0, lastCommit: { time: Date.now() - 1000 } },
    { name: 'nobranch-repo', branch: '', oid: '', detached: false, changed: 0, untracked: 0, lastCommit: null },
  ];
  st.sessions = [];
  const h = createHarness(st);
  try {
    await h.flush();

    // Dashboard branchText
    const branches = h.doc.getElementById('dash').querySelectorAll('.branch').map((el) => el.textContent);
    assert.ok(branches.includes('ingen branch – står på commit abc1234'), `Forventede "ingen branch – står på commit abc1234", fik: ${branches.join(', ')}`);
    assert.ok(branches.includes('ingen branch'));
    assert.ok(!branches.some((b) => /intet branch/i.test(b)));

    // Repo-overblik branchText
    h.doc.querySelector('[data-key="card:detached-repo"]').click();
    await h.flush();
    assert.equal(h.doc.getElementById('panel').querySelector('.branch').textContent, 'ingen branch – står på commit abc1234');

    // Regnskab i menu (index.html), sideoverskrift (h2) og kommandopalette
    assert.match(INDEX_HTML, /<button[^>]*id="tokensnav"[^>]*>Regnskab<\/button>/);
    h.doc.getElementById('tokensnav').click();
    await h.flush();
    assert.equal(h.doc.getElementById('main').querySelector('h2').textContent, 'Regnskab');

    h.pressKey({ key: 'k', altKey: true });
    const dialog = h.doc.querySelector('[role="dialog"]');
    const input = dialog.querySelector('input');
    input.value = 'regnskab';
    input.dispatchEvent(h.makeEvent('input', { target: input, bubbles: true }));
    const regnskabOpt = dialog.querySelectorAll('[role="option"]').find((o) => o.querySelector('.palette-title').textContent === 'Regnskab');
    assert.ok(regnskabOpt, 'Kommandopalette skal have punkt med titlen Regnskab');
  } finally {
    h.cleanup();
  }
});

test('F11: stop-bekræftelse og fjern-knap har ens tekst i terminalvisning og Mission Control', async () => {
  const now = Date.now();
  const st = baseState();
  st.sessions = [
    { id: 'run01', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'arbejder', startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null },
    { id: 'end01', name: 'Gemini', kind: 'agent', agentId: 'gemini', repo: 'beta', status: 'afsluttet', startedAt: now - 9000, lastOutputAt: now - 2000, endedAt: now - 1000, exitCode: 0, worktree: null },
  ];
  const h = createHarness(st, {
    fetch: async (url, opts, cur) => {
      if (url.startsWith('/api/sessions/') && opts.method === 'DELETE') {
        const id = url.split('/')[3];
        cur.sessions = cur.sessions.filter((s) => s.id !== id);
        return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{"ok":true}' };
      }
      if (url.includes('/summary')) {
        return { ok: true, status: 200, json: async () => ({ available: false }), text: async () => '{"available":false}' };
      }
      return null;
    },
  });
  try {
    await h.flush();

    // 1. Terminalvisning: kørende session -> "Stop" -> "Bekræft stop"
    h.doc.querySelector('[data-key="desk:run01"]').click();
    await h.flush();
    const termStop = h.doc.getElementById('termbuttons').querySelector('button');
    assert.equal(termStop.textContent, 'Stop');
    assert.equal(termStop.dataset.key, 'stop:run01');
    termStop.click();
    assert.equal(termStop.textContent, 'Bekræft stop');

    // Terminalvisning: afsluttet session -> "Fjern"
    h.doc.getElementById('home').click();
    await h.flush();
    h.doc.querySelector('[data-key="desk:end01"]').click();
    await h.flush();
    const termEndBtns = h.doc.getElementById('termbuttons').querySelectorAll('button').map((b) => b.textContent);
    assert.ok(termEndBtns.includes('Fjern'), `Forventede "Fjern" i terminalen, fik: ${termEndBtns.join(', ')}`);
    assert.ok(!termEndBtns.includes('Fjern fra listen'));
    assert.equal(h.doc.getElementById('termbuttons').querySelector('[data-key="remove:end01"]').textContent, 'Fjern');

    // 2. Mission Control: kørende session -> "Stop" -> "Bekræft stop", og afsluttet -> "Fjern"
    h.doc.getElementById('missionnav').click();
    await h.flush();

    const showAllBtn = h.doc.querySelector('.missionbar').querySelectorAll('button').find((b) => /Vis også afsluttede/.test(b.textContent));
    assert.ok(showAllBtn, 'Mission Control skal kunne vise afsluttede sessioner');
    showAllBtn.click();

    const mcStop = h.doc.querySelector('[data-cellstop="run01"]').querySelector('button');
    assert.equal(mcStop.textContent, 'Stop');
    assert.equal(mcStop.dataset.key, 'mstop:run01');
    mcStop.click();
    assert.equal(mcStop.textContent, 'Bekræft stop');
    assert.equal(mcStop.dataset.armed, '1');

    // Gitter-genopbygning bevarer armeret Bekræft stop med data-key="mstop:run01"
    h.doc.querySelector('[data-key="mission:cols"]').click();
    const mcStopAfterRebuild = h.doc.querySelector('[data-key="mstop:run01"]');
    assert.equal(mcStopAfterRebuild.textContent, 'Bekræft stop');
    assert.equal(mcStopAfterRebuild.dataset.armed, '1');

    const mcRemove = h.doc.querySelector('[data-cellstop="end01"]').querySelector('button');
    assert.equal(mcRemove.textContent, 'Fjern');
    assert.equal(mcRemove.dataset.key, 'mstop:end01');
    mcRemove.click();
    await h.flush();
    assert.ok(h.requests.some((r) => r.url === '/api/sessions/end01' && r.method === 'DELETE'));
  } finally {
    h.cleanup();
  }
});

test('F11: worktree-oprydning på agentkort og i terminalvisning har ens knapper og 2-trins sletning', async () => {
  const now = Date.now();
  const st = baseState();
  st.sessions = [
    {
      id: 'wt_live',
      name: 'Claude Code',
      kind: 'agent',
      agentId: 'claude',
      repo: 'alpha',
      status: 'arbejder',
      startedAt: now - 5000,
      lastOutputAt: now - 500,
      exitCode: null,
      worktree: { branch: 'feat/live', baseBranch: 'main', mode: 'new', cleaned: false },
    },
    {
      id: 'wt_done_card',
      name: 'Claude Code',
      kind: 'agent',
      agentId: 'claude',
      repo: 'alpha',
      status: 'afsluttet',
      startedAt: now - 20000,
      lastOutputAt: now - 10000,
      endedAt: now - 9000,
      exitCode: 0,
      worktree: { branch: 'feat/card-done', baseBranch: 'main', mode: 'new', cleaned: false },
    },
    {
      id: 'wt_done_term',
      name: 'Gemini',
      kind: 'agent',
      agentId: 'gemini',
      repo: 'beta',
      status: 'afsluttet',
      startedAt: now - 30000,
      lastOutputAt: now - 15000,
      endedAt: now - 14000,
      exitCode: 0,
      worktree: { branch: 'feat/term-done', baseBranch: 'main', mode: 'new', cleaned: false },
    },
    {
      id: 'wt_cleaned',
      name: 'Claude Code',
      kind: 'agent',
      agentId: 'claude',
      repo: 'alpha',
      status: 'afsluttet',
      startedAt: now - 40000,
      lastOutputAt: now - 25000,
      endedAt: now - 24000,
      exitCode: 0,
      worktree: { branch: 'feat/cleaned', baseBranch: 'main', mode: 'new', cleaned: true },
    },
  ];

  const h = createHarness(st, {
    fetch: async (url, opts, cur) => {
      if (url.endsWith('/worktree/cleanup') && opts.method === 'POST') {
        const id = url.split('/')[3];
        const body = JSON.parse(opts.body);
        const sess = cur.sessions.find((s) => s.id === id);
        if (sess && sess.worktree) sess.worktree.cleaned = true;
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, merged: !!body.merge, targetBranch: body.merge ? 'main' : null, branchDeleted: !!body.deleteBranch, branch: sess.worktree.branch }),
          text: async () => '{}',
        };
      }
      if (url.includes('/summary')) {
        return { ok: true, status: 200, json: async () => ({ available: false }), text: async () => '{"available":false}' };
      }
      return null;
    },
  });

  try {
    await h.flush();

    // 1. Kørende og allerede ryddet worktree må ikke vise oprydningsknapper på kortet
    assert.equal(h.doc.querySelector('[data-key="wtclean:wt_live"]'), null);
    assert.equal(h.doc.querySelector('[data-key="wtdelete:wt_live"]'), null);
    assert.equal(h.doc.querySelector('[data-key="wtclean:wt_cleaned"]'), null);
    assert.equal(h.doc.querySelector('[data-key="wtdelete:wt_cleaned"]'), null);

    // 2. Afsluttet worktree på agentkort: samme 3 knapper som i terminalvisning
    const cardKeep = h.doc.querySelector('[data-key="wtclean:wt_done_card"]');
    const cardDel = h.doc.querySelector('[data-key="wtdelete:wt_done_card"]');
    assert.ok(cardKeep, 'Kort skal have "Fjern worktree (behold branch)"');
    assert.equal(cardKeep.textContent, 'Fjern worktree (behold branch)');
    assert.ok(cardDel, 'Kort skal have "Slet worktree & branch"');
    assert.equal(cardDel.textContent, 'Slet worktree & branch');

    // 2-trins bekræftelse på kortets "Slet worktree & branch"
    cardDel.click();
    assert.notEqual(cardDel.textContent, 'Slet worktree & branch', 'Første klik må ikke slette straks, skal kræve bekræftelse');
    assert.equal(h.requests.filter((r) => r.url.endsWith('/worktree/cleanup')).length, 0, 'Første klik må ikke sende cleanup-request');

    cardDel.click();
    await h.flush();
    const cardDelReq = h.requests.find((r) => r.url === '/api/sessions/wt_done_card/worktree/cleanup');
    assert.ok(cardDelReq, 'Andet klik skal sende cleanup-request');
    assert.deepEqual(cardDelReq.body, { merge: false, deleteBranch: true, force: true });

    // Test "Fjern worktree (behold branch)" på agentkort (wt_done_term)
    const cardKeep2 = h.doc.querySelector('[data-key="wtclean:wt_done_term"]');
    assert.equal(cardKeep2.textContent, 'Fjern worktree (behold branch)');
    cardKeep2.click();
    await h.flush();
    const cardKeepReq = h.requests.find((r) => r.url === '/api/sessions/wt_done_term/worktree/cleanup');
    assert.ok(cardKeepReq);
    assert.deepEqual(cardKeepReq.body, { merge: false, deleteBranch: false });

    // 3. Kørende og allerede ryddet session i terminalvisning må ikke vise worktree-oprydning
    h.doc.querySelector('[data-key="desk:wt_live"]').click();
    await h.flush();
    assert.equal(h.doc.querySelector('[data-key="termwtclean:wt_live"]'), null);
    assert.equal(h.doc.querySelector('[data-key="termwtdelete:wt_live"]'), null);

    h.doc.getElementById('home').click();
    await h.flush();
    h.doc.querySelector('[data-key="desk:wt_cleaned"]').click();
    await h.flush();
    assert.equal(h.doc.querySelector('[data-key="termwtclean:wt_cleaned"]'), null);
  } finally {
    h.cleanup();
  }
});

test('F11: terminalvisning og agentkort deler samme sæt worktree-knapper og bekræftelsestekst', async () => {
  const now = Date.now();
  const st = baseState();
  st.sessions = [
    {
      id: 'wt_both',
      name: 'Claude Code',
      kind: 'agent',
      agentId: 'claude',
      repo: 'alpha',
      status: 'afsluttet',
      startedAt: now - 20000,
      lastOutputAt: now - 10000,
      endedAt: now - 9000,
      exitCode: 0,
      worktree: { branch: 'feat/both', baseBranch: 'main', mode: 'new', cleaned: false },
    },
  ];
  const h = createHarness(st, {
    fetch: async (url, opts, cur) => {
      if (url.endsWith('/worktree/cleanup') && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        cur.sessions[0].worktree.cleaned = true;
        return { ok: true, status: 200, json: async () => ({ ok: true, merged: !!body.merge, targetBranch: null, branchDeleted: !!body.deleteBranch, branch: 'feat/both' }), text: async () => '{}' };
      }
      if (url.includes('/summary')) {
        return { ok: true, status: 200, json: async () => ({ available: false }), text: async () => '{"available":false}' };
      }
      return null;
    },
  });
  try {
    await h.flush();
    const cardBtns = ['wtmerge:wt_both', 'wtclean:wt_both', 'wtdelete:wt_both'].map((k) => h.doc.querySelector(`[data-key="${k}"]`));
    assert.ok(cardBtns.every(Boolean), 'Agentkort skal have alle 3 worktree-knapper');
    const cardLabels = cardBtns.map((b) => b.textContent);

    h.doc.querySelector('[data-key="desk:wt_both"]').click();
    await h.flush();
    const termBtns = ['termwtmerge:wt_both', 'termwtclean:wt_both', 'termwtdelete:wt_both'].map((k) => h.doc.querySelector(`[data-key="${k}"]`));
    assert.ok(termBtns.every(Boolean), 'Terminalvisning skal have alle 3 worktree-knapper');
    const termLabels = termBtns.map((b) => b.textContent);

    assert.deepEqual(cardLabels, termLabels);
    assert.deepEqual(cardLabels, ['Merge & ryd op', 'Fjern worktree (behold branch)', 'Slet worktree & branch']);

    // Bekræftelsestekst er også ens ved første klik på slet
    termBtns[2].click();
    const termSure = termBtns[2].textContent;
    assert.equal(termSure, 'Bekræft sletning');
    termBtns[2].click();
    await h.flush();
    const req = h.requests.find((r) => r.url === '/api/sessions/wt_both/worktree/cleanup');
    assert.deepEqual(req.body, { merge: false, deleteBranch: true, force: true });
  } finally {
    h.cleanup();
  }
});

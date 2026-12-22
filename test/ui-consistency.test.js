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

    // Gitter-genopbygning (uden klik udenfor) bevarer armeret Bekræft stop med data-key="mstop:run01"
    h.doc.querySelector('[data-key="mission:cols"]').listeners.get('click')[0]();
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

    // 1. Arbejdspladskortet viser aldrig worktree-oprydning (#88) – hverken for kørende, ryddede eller afsluttede worktrees
    for (const id of ['wt_live', 'wt_cleaned', 'wt_done_card', 'wt_done_term']) {
      for (const k of ['wtmerge', 'wtclean', 'wtdelete']) {
        assert.equal(h.doc.querySelector(`[data-key="${k}:${id}"]`), null, `${k}:${id} må ikke ligge på kortet`);
      }
    }

    // 2. Afsluttet worktree i detaljevisningen: 2-trins bekræftelse på "Slet worktree & branch"
    h.doc.querySelector('[data-key="desk:wt_done_card"]').click();
    await h.flush();
    const cardKeep = h.doc.querySelector('[data-key="termwtclean:wt_done_card"]');
    const cardDel = h.doc.querySelector('[data-key="termwtdelete:wt_done_card"]');
    assert.ok(cardKeep, 'Detaljevisning skal have "Fjern worktree (behold branch)"');
    assert.equal(cardKeep.textContent, 'Fjern worktree (behold branch)');
    assert.ok(cardDel, 'Detaljevisning skal have "Slet worktree & branch"');
    assert.equal(cardDel.textContent, 'Slet worktree & branch');

    cardDel.click();
    assert.notEqual(cardDel.textContent, 'Slet worktree & branch', 'Første klik må ikke slette straks, skal kræve bekræftelse');
    assert.equal(h.requests.filter((r) => r.url.endsWith('/worktree/cleanup')).length, 0, 'Første klik må ikke sende cleanup-request');

    cardDel.click();
    await h.flush();
    const cardDelReq = h.requests.find((r) => r.url === '/api/sessions/wt_done_card/worktree/cleanup');
    assert.ok(cardDelReq, 'Andet klik skal sende cleanup-request');
    assert.deepEqual(cardDelReq.body, { merge: false, deleteBranch: true, force: true });

    // "Fjern worktree (behold branch)" på en anden session (wt_done_term)
    h.doc.getElementById('home').click();
    await h.flush();
    h.doc.querySelector('[data-key="desk:wt_done_term"]').click();
    await h.flush();
    const cardKeep2 = h.doc.querySelector('[data-key="termwtclean:wt_done_term"]');
    assert.equal(cardKeep2.textContent, 'Fjern worktree (behold branch)');
    cardKeep2.click();
    await h.flush();
    const cardKeepReq = h.requests.find((r) => r.url === '/api/sessions/wt_done_term/worktree/cleanup');
    assert.ok(cardKeepReq);
    assert.deepEqual(cardKeepReq.body, { merge: false, deleteBranch: false });

    // 3. Kørende og allerede ryddet session i terminalvisning må ikke vise worktree-oprydning
    h.doc.getElementById('home').click();
    await h.flush();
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

test('F11: worktree-knapper og bekræftelsestekst findes kun i detaljevisningen, ikke på agentkortet', async () => {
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
    assert.ok(cardBtns.every((b) => b === null), 'Agentkortet må ikke have worktree-knapper (#88)');

    h.doc.querySelector('[data-key="desk:wt_both"]').click();
    await h.flush();
    const termBtns = ['termwtmerge:wt_both', 'termwtclean:wt_both', 'termwtdelete:wt_both'].map((k) => h.doc.querySelector(`[data-key="${k}"]`));
    assert.ok(termBtns.every(Boolean), 'Terminalvisning skal have alle 3 worktree-knapper');
    const termLabels = termBtns.map((b) => b.textContent);
    assert.deepEqual(termLabels, ['Merge & ryd op', 'Fjern worktree (behold branch)', 'Slet worktree & branch']);

    // Bekræftelsestekst er også ens ved første klik på slet
    termBtns[2].click();
    assert.equal(termBtns[2].textContent, 'Bekræft sletning');
    termBtns[2].click();
    await h.flush();
    const req = h.requests.find((r) => r.url === '/api/sessions/wt_both/worktree/cleanup');
    assert.deepEqual(req.body, { merge: false, deleteBranch: true, force: true });
  } finally {
    h.cleanup();
  }
});

test('F11: armeret "Bekræft sletning" bevares og beholder fokus ved live-opdatering i detaljevisningen (åbnet fra Overblik og fra repo-fanen)', async () => {
  const now = Date.now();
  const makeState = () => {
    const st = baseState();
    st.sessions = [
      {
        id: 'sessA',
        name: 'Claude Code',
        kind: 'agent',
        agentId: 'claude',
        repo: 'alpha',
        status: 'afsluttet',
        startedAt: now - 20000,
        lastOutputAt: now - 10000,
        endedAt: now - 9000,
        exitCode: 0,
        worktree: { branch: 'feat/a', baseBranch: 'main', mode: 'new', cleaned: false },
      },
      {
        id: 'sessB',
        name: 'Gemini',
        kind: 'agent',
        agentId: 'gemini',
        repo: 'beta',
        status: 'arbejder',
        startedAt: now - 5000,
        lastOutputAt: now - 500,
        exitCode: null,
      },
    ];
    return st;
  };

  // 1. Dashboard (Overblik)
  {
    const st = makeState();
    let nextState = structuredClone(st);
    const h = createHarness(st, {
      fetch: async (url, opts) => {
        if (url.startsWith('/api/state')) {
          return { ok: true, status: 200, json: async () => structuredClone(nextState), text: async () => JSON.stringify(nextState) };
        }
        if (url === '/api/sessions/sessA/worktree/cleanup' && opts.method === 'POST') {
          nextState.sessions[0].worktree.cleaned = true;
          return { ok: true, status: 200, json: async () => ({ ok: true, merged: false, targetBranch: null, branchDeleted: true, branch: 'feat/a' }), text: async () => '{}' };
        }
        if (url.includes('/summary')) {
          return { ok: true, status: 200, json: async () => ({ available: false }), text: async () => '{"available":false}' };
        }
        return null;
      },
    });
    try {
      await h.flush();
      // Kortene på Overblik får stadig prevArmed, men viser ikke længere worktree-knapper (#88)
      assert.equal(h.doc.querySelector('[data-key="wtdelete:sessA"]'), null);
      h.doc.querySelector('[data-key="desk:sessA"]').click();
      await h.flush();
      const delBtn = h.doc.querySelector('[data-key="termwtdelete:sessA"]');
      assert.ok(delBtn);
      delBtn.focus();
      delBtn.click();
      assert.equal(delBtn.textContent, 'Bekræft sletning');
      assert.equal(delBtn.getAttribute('data-armed'), '1');
      assert.equal(h.doc.activeElement, delBtn);

      // Agent B ændrer status -> renderLive() kører. Terminalvisningens knapper genopbygges ikke (updateTermButtons
      // springer over, når hverken kørsel eller worktree-tilstand ændrer sig), så den armerede knap er præcis samme element.
      nextState.sessions[1].status = 'venter';
      h.doc.dispatchEvent(h.makeEvent('visibilitychange'));
      await h.flush();

      const delAfter = h.doc.querySelector('[data-key="termwtdelete:sessA"]');
      assert.ok(delAfter, 'Slet-knap skal stadig findes efter genopbygning');
      assert.ok(delAfter === delBtn, 'Samme knap-element – ikke genopbygget');
      assert.equal(delAfter.textContent, 'Bekræft sletning');
      assert.equal(delAfter.getAttribute('data-armed'), '1');
      assert.equal(h.doc.activeElement, delAfter, 'Fokus skal forblive på den armerede knap');

      delAfter.click();
      assert.equal(delAfter.getAttribute('data-armed'), null, 'Andet klik skal straks fjerne data-armed');
      await h.flush();
      const req = h.requests.find((r) => r.url === '/api/sessions/sessA/worktree/cleanup' && r.method === 'POST');
      assert.ok(req, 'Andet klik skal sende POST /api/sessions/sessA/worktree/cleanup');
      assert.deepEqual(req.body, { merge: false, deleteBranch: true, force: true });
    } finally {
      h.cleanup();
    }
  }

  // 2. Repo-overblik (repoOverview)
  {
    const st = makeState();
    let nextState = structuredClone(st);
    const h = createHarness(st, {
      fetch: async (url, opts) => {
        if (url.startsWith('/api/state')) {
          return { ok: true, status: 200, json: async () => structuredClone(nextState), text: async () => JSON.stringify(nextState) };
        }
        if (url === '/api/sessions/sessA/worktree/cleanup' && opts.method === 'POST') {
          nextState.sessions[0].worktree.cleaned = true;
          return { ok: true, status: 200, json: async () => ({ ok: true, merged: false, targetBranch: null, branchDeleted: true, branch: 'feat/a' }), text: async () => '{}' };
        }
        if (url.includes('/summary')) {
          return { ok: true, status: 200, json: async () => ({ available: false }), text: async () => '{"available":false}' };
        }
        return null;
      },
    });
    try {
      await h.flush();
      h.doc.querySelector('[data-key="card:alpha"]').click();
      await h.flush();
      assert.equal(h.doc.getElementById('panel').querySelector('[data-key="wtdelete:sessA"]'), null, 'repo-overblikkets kort har ingen worktree-knapper (#88)');
      h.doc.querySelector('[data-key="tab:term:sessA"]').click();
      await h.flush();

      const delBtn = h.doc.getElementById('panel').querySelector('[data-key="termwtdelete:sessA"]');
      assert.ok(delBtn);
      delBtn.focus();
      delBtn.click();
      assert.equal(delBtn.textContent, 'Bekræft sletning');
      assert.equal(delBtn.getAttribute('data-armed'), '1');
      assert.equal(h.doc.activeElement, delBtn);

      // Agent B i andet repo ændrer status -> renderLive() kører. Terminalvisningens knapper genopbygges ikke, så den
      // armerede knap skal være præcis samme element.
      nextState.sessions[1].status = 'venter';
      h.doc.dispatchEvent(h.makeEvent('visibilitychange'));
      await h.flush();

      const delAfter = h.doc.getElementById('panel').querySelector('[data-key="termwtdelete:sessA"]');
      assert.ok(delAfter, 'Slet-knap i repo-overblik skal stadig findes efter genopbygning');
      assert.ok(delAfter === delBtn, 'Samme knap-element – ikke genopbygget');
      assert.equal(delAfter.textContent, 'Bekræft sletning');
      assert.equal(delAfter.getAttribute('data-armed'), '1');
      assert.equal(h.doc.activeElement, delAfter, 'Fokus skal forblive på den armerede knap i repo-overblik');

      delAfter.click();
      assert.equal(delAfter.getAttribute('data-armed'), null, 'Andet klik skal straks fjerne data-armed');
      await h.flush();
      const req = h.requests.find((r) => r.url === '/api/sessions/sessA/worktree/cleanup' && r.method === 'POST');
      assert.ok(req, 'Andet klik i repo-overblik skal sende POST /api/sessions/sessA/worktree/cleanup');
      assert.deepEqual(req.body, { merge: false, deleteBranch: true, force: true });
    } finally {
      h.cleanup();
    }
  }
});

test('F11: armeret slet-knap ryddes rent ved Escape, efter 2. klik, og hvis worktree allerede er ryddet', async () => {
  const now = Date.now();
  try {
    const st = baseState();
    st.sessions = [
      {
        id: 'sessA',
        name: 'Claude Code',
        kind: 'agent',
        agentId: 'claude',
        repo: 'alpha',
        status: 'afsluttet',
        startedAt: now - 20000,
        lastOutputAt: now - 10000,
        endedAt: now - 9000,
        exitCode: 0,
        worktree: { branch: 'feat/a', baseBranch: 'main', mode: 'new', cleaned: false },
      },
      {
        id: 'sessB',
        name: 'Gemini',
        kind: 'agent',
        agentId: 'gemini',
        repo: 'beta',
        status: 'arbejder',
        startedAt: now - 5000,
        lastOutputAt: now - 500,
        exitCode: null,
      },
    ];
    let nextState = structuredClone(st);
    let rejectCleanup = true;
    const h = createHarness(st, {
      fetch: async (url, opts) => {
        if (url.startsWith('/api/state')) {
          return { ok: true, status: 200, json: async () => structuredClone(nextState), text: async () => JSON.stringify(nextState) };
        }
        if (url === '/api/sessions/sessA/worktree/cleanup' && opts.method === 'POST') {
          if (rejectCleanup) {
            return { ok: false, status: 500, text: async () => JSON.stringify({ error: 'Fejl' }) };
          }
          nextState.sessions[0].worktree.cleaned = true;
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
      h.doc.querySelector('[data-key="desk:sessA"]').click();
      await h.flush();

      // (a1) Escape fjerner data-armed og genopbygning beholder ikke gammel armeret knap
      const del1 = h.doc.querySelector('[data-key="termwtdelete:sessA"]');
      del1.focus();
      del1.click();
      assert.equal(del1.getAttribute('data-armed'), '1');
      del1.dispatchEvent(h.makeEvent('keydown', { key: 'Escape', target: del1 }));

      assert.equal(del1.textContent, 'Slet worktree & branch');
      assert.equal(del1.getAttribute('data-armed'), null, 'Escape skal fjerne data-armed');
      assert.equal(del1.dataset.armed, undefined);

      nextState.sessions[1].status = 'venter';
      h.doc.dispatchEvent(h.makeEvent('visibilitychange'));
      await h.flush();
      const delAfterTimeout = h.doc.querySelector('[data-key="termwtdelete:sessA"]');
      assert.equal(delAfterTimeout.textContent, 'Slet worktree & branch');
      assert.equal(delAfterTimeout.getAttribute('data-armed'), null);

      // (a2) 2. klik nulstiller tekst, armed-state og data-armed straks (selv ved HTTP 500 uden rebuild)
      const cleanupCount = () => h.requests.filter((r) => r.url === '/api/sessions/sessA/worktree/cleanup' && r.method === 'POST').length;
      delAfterTimeout.click();
      assert.equal(delAfterTimeout.getAttribute('data-armed'), '1');
      delAfterTimeout.click();
      assert.equal(delAfterTimeout.textContent, 'Slet worktree & branch', '2. klik skal straks nulstille knaptekst');
      assert.equal(delAfterTimeout.getAttribute('data-armed'), null, '2. klik skal straks fjerne data-armed');
      await h.flush();
      assert.equal(delAfterTimeout.textContent, 'Slet worktree & branch', 'Efter fejlet 2. klik skal knaptekst være nulstillet uden rebuild');
      assert.equal(delAfterTimeout.getAttribute('data-armed'), null);
      assert.equal(cleanupCount(), 1);

      // 3. klik skal re-armere i stedet for straks at sende endnu en POST
      delAfterTimeout.click();
      assert.equal(delAfterTimeout.textContent, 'Bekræft sletning');
      assert.equal(delAfterTimeout.getAttribute('data-armed'), '1');
      assert.equal(cleanupCount(), 1, '3. klik skal kun re-armere og ikke sende POST');

      // 4. klik bekræfter igen og efterlader knappen uarmeret ved efterfølgende genopbygning
      delAfterTimeout.click();
      assert.equal(delAfterTimeout.textContent, 'Slet worktree & branch');
      assert.equal(delAfterTimeout.getAttribute('data-armed'), null);
      await h.flush();
      assert.equal(cleanupCount(), 2);

      nextState.sessions[1].status = 'arbejder';
      h.doc.dispatchEvent(h.makeEvent('visibilitychange'));
      await h.flush();
      const delAfterFailRebuild = h.doc.querySelector('[data-key="termwtdelete:sessA"]');
      assert.equal(delAfterFailRebuild.textContent, 'Slet worktree & branch');
      assert.equal(delAfterFailRebuild.getAttribute('data-armed'), null);

      // (b) Hvis worktree allerede er ryddet (worktree.cleaned = true), bæres armeret knap IKKE over
      delAfterFailRebuild.click();
      assert.equal(delAfterFailRebuild.getAttribute('data-armed'), '1');
      nextState.sessions[0].worktree.cleaned = true;
      h.doc.dispatchEvent(h.makeEvent('visibilitychange'));
      await h.flush();
      assert.equal(h.doc.querySelector('[data-key="termwtdelete:sessA"]'), null, 'Ryddet worktree må ikke bære armeret knap over');
    } finally {
      h.cleanup();
    }
  } finally {
    // intet at gendanne
  }
});

test('#89: armeret bekræftelsesknap har ingen timer og nulstilles kun ved Escape, klik udenfor eller fokusskift', async () => {
  const now = Date.now();
  const realSetTimeout = globalThis.setTimeout;
  const timers = [];
  const st = baseState();
  st.sessions = [
    { id: 'sessA', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'afsluttet',
      startedAt: now - 20000, lastOutputAt: now - 10000, endedAt: now - 9000, exitCode: 0,
      worktree: { branch: 'feat/a', baseBranch: 'main', mode: 'new', cleaned: false } },
    { id: 'sessB', name: 'Gemini', kind: 'agent', agentId: 'gemini', repo: 'beta', status: 'arbejder',
      startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null },
  ];
  const nextState = structuredClone(st);
  const h = createHarness(st, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) return { ok: true, status: 200, json: async () => structuredClone(nextState), text: async () => JSON.stringify(nextState) };
      if (url.includes('/summary')) return { ok: true, status: 200, json: async () => ({ available: false }), text: async () => '{"available":false}' };
      if (url.includes('/worktree/cleanup')) return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{"ok":true}' };
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="desk:sessA"]').click();
    await h.flush();
    const clickListeners = () => (h.doc.listeners.get('click') || []).length;
    const base = clickListeners();
    const key = '[data-key="termwtdelete:sessA"]';
    const cleanups = () => h.requests.filter((r) => r.url === '/api/sessions/sessA/worktree/cleanup' && r.method === 'POST').length;

    // Ingen 4s-timer, og knappen forbliver armeret
    globalThis.setTimeout = (fn, ms, ...a) => { timers.push(ms); return realSetTimeout(fn, ms, ...a); };
    let del = h.doc.querySelector(key);
    del.click();
    globalThis.setTimeout = realSetTimeout;
    assert.deepEqual(timers, [], 'Ingen timer må sættes ved armering (heller ikke en kortere end 4 s)');
    assert.equal(del.getAttribute('data-armed'), '1');
    assert.match(h.doc.getElementById('announce').textContent, /Bekræft sletning/, 'Skærmlæser skal få besked');
    assert.equal(del.getAttribute('data-armed'), '1', 'Knappen forbliver armeret');
    assert.equal(del.textContent, 'Bekræft sletning');

    // Refresh mens armeret: samme knap, stadig armeret, fokus bevaret, ingen ekstra lyttere
    del.focus();
    for (let i = 0; i < 3; i++) {
      nextState.sessions[1].status = i % 2 ? 'arbejder' : 'venter';
      h.doc.dispatchEvent(h.makeEvent('visibilitychange'));
      await h.flush();
    }
    del = h.doc.querySelector(key);
    assert.equal(del.getAttribute('data-armed'), '1', 'Refresh må ikke nulstille');
    assert.equal(h.doc.activeElement, del);
    assert.equal(clickListeners(), base + 1, 'Kun én document-lytter, uanset antal genopbygninger');

    // Klik udenfor nulstiller og fjerner lytteren
    h.doc.body.dispatchEvent(h.makeEvent('click', { target: h.doc.body }));
    assert.equal(del.getAttribute('data-armed'), null);
    assert.equal(del.textContent, 'Slet worktree & branch');
    assert.equal(clickListeners(), base);
    assert.match(h.doc.getElementById('announce').textContent, /Bekræft sletning: annulleret/, 'Skærmlæser får besked om annullering');

    // Fokus til andet element nulstiller; blur uden relatedTarget (genopbygning/vindue) gør ikke
    del.click();
    del.dispatchEvent(h.makeEvent('blur', { target: del, bubbles: false, relatedTarget: null }));
    assert.equal(del.getAttribute('data-armed'), '1');
    del.dispatchEvent(h.makeEvent('blur', { target: del, bubbles: false, relatedTarget: h.doc.body }));
    assert.equal(del.getAttribute('data-armed'), null);
    assert.equal(clickListeners(), base);

    // Escape virker kun mens armeret; andet klik udfører præcis én gang og rydder lytter
    del.dispatchEvent(h.makeEvent('keydown', { key: 'Escape', target: del }));
    del.click();
    assert.equal(cleanups(), 0);
    h.doc.getElementById('announce').textContent = '';
    del.click();
    await h.flush();
    assert.equal(cleanups(), 1);
    assert.doesNotMatch(h.doc.getElementById('announce').textContent, /annulleret/, 'Udført handling er ikke en annullering');
    assert.equal(clickListeners(), base);

    // Armeret knap der fjernes fra DOM lækker ikke: næste klik rydder den
    nextState.sessions[0].worktree.cleaned = false;
    h.doc.dispatchEvent(h.makeEvent('visibilitychange'));
    await h.flush();
    del = h.doc.querySelector(key);
    if (del) {
      del.click();
      assert.equal(clickListeners(), base + 1);
      del.remove();
      h.doc.body.dispatchEvent(h.makeEvent('click', { target: h.doc.body }));
      assert.equal(clickListeners(), base, 'Afkoblet knap skal rydde sin lytter');
    }
  } finally {
    globalThis.setTimeout = realSetTimeout;
    h.cleanup();
  }
});

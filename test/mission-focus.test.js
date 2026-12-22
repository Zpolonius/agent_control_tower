'use strict';
// Issue #44: Mission Control F6 tastaturudgang og fokusbevaring ved live-opdatering.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

function makeState(sessions) {
  const st = baseState();
  const now = Date.now();
  st.sessions = sessions || [
    { id: 'sess1111', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'arbejder', startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null },
    { id: 'sess2222', name: 'Gemini', kind: 'agent', agentId: 'gemini', repo: 'beta', status: 'venter', needsApproval: true, approvalKey: 'ctrl-k', startedAt: now - 4000, lastOutputAt: now - 2000, exitCode: null },
  ];
  return st;
}

function triggerLiveRefresh(h) {
  h.doc.dispatchEvent(h.makeEvent('visibilitychange', { bubbles: false }));
  return h.flush();
}

function termFor(h, id) {
  const cell = h.doc.querySelector(`[data-cell="${id}"]`);
  assert.ok(cell, `celle for ${id} skal findes`);
  const host = cell.querySelector('.termhost');
  assert.ok(host, `termhost for ${id} skal findes`);
  return h.terminalInstances.find((t) => t.openedHost && host.contains(t.openedHost));
}

function elDesc(el) {
  if (!el) return 'null';
  const bits = [el.tagName];
  if (el.id) bits.push(`#${el.id}`);
  if (el.className) bits.push(`.${el.className.split(/\s+/).join('.')}`);
  if (el.dataset && el.dataset.key) bits.push(`[data-key=${el.dataset.key}]`);
  return bits.join('');
}

function assertActive(h, expected, msg) {
  assert.ok(h.doc.activeElement === expected, `${msg} (aktiv: ${elDesc(h.doc.activeElement)}, forventet: ${elDesc(expected)})`);
}

test('F6 i single-terminal fokuserer aktiv fane, og i Mission Control forlader F6 terminalen til en synlig kontrol', async () => {
  const h = createHarness(makeState());
  try {
    await h.flush();

    // Eksisterende sti: single-terminal visning
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    h.doc.querySelector('[data-key="tab:term:sess1111"]').click();
    const singleTerm = h.terminalInstances[0];
    assert.ok(singleTerm && singleTerm.customKeyHandler);
    singleTerm.focus();
    assertActive(h, singleTerm.textarea, 'single-terminal skal have fokus');

    const singleTab = h.doc.querySelector('.tab[aria-current="page"]');
    assert.ok(singleTab, 'aktiv fane skal findes i single-terminal');
    assert.equal(singleTerm.customKeyHandler(h.makeEvent('keydown', { key: 'F6' })), false);
    assertActive(h, singleTab, 'F6 i single-terminal skal stadig fokusere aktiv fane');

    // Ny sti: Mission Control har ingen .tab-elementer
    h.doc.getElementById('missionnav').click();
    assert.equal(h.doc.querySelector('.tab[aria-current="page"]'), null);
    const t2 = termFor(h, 'sess2222');
    assert.ok(t2 && t2.customKeyHandler);
    t2.focus();
    assertActive(h, t2.textarea, 'terminal 2 skal have fokus før F6');

    const res = t2.customKeyHandler(h.makeEvent('keydown', { key: 'F6' }));
    assert.equal(res, false, 'F6 skal fanges af xterm-handleren');
    assert.ok(h.doc.activeElement !== t2.textarea, 'fokus må ikke blive fanget i terminalen');
    assert.equal(t2.openedHost.contains(h.doc.activeElement), false, 'fokus skal være uden for terminalens host');
    assert.equal(h.doc.activeElement.isConnected, true, 'fokuseret kontrol skal være i DOM');

    const cell2Bar = h.doc.querySelector('[data-cell="sess2222"]').querySelector('.termcellbar');
    const navCur = h.doc.querySelector('.navhome[aria-current="page"]');
    assert.ok(
      (cell2Bar && cell2Bar.contains(h.doc.activeElement)) || h.doc.activeElement === navCur,
      'F6 skal fokusere en synlig kontrol i cellens .termcellbar eller aktivt menupunkt'
    );

    // Fallback: hvis alle knapper i .termcellbar er deaktiveret, falder F6 tilbage til aktivt menupunkt
    for (const btn of cell2Bar.querySelectorAll('button')) btn.disabled = true;
    t2.focus();
    assert.equal(t2.customKeyHandler(h.makeEvent('keydown', { key: 'F6' })), false);
    assertActive(h, navCur, 'fallback skal fokusere aktivt menupunkt i venstremenuen');
  } finally {
    h.cleanup();
  }
});

test('Første indlæsning af Mission Control og Split-fane fokuserer terminal 0', async () => {
  const now = Date.now();
  const h = createHarness(makeState([
    { id: 'sess1111', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'arbejder', startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null },
    { id: 'sess2222', name: 'Gemini', kind: 'agent', agentId: 'gemini', repo: 'alpha', status: 'venter', startedAt: now - 4000, lastOutputAt: now - 2000, exitCode: null },
  ]));
  try {
    await h.flush();

    // Første indlæsning af Mission Control
    h.doc.getElementById('missionnav').click();
    const mcTerm0 = termFor(h, 'sess1111');
    assertActive(h, mcTerm0.textarea, 'Mission Control skal fokusere terminal 0 ved første indlæsning');

    // Første indlæsning af Split-fane i repo
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    h.doc.querySelector('[data-key="tab:grid"]').click();
    const splitTerm0 = termFor(h, 'sess1111');
    assertActive(h, splitTerm0.textarea, 'Split-fanen skal fokusere terminal 0 ved første indlæsning');
  } finally {
    h.cleanup();
  }
});

test('updateMissionLive bevarer fokus i aktiv terminal (terminal 2) når sessioner tilføjes eller fjernes', async () => {
  const now = Date.now();
  const liveState = makeState();
  const h = createHarness(liveState, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(liveState), text: async () => JSON.stringify(liveState) };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.getElementById('missionnav').click();

    const t2 = termFor(h, 'sess2222');
    t2.focus();
    assertActive(h, t2.textarea, 'terminal 2 skal have fokus før live-opdatering');

    // En tredje session starter -> gitteret genskabes med ny data-ids
    liveState.sessions.push({
      id: 'sess3333', name: 'Codex', kind: 'agent', agentId: 'codex', repo: 'alpha',
      status: 'arbejder', startedAt: now - 1000, lastOutputAt: now - 100, exitCode: null,
    });
    await triggerLiveRefresh(h);

    assert.equal(h.doc.querySelectorAll('.termcell').length, 3);
    assertActive(h, t2.textarea, 'fokus skal blive i terminal 2 når ny session starter');

    // Terminal 0 (sess1111) fjernes -> fokus skal stadig blive i sess2222
    liveState.sessions = liveState.sessions.filter((s) => s.id !== 'sess1111');
    await triggerLiveRefresh(h);

    assert.equal(h.doc.querySelectorAll('.termcell').length, 2);
    assertActive(h, t2.textarea, 'fokus skal blive i sess2222 når en anden session fjernes');
  } finally {
    h.cleanup();
  }
});

test('updateMissionLive bevarer fokus på knapper i .termcellbar / .missionbar og elementer uden for gitteret', async () => {
  const now = Date.now();
  const liveState = makeState();
  const h = createHarness(liveState, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(liveState), text: async () => JSON.stringify(liveState) };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.getElementById('missionnav').click();

    // 1. Fokus på kolonne-knap i .missionbar
    const colBtn = [...h.doc.querySelector('.missionbar').querySelectorAll('button')].find((b) => /kolonne/i.test(b.textContent));
    assert.ok(colBtn, 'kolonne-knap skal findes');
    colBtn.focus();
    assertActive(h, colBtn, 'kolonne-knap skal have fokus');

    liveState.sessions.push({
      id: 'sess3333', name: 'Codex', kind: 'agent', agentId: 'codex', repo: 'alpha',
      status: 'arbejder', startedAt: now - 1000, lastOutputAt: now - 100, exitCode: null,
    });
    await triggerLiveRefresh(h);

    assert.equal(h.doc.activeElement.isConnected, true);
    assert.match(h.doc.activeElement.textContent, /kolonne/i, 'fokus skal blive på kolonne-knappen ved ny session');

    // 2. Fokus på knap i .termcellbar (Fuld skærm)
    const cell2Bar = h.doc.querySelector('[data-cell="sess2222"]').querySelector('.termcellbar');
    const fullBtn = [...cell2Bar.querySelectorAll('button')].find((b) => /Fuld skærm/i.test(b.textContent));
    assert.ok(fullBtn);
    fullBtn.focus();
    liveState.sessions = liveState.sessions.filter((s) => s.id !== 'sess3333');
    await triggerLiveRefresh(h);

    assert.equal(h.doc.activeElement.isConnected, true);
    assert.match(h.doc.activeElement.textContent, /Fuld skærm/i, 'fokus skal blive på Fuld skærm-knappen');
    assert.ok(h.doc.querySelector('[data-cell="sess2222"]').contains(h.doc.activeElement));

    // 3. Fokus på element uden for gitteret (fx #filter) stjæles ikke
    const filterInput = h.doc.getElementById('filter');
    filterInput.focus();
    assertActive(h, filterInput, 'filter-feltet skal have fokus');
    liveState.sessions.push({
      id: 'sess4444', name: 'Codex', kind: 'agent', agentId: 'codex', repo: 'beta',
      status: 'arbejder', startedAt: now - 500, lastOutputAt: now - 100, exitCode: null,
    });
    await triggerLiveRefresh(h);
    assertActive(h, filterInput, 'fokus uden for gitteret må ikke stjæles til terminal 0');

    // 4. Når den fokuserede hurtig-knap forsvinder (godkendelse ikke længere nødvendig), flyttes fokus pænt til en tilknyttet kontrol
    const quickBtn = h.doc.querySelector('[data-key="mqctrlk:sess2222"]');
    assert.ok(quickBtn);
    quickBtn.focus();
    liveState.sessions.find((s) => s.id === 'sess2222').needsApproval = false;
    liveState.sessions.find((s) => s.id === 'sess2222').status = 'arbejder';
    await triggerLiveRefresh(h);
    assert.equal(h.doc.activeElement.isConnected, true, 'fokus må ikke være tabt når hurtig-knap forsvinder');
    assert.ok(h.doc.querySelector('[data-cell="sess2222"]').contains(h.doc.activeElement), 'fokus skal blive i samme celle');

    // 5. Når selve den fokuserede terminal/session fjernes, efterlades fokus ikke på afkoblet element
    const t2 = termFor(h, 'sess2222');
    t2.focus();
    liveState.sessions = liveState.sessions.filter((s) => s.id !== 'sess2222');
    await triggerLiveRefresh(h);
    assert.equal(h.doc.activeElement.isConnected, true, 'fokus må ikke pege på fjernet terminal');
    assert.ok(h.doc.activeElement !== h.doc.body, 'fokus må ikke falde helt til body når der er tilbageværende terminaler');

    // 6. Når sidste session fjernes, lander fokus pænt på en synlig kontrol (fx #missionnav)
    liveState.sessions = [];
    await triggerLiveRefresh(h);
    assert.equal(h.doc.activeElement.isConnected, true);
    assert.ok(h.doc.activeElement !== h.doc.body);
  } finally {
    h.cleanup();
  }
});

test('updateMissionLive lader fokus uden for gitteret blive, når sidste session fjernes (#72)', async () => {
  const liveState = makeState();
  const h = createHarness(liveState, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(liveState), text: async () => JSON.stringify(liveState) };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.getElementById('missionnav').click();
    const filterInput = h.doc.getElementById('filter');
    filterInput.focus();
    assertActive(h, filterInput, 'filter-feltet skal have fokus');
    liveState.sessions = [];
    await triggerLiveRefresh(h);
    assertActive(h, filterInput, 'fokus uden for gitteret må ikke stjæles når sidste session fjernes');
  } finally {
    h.cleanup();
  }
});

test('updateMissionLive flytter fokus fra en celle-knap til en synlig kontrol, når sidste session fjernes (#72)', async () => {
  const liveState = makeState();
  const h = createHarness(liveState, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(liveState), text: async () => JSON.stringify(liveState) };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.getElementById('missionnav').click();
    const fullBtn = [...h.doc.querySelector('[data-cell="sess1111"]').querySelector('.termcellbar').querySelectorAll('button')]
      .find((b) => /Fuld skærm/i.test(b.textContent));
    assert.ok(fullBtn, 'Fuld skærm-knappen skal findes i cellen');
    fullBtn.focus();
    liveState.sessions = [];
    await triggerLiveRefresh(h);
    assert.equal(h.doc.querySelector('[data-missiongrid]'), null, 'gitteret skal være væk');
    assert.notEqual(h.doc.activeElement, h.doc.body, 'fokus må ikke falde til body');
    assert.equal(h.doc.activeElement.isConnected, true, 'fokus må ikke pege på en fjernet knap');
  } finally {
    h.cleanup();
  }
});

test('Split-fane (◫ Split) bevarer fokus ved live-opdatering når sessioner tilføjes eller fjernes', async () => {
  const now = Date.now();
  const liveState = makeState([
    { id: 'sess1111', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'arbejder', startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null },
    { id: 'sess2222', name: 'Gemini', kind: 'agent', agentId: 'gemini', repo: 'alpha', status: 'venter', startedAt: now - 4000, lastOutputAt: now - 2000, exitCode: null },
  ]);
  const h = createHarness(liveState, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(liveState), text: async () => JSON.stringify(liveState) };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    h.doc.querySelector('[data-key="tab:grid"]').click();

    const t2 = termFor(h, 'sess2222');
    t2.focus();
    assertActive(h, t2.textarea, 'terminal 2 skal have fokus i Split-fanen');

    // Ny session i samme repo starter -> fokus bliver i terminal 2
    liveState.sessions.push({
      id: 'sess3333', name: 'Codex', kind: 'agent', agentId: 'codex', repo: 'alpha',
      status: 'arbejder', startedAt: now - 1000, lastOutputAt: now - 100, exitCode: null,
    });
    await triggerLiveRefresh(h);
    assert.equal(h.doc.querySelectorAll('.termcell').length, 3);
    assertActive(h, t2.textarea, 'Split-fanen skal bevare fokus i terminal 2');

    // Fokus på fanen uden for gitteret stjæles ikke ved live-opdatering
    const splitTab = h.doc.querySelector('[data-key="tab:grid"]');
    splitTab.focus();
    liveState.sessions = liveState.sessions.filter((s) => s.id !== 'sess3333');
    await triggerLiveRefresh(h);
    assertActive(h, h.doc.querySelector('[data-key="tab:grid"]'), 'fokus på Split-fanen må ikke stjæles');
  } finally {
    h.cleanup();
  }
});

test('Async rAF: fokus tabes ikke ved to opdateringer i samme frame og stjæles ikke hvis brugeren flytter fokus før rAF', async () => {
  const now = Date.now();
  const liveState = makeState();
  let rafQueue = [];
  const flushRaf = () => {
    const q = rafQueue;
    rafQueue = [];
    for (const fn of q) fn();
  };
  const h = createHarness(liveState, {
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    fetch: async (url) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(liveState), text: async () => JSON.stringify(liveState) };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.getElementById('missionnav').click();
    flushRaf();

    const t1 = termFor(h, 'sess1111');
    const t2 = termFor(h, 'sess2222');
    // Simuler browser-adfærd hvor t.host.remove() nulstiller activeElement til body før rAF kører
    const origRemove = t2.openedHost.parentNode.remove;
    t2.openedHost.parentNode.remove = function () {
      const hadActive = this.contains(h.doc.activeElement);
      origRemove.call(this);
      if (hadActive) h.doc.activeElement = h.doc.body;
    };

    // Probe 1a: to opdateringer i samme frame (tilføj sess3333, fjern derefter sess2222 før rAF)
    t2.focus();
    let t2FocusCalls = 0;
    const origT2Focus = t2.focus.bind(t2);
    t2.focus = () => { t2FocusCalls += 1; origT2Focus(); };

    liveState.sessions.push({
      id: 'sess3333', name: 'Codex', kind: 'agent', agentId: 'codex', repo: 'alpha',
      status: 'arbejder', startedAt: now - 1000, lastOutputAt: now - 100, exitCode: null,
    });
    await triggerLiveRefresh(h);
    assert.equal(h.doc.activeElement, h.doc.body, 'browseren har nulstillet activeElement til body før rAF');

    liveState.sessions = liveState.sessions.filter((s) => s.id !== 'sess2222');
    await triggerLiveRefresh(h);
    flushRaf();

    assert.equal(t2FocusCalls, 0, 'afviklet/disposed terminal må ikke få kaldt focus() i forældet rAF');
    assert.equal(h.doc.activeElement.isConnected, true, 'fokus må ikke blive på body eller afkoblet element');
    assertActive(h, t1.textarea, 'fokus skal lande på første tilbageværende terminal');

    // Probe 1b: to opdateringer i samme frame hvor terminal 2 bliver stående -> pending focus bevares
    liveState.sessions.push({
      id: 'sess2222', name: 'Gemini', kind: 'agent', agentId: 'gemini', repo: 'beta',
      status: 'arbejder', startedAt: now - 500, lastOutputAt: now - 100, exitCode: null,
    });
    await triggerLiveRefresh(h);
    flushRaf();
    const t2New = termFor(h, 'sess2222');
    t2New.focus();
    const origNewRemove = t2New.openedHost.parentNode.remove;
    t2New.openedHost.parentNode.remove = function () {
      const hadActive = this.contains(h.doc.activeElement);
      origNewRemove.call(this);
      if (hadActive) h.doc.activeElement = h.doc.body;
    };

    liveState.sessions.push({
      id: 'sess4444', name: 'Claude', kind: 'agent', agentId: 'claude', repo: 'beta',
      status: 'arbejder', startedAt: now - 400, lastOutputAt: now - 100, exitCode: null,
    });
    await triggerLiveRefresh(h);
    liveState.sessions.push({
      id: 'sess5555', name: 'Codex', kind: 'agent', agentId: 'codex', repo: 'beta',
      status: 'arbejder', startedAt: now - 300, lastOutputAt: now - 100, exitCode: null,
    });
    await triggerLiveRefresh(h);
    flushRaf();
    assertActive(h, t2New.textarea, 'pending terminal-fokus skal bevares på tværs af to opdateringer i samme frame');

    // Probe 2: bruger flytter fokus til #filter før rAF kører -> rAF må ikke stjæle fokus tilbage
    t2New.focus();
    liveState.sessions = liveState.sessions.filter((s) => s.id !== 'sess5555');
    await triggerLiveRefresh(h);
    const filterInput = h.doc.getElementById('filter');
    filterInput.focus();
    flushRaf();
    assertActive(h, filterInput, 'forventet rAF må ikke stjæle fokus fra #filter når brugeren har flyttet fokus');
  } finally {
    h.cleanup();
  }
});

test('F6 springer skjulte knapper over (ancestor [hidden], display:none, visibility:hidden, getClientRects)', async () => {
  const h = createHarness(makeState());
  try {
    await h.flush();
    h.doc.getElementById('missionnav').click();

    const cell2 = h.doc.querySelector('[data-cell="sess2222"]');
    const repoBtn = cell2.querySelector('[data-key="mrepo:sess2222"]');
    const quickBtn = cell2.querySelector('[data-key="mqctrlk:sess2222"]');
    const escBtn = cell2.querySelector('[data-key="mqesc:sess2222"]');
    const fullBtn = cell2.querySelector('[data-key="mfull:sess2222"]');
    const stopBtn = cell2.querySelector('[data-key="mstop:sess2222"]');
    assert.ok(repoBtn && quickBtn && escBtn && fullBtn && stopBtn);

    // Skjul mrepo med style.display='none', mqctrlk med visibility='hidden', mqesc via skjult forælder [hidden], mfull via tom getClientRects
    repoBtn.style.display = 'none';
    quickBtn.style.visibility = 'hidden';
    escBtn.parentNode.hidden = true;
    fullBtn.getClientRects = () => [];

    const t2 = termFor(h, 'sess2222');
    t2.focus();
    assert.equal(t2.customKeyHandler(h.makeEvent('keydown', { key: 'F6' })), false);
    assertActive(h, stopBtn, 'F6 skal springe alle skjulte knapper over og fokusere første synlige knap');

    // Skjul også stopBtn -> F6 skal falde tilbage til aktivt menupunkt
    stopBtn.style.display = 'none';
    t2.focus();
    assert.equal(t2.customKeyHandler(h.makeEvent('keydown', { key: 'F6' })), false);
    assertActive(h, h.doc.getElementById('missionnav'), 'fallback skal vælge #missionnav når alle knapper i cellen er skjult');
  } finally {
    h.cleanup();
  }
});

test('Split-fane (◫ Split): når alle sessioner i repoet forsvinder ved live-opdatering, nulstilles til overview uden at kaste fokus til #missionnav', async () => {
  const now = Date.now();
  const liveState = makeState([
    { id: 'sess1111', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'arbejder', startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null },
    { id: 'sess2222', name: 'Gemini', kind: 'agent', agentId: 'gemini', repo: 'alpha', status: 'venter', startedAt: now - 4000, lastOutputAt: now - 2000, exitCode: null },
  ]);
  const h = createHarness(liveState, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(liveState), text: async () => JSON.stringify(liveState) };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    h.doc.querySelector('[data-key="tab:grid"]').click();

    const t1 = termFor(h, 'sess1111');
    t1.focus();

    // Alle sessioner i repoet fjernes -> skift til Overblik-fanen og bevar fokus i repoet (tab:overview), ikke #missionnav
    liveState.sessions = [];
    await triggerLiveRefresh(h);

    assert.equal(h.location.hash, '#repo=alpha');
    assert.equal(h.doc.querySelector('[data-key="tab:grid"]'), null);
    const ovTab = h.doc.querySelector('[data-key="tab:overview"]');
    assert.equal(ovTab.getAttribute('aria-current'), 'page');
    assertActive(h, ovTab, 'fokus skal lande på Overblik-fanen når Split-fanens sessioner forsvinder');
  } finally {
    h.cleanup();
  }
});

test('Mission Control viser F6-hint, genopbygger ikke uændrede hurtig-knapper og bevarer armeret Bekræft stop ved gitter-opdatering', async () => {
  const now = Date.now();
  const liveState = makeState();
  const h = createHarness(liveState, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(liveState), text: async () => JSON.stringify(liveState) };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.getElementById('missionnav').click();

    // F6-hint i undertitel
    const countEl = h.doc.querySelector('[data-missioncount]');
    assert.match(countEl.textContent, /F6 forlader terminalen/);

    // In-place live-opdatering af sess1111 må ikke udskifte uændrede hurtig-knapper i sess2222
    const quickBtnBefore = h.doc.querySelector('[data-key="mqctrlk:sess2222"]');
    liveState.sessions[0].status = 'faerdig';
    await triggerLiveRefresh(h);
    const quickBtnAfter = h.doc.querySelector('[data-key="mqctrlk:sess2222"]');
    assert.ok(quickBtnBefore === quickBtnAfter, 'uændrede hurtig-knapper må ikke erstattes ved live-opdatering');
    assert.match(h.doc.querySelector('[data-missioncount]').textContent, /F6 forlader terminalen/);

    // Armeret "Bekræft stop" overlever genopbygning af gitteret når en ny session tilføjes
    const stopBtn = h.doc.querySelector('[data-key="mstop:sess2222"]');
    stopBtn.focus();
    stopBtn.click();
    assert.equal(stopBtn.textContent, 'Bekræft stop');

    liveState.sessions.push({
      id: 'sess3333', name: 'Codex', kind: 'agent', agentId: 'codex', repo: 'alpha',
      status: 'arbejder', startedAt: now - 500, lastOutputAt: now - 100, exitCode: null,
    });
    await triggerLiveRefresh(h);

    const stopBtnAfter = h.doc.querySelector('[data-key="mstop:sess2222"]');
    assert.equal(stopBtnAfter.textContent, 'Bekræft stop', 'armeret stop-knap må ikke nulstilles ved ny session');
    assertActive(h, stopBtnAfter, 'fokus skal også bevares på den armerede stop-knap');
  } finally {
    h.cleanup();
  }
});

// Issue #90: F6 i split-skærm skal lande i den pågældende panes egen .termpanebar, ikke på aktiv fane.
function paneTerm(h, id) {
  const pane = h.doc.querySelector(`.termpane[data-pane="${id}"]`);
  assert.ok(pane, `split-pane for ${id} skal findes`);
  const host = pane.querySelector('.termhost');
  assert.ok(host, `termhost i split-pane for ${id} skal findes`);
  const term = h.terminalInstances.find((t) => t.openedHost && host.contains(t.openedHost));
  assert.ok(term, `terminal for ${id} i split-pane skal findes`);
  return term;
}

test('F6 i split-skærm fokuserer den pågældende rudes titel (venstre og højre) og aldrig en godkend-knap', async () => {
  const now = Date.now();
  const h = createHarness(makeState([
    { id: 'a1a1', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'venter', needsApproval: true, approvalKey: 'ctrl-k', startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null },
    { id: 'b2b2', name: 'Gemini', kind: 'agent', agentId: 'gemini', repo: 'alpha', status: 'venter', needsApproval: true, approvalKey: 'ctrl-k', startedAt: now - 4000, lastOutputAt: now - 2000, exitCode: null },
  ]));
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    h.location.hash = '#repo=alpha&view=term:a1a1&split=b2b2';
    h.win.listeners.get('hashchange').forEach((fn) => fn({}));
    await h.flush();
    assert.equal(h.doc.querySelectorAll('.termpane').length, 2, 'split skal vise to paneler');
    const tab = h.doc.querySelector('.tab[aria-current="page"]');
    assert.ok(tab, 'aktiv fane skal findes i split-visningen');

    for (const id of ['a1a1', 'b2b2']) {
      const term = paneTerm(h, id);
      const bar = h.doc.querySelector(`.termpane[data-pane="${id}"]`).querySelector('.termpanebar');
      const title = bar.querySelector('.termpanetitle');
      assert.ok(title && isVisibleForTest(title), `rudetitel for ${id} skal findes`);
      assert.ok(bar.querySelector(`[data-key="pqctrlk:${id}"]`), `forudsætning: ${id} har en Godkend-knap i baren`);
      term.focus();
      assertActive(h, term.textarea, `terminal ${id} skal have fokus før F6`);
      assert.equal(term.customKeyHandler(h.makeEvent('keydown', { key: 'F6' })), false);
      assertActive(h, title, `F6 fra split-pane ${id} skal fokusere rudens titel`);
      assert.equal(title.tabIndex, -1, 'titlen kan få fokus, men er ikke et Tab-stop');
      assert.ok(!/^(pq)/.test(h.doc.activeElement.getAttribute('data-key') || ''), 'F6 må aldrig lande på en godkend/afvis-knap');
      assert.ok(h.doc.activeElement !== tab, `F6 fra split-pane ${id} må ikke gå til aktiv fane`);
    }

    // Fallback: er rudens titel skjult, falder F6 tilbage til aktiv fane
    const leftPane = h.doc.querySelector('.termpane[data-pane="a1a1"]');
    leftPane.querySelector('.termpanetitle').hidden = true;
    const leftTerm = paneTerm(h, 'a1a1');
    leftTerm.focus();
    assert.equal(leftTerm.customKeyHandler(h.makeEvent('keydown', { key: 'F6' })), false);
    assertActive(h, tab, 'uden synlig rudetitel skal F6 falde tilbage til aktiv fane');
  } finally {
    h.cleanup();
  }
});

function isVisibleForTest(el) {
  return !el.hidden && !(el.closest && el.closest('[hidden]'));
}

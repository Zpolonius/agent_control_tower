'use strict';
// Issue #80: tastaturfokus må ikke falde til body ved navigation i Issues, Pull requests, Skills og Regnskab.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const ISSUES = [
  { number: 41, title: 'Første', author: 'alice', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] },
  { number: 42, title: 'Fix login', author: 'alice', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] },
];
const PRS = [
  { number: 6, title: 'Andet', branch: 'a', author: 'bob', updatedAt: new Date().toISOString(), decision: null, draft: false },
  { number: 7, title: 'Add palette', branch: 'feat', author: 'bob', updatedAt: new Date().toISOString(), decision: null, draft: false },
];
const SKILLS = {
  project: [], repos: [],
  personal: [{ name: 'min-skill', id: 'personal:min-skill', scope: 'personal', source: 'skill', description: 'Beskrivelse' }],
};

const desc = (el) => (el ? `${el.tagName}${el.id ? `#${el.id}` : ''}${el.className ? `.${el.className}` : ''}[${(el.textContent || '').slice(0, 30)}]` : 'null');
function assertFocusOk(h, msg) {
  const a = h.doc.activeElement;
  assert.ok(a && a !== h.doc.body && a.isConnected, `${msg} – fokus må ikke være på body eller et fjernet element (aktiv: ${desc(a)})`);
  return a;
}
// Tastaturbruger: elementet får fokus, før det aktiveres (harness' click() fokuserer ikke selv).
const activate = (el) => { el.focus(); el.click(); };
const panelOf = (h) => h.doc.getElementById('panel');
const clickText = (h, tag, text) => {
  const el = h.doc.querySelectorAll(tag).find((b) => b.textContent === text);
  assert.ok(el, `${tag} med teksten "${text}" skal findes`);
  activate(el);
  return el;
};
const rowFor = (h, num) => h.doc.querySelectorAll('.prrow').find((b) => b.textContent.startsWith(`#${num}`));

async function openRepoTab(h, tab) {
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  h.doc.querySelector(`[data-key="tab:${tab}"]`).click();
  await h.flush();
}

test('issue ind: fokus på overskriften i detaljen, og allerede i indlæsningen ikke på body', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = createHarness(baseState(), {
    issues: ISSUES,
    fetch: async (url) => { if (url.startsWith('/api/issues/detail')) await gate; return null; },
  });
  try {
    await openRepoTab(h, 'issues');
    activate(rowFor(h, 42));
    const loading = assertFocusOk(h, 'under indlæsning af issue');
    assert.ok(panelOf(h).contains(loading), 'fokus under indlæsning skal være i panelet');
    release();
    await h.flush();
    const a = assertFocusOk(h, 'efter issue er hentet');
    assert.equal(a.tagName, 'H3');
    assert.ok(a.textContent.includes('Fix login'));
    assert.equal(a.tabIndex, -1);
  } finally { release(); h.cleanup(); }
});

test('issue ud: "← Alle issues" returnerer fokus til den åbnede issues række', async () => {
  const h = createHarness(baseState(), { issues: ISSUES });
  try {
    await openRepoTab(h, 'issues');
    activate(rowFor(h, 42));
    await h.flush();
    clickText(h, 'button', '← Alle issues');
    assertFocusOk(h, 'under indlæsning af listen');
    await h.flush();
    const a = assertFocusOk(h, 'efter listen er hentet');
    assert.ok(a === rowFor(h, 42), `fokus skal være på række #42 (aktiv: ${desc(a)})`);
  } finally { h.cleanup(); }
});

test('issue ud: findes issuet ikke længere i listen, går fokus til listens overskrift', async () => {
  let call = 0;
  const h = createHarness(baseState(), {
    fetch: async (url) => {
      if (url.startsWith('/api/issues?') || url === '/api/issues') {
        call += 1;
        const list = call === 1 ? ISSUES : [ISSUES[0]];
        return { ok: true, status: 200, json: async () => ({ available: true, issues: list }), text: async () => '' };
      }
      return null;
    },
  });
  try {
    await openRepoTab(h, 'issues');
    activate(rowFor(h, 42));
    await h.flush();
    clickText(h, 'button', '← Alle issues');
    await h.flush();
    const a = assertFocusOk(h, 'når rækken er væk');
    assert.equal(a.tagName, 'H3');
    assert.ok(a.textContent.startsWith('Åbne issues'));
  } finally { h.cleanup(); }
});

test('pull request ind: fokus på overskriften i detaljen (også under indlæsning)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = createHarness(baseState(), {
    prs: PRS,
    fetch: async (url) => { if (url.startsWith('/api/prs/detail')) await gate; return null; },
  });
  try {
    await openRepoTab(h, 'prs');
    activate(rowFor(h, 7));
    assertFocusOk(h, 'under indlæsning af PR');
    release();
    await h.flush();
    const a = assertFocusOk(h, 'efter PR er hentet');
    assert.equal(a.tagName, 'H3');
    assert.ok(a.textContent.includes('Add palette'));
    assert.equal(a.tabIndex, -1);
  } finally { release(); h.cleanup(); }
});

test('pull request ud: "← Alle pull requests" returnerer fokus til den åbnede PR\'s række', async () => {
  const h = createHarness(baseState(), { prs: PRS });
  try {
    await openRepoTab(h, 'prs');
    activate(rowFor(h, 7));
    await h.flush();
    clickText(h, 'button', '← Alle pull requests');
    assertFocusOk(h, 'under indlæsning af listen');
    await h.flush();
    const a = assertFocusOk(h, 'efter listen er hentet');
    assert.ok(a === rowFor(h, 7), `fokus skal være på række #7 (aktiv: ${desc(a)})`);
  } finally { h.cleanup(); }
});

function skillsFetch(extra) {
  return async (url) => {
    if (extra) { const r = await extra(url); if (r) return r; }
    if (url.startsWith('/api/skills/file')) {
      const data = { name: 'min-skill', id: 'personal:min-skill', scope: 'personal', description: 'Beskrivelse', content: 'Indhold', mtime: Date.now() };
      return { ok: true, status: 200, json: async () => data, text: async () => '' };
    }
    if (url.startsWith('/api/skills')) return { ok: true, status: 200, json: async () => SKILLS, text: async () => '' };
    return null;
  };
}

test('skill ind: fokus på overskriften i detaljen (også under indlæsning)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = createHarness(baseState(), { fetch: skillsFetch(async (url) => { if (url.startsWith('/api/skills/file')) await gate; return null; }) });
  try {
    await h.flush();
    activate(h.doc.getElementById('skillsnav'));
    await h.flush();
    activate(h.doc.querySelector('.skillrow'));
    assertFocusOk(h, 'under indlæsning af skill');
    release();
    await h.flush();
    const a = assertFocusOk(h, 'efter skill er hentet');
    assert.equal(a.tagName, 'H3');
    assert.equal(a.textContent, '/min-skill');
    assert.equal(a.tabIndex, -1);
  } finally { release(); h.cleanup(); }
});

test('skill ud: "← Alle skills" returnerer fokus til den åbnede skills række', async () => {
  const h = createHarness(baseState(), { fetch: skillsFetch() });
  try {
    await h.flush();
    activate(h.doc.getElementById('skillsnav'));
    await h.flush();
    activate(h.doc.querySelector('.skillrow'));
    await h.flush();
    clickText(h, 'button', '← Alle skills');
    assertFocusOk(h, 'under indlæsning af listen');
    await h.flush();
    const a = assertFocusOk(h, 'efter listen er hentet');
    assert.ok(a === h.doc.querySelector('.skillrow'), `fokus skal være på skill-rækken (aktiv: ${desc(a)})`);
  } finally { h.cleanup(); }
});

test('Regnskab: skift af periode beholder fokus på den valgte periodeknap', async () => {
  const h = createHarness(baseState());
  try {
    await h.flush();
    activate(h.doc.getElementById('tokensnav'));
    await h.flush();
    const btn = h.doc.querySelectorAll('button').find((b) => b.textContent === '7 dage');
    assert.ok(btn, 'periodeknap skal findes');
    activate(btn);
    let a = assertFocusOk(h, 'under indlæsning af regnskab');
    assert.equal(a.textContent, '7 dage');
    assert.equal(a.getAttribute('aria-pressed'), 'true');
    await h.flush();
    a = assertFocusOk(h, 'efter regnskab er hentet');
    assert.equal(a.textContent, '7 dage');
    assert.equal(a.getAttribute('aria-pressed'), 'true');
  } finally { h.cleanup(); }
});

test('fejl ved åbning af issue: fokus er ikke på body (tilbage-knappen)', async () => {
  const h = createHarness(baseState(), {
    issues: ISSUES,
    fetch: async (url) => (url.startsWith('/api/issues/detail')
      ? { ok: false, status: 500, json: async () => ({ error: 'Kunne ikke hente' }), text: async () => 'Kunne ikke hente' }
      : null),
  });
  try {
    await openRepoTab(h, 'issues');
    activate(rowFor(h, 42));
    await h.flush();
    assert.ok(h.doc.querySelector('.errbox'), 'fejlboks skal vises');
    const a = assertFocusOk(h, 'i fejltilstand');
    assert.ok(panelOf(h).contains(a));
  } finally { h.cleanup(); }
});

test('baggrundsopdatering flytter ikke fokus, og brugerens fokus i detaljen bevares', async () => {
  const h = createHarness(baseState(), { issues: ISSUES });
  try {
    await openRepoTab(h, 'issues');
    activate(rowFor(h, 42));
    await h.flush();
    const sel = h.doc.getElementById('issueskill');
    assert.ok(sel, 'issue-detalje skal være åben');
    sel.focus();
    h.doc.dispatchEvent(h.makeEvent('visibilitychange', { bubbles: false }));
    await h.flush();
    assert.ok(h.doc.activeElement === sel, `baggrundsopdatering må ikke flytte fokus (aktiv: ${desc(h.doc.activeElement)})`);
  } finally { h.cleanup(); }
});

test('fokus flyttet væk under indlæsning (til en fane) stjæles ikke tilbage', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = createHarness(baseState(), {
    issues: ISSUES,
    fetch: async (url) => { if (url.startsWith('/api/issues/detail')) await gate; return null; },
  });
  try {
    await openRepoTab(h, 'issues');
    activate(rowFor(h, 42));
    const tab = h.doc.querySelector('[data-key="tab:prs"]');
    tab.focus();
    release();
    await h.flush();
    assert.ok(h.doc.activeElement === tab, `fokus skal blive på fanen (aktiv: ${desc(h.doc.activeElement)})`);
  } finally { release(); h.cleanup(); }
});

test('skift af fane under indlæsning: navigationsønsket bruges ikke af den nye visning', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = createHarness(baseState(), {
    issues: ISSUES, prs: PRS,
    fetch: async (url) => { if (url.startsWith('/api/issues/detail')) await gate; return null; },
  });
  try {
    await openRepoTab(h, 'issues');
    activate(rowFor(h, 42));
    const tab = h.doc.querySelector('[data-key="tab:prs"]');
    activate(tab);
    await h.flush();
    release();
    await h.flush();
    assert.ok(h.doc.activeElement === h.doc.querySelector('[data-key="tab:prs"]'), `fokus skal blive på PR-fanen (aktiv: ${desc(h.doc.activeElement)})`);
  } finally { release(); h.cleanup(); }
});

test('langsom indlæsning (over 15 s) lander stadig på overskriften', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const realNow = Date.now;
  const h = createHarness(baseState(), {
    issues: ISSUES,
    fetch: async (url) => { if (url.startsWith('/api/issues/detail')) await gate; return null; },
  });
  try {
    await openRepoTab(h, 'issues');
    activate(rowFor(h, 42));
    Date.now = () => realNow() + 20000;
    release();
    await h.flush();
    const a = assertFocusOk(h, 'efter langsom indlæsning');
    assert.equal(a.tagName, 'H3');
    assert.ok(a.textContent.includes('Fix login'));
  } finally { Date.now = realNow; release(); h.cleanup(); }
});

test('Prøv igen i issue-detalje beholder fokus væk fra body', async () => {
  let fail = true;
  const h = createHarness(baseState(), {
    issues: ISSUES,
    fetch: async (url) => (fail && url.startsWith('/api/issues/detail')
      ? { ok: false, status: 500, json: async () => ({ error: 'Fejl' }), text: async () => 'Fejl' } : null),
  });
  try {
    await openRepoTab(h, 'issues');
    activate(rowFor(h, 42));
    await h.flush();
    fail = false;
    activate(h.doc.querySelectorAll('button').find((b) => b.textContent === 'Prøv igen'));
    assertFocusOk(h, 'under retry');
    await h.flush();
    const a = assertFocusOk(h, 'efter retry');
    assert.equal(a.tagName, 'H3');
  } finally { h.cleanup(); }
});

test('Prøv igen i issue-liste beholder fokus væk fra body', async () => {
  let fail = true;
  const h = createHarness(baseState(), {
    issues: ISSUES,
    fetch: async (url) => (fail && /^\/api\/issues\?/.test(url)
      ? { ok: false, status: 500, json: async () => ({ error: 'Fejl' }), text: async () => 'Fejl' } : null),
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    activate(h.doc.querySelector('[data-key="tab:issues"]'));
    await h.flush();
    fail = false;
    activate(h.doc.querySelectorAll('button').find((b) => b.textContent === 'Prøv igen'));
    assertFocusOk(h, 'under retry');
    await h.flush();
    assertFocusOk(h, 'efter retry');
    assert.ok(rowFor(h, 42), 'listen skal være vist efter retry');
  } finally { h.cleanup(); }
});

test('Prøv igen i Regnskab beholder fokus på periodeknappen', async () => {
  let fail = false;
  const h = createHarness(baseState(), {
    fetch: async (url) => (fail && url.startsWith('/api/tokens')
      ? { ok: false, status: 500, json: async () => ({ error: 'Fejl' }), text: async () => 'Fejl' } : null),
  });
  try {
    await h.flush();
    activate(h.doc.getElementById('tokensnav'));
    await h.flush();
    fail = true;
    activate(h.doc.querySelectorAll('button').find((b) => b.textContent === '30 dage'));
    await h.flush();
    assert.ok(h.doc.querySelector('.errbox'), 'fejl skal vises');
    assert.equal(assertFocusOk(h, 'efter fejl').textContent, '30 dage');
    fail = false;
    activate(h.doc.querySelectorAll('button').find((b) => b.textContent === 'Prøv igen'));
    assert.equal(assertFocusOk(h, 'under retry').textContent, '30 dage');
    await h.flush();
    assert.equal(assertFocusOk(h, 'efter retry').textContent, '30 dage');
  } finally { h.cleanup(); }
});

test('#80: Prøv igen efter fejl ved første indlæsning af Regnskab holder fokus væk fra body', async () => {
  let failing = true;
  const fail = () => ({ ok: false, status: 500, json: async () => ({ error: 'Intern fejl' }), text: async () => '{"error":"Intern fejl"}' });
  const h = createHarness(baseState(), { fetch: async (u) => (u.startsWith('/api/tokens') && failing ? fail() : null) });
  try {
    await h.flush();
    h.doc.getElementById('tokensnav').click();
    await h.flush();
    failing = false;
    activate(h.doc.querySelectorAll('button').find((b) => b.textContent === 'Prøv igen'));
    assertFocusOk(h, 'under Prøv igen i Regnskab');
    await h.flush();
    assertFocusOk(h, 'efter Prøv igen i Regnskab');
  } finally { h.cleanup(); }
});

for (const tab of ['issues', 'prs']) {
  test(`#80: "Hent igen" i ${tab}-listen holder fokus væk fra body`, async () => {
    const h = createHarness(baseState(), { issues: ISSUES, prs: PRS });
    try {
      await openRepoTab(h, tab);
      activate(h.doc.querySelectorAll('button').find((b) => b.textContent === 'Hent igen'));
      assertFocusOk(h, 'under Hent igen');
      await h.flush();
      assertFocusOk(h, 'efter Hent igen');
    } finally { h.cleanup(); }
  });
}

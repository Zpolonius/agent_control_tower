'use strict';
// Issue #78: repo-headeren har én primær startknap og en "Mere ▾"-menu med resten.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const STYLES_CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

async function openRepo(opts = {}, mutate) {
  const st = baseState();
  st.sessions = [];
  if (mutate) mutate(st);
  const cur = st;
  const h = createHarness(st, { fetch: opts.fetch ? (u, o) => opts.fetch(u, o, cur) : undefined });
  h.cur = cur;
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  await h.flush();
  return h;
}
const head = (h) => h.doc.querySelector('.repohead');
const menuBtn = (h) => h.doc.querySelector('[data-key="head-menu"]');
const items = (h) => h.doc.querySelector('.menupanel').querySelectorAll('button');
const itemByText = (h, re) => items(h).find((b) => re.test(b.textContent));
const visibleButtons = (h) => head(h).querySelectorAll('button').filter((b) => !b.closest('.menupanel'));
const panelOpen = (h) => !h.doc.querySelector('.menupanel').hasAttribute('hidden');
const posts = (h) => h.requests.filter((r) => r.url === '/api/sessions' && r.method === 'POST');

test('repo-headeren viser højst 3 knapper, og den primære er "Start <første agent>" (#78)', async () => {
  const h = await openRepo();
  try {
    const btns = visibleButtons(h);
    assert.ok(btns.length <= 3, `højst 3 knapper, fandt ${btns.length}`);
    assert.equal(btns[0].textContent, 'Start Claude Code');
    assert.ok(btns[0].classList.contains('primary'));
    assert.match(menuBtn(h).textContent, /Mere/);
    assert.equal(menuBtn(h).getAttribute('aria-expanded'), 'false');
    assert.equal(panelOpen(h), false);
  } finally { h.cleanup(); }
});

test('uden agenter er "Åbn terminal" primær', async () => {
  const h = await openRepo({}, (st) => { st.agents = []; });
  try {
    const btns = visibleButtons(h);
    assert.equal(btns[0].textContent, 'Åbn terminal');
    assert.ok(btns[0].classList.contains('primary'));
    assert.ok(btns.length <= 3);
    h.doc.querySelector('[data-key="head-menu"]').click();
    assert.ok(itemByText(h, /Worktree/));
  } finally { h.cleanup(); }
});

test('menuen åbnes med aria-expanded, aria-controls og fokus på første punkt', async () => {
  const h = await openRepo();
  try {
    menuBtn(h).click();
    assert.equal(menuBtn(h).getAttribute('aria-expanded'), 'true');
    const panel = h.doc.querySelector('.menupanel');
    assert.equal(menuBtn(h).getAttribute('aria-controls'), panel.id);
    assert.ok(panel.id);
    assert.ok(panelOpen(h));
    assert.ok(h.doc.activeElement === items(h)[0], 'fokus på første punkt');
    assert.ok(items(h).some((b) => b.textContent === 'Start Gemini'));
    assert.ok(itemByText(h, /Åbn terminal/));
    assert.ok(itemByText(h, /Worktree/));
    assert.ok(!items(h).some((b) => b.textContent === 'Start Claude Code'), 'primær agent er ikke gentaget');
  } finally { h.cleanup(); }
});

test('punkterne sender de samme forespørgsler som før', async () => {
  const h = await openRepo();
  try {
    menuBtn(h).click();
    itemByText(h, /Start Gemini/).click();
    await h.flush();
    assert.deepEqual(posts(h)[0].body, { repo: 'alpha', kind: 'agent', agentId: 'gemini' });
    assert.equal(panelOpen(h), false, 'menuen lukkes efter valg');
  } finally { h.cleanup(); }
  const h2 = await openRepo();
  try {
    menuBtn(h2).click();
    itemByText(h2, /Åbn terminal/).click();
    await h2.flush();
    assert.deepEqual(posts(h2)[0].body, { repo: 'alpha', kind: 'shell' });
  } finally { h2.cleanup(); }
  const h3 = await openRepo();
  try {
    visibleButtons(h3)[0].click();
    await h3.flush();
    assert.deepEqual(posts(h3)[0].body, { repo: 'alpha', kind: 'agent', agentId: 'claude' });
  } finally { h3.cleanup(); }
});

test('"⑂ Worktree…" i menuen åbner worktree-linjen, og fokus lander ikke på body', async () => {
  const h = await openRepo();
  try {
    menuBtn(h).click();
    const wt = itemByText(h, /Worktree/);
    assert.equal(wt.getAttribute('data-key'), 'wt-toggle');
    wt.click();
    await h.flush();
    assert.ok(h.doc.getElementById('wtbranch'), 'worktree-linjen vises');
    assert.equal(menuBtn(h).getAttribute('aria-expanded'), 'false', 'menuen er lukket');
    assert.ok(h.doc.activeElement === menuBtn(h), 'fokus på menuknappen');
    assert.equal(h.doc.querySelector('[data-key="wt-toggle"]').getAttribute('aria-expanded'), 'true');
    menuBtn(h).click();
    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    assert.equal(h.doc.getElementById('wtbranch'), null, 'lukket igen');
    assert.equal(h.doc.querySelector('[data-key="wt-toggle"]').getAttribute('aria-expanded'), 'false');
    assert.ok(h.doc.activeElement === menuBtn(h));
  } finally { h.cleanup(); }
});

test('Escape lukker menuen og flytter fokus til menuknappen; pil op/ned flytter mellem punkter', async () => {
  const h = await openRepo();
  try {
    menuBtn(h).click();
    const list = items(h);
    const panel = h.doc.querySelector('.menupanel');
    panel.dispatchEvent(h.makeEvent('keydown', { key: 'ArrowDown', target: list[0] }));
    assert.ok(h.doc.activeElement === list[1]);
    panel.dispatchEvent(h.makeEvent('keydown', { key: 'ArrowUp', target: list[1] }));
    assert.ok(h.doc.activeElement === list[0]);
    panel.dispatchEvent(h.makeEvent('keydown', { key: 'Escape', target: h.doc.activeElement }));
    assert.equal(panelOpen(h), false);
    assert.equal(menuBtn(h).getAttribute('aria-expanded'), 'false');
    assert.ok(h.doc.activeElement === menuBtn(h));
  } finally { h.cleanup(); }
});

test('klik udenfor lukker menuen; klik inde i den gør ikke', async () => {
  const h = await openRepo();
  try {
    menuBtn(h).click();
    h.doc.dispatchEvent(h.makeEvent('click', { target: items(h)[0] }));
    assert.ok(panelOpen(h), 'klik indeni lukker ikke');
    h.doc.dispatchEvent(h.makeEvent('click', { target: h.doc.getElementById('main') }));
    assert.equal(panelOpen(h), false);
    assert.equal(menuBtn(h).getAttribute('aria-expanded'), 'false');
  } finally { h.cleanup(); }
});

test('en åben menu forbliver åben med fokus på samme punkt efter live-opdatering', async () => {
  const h = await openRepo({}, (st) => {
    st.sessions = [{ id: 'sess1111', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'arbejder', startedAt: Date.now() - 5000, lastOutputAt: Date.now() - 500, exitCode: null }];
  });
  try {
    menuBtn(h).click();
    const second = items(h)[1];
    second.focus();
    const key = second.getAttribute('data-key');
    assert.ok(key);
    h.cur.sessions[0].status = 'venter';
    h.cur.repos[0].changed = 7;
    h.doc.dispatchEvent(h.makeEvent('visibilitychange', { bubbles: false }));
    await h.flush();
    assert.equal(menuBtn(h).getAttribute('aria-expanded'), 'true');
    assert.ok(panelOpen(h));
    assert.ok(h.doc.activeElement === h.doc.querySelector(`[data-key="${key}"]`), 'fokus på samme punkt');
    assert.ok(h.doc.activeElement !== h.doc.body);
  } finally { h.cleanup(); }
});

test('en åben menu overlever at headeren bygges om (worktree-svar ankommer), med fokus på samme punkt', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const wt = { currentBranch: 'main', detached: false, branches: [{ name: 'main', current: true, checkedOut: true }], worktrees: [] };
  const h = await openRepo({
    fetch: async (url) => (url.startsWith('/api/worktrees') ? (await gate, { ok: true, status: 200, json: async () => wt, text: async () => JSON.stringify(wt) }) : null),
  });
  try {
    menuBtn(h).click();
    itemByText(h, /Worktree/).click(); // åbner linjen, henter worktrees (afventer)
    menuBtn(h).click();
    items(h)[1].focus();
    const key = items(h)[1].getAttribute('data-key');
    const before = menuBtn(h);
    release();
    await h.flush();
    assert.ok(menuBtn(h) !== before, 'headeren er bygget om');
    assert.equal(menuBtn(h).getAttribute('aria-expanded'), 'true');
    assert.ok(panelOpen(h));
    assert.ok(h.doc.activeElement === h.doc.querySelector(`[data-key="${key}"]`));
  } finally { h.cleanup(); }
});

test('menupunkter er mindst 44px ved grov pointer', () => {
  const m = STYLES_CSS.match(/@media \(pointer: coarse\) \{([^}]*)\}/);
  assert.ok(m);
  assert.match(m[1], /\.menuitem/);
  assert.match(m[1], /min-height: 44px/);
});

test('menuen er en disclosure uden aria-haspopup', async () => {
  const h = await openRepo();
  try { assert.equal(menuBtn(h).hasAttribute('aria-haspopup'), false); } finally { h.cleanup(); }
});

test('forlades repoet (fx via paletten/tilbage), er menuen lukket ved retur', async () => {
  const h = await openRepo();
  try {
    menuBtn(h).click();
    assert.ok(panelOpen(h));
    // Uden klik (som browserens Tilbage/frem): et klik på siden ville lukke menuen via klik-udenfor og skjule fejlen.
    const fire = () => h.win.listeners.get('hashchange').forEach((fn) => fn({}));
    h.location.hash = '#';
    fire();
    await h.flush();
    h.location.hash = '#repo=alpha&view=overview';
    fire();
    await h.flush();
    assert.equal(menuBtn(h).getAttribute('aria-expanded'), 'false');
    assert.equal(panelOpen(h), false);
  } finally { h.cleanup(); }
});

test('Prøv igen: flytter brugeren selv fokus mens svaret afventes, stjæles fokus ikke', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = await openRepo({
    fetch: async (url) => {
      if (!url.startsWith('/api/worktrees')) return null;
      if (++calls === 1) return { ok: false, status: 500, json: async () => ({ error: 'Fejl' }), text: async () => JSON.stringify({ error: 'Fejl' }) };
      await gate;
      return null;
    },
  });
  try {
    menuBtn(h).click();
    itemByText(h, /Worktree/).click();
    await h.flush();
    const retry = h.doc.getElementById('worktreebar').querySelectorAll('button').find((b) => b.textContent === 'Prøv igen');
    retry.click();
    h.doc.getElementById('wtbranch').focus();
    release();
    await h.flush();
    assert.ok(h.doc.activeElement === h.doc.getElementById('wtbranch'), 'fokus bliver hvor brugeren lagde den');
  } finally { h.cleanup(); }
});

test('Prøv igen: flytter brugeren fokus til Mere, mens svaret afventes, bliver fokus på Mere', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = await openRepo({
    fetch: async (url) => {
      if (!url.startsWith('/api/worktrees')) return null;
      if (++calls === 1) return { ok: false, status: 500, json: async () => ({ error: 'Fejl' }), text: async () => JSON.stringify({ error: 'Fejl' }) };
      await gate;
      return null;
    },
  });
  try {
    menuBtn(h).click();
    itemByText(h, /Worktree/).click();
    await h.flush();
    const retry = h.doc.getElementById('worktreebar').querySelectorAll('button').find((b) => b.textContent === 'Prøv igen');
    retry.focus(); // som i Chrome/Firefox: klik giver knappen fokus
    retry.click();
    menuBtn(h).focus();
    release();
    await h.flush();
    assert.ok(h.doc.activeElement === menuBtn(h), 'fokus bliver på Mere, som brugeren selv valgte');
  } finally { h.cleanup(); }
});

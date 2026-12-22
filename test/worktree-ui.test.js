'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP_JS = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const STYLES_CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

function createHarness(initialState, overrides = {}) {
  const listeners = new Map();
  const timers = new Set();
  const requests = [];
  const openTargets = [];

  class FakeText {
    constructor(text) { this.textContent = text; }
  }

  class FakeElement {
    constructor(tag, doc) {
      this.tagName = tag.toUpperCase();
      this.ownerDocument = doc;
      this.parentNode = null;
      this.children = [];
      this.attrs = new Map();
      this.listeners = new Map();
      this.dataset = new Proxy({}, {
        get: (_, prop) => {
          const key = `data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
          return this.attrs.has(key) ? this.attrs.get(key) : undefined;
        },
        set: (_, prop, val) => {
          const key = `data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
          this.attrs.set(key, String(val));
          return true;
        },
      });
      this._text = '';
      this.value = '';
      this.checked = false;
      this.open = false;
      this.tabIndex = 0;
      this.scrollWidth = 100;
      this.clientWidth = 100;
      this.style = {};
      this.classList = {
        contains: (c) => this.className.split(/\s+/).filter(Boolean).includes(c),
        add: (...cs) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cs) set.add(c);
          this.className = [...set].join(' ');
        },
        remove: (...cs) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cs) set.delete(c);
          this.className = [...set].join(' ');
        },
        toggle: (c, force) => {
          const on = force !== undefined ? !!force : !this.classList.contains(c);
          if (on) this.classList.add(c);
          else this.classList.remove(c);
          return on;
        },
      };
    }

    get id() { return this.attrs.get('id') || ''; }
    set id(v) { this.attrs.set('id', String(v)); }
    get className() { return this.attrs.get('class') || ''; }
    set className(v) { this.attrs.set('class', String(v)); }
    get hidden() { return this.attrs.has('hidden'); }
    set hidden(v) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
    get textContent() {
      if (this.children.length) return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
      return this._text;
    }
    set textContent(v) { this.children = []; this._text = v == null ? '' : String(v); }
    set innerHTML(_) { throw new Error('innerHTML is forbidden'); }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === this.ownerDocument.body || cur === this.ownerDocument.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    setAttribute(k, v) {
      this.attrs.set(String(k), String(v));
      if (k === 'value') this.value = String(v);
      if (k === 'selected' && this.parentNode && this.parentNode.tagName === 'SELECT') {
        this.parentNode.value = this.value;
      }
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    append(...nodes) {
      for (const n of nodes) {
        // Som i en rigtig browser: null/undefined/false direkte i append/replaceChildren bliver til teksten "null"/"undefined"/"false".
        if (typeof n === 'string' || typeof n === 'number' || n == null || typeof n === 'boolean') {
          this.children.push(new FakeText(String(n)));
        } else {
          if (n.parentNode) n.remove();
          n.parentNode = this;
          this.children.push(n);
          if (this.tagName === 'SELECT' && n.tagName === 'OPTION') {
            if (n.hasAttribute('selected') || this.children.length === 1) this.value = n.value;
          }
        }
      }
    }
    replaceChildren(...nodes) {
      for (const c of this.children) if (c instanceof FakeElement) c.parentNode = null;
      this.children = [];
      this._text = '';
      this.append(...nodes);
    }
    replaceWith(...nodes) {
      if (!this.parentNode) return;
      const p = this.parentNode;
      const idx = p.children.indexOf(this);
      if (idx === -1) return;
      this.parentNode = null;
      const ins = [];
      for (const n of nodes) {
        if (n == null || n === false) continue;
        if (typeof n === 'string' || typeof n === 'number') ins.push(new FakeText(String(n)));
        else { if (n.parentNode) n.remove(); n.parentNode = p; ins.push(n); }
      }
      p.children.splice(idx, 1, ...ins);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx !== -1) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    contains(node) {
      let cur = node;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      let cur = this;
      while (cur && !ev.cancelBubble) {
        ev.currentTarget = cur;
        for (const fn of (cur.listeners.get(ev.type) || []).slice()) fn.call(cur, ev);
        cur = ev.bubbles === false ? null : cur.parentNode;
      }
      return !ev.defaultPrevented;
    }
    focus() { this.ownerDocument.activeElement = this; }
    click() { this.dispatchEvent(makeEvent('click', { target: this, bubbles: true })); }
    scrollIntoView() {}
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
      const out = [];
      const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
      const walk = (node) => {
        for (const c of node.children) {
          if (c instanceof FakeElement) {
            if (parts.some((p) => matchesSimple(c, p))) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
    closest(sel) {
      let cur = this;
      while (cur instanceof FakeElement) {
        if (matchesSimple(cur, sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
  }

  function matchesSimple(el, sel) {
    const tokens = sel.match(/(?:#[\w-]+|\.[\w-]+|\[[^\]]+\]|[\w-]+)/g) || [];
    if (!tokens.length) return false;
    for (const tok of tokens) {
      if (tok.startsWith('#')) { if (el.id !== tok.slice(1)) return false; }
      else if (tok.startsWith('.')) { if (!el.classList.contains(tok.slice(1))) return false; }
      else if (tok.startsWith('[')) {
        const inner = tok.slice(1, -1);
        const eq = inner.indexOf('=');
        if (eq === -1) { if (!el.hasAttribute(inner)) return false; }
        else {
          const k = inner.slice(0, eq).trim();
          const v = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '').replace(/\\(.)/g, '$1');
          if (el.getAttribute(k) !== v) return false;
        }
      } else if (el.tagName !== tok.toUpperCase()) return false;
    }
    return true;
  }

  function makeEvent(type, props = {}) {
    return {
      type,
      bubbles: props.bubbles !== undefined ? props.bubbles : true,
      cancelable: true,
      defaultPrevented: false,
      cancelBubble: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.cancelBubble = true; },
      ...props,
    };
  }

  const doc = {
    title: '',
    hidden: false,
    listeners: new Map(),
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(_, tag) { return new FakeElement(tag, doc); },
    getElementById(id) {
      const walk = (node) => {
        for (const c of node.children) {
          if (c instanceof FakeElement) {
            if (c.id === id) return c;
            const f = walk(c);
            if (f) return f;
          }
        }
        return null;
      };
      return walk(doc.body);
    },
    querySelector(sel) { return doc.body.querySelector(sel); },
    querySelectorAll(sel) { return doc.body.querySelectorAll(sel); },
    addEventListener(type, fn) {
      if (!doc.listeners.has(type)) doc.listeners.set(type, []);
      doc.listeners.get(type).push(fn);
    },
    removeEventListener() {},
    dispatchEvent(ev) {
      for (const fn of (doc.listeners.get(ev.type) || []).slice()) fn.call(doc, ev);
      return !ev.defaultPrevented;
    },
  };
  doc.documentElement = new FakeElement('html', doc);
  doc.body = new FakeElement('body', doc);
  doc.documentElement.append(doc.body);
  doc.activeElement = doc.body;

  for (const [tag, id] of [
    ['p', 'root'], ['ul', 'summary'], ['button', 'notifybtn'], ['button', 'soundbtn'], ['button', 'refresh'],
    ['div', 'banner'], ['p', 'announce'], ['input', 'filter'], ['button', 'reposort'],
    ['button', 'home'], ['button', 'missionnav'], ['button', 'skillsnav'], ['button', 'tokensnav'],
    ['ul', 'repolist'], ['p', 'skipped'], ['main', 'main'], ['div', 'toast'],
  ]) {
    const el = doc.createElement(tag);
    el.id = id;
    doc.body.append(el);
  }

  const storage = new Map();
  const locationObj = { pathname: '/', search: '', hash: '', host: '127.0.0.1:4471' };
  const historyObj = {
    replaceState(_, __, url) { const i = String(url).indexOf('#'); locationObj.hash = i === -1 ? '' : String(url).slice(i); },
    pushState(_, __, url) { const i = String(url).indexOf('#'); locationObj.hash = i === -1 ? '' : String(url).slice(i); },
  };
  const win = {
    listeners, document: doc, location: locationObj, history: historyObj,
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
    matchMedia: () => ({ matches: false }), focus() {}, addEventListener() {}, removeEventListener() {},
    renderMarkdown: (md) => { const p = doc.createElement('p'); p.textContent = md || ''; return p; },
    Terminal: class {
      constructor() { this.cols = 80; this.rows = 24; }
      loadAddon() {}
      open(host) { openTargets.push(host); const ta = doc.createElement('textarea'); host.append(ta); }
      write() {} onData() {} onResize() {} attachCustomKeyEventHandler() {} focus() {} dispose() { if (overrides.onTermDispose) overrides.onTermDispose(); }
    },
    FitAddon: { FitAddon: class { fit() {} } },
  };
  doc.defaultView = win;

  let currentState = structuredClone(initialState);
  async function fakeFetch(url, opts = {}) {
    requests.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    if (overrides.fetch) {
      const res = await overrides.fetch(url, opts, currentState);
      if (res) return res;
    }
    const okJson = (data, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(data), text: async () => JSON.stringify(data) });
    if (url.startsWith('/api/state')) return okJson(currentState);
    if (url.startsWith('/api/worktrees')) {
      return okJson({
        currentBranch: 'main', detached: false,
        branches: [{ name: 'main', current: true, checkedOut: true }, { name: 'feat/old', current: false, checkedOut: false }],
        worktrees: [],
      });
    }
    if (url.includes('/summary')) return okJson({ available: true, commits: [], files: [], fileCount: 0, added: 0, removed: 0, uncommitted: false, startedAt: Date.now(), lastOutputAt: Date.now() });
    if (url === '/api/sessions' && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      const created = {
        id: 'a'.repeat(24),
        name: 'Claude Code',
        kind: body.kind,
        agentId: body.agentId,
        repo: body.repo,
        status: 'arbejder',
        startedAt: Date.now(),
        lastOutputAt: Date.now(),
        exitCode: null,
        worktree: body.worktree ? { branch: body.worktree.branch || 'ct/claude-abc123', baseBranch: 'main', mode: body.worktree.mode || 'new', cleaned: false } : null,
      };
      currentState.sessions.push(created);
      return okJson(created, 201);
    }
    if (url.endsWith('/worktree/cleanup') && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      const id = url.split('/')[3];
      const sess = currentState.sessions.find((s) => s.id === id);
      if (overrides.dirtyOnce && !body.force && !body.merge) {
        overrides.dirtyOnce = false;
        return okJson({ error: 'Worktree har ucommittede ændringer.', dirty: true }, 409);
      }
      if (sess && sess.worktree) sess.worktree.cleaned = true;
      return okJson({ ok: true, merged: !!body.merge, targetBranch: body.merge ? 'main' : null, branchDeleted: !!body.deleteBranch, branch: sess.worktree.branch });
    }
    return okJson({ error: 'Not found' }, 404);
  }

  const sandbox = {
    window: win, document: doc, location: locationObj, history: historyObj, localStorage: win.localStorage,
    fetch: fakeFetch,
    WebSocket: class { constructor() { this.readyState = 1; } send() {} close() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    CSS: { escape: (s) => String(s).replace(/["\\]/g, '\\$&') },
    URLSearchParams, requestAnimationFrame: (fn) => { fn(); return 1; },
    setTimeout: (fn, ms) => { const id = globalThis.setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { globalThis.clearTimeout(id); timers.delete(id); },
    setInterval: (fn, ms) => { const id = globalThis.setInterval(fn, ms); timers.add(id); return id; },
    clearInterval: (id) => { globalThis.clearInterval(id); timers.delete(id); },
    console, Date, Math, Number, String, Array, Object, Set, Map, Promise, JSON, encodeURIComponent, decodeURIComponent,
  };
  win.window = win;
  vm.runInNewContext(APP_JS, sandbox, { filename: 'public/app.js' });

  return {
    doc, location: locationObj, requests, openTargets, makeEvent, state: () => currentState,
    flush: () => new Promise((r) => globalThis.setTimeout(r, 15)),
    cleanup: () => { for (const id of timers) { globalThis.clearTimeout(id); globalThis.clearInterval(id); } timers.clear(); },
  };
}

test('UI viser worktree-branch på både sessionskort og sessionsfane, og tillader opstart samt oprydning/merge', async () => {
  const now = Date.now();
  const sessId = '1'.repeat(24);
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [{
      id: sessId, repo: 'alpha', kind: 'agent', agentId: 'claude', name: 'Claude Code',
      startedAt: now - 60000, lastOutputAt: now - 1000, endedAt: now - 500, exitCode: 0, status: 'afsluttet',
      worktree: { branch: 'feat/parallel-ui', baseBranch: 'main', mode: 'new', cleaned: false },
    }],
    tokenSummary: { total: null, byRepo: {} },
  };

  const opts = { dirtyOnce: true };
  const h = createHarness(initialState, opts);
  try {
    await h.flush();

    // 1. Sessionskortet på dashboard er forenklet (#88): ingen worktree-branch eller oprydningsknapper på kortet
    const card = h.doc.querySelector('.deskcard');
    assert.ok(card, 'deskcard skal vises');
    assert.doesNotMatch(card.textContent, /feat\/parallel-ui/, 'sessionskortet viser ikke længere worktree-branchen');
    assert.equal(h.doc.querySelector(`[data-key="wtclean:${sessId}"]`), null, 'ingen oprydningsknap på kortet');

    // Detaljevisningen viser branchen og oprydningsknapperne. "Fjern worktree" mens dirtyOnce=true -> "Tving fjernelse"
    h.doc.querySelector(`[data-key="desk:${sessId}"]`).click();
    await h.flush();
    assert.match(h.doc.querySelector('.termtitle').textContent, /feat\/parallel-ui/, 'detaljevisningen skal vise worktree-branchen');
    const cleanBtn = h.doc.querySelector(`[data-key="termwtclean:${sessId}"]`);
    assert.ok(cleanBtn, 'Fjern worktree-knap skal vises på afsluttet worktree i detaljevisningen');
    cleanBtn.click();
    await h.flush();
    const forceBtn = h.doc.querySelector(`[data-key="termwtforce:${sessId}"]`);
    assert.ok(forceBtn, 'Tving fjernelse-knap skal vises efter dirty-afvisning');
    h.doc.getElementById('home').click();
    await h.flush();

    // Klik ind på repoet alpha -> sessionsfanen skal vise worktree-branch
    const openAlpha = h.doc.querySelector('[data-key="card:alpha"]');
    openAlpha.click();
    await h.flush();

    const sessTab = h.doc.querySelector(`[data-key="tab:term:${sessId}"]`);
    assert.ok(sessTab, 'sessionsfane skal findes');
    assert.match(sessTab.textContent, /feat\/parallel-ui/, 'sessionsfanen skal vise worktree-branchen');

    // 2. Åbn Worktree-panelet i repohead og start en ny agent i en worktree
    const wtToggle = h.doc.querySelector('[data-key="wt-toggle"]');
    assert.ok(wtToggle, 'Worktree-knap skal findes i repohead');
    wtToggle.click();
    await h.flush();

    const wtInput = h.doc.getElementById('wtbranch');
    assert.ok(wtInput, 'Worktree branch input skal vises');
    wtInput.value = 'feat/ui-new';
    wtInput.dispatchEvent(h.makeEvent('input', { target: wtInput }));

    const startWtBtn = h.doc.querySelector('[data-key="wtstart:claude"]');
    assert.ok(startWtBtn);
    startWtBtn.click();
    await h.flush();

    const createReq = h.requests.find((r) => r.url === '/api/sessions' && r.method === 'POST');
    assert.ok(createReq, 'POST /api/sessions skal sendes');
    assert.deepEqual(createReq.body.worktree, { mode: 'new', branch: 'feat/ui-new' });
    assert.match(h.doc.querySelector(`[data-key="tab:term:${'a'.repeat(24)}"]`).textContent, /feat\/ui-new/);

    // 3. Gå til den afsluttede session og klik "Merge & ryd op" i terminal-visningen
    h.doc.querySelector(`[data-key="tab:term:${sessId}"]`).click();
    await h.flush();

    const mergeBtn = h.doc.querySelector(`[data-key="termwtmerge:${sessId}"]`);
    assert.ok(mergeBtn, 'Merge & ryd op-knap skal vises i terminal-visningen');
    mergeBtn.click();
    await h.flush();

    const mergeReq = h.requests.find((r) => r.url === `/api/sessions/${sessId}/worktree/cleanup` && r.body.merge === true);
    assert.ok(mergeReq, 'cleanup med merge: true skal være kaldt');
    assert.equal(mergeReq.body.deleteBranch, true);
    assert.match(h.doc.querySelector(`[data-key="tab:term:${sessId}"]`).textContent, /ryddet/, 'fanen skal opdateres efter oprydning');

    assert.match(STYLES_CSS, /\.wtchip\b/);
    assert.doesNotMatch(APP_JS, /\.innerHTML\b/);
  } finally {
    h.cleanup();
  }
});

test('QA UI: XSS-sikker gengivelse af branchnavne uden innerHTML', async () => {
  const now = Date.now();
  const sessId = '2'.repeat(24);
  const evilBranch = 'feat/<img src=x onerror=alert(1)>';
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [{
      id: sessId, repo: 'alpha', kind: 'agent', agentId: 'claude', name: 'Claude Code',
      startedAt: now - 5000, lastOutputAt: now - 1000, endedAt: null, exitCode: null, status: 'arbejder',
      worktree: { branch: evilBranch, baseBranch: 'main', mode: 'new', cleaned: false },
    }],
    tokenSummary: { total: null, byRepo: {} },
  };
  const h = createHarness(initialState, {
    fetch: async (url) => {
      if (url.startsWith('/api/worktrees')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            currentBranch: 'main', detached: false,
            branches: [{ name: 'main', current: true, checkedOut: true }, { name: evilBranch, current: false, checkedOut: false }],
            worktrees: [],
          }),
          text: async () => '{}',
        };
      }
      return null;
    },
  });
  try {
    await h.flush();
    assert.equal(h.doc.querySelectorAll('img').length, 0);
    assert.equal(h.doc.querySelectorAll('script').length, 0);
    assert.doesNotMatch(h.doc.querySelector('.deskcard').textContent, /onerror/, 'kortet viser ikke worktree-branchen (#88)');
    h.doc.querySelector(`[data-key="desk:${sessId}"]`).click();
    await h.flush();
    assert.ok(h.doc.querySelector('.termtitle').textContent.includes(evilBranch), 'detaljevisningens worktree-chip viser branchen som ren tekst');
    assert.equal(h.doc.querySelectorAll('img').length, 0);
    h.doc.getElementById('home').click();
    await h.flush();
    h.doc.querySelector('[data-key="card:alpha"]').click();
    await h.flush();
    assert.ok(h.doc.querySelector(`[data-key="tab:term:${sessId}"]`).textContent.includes(evilBranch));
    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    assert.equal(h.doc.querySelectorAll('img').length, 0);
  } finally {
    h.cleanup();
  }
});

test('QA UI: #rolewtbranch i Roller-fanen har accessible label', async () => {
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [],
    tokenSummary: { total: null, byRepo: {} },
  };
  const h = createHarness(initialState, {
    fetch: async (url) => {
      if (url.startsWith('/api/roles')) {
        return {
          ok: true, status: 200,
          json: async () => ({ roles: [{ id: 'qa', name: 'QA', icon: 'kolbe', mode: 'report', description: 'Test' }], stacks: [], reports: [] }),
          text: async () => '{}',
        };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="card:alpha"]').click();
    await h.flush();
    h.doc.querySelector('[data-key="tab:roles"]').click();
    await h.flush();
    const roleWtBranch = h.doc.getElementById('rolewtbranch');
    assert.ok(roleWtBranch, '#rolewtbranch skal findes');
    const hasLabel = !!h.doc.querySelector('label[for="rolewtbranch"]') || !!roleWtBranch.getAttribute('aria-label');
    assert.ok(hasLabel, '#rolewtbranch mangler <label for="rolewtbranch"> eller aria-label');
  } finally {
    h.cleanup();
  }
});

test('QA UI: genåbning af worktree-bar nulstiller brugt/disabled branch og ny-branch kladde', async () => {
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [],
    tokenSummary: { total: null, byRepo: {} },
  };
  let wtCalls = 0;
  const h = createHarness(initialState, {
    fetch: async (url) => {
      if (url.startsWith('/api/worktrees')) {
        wtCalls += 1;
        return {
          ok: true, status: 200,
          json: async () => ({
            currentBranch: 'main', detached: false,
            branches: [
              { name: 'main', current: true, checkedOut: true },
              { name: 'feat/old', current: false, checkedOut: wtCalls > 1 },
              { name: 'feat/free', current: false, checkedOut: false },
            ],
            worktrees: [],
          }),
          text: async () => '{}',
        };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="card:alpha"]').click();
    await h.flush();
    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    const modeSel = h.doc.getElementById('wtmode');
    modeSel.value = 'existing';
    modeSel.dispatchEvent(h.makeEvent('change', { target: modeSel }));
    await h.flush();
    h.doc.querySelector('[data-key="wtstart:claude"]').click();
    await h.flush();

    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    const existingSel = h.doc.getElementById('wtexisting');
    assert.equal(existingSel.value, 'feat/free', `forventede næste ledige branch feat/free, fik ${existingSel.value}`);

    // Også mode=new rydder branch-input efter opstart, og fokus på #wtbranch bevares når /api/worktrees svarer
    const modeSel2 = h.doc.getElementById('wtmode');
    modeSel2.value = 'new';
    modeSel2.dispatchEvent(h.makeEvent('change', { target: modeSel2 }));
    await h.flush();
    const wtInput = h.doc.getElementById('wtbranch');
    wtInput.value = 'feat/once';
    wtInput.dispatchEvent(h.makeEvent('input', { target: wtInput }));
    h.doc.querySelector('[data-key="wtstart:claude"]').click();
    await h.flush();

    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    assert.equal(h.doc.getElementById('wtbranch').value, '', 'branch-feltet skal være ryddet efter opstart');
    h.doc.querySelector('[data-key="wt-toggle"]').click(); // luk igen
    h.doc.querySelector('[data-key="wt-toggle"]').click(); // åbn og fokuser før /api/worktrees svarer
    h.doc.getElementById('wtbranch').focus();
    await h.flush();
    assert.equal(h.doc.activeElement.id, 'wtbranch', 'fokus på #wtbranch skal bevares efter /api/worktrees svarer');
  } finally {
    h.cleanup();
  }
});

test('QA UI: Mission Control opdaterer worktree-chip med data-wtprefix bevaret ved oprydning', async () => {
  const now = Date.now();
  const sessId = '4'.repeat(24);
  const stateObj = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [{
      id: sessId, repo: 'alpha', kind: 'agent', agentId: 'claude', name: 'Claude Code',
      startedAt: now - 5000, lastOutputAt: now - 1000, endedAt: now - 100, exitCode: 0, status: 'afsluttet',
      worktree: { branch: 'feat/mc-sync', baseBranch: 'main', mode: 'new', cleaned: false },
    }],
    tokenSummary: { total: null, byRepo: {} },
  };
  const h = createHarness(stateObj, {
    fetch: async (url, _opts, cur) => {
      if (url.startsWith('/api/state')) {
        return { ok: true, status: 200, json: async () => structuredClone(stateObj), text: async () => '{}' };
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.getElementById('missionnav').click();
    await h.flush();
    const chipBefore = h.doc.querySelector(`[data-wtchip="${sessId}"]`);
    assert.ok(chipBefore);
    assert.match(chipBefore.textContent, /^⑂ feat\/mc-sync$/);

    stateObj.sessions[0].worktree.cleaned = true;
    h.doc.getElementById('refresh').click();
    await h.flush();
    const chipAfter = h.doc.querySelector(`[data-wtchip="${sessId}"]`);
    assert.match(chipAfter.textContent, /^⑂ feat\/mc-sync \(ryddet\)$/);
  } finally {
    h.cleanup();
  }
});

test('UI: forsvinder en afsluttet session fra serverens liste (oprydning), lukkes dens xterm i browseren', async () => {
  const now = Date.now();
  const sessId = '3'.repeat(24);
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [{
      id: sessId, repo: 'alpha', kind: 'agent', agentId: 'claude', name: 'Claude Code',
      startedAt: now - 60000, lastOutputAt: now - 1000, endedAt: now - 500, exitCode: 0, status: 'afsluttet', worktree: null,
    }],
    tokenSummary: { total: null, byRepo: {} },
  };
  let disposed = 0;
  const h = createHarness(initialState, { onTermDispose: () => { disposed += 1; } });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="card:alpha"]').click();
    await h.flush();
    h.doc.querySelector(`[data-key="tab:term:${sessId}"]`).click();
    await h.flush();
    assert.ok(h.doc.querySelector('.termhost'), 'terminalen skal være åbnet');
    assert.equal(disposed, 0);
    // Serveren har ryddet sessionen op; næste hentning af tilstanden viser den ikke mere.
    h.state().sessions = [];
    h.doc.getElementById('refresh').click();
    await h.flush();
    assert.equal(disposed, 1, 'xterm skal være lukket');
    assert.equal(h.doc.querySelector('.termhost'), null, 'terminalens element skal være fjernet');
  } finally {
    h.cleanup();
  }
});

test('UI: forlader du en afsluttet sessions terminal, lukkes dens xterm og websocket, og den kan åbnes igen; kørende beholdes', async () => {
  const now = Date.now();
  const endedId = '4'.repeat(24);
  const liveId = '5'.repeat(24);
  const mk = (id, name, exitCode) => ({
    id, repo: 'alpha', kind: 'agent', agentId: 'claude', name, startedAt: now - 60000, lastOutputAt: now - 1000,
    endedAt: exitCode == null ? null : now - 500, exitCode, status: exitCode == null ? 'arbejder' : 'afsluttet', worktree: null,
  });
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [mk(endedId, 'Slut', 0), mk(liveId, 'Live', null)],
    tokenSummary: { total: null, byRepo: {} },
  };
  let disposed = 0;
  const h = createHarness(initialState, { onTermDispose: () => { disposed += 1; } });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="card:alpha"]').click();
    await h.flush();
    const open = async (id) => { h.doc.querySelector(`[data-key="tab:term:${id}"]`).click(); await h.flush(); };
    const toOverview = async () => { h.doc.querySelector('[data-key="tab:overview"]').click(); await h.flush(); };
    await open(liveId);
    await toOverview();
    assert.equal(disposed, 0, 'kørende session beholder sin terminal');
    await open(endedId);
    assert.equal(disposed, 0);
    await toOverview();
    assert.equal(disposed, 1, 'afsluttet session slipper sin terminal');
    await open(endedId);
    assert.ok(h.doc.querySelector('.termhost'), 'kan åbnes igen');
    assert.equal(disposed, 1);
    await toOverview();
    assert.equal(disposed, 2);
  } finally {
    h.cleanup();
  }
});

test('UI: en session der slutter mens dens terminal ikke er på skærmen, slipper terminalen ved næste hentning', async () => {
  const now = Date.now();
  const id = '6'.repeat(24);
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [{ id, repo: 'alpha', kind: 'agent', agentId: 'claude', name: 'Live', startedAt: now - 60000, lastOutputAt: now - 1000, endedAt: null, exitCode: null, status: 'arbejder', worktree: null }],
    tokenSummary: { total: null, byRepo: {} },
  };
  let disposed = 0;
  const h = createHarness(initialState, { onTermDispose: () => { disposed += 1; } });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="card:alpha"]').click();
    await h.flush();
    h.doc.querySelector(`[data-key="tab:term:${id}"]`).click();
    await h.flush();
    h.doc.querySelector('[data-key="tab:overview"]').click();
    await h.flush();
    assert.equal(disposed, 0, 'kørende session beholder sin terminal');
    const sess = h.state().sessions[0];
    sess.exitCode = 0; sess.status = 'afsluttet'; sess.endedAt = Date.now();
    h.doc.getElementById('refresh').click();
    await h.flush();
    assert.equal(disposed, 1, 'terminalen slippes, når sessionen er sluttet uden for skærmen');
    h.doc.getElementById('refresh').click();
    await h.flush();
    assert.equal(disposed, 1);
  } finally {
    h.cleanup();
  }
});

// "Hent review": knappen i terminalens værktøjslinje.
async function reviewHarness({ prs, session = {}, repoBranch = 'main', fetchOverride, second = false, prsGate = null }) {
  const now = Date.now();
  const id = '6'.repeat(24);
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: repoBranch, oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [{ id, repo: 'alpha', kind: 'agent', agentId: 'claude', name: 'Live', startedAt: now - 60000, lastOutputAt: now - 1000, endedAt: null, exitCode: null, status: 'arbejder', worktree: null, ...session }],
    tokenSummary: { total: null, byRepo: {} },
  };
  if (second) initialState.sessions.push({ ...initialState.sessions[0], id: '7'.repeat(24), name: 'Anden' });
  const h = createHarness(initialState, {
    fetch: async (url, opts) => {
      const okJson = (data, status = 200) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) });
      if (url.startsWith('/api/prs')) { if (prsGate) await prsGate(url); return okJson(prs); }
      if (url.endsWith('/review') && opts.method === 'POST') return fetchOverride ? fetchOverride(okJson) : okJson({ ok: true });
      return null;
    },
  });
  await h.flush();
  h.doc.querySelector('[data-key="card:alpha"]').click();
  await h.flush();
  h.doc.querySelector(`[data-key="tab:term:${id}"]`).click();
  await h.flush();
  await h.flush();
  return { h, id };
}
const prList = (...rows) => ({ available: true, reason: null, prs: rows.map(([number, branch, fork]) => ({ number, title: `PR ${number}`, branch, fork: !!fork })) });

test('UI hent review: PR findes ud fra repoets branch, og klik sender kun nummeret', async () => {
  const { h, id } = await reviewHarness({ prs: prList([7, 'feat/x'], [8, 'main']) });
  try {
    const btn = h.doc.querySelector('#reviewbtn');
    assert.ok(btn, 'knappen vises');
    assert.equal(btn.textContent, 'Hent review (#8)');
    btn.click();
    await h.flush();
    const req = h.requests.find((r) => r.url === `/api/sessions/${id}/review`);
    assert.ok(req);
    assert.deepEqual(req.body, { number: 8 });
    assert.match(h.doc.querySelector('#toast').textContent, /Enter/);
  } finally { h.cleanup(); }
});

test('UI hent review: worktree-branch går forud, og uden match vælges PR i en liste', async () => {
  const a = await reviewHarness({ prs: prList([7, 'feat/x'], [8, 'main']), session: { worktree: { branch: 'feat/x', baseBranch: 'main', mode: 'new', cleaned: false } } });
  try { assert.equal(a.h.doc.querySelector('#reviewbtn').textContent, 'Hent review (#7)'); } finally { a.h.cleanup(); }

  const { h, id } = await reviewHarness({ prs: prList([7, 'feat/x'], [9, 'feat/y']), repoBranch: 'main' });
  try {
    const sel = h.doc.querySelector('#reviewsel');
    assert.ok(sel, 'liste vises');
    const btn = h.doc.querySelector('#reviewbtn');
    assert.ok(btn.attrs.has('disabled'), 'intet valgt endnu');
    sel.value = '9';
    sel.dispatchEvent(h.makeEvent('change', { target: sel }));
    assert.equal(btn.disabled, false);
    btn.click();
    await h.flush();
    assert.deepEqual(h.requests.find((r) => r.url === `/api/sessions/${id}/review`).body, { number: 9 });
  } finally { h.cleanup(); }
});

test('UI hent review: deaktiveret med forklaring uden PR eller uden gh, skjult for afsluttede og almindelige terminaler', async () => {
  const none = await reviewHarness({ prs: prList() });
  try {
    assert.ok(none.h.doc.querySelector('#reviewbtn').attrs.has('disabled'));
    assert.match(none.h.doc.querySelector('#reviewwhy').textContent, /Ingen åbne/);
  } finally { none.h.cleanup(); }

  const nogh = await reviewHarness({ prs: { available: false, reason: 'GitHub CLI (gh) er ikke installeret', prs: [] } });
  try {
    assert.ok(nogh.h.doc.querySelector('#reviewbtn').attrs.has('disabled'));
    assert.match(nogh.h.doc.querySelector('#reviewwhy').textContent, /gh/);
  } finally { nogh.h.cleanup(); }

  const ended = await reviewHarness({ prs: prList([8, 'main']), session: { exitCode: 0, endedAt: Date.now(), status: 'afsluttet' } });
  try { assert.equal(ended.h.doc.querySelector('#reviewbtn'), null); } finally { ended.h.cleanup(); }

  const shell = await reviewHarness({ prs: prList([8, 'main']), session: { kind: 'shell', agentId: null } });
  try { assert.equal(shell.h.doc.querySelector('#reviewbtn'), null); } finally { shell.h.cleanup(); }
});

test('UI hent review: findes der allerede usendt tekst, vises en klar besked', async () => {
  const { h } = await reviewHarness({
    prs: prList([8, 'main']),
    fetchOverride: (okJson) => okJson({ error: 'Der ligger allerede en usendt tekst hos agenten.', pending: true }, 409),
  });
  try {
    h.doc.querySelector('#reviewbtn').click();
    await h.flush();
    assert.match(h.doc.querySelector('#toast').textContent, /usendt tekst/);
  } finally { h.cleanup(); }
});

test('UI hent review: knappen er slået fra, mens forespørgslen kører', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { h } = await reviewHarness({ prs: prList([8, 'main']), fetchOverride: async (okJson) => { await gate; return okJson({ ok: true }); } });
  try {
    const btn = h.doc.querySelector('#reviewbtn');
    btn.click();
    await h.flush();
    assert.ok(btn.attrs.has('disabled'), 'slået fra under kaldet');
    release();
    await h.flush();
    assert.ok(!btn.attrs.has('disabled'), 'slået til igen bagefter');
  } finally { release(); h.cleanup(); }
});

test('UI hent review: fork-PR med samme branchnavn vælges ikke automatisk, og flere match giver en liste', async () => {
  const a = await reviewHarness({ prs: prList([8, 'main', true]), repoBranch: 'main' });
  try {
    assert.ok(a.h.doc.querySelector('#reviewsel'), 'kun en fork-PR: vælg fra listen');
    assert.notEqual(a.h.doc.querySelector('#reviewbtn').textContent, 'Hent review (#8)');
  } finally { a.h.cleanup(); }
  const b = await reviewHarness({ prs: prList([8, 'main', true], [9, 'main']), repoBranch: 'main' });
  try { assert.equal(b.h.doc.querySelector('#reviewbtn').textContent, 'Hent review (#9)'); } finally { b.h.cleanup(); }
  const c = await reviewHarness({ prs: prList([8, 'main'], [9, 'main']), repoBranch: 'main' });
  try { assert.ok(c.h.doc.querySelector('#reviewsel'), 'flere match: vælg fra listen'); } finally { c.h.cleanup(); }
});

test('UI hent review: viser en hint mens PR-listen hentes, og et sent svar rammer ikke en anden sessions værktøjslinje', async () => {
  // Kun den første hentning (session A's) holdes tilbage, til B vises.
  let open;
  let calls = 0;
  const gate = new Promise((r) => { open = r; });
  const { h } = await reviewHarness({ prs: prList([8, 'main']), second: true, prsGate: async () => { calls += 1; if (calls === 1) await gate; } });
  try {
    assert.ok(h.doc.querySelector('#reviewloading'), 'hint under hentning');
    assert.equal(h.doc.querySelector('#reviewbtn'), null);
    h.doc.querySelector(`[data-key="tab:term:${'7'.repeat(24)}"]`).click();
    await h.flush();
    await h.flush();
    await h.flush();
    open();
    await h.flush();
    await h.flush();
    // Session A's sene svar kommer, mens B vises (B's eget svar kom først).
    const box = h.doc.querySelector('#reviewbox');
    assert.equal(box.dataset.rkey && box.dataset.rkey.includes('6'.repeat(24)), false, 'A\'s knap ligger ikke i B\'s værktøjslinje');
  } finally { h.cleanup(); }
});

test('repovisning viser ikke teksten "null" under knapperne (#53)', async () => {
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [],
    tokenSummary: { total: null, byRepo: {} },
  };
  const h = createHarness(initialState);
  try {
    await h.flush();
    h.doc.querySelector('[data-key="card:alpha"]').click();
    await h.flush();
    const main = h.doc.getElementById('main');
    const stray = main.children.filter((c) => typeof c.textContent === 'string' && !c.tagName && /^(null|undefined|false)$/.test(c.textContent));
    assert.equal(stray.length, 0, 'ingen løs tekst direkte i main');
    assert.doesNotMatch(main.textContent, /null|undefined/);
    // Åbn og luk worktree-linjen: heller ikke her må der komme tekst.
    h.doc.querySelector('[data-key="wt-toggle"]').click();
    await h.flush();
    assert.doesNotMatch(main.textContent, /null|undefined/);
  } finally {
    h.cleanup();
  }
});

test('terminalen åbnes i en indre boks uden padding, så FitAddon måler rigtigt (#53)', async () => {
  const now = Date.now();
  const sessId = '3'.repeat(24);
  const initialState = {
    root: '/tmp/projects', idleSeconds: 10, skipped: 0,
    agents: [{ id: 'claude', name: 'Claude Code' }],
    repos: [{ name: 'alpha', branch: 'main', oid: '1234567', detached: false, changed: 0, untracked: 0, ahead: 0, behind: 0, gitOk: true, brainFiles: 0, lastCommit: null }],
    sessions: [{ id: sessId, repo: 'alpha', kind: 'agent', agentId: 'claude', name: 'Claude Code', startedAt: now - 5000, lastOutputAt: now - 1000, endedAt: null, exitCode: null, status: 'arbejder' }],
    tokenSummary: { total: null, byRepo: {} },
  };
  const h = createHarness(initialState);
  try {
    await h.flush();
    h.doc.querySelector('[data-key="card:alpha"]').click();
    await h.flush();
    h.doc.querySelector(`[data-key="tab:term:${sessId}"]`).click();
    await h.flush();
    assert.equal(h.openTargets.length, 1, 'én terminal er åbnet');
    const target = h.openTargets[0];
    assert.match(target.className, /\bterminner\b/, 'open() får den indre boks, ikke den polstrede ramme');
    assert.doesNotMatch(target.className, /termhost/);
    assert.match(target.parentNode.className, /\btermhost\b/, 'den indre boks ligger i rammen, som flyttes og fjernes som før');
    assert.match(STYLES_CSS, /^\.terminner \{[^}]*height: 100%/m);
    assert.doesNotMatch(STYLES_CSS.match(/^\.terminner \{[^}]*\}/m)[0], /padding|border/);
  } finally {
    h.cleanup();
  }
});

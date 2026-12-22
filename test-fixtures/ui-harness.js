'use strict';
// Fælles fake-DOM-harness til UI-tests af public/app.js (bruges af palette.test.js og sidebar-collapse.test.js).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP_JS = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

function createHarness(initialState, overrides = {}) {
  const listeners = new Map();
  const timers = new Set();
  const requests = [];
  const terminalInstances = [];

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
    set textContent(v) {
      this._dropFocusInside();
      this.children = [];
      this._text = v == null ? '' : String(v);
    }

    set innerHTML(_) { throw new Error('innerHTML is forbidden in Control Tower'); }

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
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }

    append(...nodes) {
      for (const n of nodes) {
        if (n == null || n === false) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const span = new FakeText(String(n));
          this.children.push(span);
        } else {
          if (n.parentNode) n.remove();
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }

    replaceChildren(...nodes) {
      this._dropFocusInside();
      for (const c of this.children) if (c instanceof FakeElement) c.parentNode = null;
      this.children = [];
      this._text = '';
      this.append(...nodes);
    }

    // Som i en rigtig browser: fjernes (eller flyttes) det fokuserede element eller en forælder, falder fokus til body.
    _dropFocusInside() {
      const active = this.ownerDocument.activeElement;
      if (active && active !== this.ownerDocument.body && active !== this && this.contains(active)) this.ownerDocument.activeElement = this.ownerDocument.body;
    }

    remove() {
      if (!this.parentNode) return;
      const active = this.ownerDocument.activeElement;
      if (active && this.contains(active)) this.ownerDocument.activeElement = this.ownerDocument.body;
      const idx = this.parentNode.children.indexOf(this);
      if (idx !== -1) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }

    replaceWith(node) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx === -1) return;
      this.parentNode.children.splice(idx, 1, node);
      node.parentNode = this.parentNode;
      this.parentNode = null;
    }

    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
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
        const list = (cur.listeners.get(ev.type) || []).slice();
        for (const fn of list) fn.call(cur, ev);
        cur = ev.bubbles === false ? null : cur.parentNode;
      }
      if (!ev.cancelBubble && ev.bubbles !== false) {
        const docList = (this.ownerDocument.listeners.get(ev.type) || []).slice();
        ev.currentTarget = this.ownerDocument;
        for (const fn of docList) fn.call(this.ownerDocument, ev);
        const winList = (this.ownerDocument.defaultView.listeners.get(ev.type) || []).slice();
        ev.currentTarget = this.ownerDocument.defaultView;
        for (const fn of winList) fn.call(this.ownerDocument.defaultView, ev);
      }
      return !ev.defaultPrevented;
    }

    focus() {
      this.ownerDocument.activeElement = this;
    }

    click() {
      this.dispatchEvent(makeEvent('click', { target: this, bubbles: true }));
    }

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

  class FakeText {
    constructor(text) { this.textContent = text; }
  }

  function matchesSimple(el, sel) {
    // Supports compound simple selectors like `.tab[aria-current="page"]`, `#id`, `tag.cls`, `[data-key="x"]`.
    const tokens = sel.match(/(?:#[\w-]+|\.[\w-]+|\[[^\]]+\]|[\w-]+)/g) || [];
    if (!tokens.length) return false;
    for (const tok of tokens) {
      if (tok.startsWith('#')) {
        if (el.id !== tok.slice(1)) return false;
      } else if (tok.startsWith('.')) {
        if (!el.classList.contains(tok.slice(1))) return false;
      } else if (tok.startsWith('[')) {
        const inner = tok.slice(1, -1);
        const eq = inner.indexOf('=');
        if (eq === -1) {
          if (!el.hasAttribute(inner)) return false;
        } else {
          const k = inner.slice(0, eq).trim();
          const v = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '').replace(/\\(.)/g, '$1');
          if (el.getAttribute(k) !== v) return false;
        }
      } else if (el.tagName !== tok.toUpperCase()) {
        return false;
      }
    }
    return true;
  }

  function makeEvent(type, props = {}) {
    const ev = {
      type,
      bubbles: props.bubbles !== undefined ? props.bubbles : true,
      cancelable: true,
      defaultPrevented: false,
      cancelBubble: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.cancelBubble = true; },
      ...props,
    };
    return ev;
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
            const found = walk(c);
            if (found) return found;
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
    removeEventListener(type, fn) {
      const list = doc.listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    },
    dispatchEvent(ev) {
      ev.target = ev.target || doc.body;
      const list = (doc.listeners.get(ev.type) || []).slice();
      for (const fn of list) fn.call(doc, ev);
      if (!ev.cancelBubble) {
        const winList = (win.listeners.get(ev.type) || []).slice();
        for (const fn of winList) fn.call(win, ev);
      }
      return !ev.defaultPrevented;
    },
  };

  doc.documentElement = new FakeElement('html', doc);
  doc.body = new FakeElement('body', doc);
  doc.documentElement.append(doc.body);
  doc.activeElement = doc.body;

  for (const [tag, id, cls] of [
    ['p', 'root', 'root'], ['p', 'rootpath', 'root'], ['ul', 'summary'], ['button', 'palettebtn'], ['button', 'burgerbtn', 'btn ghost'], ['div', 'burgerpanel', 'menupanel'], ['button', 'notifybtn', 'btn ghost menuitem'], ['button', 'soundbtn', 'btn ghost menuitem'], ['button', 'refresh'],
    ['div', 'banner'], ['p', 'announce'], ['input', 'filter'], ['button', 'reposort'],
    ['button', 'home', 'navhome'], ['button', 'missionnav', 'navhome'], ['button', 'skillsnav', 'btn ghost menuitem'], ['button', 'tokensnav', 'btn ghost menuitem'],
    ['nav', 'sidebar'], ['button', 'sidetoggle'], ['span', 'sidecur'], ['span', 'sidewait'], ['ul', 'repolist'], ['p', 'skipped'], ['main', 'main'], ['div', 'toast'],
  ]) {
    const el = doc.createElement(tag);
    el.id = id;
    if (cls) el.className = cls;
    if (id === 'palettebtn') el.append(doc.createElement('kbd'));
    doc.body.append(el);
  }
  // Samme struktur som public/index.html: ☰ Menu i .topactions med præferencer, sekundære sider og rodstien i panelet.
  {
    const $ = (id) => doc.body.children.find((c) => c.id === id);
    const mk = (tag, cls) => { const e = doc.createElement(tag); e.className = cls; return e; };
    const topbar = mk('header', 'topbar'); const topactions = mk('div', 'topactions'); const burger = mk('div', 'menu burger'); burger.setAttribute('data-menu', 'burger'); const brand = mk('div', 'brand'); $('root').hidden = true;
    const panel = $('burgerpanel'); panel.hidden = true; $('burgerbtn').setAttribute('aria-controls', 'burgerpanel'); $('burgerbtn').setAttribute('aria-expanded', 'false');
    panel.append($('rootpath'), $('notifybtn'), $('soundbtn'), $('skillsnav'), $('tokensnav'));
    burger.append($('burgerbtn'), panel);
    topactions.append($('palettebtn'), burger, $('refresh'));
    brand.append($('root'));
    topbar.append(brand, $('summary'), topactions);
    const sidebar = $('sidebar');
    sidebar.append($('home'), $('missionnav'));
    doc.body.append(topbar);
  }

  const storage = new Map();
  const locationObj = { pathname: '/', search: '', hash: '', host: '127.0.0.1:4471' };
  const historyObj = {
    replaceState(_, __, url) {
      const idx = String(url).indexOf('#');
      locationObj.hash = idx === -1 ? '' : String(url).slice(idx);
    },
    pushState(_, __, url) {
      const idx = String(url).indexOf('#');
      locationObj.hash = idx === -1 ? '' : String(url).slice(idx);
    },
  };

  const win = {
    listeners,
    document: doc,
    location: locationObj,
    history: historyObj,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    matchMedia: () => ({ matches: false }),
    focus() {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    },
    renderMarkdown: (md) => {
      const p = doc.createElement('p');
      p.textContent = md || '';
      return p;
    },
    Terminal: class FakeTerminal {
      constructor() {
        this.cols = 80;
        this.rows = 24;
        this.customKeyHandler = null;
        this.focused = false;
        this.openedHost = null;
        terminalInstances.push(this);
      }
      loadAddon() {}
      open(host) {
        this.openedHost = host;
        const ta = doc.createElement('textarea');
        ta.className = 'xterm-helper-textarea';
        host.append(ta);
        this.textarea = ta;
      }
      write() {}
      onData() {}
      onResize() {}
      attachCustomKeyEventHandler(fn) { this.customKeyHandler = fn; }
      focus() {
        this.focused = true;
        if (this.textarea) this.textarea.focus();
      }
      dispose() {}
    },
    FitAddon: { FitAddon: class { fit() {} } },
  };
  doc.defaultView = win;

  class FakeWebSocket {
    constructor() { this.readyState = 1; }
    send() {}
    close() {}
  }
  class FakeResizeObserver {
    observe() {}
    disconnect() {}
  }

  let currentState = structuredClone(initialState);
  async function fakeFetch(url, opts = {}) {
    requests.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    if (overrides.fetch) {
      const res = await overrides.fetch(url, opts, currentState);
      if (res) return res;
    }
    const okJson = (data) => ({ ok: true, status: 200, json: async () => structuredClone(data), text: async () => JSON.stringify(data) });
    if (url.startsWith('/api/state')) return okJson(currentState);
    if (url.startsWith('/api/summaries')) return okJson({ summaries: {} });
    if (url.startsWith('/api/issues/detail')) return okJson({ available: true, number: 42, title: 'Fix login', body: 'Details', author: 'alice', updatedAt: new Date().toISOString(), url: 'https://github.com/o/r/issues/42', labels: [], comments: [] });
    if (url.startsWith('/api/issues')) return okJson({ available: true, issues: overrides.issues || [] });
    if (url.startsWith('/api/prs/detail')) return okJson({ available: true, number: 7, title: 'Add palette', body: '', author: 'bob', branch: 'feat', baseBranch: 'main', state: 'OPEN', updatedAt: new Date().toISOString(), url: 'https://github.com/o/r/pull/7', reviews: [], inline: [], comments: [], commits: [], checks: [] });
    if (url.startsWith('/api/prs')) return okJson({ available: true, prs: overrides.prs || [] });
    if (url.startsWith('/api/skills')) return okJson({ project: [], personal: [], repos: [] });
    if (url.startsWith('/api/roles')) return okJson({ roles: [], reports: [] });
    if (url.startsWith('/api/tokens')) return okJson({ totals: { total: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, sessions: 0, turns: 0 }, byAgent: [], byRepo: [], byModel: [], byDay: [], sessions: [], sources: {} });
    if (url === '/api/sessions' && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      const created = {
        id: 'new001',
        name: body.agentId === 'gemini' ? 'Gemini' : 'Claude Code',
        kind: body.kind,
        agentId: body.agentId,
        repo: body.repo,
        status: 'arbejder',
        startedAt: Date.now(),
        lastOutputAt: Date.now(),
        exitCode: null,
      };
      currentState.sessions.push(created);
      return okJson(created);
    }
    if (url.endsWith('/approve') && opts.method === 'POST') {
      return okJson({ ok: true });
    }
    return { ok: false, status: 404, text: async () => JSON.stringify({ error: 'Not found' }) };
  }

  const sandbox = {
    window: win,
    document: doc,
    location: locationObj,
    history: historyObj,
    localStorage: win.localStorage,
    fetch: fakeFetch,
    WebSocket: FakeWebSocket,
    ResizeObserver: FakeResizeObserver,
    CSS: { escape: (s) => String(s).replace(/["\\]/g, '\\$&') },
    URLSearchParams,
    requestAnimationFrame: overrides.requestAnimationFrame || ((fn) => { fn(); return 1; }),
    setTimeout: (fn, ms) => { const id = globalThis.setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { globalThis.clearTimeout(id); timers.delete(id); },
    setInterval: (fn, ms) => { const id = globalThis.setInterval(fn, ms); timers.add(id); return id; },
    clearInterval: (id) => { globalThis.clearInterval(id); timers.delete(id); },
    navigator: { platform: overrides.platform || 'Linux x86_64' },
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    Promise,
    JSON,
    encodeURIComponent,
    decodeURIComponent,
  };
  win.window = win;

  vm.runInNewContext(APP_JS, sandbox, { filename: 'public/app.js' });

  const flush = () => new Promise((r) => globalThis.setTimeout(r, 10));

  function pressKey(opts, target) {
    const ev = makeEvent('keydown', { bubbles: true, ...opts });
    if (target) target.dispatchEvent(ev);
    else doc.dispatchEvent(ev);
    return ev;
  }

  function cleanup() {
    for (const id of timers) {
      globalThis.clearTimeout(id);
      globalThis.clearInterval(id);
    }
    timers.clear();
  }

  return { doc, win, location: locationObj, requests, terminalInstances, pressKey, makeEvent, flush, cleanup };
}

function baseState() {
  const now = Date.now();
  return {
    root: '/tmp/projects',
    idleSeconds: 10,
    skipped: 0,
    agents: [
      { id: 'claude', name: 'Claude Code' },
      { id: 'gemini', name: 'Gemini' },
    ],
    repos: [
      { name: 'alpha', branch: 'main', changed: 1, untracked: 0, lastCommit: { time: now - 1000 } },
      { name: 'beta', branch: 'feat/x', changed: 0, untracked: 0, lastCommit: { time: now - 5000 } },
    ],
    sessions: [
      { id: 'sess1111', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha', status: 'arbejder', startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null },
      { id: 'sess2222', name: 'Gemini', kind: 'agent', agentId: 'gemini', repo: 'beta', status: 'venter', needsApproval: true, approvalKey: 'ctrl-k', startedAt: now - 4000, lastOutputAt: now - 2000, exitCode: null },
    ],
    tokenSummary: { total: { total: 1200, input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 } },
  };
}

module.exports = { createHarness, baseState };

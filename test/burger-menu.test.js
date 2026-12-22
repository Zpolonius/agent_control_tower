'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const INDEX_HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

async function setup(opts) {
  const h = createHarness(baseState(), opts);
  await h.flush();
  const $ = (id) => h.doc.getElementById(id);
  return { h, $, btn: $('burgerbtn'), panel: $('burgerpanel') };
}
const insidePanel = (el, panel) => panel.contains(el);

test('☰ Menu-knappen findes i topbaren med aria-expanded og aria-controls, og panelet er lukket', async () => {
  const { h, $, btn, panel } = await setup();
  try {
    assert.ok(btn, 'burgerbtn skal findes');
    assert.ok(btn.textContent.startsWith('☰ Menu'));
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    assert.equal(btn.getAttribute('aria-controls'), 'burgerpanel');
    assert.ok(panel.hidden);
    assert.ok(btn.parentNode.parentNode.className.includes('topactions'));
    assert.match(INDEX_HTML, /<button[^>]*id="burgerbtn"[^>]*aria-expanded="false"[^>]*aria-controls="burgerpanel"/);
  } finally { h.cleanup(); }
});

test('Beskeder, Lyd, Skills, Regnskab og rodstien ligger i menupanelet – ikke direkte i topbar eller sidebar', async () => {
  const { h, $, panel } = await setup();
  try {
    for (const id of ['notifybtn', 'soundbtn', 'skillsnav', 'tokensnav', 'rootpath']) {
      assert.ok(insidePanel($(id), panel), `${id} skal ligge i panelet`);
      assert.ok(!$(id).closest('#sidebar'), `${id} må ikke ligge i sidebaren`);
    }
    assert.equal($('rootpath').textContent, '/tmp/projects');
    const topactions = h.doc.querySelector('.topactions');
    for (const c of topactions.children) assert.ok(!['notifybtn', 'soundbtn'].includes(c.id));
    // statisk markup i index.html matcher
    const side = INDEX_HTML.match(/<nav class="sidebar"[\s\S]*?<\/nav>/)[0];
    assert.doesNotMatch(side, /skillsnav|tokensnav/);
    const top = INDEX_HTML.match(/<div class="topactions">[\s\S]*?<\/header>/)[0];
    assert.match(top, /id="burgerpanel"[\s\S]*id="notifybtn"[\s\S]*id="soundbtn"[\s\S]*id="skillsnav"[\s\S]*id="tokensnav"/);
  } finally { h.cleanup(); }
});

test('Overblik, Mission Control, Søg/Hop til og statuschips er synlige uden for menuen', async () => {
  const { h, $, panel } = await setup();
  try {
    for (const id of ['home', 'missionnav', 'palettebtn', 'summary']) {
      assert.ok(!insidePanel($(id), panel), `${id} må ikke ligge i menuen`);
      assert.ok(!$(id).closest('[hidden]'), `${id} skal være synlig`);
    }
    assert.ok($('summary').textContent.includes('venter på dig'));
  } finally { h.cleanup(); }
});

test('Klik åbner menuen, Escape lukker og returnerer fokus til knappen', async () => {
  const { h, $, btn, panel } = await setup();
  try {
    btn.click();
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
    assert.ok(!panel.hidden);
    h.pressKey({ key: 'Escape' }, $('soundbtn'));
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    assert.ok(panel.hidden);
    assert.ok(h.doc.activeElement === btn);
  } finally { h.cleanup(); }
});

test('Lyd-knappen skifter aria-pressed uden at lukke menuen', async () => {
  const { h, $, btn, panel } = await setup();
  try {
    btn.click();
    assert.equal($('soundbtn').getAttribute('aria-pressed'), 'false');
    $('soundbtn').click();
    assert.equal($('soundbtn').getAttribute('aria-pressed'), 'true');
    assert.equal($('soundbtn').textContent, 'Lyd: til');
    assert.ok(!panel.hidden, 'menuen skal stå åben');
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
  } finally { h.cleanup(); }
});

test('Valg af Skills lukker menuen og navigerer; knappen viser hvor man er', async () => {
  const { h, $, btn, panel } = await setup();
  try {
    btn.click();
    $('skillsnav').click();
    await h.flush();
    assert.ok(panel.hidden);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    assert.equal($('skillsnav').getAttribute('aria-current'), 'page');
    assert.equal(btn.textContent, '☰ Menu: Skills');
    assert.ok((btn.getAttribute('aria-label') || '').startsWith('☰ Menu: Skills'), 'tilgængeligt navn skal starte med synlig tekst');
    assert.equal(btn.getAttribute('aria-current'), 'page');
    $('tokensnav').click();
    await h.flush();
    assert.equal(btn.textContent, '☰ Menu: Regnskab');
    $('home').click();
    await h.flush();
    assert.equal(btn.textContent, '☰ Menu');
    assert.equal(btn.getAttribute('aria-current'), null);
    assert.equal(btn.getAttribute('aria-label'), null);
  } finally { h.cleanup(); }
});

test('Låst/ingen forbindelse/indlæser vises uden for menuen', async () => {
  const h = createHarness({ repos: [], agents: [], sessions: [] }, {
    fetch: async (url) => (url === '/api/state' ? { status: 401, ok: false, json: async () => ({ error: 'locked' }) } : { status: 404, ok: false, json: async () => ({}) }),
  });
  try {
    await h.flush();
    const root = h.doc.getElementById('root');
    assert.equal(root.textContent, 'Låst');
    assert.ok(!root.hidden && !root.closest('[hidden]'));
    assert.ok(!h.doc.getElementById('burgerpanel').contains(root));
  } finally { h.cleanup(); }
});

test('Når data er hentet er statuslinjen tom og rodstien ligger kun i menuen', async () => {
  const { h, $ } = await setup();
  try {
    assert.equal($('root').textContent, '');
    assert.ok($('root').hidden);
  } finally { h.cleanup(); }
});

test('Åben menu overlever live-opdatering og nulstilles ved hash-skift', async () => {
  const { h, $, btn, panel } = await setup();
  try {
    btn.click();
    // Live-opdatering uden klik udenfor: kør Opdater-lytteren direkte (et rigtigt klik udenfor ville lukke menuen).
    await $('refresh').listeners.get('click')[0]();
    await h.flush();
    assert.ok(!panel.hidden, 'menuen skal stadig være åben efter opdatering');
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
    h.location.hash = '#repo=alpha&view=issues';
    h.win.listeners.get('hashchange').forEach((fn) => fn({}));
    await h.flush();
    assert.ok(panel.hidden);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
  } finally { h.cleanup(); }
});

test('Menupunkter er dækket af touch-reglen (pointer: coarse)', () => {
  const coarse = CSS.slice(CSS.indexOf('@media (pointer: coarse)'));
  assert.match(coarse.slice(0, 600), /\.btn[\s\S]*min-height: 44px/);
  assert.match(INDEX_HTML, /id="notifybtn"[^>]*>/);
  for (const id of ['burgerbtn', 'notifybtn', 'soundbtn', 'skillsnav', 'tokensnav']) {
    assert.match(INDEX_HTML, new RegExp(`<button class="btn[^"]*"[^>]*id="${id}"`), `${id} skal have .btn`);
  }
});

test('Smalle skærme: panelet forankres til topbaren og holdes inden for skærmen (WCAG 1.4.10)', () => {
  const narrow = CSS.slice(CSS.indexOf('@media (max-width: 860px)'));
  const rule = (sel) => { const m = narrow.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}')); return m ? m[1] : ''; };
  assert.match(rule('.topbar'), /position:\s*relative/, 'topbaren er forankring for panelet');
  assert.match(rule('.burger'), /position:\s*static/, '☰-knappen må ikke være forankring, ellers følger panelet knappen ud over kanten');
  const panel = rule('.burger .menupanel');
  assert.match(panel, /right:\s*16px/);
  assert.match(panel, /max-width:\s*calc\(100vw - 32px\)/);
  assert.doesNotMatch(CSS, /\.burger \.menupanel \{[^}]*left:\s*0/, 'ingen venstreforankring – den klipper højre side på telefoner');
});

test('Terminalvisningen skjuler kun statuslinjen #root – ikke rodstien i menuen', () => {
  assert.match(CSS, /\.termview \.topbar #root \{ display: none; \}/);
  assert.doesNotMatch(CSS, /\.termview \.topbar \.root/);
});

test('#root har ikke role="status" (banneret annoncerer) og skrives ikke om når teksten er uændret', async () => {
  assert.doesNotMatch(INDEX_HTML, /id="root"[^>]*role=/);
  const h = createHarness({ repos: [], agents: [], sessions: [] }, {
    fetch: async (url) => (url === '/api/state' ? { status: 401, ok: false, json: async () => ({ error: 'locked' }) } : { status: 404, ok: false, json: async () => ({}) }),
  });
  try {
    await h.flush();
    const root = h.doc.getElementById('root');
    assert.equal(root.textContent, 'Låst');
    let writes = 0;
    const proto = Object.getPrototypeOf(root);
    const desc = Object.getOwnPropertyDescriptor(proto, 'textContent');
    Object.defineProperty(root, 'textContent', { get() { return desc.get.call(this); }, set(v) { writes++; desc.set.call(this, v); }, configurable: true });
    const f = h.doc.getElementById('filter');
    for (const v of ['a', 'ab', 'abc']) { f.value = v; f.dispatchEvent(h.makeEvent('input', { target: f, bubbles: true })); }
    assert.equal(writes, 0, 'uændret statustekst må ikke skrives igen');
  } finally { h.cleanup(); }
});

test('Rigtig brugerrejse med tastatur: åbn ☰, ↓ til Skills, Enter → Skills-visning, menu lukket, fokus på overskriften', async () => {
  const { h, $, btn, panel } = await setup();
  try {
    btn.focus();
    h.pressKey({ key: 'ArrowDown' }, btn);
    assert.ok(!panel.hidden);
    const items = panel.querySelectorAll('button');
    assert.ok(h.doc.activeElement === items[0], 'første punkt har fokus');
    h.pressKey({ key: 'ArrowDown' }, items[0]); // Lyd
    h.pressKey({ key: 'ArrowDown' }, items[1]); // Skills
    assert.ok(h.doc.activeElement === $('skillsnav'));
    $('skillsnav').click(); // Enter på en knap giver click
    await h.flush();
    assert.ok(panel.hidden);
    assert.equal($('skillsnav').getAttribute('aria-current'), 'page');
    const ae = h.doc.activeElement;
    assert.ok(!ae.closest('[hidden]'), 'fokus må ikke ligge i det skjulte panel');
    assert.ok(ae === h.doc.getElementById('main').querySelector('h2') || h.doc.getElementById('main').contains(ae), 'fokus skal være på sidens indhold');
  } finally { h.cleanup(); }
});

test('Luften under sidebarens sidste navigationsknap følger med: Mission Control, ikke Regnskab i menuen', () => {
  assert.match(CSS, /#missionnav\s*\{\s*margin-bottom:\s*8px/);
  assert.doesNotMatch(CSS, /#tokensnav\s*\{[^}]*margin/);
});

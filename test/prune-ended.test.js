'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const cfg = require('../server/config');
const { createSessions } = require('../server/sessions');

process.env.SHELL = '/bin/bash';

const AGENT = { id: 'x', name: 'Ekko', command: 'exit 0' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await wait(25); }
  return false;
}

// Faste grænser slås fra (0), så tests selv kan vælge hvornår der ryddes op.
function make(limits = {}, extra = {}) {
  const config = { idleSeconds: 8, maxSessions: 50, endedSessionsKeep: 0, endedSessionsMaxAgeMinutes: 0, ...limits };
  const events = [];
  const sessions = createSessions(config, { onStateChange: (e) => events.push(e), ...extra });
  const start = (kind = 'agent', more = {}) => sessions.create({ repo: 'r', cwd: os.tmpdir(), kind, agent: AGENT, ...more }).id;
  const ended = (id) => sessions.get(id) && sessions.get(id).exitCode != null;
  return { config, sessions, events, start, ended };
}

test('config: endedSessionsKeep og endedSessionsMaxAgeMinutes har standardværdier og afvises hvis ugyldige', () => {
  assert.equal(cfg.DEFAULTS.endedSessionsKeep, 20);
  assert.equal(cfg.DEFAULTS.endedSessionsMaxAgeMinutes, 120);
  const d = cfg.clean({});
  assert.equal(d.endedSessionsKeep, 20);
  assert.equal(d.endedSessionsMaxAgeMinutes, 120);
  const ok = cfg.clean({ endedSessionsKeep: 5, endedSessionsMaxAgeMinutes: 30 });
  assert.deepEqual([ok.endedSessionsKeep, ok.endedSessionsMaxAgeMinutes], [5, 30]);
  const off = cfg.clean({ endedSessionsKeep: 0, endedSessionsMaxAgeMinutes: 0 });
  assert.deepEqual([off.endedSessionsKeep, off.endedSessionsMaxAgeMinutes], [0, 0]);
  for (const bad of [-1, 1.5, '7', null, NaN, Infinity]) {
    const c = cfg.clean({ endedSessionsKeep: bad, endedSessionsMaxAgeMinutes: bad });
    assert.deepEqual([c.endedSessionsKeep, c.endedSessionsMaxAgeMinutes], [20, 120], `ugyldig værdi ${String(bad)}`);
  }
});

test('oprydning: når en session slutter og der er flere afsluttede end grænsen, fjernes de ældste af sig selv', async () => {
  const t = make({ endedSessionsKeep: 2 });
  try {
    const ids = [];
    for (let i = 0; i < 5; i += 1) {
      ids.push(t.start());
      assert.ok(await until(() => t.ended(ids[i]) || !t.sessions.get(ids[i])), 'sessionen skal slutte');
      await wait(5);
    }
    assert.ok(await until(() => t.sessions.list().length <= 2));
    assert.deepEqual(t.sessions.list().map((s) => s.id), ids.slice(3), 'de to nyeste afsluttede beholdes');
    const removed = t.events.filter((e) => e.reason === 'remove').map((e) => e.sessionId);
    assert.deepEqual(removed.sort(), ids.slice(0, 3).sort(), 'hver fjernet session giver en remove-hændelse');
  } finally { t.sessions.forceAll(); }
});

test('oprydning: grænserne 0 slår dem fra', async () => {
  const t = make({ endedSessionsKeep: 0, endedSessionsMaxAgeMinutes: 0 });
  try {
    const ids = [t.start(), t.start(), t.start()];
    assert.ok(await until(() => ids.every(t.ended)));
    t.sessions.pruneEnded(Date.now() + 1000 * 3600 * 1000);
    assert.equal(t.sessions.list().length, 3);
  } finally { t.sessions.forceAll(); }
});

test('oprydning: en session der sluttede for længe siden fjernes ved næste gennemløb, via samme sti som remove()', async () => {
  const t = make();
  try {
    const id = t.start();
    assert.ok(await until(() => t.ended(id)));
    const s = t.sessions.get(id);
    let disposed = false;
    const orig = s.screen.dispose.bind(s.screen);
    s.screen.dispose = () => { disposed = true; orig(); };
    s.endedAt = Date.now() - 3 * 3600 * 1000;
    t.config.endedSessionsMaxAgeMinutes = 120;
    t.events.length = 0;
    t.sessions.pruneEnded();
    assert.equal(t.sessions.get(id), undefined);
    assert.ok(disposed, 'screen.dispose() skal være kaldt');
    assert.deepEqual(t.events, [{ reason: 'remove', sessionId: id }]);
  } finally { t.sessions.forceAll(); }
});

test('oprydning: aldersgrænsen måles fra endedAt, og yngre sessioner bliver', async () => {
  const t = make({ endedSessionsMaxAgeMinutes: 120 });
  try {
    const a = t.start();
    const b = t.start();
    assert.ok(await until(() => t.ended(a) && t.ended(b)));
    t.sessions.get(a).endedAt = 1_000_000;
    t.sessions.get(b).endedAt = 1_000_000 + 119 * 60000;
    t.sessions.pruneEnded(1_000_000 + 121 * 60000);
    assert.equal(t.sessions.get(a), undefined);
    assert.ok(t.sessions.get(b), '119 minutter gammel er under grænsen på 120 ved gennemløbet 2 min efter');
  } finally { t.sessions.forceAll(); }
});

test('oprydning: løbende og ventende sessioner røres aldrig, uanset alder og antal', async () => {
  const t = make({ endedSessionsKeep: 1, endedSessionsMaxAgeMinutes: 1 });
  try {
    const shells = [t.start('shell'), t.start('shell'), t.start('shell')];
    const agent = t.sessions.create({ repo: 'r', cwd: os.tmpdir(), kind: 'agent', agent: { id: 'y', name: 'Lang', command: 'sleep 30' } }).id;
    t.sessions.pruneEnded(Date.now() + 1000 * 3600 * 1000);
    for (const id of [...shells, agent]) {
      assert.ok(t.sessions.get(id), 'kørende session skal blive');
      assert.equal(t.sessions.get(id).exitCode, null);
    }
  } finally { t.sessions.forceAll(); }
});

test('oprydning: en afsluttet session med en åben terminal fjernes ikke før den er lukket', async () => {
  const t = make();
  try {
    const open = t.start();
    const other = t.start();
    assert.ok(await until(() => t.ended(open) && t.ended(other)));
    const handle = t.sessions.attach(open, { onData() {}, onExit() {} });
    t.config.endedSessionsMaxAgeMinutes = 1;
    t.config.endedSessionsKeep = 0;
    const later = Date.now() + 3600 * 1000;
    t.sessions.pruneEnded(later);
    assert.ok(t.sessions.get(open), 'åben session skal blive');
    assert.equal(t.sessions.get(other), undefined, 'den uden klient fjernes');
    // Beskyttede tæller ikke med i antalsgrænsen: den nye session bliver, og den åbne bliver også.
    t.config.endedSessionsMaxAgeMinutes = 0;
    t.config.endedSessionsKeep = 1;
    const third = t.start();
    assert.ok(await until(() => t.ended(third)));
    await wait(100);
    assert.ok(t.sessions.get(third), 'en session der lige er sluttet, fjernes ikke af antalsgrænsen');
    assert.ok(t.sessions.get(open));
    handle.detach();
    t.config.endedSessionsKeep = 0;
    t.config.endedSessionsMaxAgeMinutes = 1;
    t.sessions.pruneEnded(later);
    assert.equal(t.sessions.get(open), undefined, 'fjernes ved næste gennemløb efter lukning');
  } finally { t.sessions.forceAll(); }
});

test('oprydning: en afsluttet session med en worktree der ikke er ryddet, fjernes ikke', async () => {
  const t = make();
  try {
    const wt = t.start('agent', { worktree: { branch: 'feat/x', mode: 'new', cleaned: false } });
    const plain = t.start();
    assert.ok(await until(() => t.ended(wt) && t.ended(plain)));
    t.config.endedSessionsMaxAgeMinutes = 1;
    const later = Date.now() + 3600 * 1000;
    t.sessions.pruneEnded(later);
    assert.ok(t.sessions.get(wt), 'worktree-session skal blive, så UI kan tilbyde oprydning');
    assert.equal(t.sessions.get(plain), undefined);
    t.sessions.markWorktreeCleaned(wt);
    t.sessions.pruneEnded(later);
    assert.equal(t.sessions.get(wt), undefined, 'efter oprydning af worktree fjernes den som andre');
  } finally { t.sessions.forceAll(); }
});

test('oprydning: et fast interval rydder op uden at nogen kalder det', async () => {
  const t = make({}, { pruneEveryMs: 40 });
  try {
    const id = t.start();
    assert.ok(await until(() => t.ended(id)));
    t.sessions.get(id).endedAt = Date.now() - 3 * 3600 * 1000;
    t.config.endedSessionsMaxAgeMinutes = 120;
    assert.ok(await until(() => !t.sessions.get(id), 2000), 'intervallet skal fjerne den');
    t.sessions.closeAll();
  } finally { t.sessions.forceAll(); }
});

test('oprydning: en nylig afsluttet session overlever sin egen afslutning, selvom mange beskyttede afsluttede findes', async () => {
  const t = make({ endedSessionsKeep: 2 });
  try {
    const wts = [];
    for (let i = 0; i < 4; i += 1) wts.push(t.start('agent', { worktree: { branch: `f/${i}`, mode: 'new', cleaned: false } }));
    assert.ok(await until(() => wts.every(t.ended)));
    const fresh = t.start();
    assert.ok(await until(() => t.ended(fresh)));
    await wait(100);
    assert.ok(t.sessions.get(fresh), 'den nye skal kunne ses som afsluttet');
    assert.ok(wts.every((id) => t.sessions.get(id)), 'beskyttede fjernes ikke af antalsgrænsen');
  } finally { t.sessions.forceAll(); }
});

'use strict';
// Plugin-skills: læses fra ~/.claude/plugins/synced og sendes til Claude med deres fulde navn (/plugin:skill).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSkills } = require('../server/skills');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

function pluginHome(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-plugin-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const claude = path.join(tmp, '.claude');
  const account = path.join(claude, 'plugins', 'synced', 'konto');
  const mk = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const plugin = (dir, name, skill, body) => {
    mk(path.join(account, dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name }));
    mk(path.join(account, dir, 'skills', skill, 'SKILL.md'), `---\nname: "${skill}"\ndescription: Løs et issue\n---\n${body}`);
  };
  return { claude, account, mk, plugin, skills: createSkills({ personalSkillsDirs: [path.join(claude, 'skills')] }) };
}

test('plugin-skills vises med fuldt navn og kan læses', (t) => {
  const { plugin, skills } = pluginHome(t);
  plugin('tirsdag-issue', 'tirsdag-issue', 'tirsdag-issue', 'Kør loopet');
  plugin('en-uuid', 'design', 'ux-copy', 'Tekst');
  const list = skills.personal();
  assert.deepEqual(list.map((s) => [s.name, s.source]), [['design:ux-copy', 'plugin'], ['tirsdag-issue:tirsdag-issue', 'plugin']]);
  assert.equal(skills.read('personal', null, list[1].id).content, 'Kør loopet');
});

test('findes et plugin i flere generationer, bruges kun den nyeste', (t) => {
  const { plugin, skills } = pluginHome(t);
  plugin('en-uuid', 'design', 'ux-copy', 'gammel');
  plugin('design~g2', 'design', 'ux-copy', 'g2');
  plugin('design~g10', 'design', 'ux-copy', 'g10');
  const list = skills.personal();
  assert.equal(list.length, 1);
  assert.equal(skills.read('personal', null, list[0].id).content, 'g10');
});

test('ugyldige plugins springes over, og symlinks ud af mappen følges ikke', (t) => {
  const { claude, account, mk, plugin, skills } = pluginHome(t);
  plugin('god', 'god', 'ok', 'x');
  plugin('.staging', 'halv', 'ok', 'x');
  plugin('daarligt-navn', 'navn med mellemrum', 'ok', 'x');
  mk(path.join(account, 'ingen-json', 'skills', 'a', 'SKILL.md'), 'x');
  mk(path.join(account, 'ikke-json', '.claude-plugin', 'plugin.json'), '{');
  mk(path.join(account, 'ikke-json', 'skills', 'a', 'SKILL.md'), 'x');
  mk(path.join(claude, 'hemmelig'), 'HEMMELIGT');
  fs.mkdirSync(path.join(account, 'god', 'skills', 'luskeri'));
  fs.symlinkSync(path.join(claude, 'hemmelig'), path.join(account, 'god', 'skills', 'luskeri', 'SKILL.md'));
  assert.deepEqual(skills.personal().map((s) => s.name), ['god:ok']);
  assert.equal(skills.read('personal', null, 'plugin:../../hemmelig'), null);
});

const FULL = 'tirsdag-issue:tirsdag-issue';
const PLUGIN = { id: 'plugin:x', name: FULL, description: '', scope: 'personal', source: 'plugin', dir: '/h/.claude/plugins/synced', mtime: 1 };
const project = (dir) => ({ id: 'p', name: 'tirsdag-issue', description: '', scope: 'project', source: 'skill', dir, mtime: 1 });

const reply = (data) => ({ ok: true, status: 200, json: async () => structuredClone(data), text: async () => JSON.stringify(data) });
async function openIssue(t, skills, saved) {
  const h = createHarness(baseState(), {
    issues: [{ number: 42, title: 'Fix login', author: 'a', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] }],
    fetch: async (url) => (url.startsWith('/api/skills') ? reply({ personal: [], project: [], repos: [], ...skills }) : null),
  });
  t.after(() => h.cleanup());
  if (saved !== undefined) h.win.localStorage.setItem('ct-issue-skill:alpha', saved);
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  h.doc.querySelector('[data-key="tab:issues"]').click();
  await h.flush();
  h.doc.querySelector('.prrow').click();
  await h.flush();
  const pick = (id, value) => {
    const el = h.doc.getElementById(id);
    el.value = value;
    el.dispatchEvent(h.makeEvent('change', { target: el, bubbles: true }));
  };
  return {
    preview: () => h.doc.querySelector('.sendpreview').textContent,
    options: () => h.doc.getElementById('issueskill').querySelectorAll('option').map((o) => o.textContent),
    toGemini: () => pick('issuetarget-box', 'new:gemini'),
  };
}

test('issue: Claude får plugin-navnet, Gemini får repoets eget navn, og skillen står kun én gang', async (t) => {
  const ui = await openIssue(t, { project: [project('.agents')], personal: [PLUGIN] });
  assert.deepEqual(ui.options().slice(1), [`/${FULL}`]);
  assert.match(ui.preview(), /sendes: \/tirsdag-issue:tirsdag-issue 42 /);
  ui.toGemini();
  assert.match(ui.preview(), /sendes: \/tirsdag-issue 42 /);
});

test('issue: et tidligere gemt valg uden plugin-navn følger med over', async (t) => {
  const ui = await openIssue(t, { project: [project('.agents')], personal: [PLUGIN] }, 'tirsdag-issue');
  assert.match(ui.preview(), /sendes: \/tirsdag-issue:tirsdag-issue 42 /);
});

test('issue: ligger skillen i .claude, bruges det korte navn stadig', async (t) => {
  const ui = await openIssue(t, { project: [project('.claude')], personal: [PLUGIN] });
  assert.deepEqual(ui.options().slice(1), ['/tirsdag-issue', `/${FULL}`]);
  assert.match(ui.preview(), /sendes: \/tirsdag-issue 42 /);
});

test('issue: findes skillen kun som Claude-plugin, får andre agenter beskrivelsen', async (t) => {
  const ui = await openIssue(t, { personal: [PLUGIN] }, FULL);
  assert.match(ui.preview(), /sendes: \/tirsdag-issue:tirsdag-issue 42 /);
  ui.toGemini();
  assert.match(ui.preview(), /titel og beskrivelse/);
  assert.match(ui.preview(), /kun til Claude/);
  assert.doesNotMatch(ui.preview(), /sendes: \//);
});

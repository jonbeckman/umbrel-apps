import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fillMissingSettings, seedSettings, settingsPaths } from './settings.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectsValue = '/data/projects';

function mode(file) {
  return lstatSync(file).mode & 0o777;
}

function fresh() {
  return mkdtempSync(path.join(tmpdir(), 't3-settings-'));
}

const openCodeEnabled = { opencode: { driver: 'opencode', enabled: true } };

test('fillMissingSettings adds only absent keys', () => {
  assert.deepEqual(fillMissingSettings({}, projectsValue), {
    settings: {
      linkedEnvironmentsEnabled: true,
      addProjectBaseDirectory: projectsValue,
      providerInstances: openCodeEnabled,
    },
    changed: true,
  });

  assert.deepEqual(
    fillMissingSettings({ linkedEnvironmentsEnabled: false, theme: 'dark' }, projectsValue),
    {
      settings: {
        linkedEnvironmentsEnabled: false,
        theme: 'dark',
        addProjectBaseDirectory: projectsValue,
        providerInstances: openCodeEnabled,
      },
      changed: true,
    },
  );

  assert.deepEqual(
    fillMissingSettings({ addProjectBaseDirectory: '/custom', extra: { n: 1 } }, projectsValue),
    {
      settings: {
        addProjectBaseDirectory: '/custom',
        extra: { n: 1 },
        linkedEnvironmentsEnabled: true,
        providerInstances: openCodeEnabled,
      },
      changed: true,
    },
  );

  const kept = {
    linkedEnvironmentsEnabled: false,
    addProjectBaseDirectory: '',
    other: null,
    providerInstances: { opencode: { driver: 'opencode', enabled: false }, codex: { driver: 'codex', enabled: true } },
  };
  assert.deepEqual(fillMissingSettings(kept, projectsValue), { settings: kept, changed: false });
  assert.equal(fillMissingSettings({ linkedEnvironmentsEnabled: null }, projectsValue).settings.linkedEnvironmentsEnabled, null);

  const withOther = fillMissingSettings({
    providerInstances: { codex: { driver: 'codex', enabled: false } },
  }, projectsValue);
  assert.equal(withOther.changed, true);
  assert.deepEqual(withOther.settings.providerInstances, {
    codex: { driver: 'codex', enabled: false },
    opencode: { driver: 'opencode', enabled: true },
  });

  const missingEnabled = fillMissingSettings({
    linkedEnvironmentsEnabled: true,
    addProjectBaseDirectory: projectsValue,
    providerInstances: { opencode: { driver: 'opencode', binaryPath: '/usr/local/bin/opencode' } },
  }, projectsValue);
  assert.equal(missingEnabled.changed, true);
  assert.deepEqual(missingEnabled.settings.providerInstances.opencode, {
    driver: 'opencode',
    binaryPath: '/usr/local/bin/opencode',
    enabled: true,
  });

  const notAnObject = fillMissingSettings({
    linkedEnvironmentsEnabled: true,
    addProjectBaseDirectory: projectsValue,
    providerInstances: ['opencode'],
  }, projectsValue);
  assert.equal(notAnObject.changed, false);
  assert.deepEqual(notAnObject.settings.providerInstances, ['opencode']);
  assert.equal(fillMissingSettings([], projectsValue), null);
  assert.equal(fillMissingSettings(null, projectsValue), null);
  assert.equal(fillMissingSettings('nope', projectsValue), null);
});

test('a missing settings file is created at 0600 under a 0700 directory', async () => {
  const base = fresh();
  const paths = settingsPaths(base);
  const result = await seedSettings(base);
  assert.equal(result.action, 'created');
  assert.equal(mode(paths.userdataDir), 0o700);
  assert.equal(mode(paths.settingsFile), 0o600);
  assert.equal(lstatSync(paths.projectsDir).isDirectory(), true);
  assert.equal(
    readFileSync(paths.settingsFile, 'utf8'),
    `${JSON.stringify({
      linkedEnvironmentsEnabled: true,
      addProjectBaseDirectory: paths.projectsDir,
      providerInstances: openCodeEnabled,
    }, null, 2)}\n`,
  );

  const before = readFileSync(paths.settingsFile);
  const again = await seedSettings(base);
  assert.equal(again.action, 'unchanged');
  assert.equal(readFileSync(paths.settingsFile).equals(before), true);
  assert.equal(mode(paths.settingsFile), 0o600);
});

test('an existing file keeps explicit values and gains only absent keys', async () => {
  const base = fresh();
  const paths = settingsPaths(base);
  mkdirSync(paths.userdataDir, { recursive: true });
  const original = `${JSON.stringify({
    theme: 'dark',
    linkedEnvironmentsEnabled: false,
    nested: { ok: true },
  })}\n`;
  writeFileSync(paths.settingsFile, original);
  chmodSync(paths.settingsFile, 0o644);

  const result = await seedSettings(base);
  assert.equal(result.action, 'updated');
  assert.equal(mode(paths.userdataDir), 0o700);
  assert.equal(mode(paths.settingsFile), 0o600);
  assert.equal(lstatSync(paths.projectsDir).isDirectory(), true);
  assert.deepEqual(JSON.parse(readFileSync(paths.settingsFile, 'utf8')), {
    theme: 'dark',
    linkedEnvironmentsEnabled: false,
    nested: { ok: true },
    addProjectBaseDirectory: paths.projectsDir,
    providerInstances: openCodeEnabled,
  });

  chmodSync(paths.settingsFile, 0o640);
  const kept = readFileSync(paths.settingsFile);
  const again = await seedSettings(base);
  assert.equal(again.action, 'unchanged');
  assert.equal(readFileSync(paths.settingsFile).equals(kept), true);
  assert.equal(mode(paths.settingsFile), 0o640);
});

test('a custom directory and an empty directory are not replaced', async () => {
  const base = fresh();
  const paths = settingsPaths(base);
  mkdirSync(paths.userdataDir, { recursive: true });
  writeFileSync(
    paths.settingsFile,
    '{"addProjectBaseDirectory":"/custom","linkedEnvironmentsEnabled":false,"providerInstances":{"opencode":{"driver":"opencode","enabled":false}}}\n',
  );
  chmodSync(paths.settingsFile, 0o600);
  const before = readFileSync(paths.settingsFile);

  const result = await seedSettings(base);
  assert.equal(result.action, 'unchanged');
  assert.equal(readFileSync(paths.settingsFile).equals(before), true);
  assert.equal(mode(paths.settingsFile), 0o600);
  assert.equal(lstatSync(paths.projectsDir).isDirectory(), true);

  const emptyDir = fresh();
  const emptyPaths = settingsPaths(emptyDir);
  mkdirSync(emptyPaths.userdataDir, { recursive: true });
  writeFileSync(emptyPaths.settingsFile, '{"addProjectBaseDirectory":""}\n');
  const filled = await seedSettings(emptyDir);
  assert.equal(filled.action, 'updated');
  assert.deepEqual(JSON.parse(readFileSync(emptyPaths.settingsFile, 'utf8')), {
    addProjectBaseDirectory: '',
    linkedEnvironmentsEnabled: true,
    providerInstances: openCodeEnabled,
  });
  assert.equal(mode(emptyPaths.settingsFile), 0o600);
});

test('invalid JSON, a non-object, and a symlink are left unchanged', async () => {
  const base = fresh();
  const paths = settingsPaths(base);
  mkdirSync(paths.userdataDir, { recursive: true, mode: 0o755 });
  writeFileSync(paths.settingsFile, '{not json\n');
  chmodSync(paths.settingsFile, 0o640);
  const before = readFileSync(paths.settingsFile);
  assert.equal((await seedSettings(base)).action, 'invalid');
  assert.equal(readFileSync(paths.settingsFile).equals(before), true);
  assert.equal(mode(paths.settingsFile), 0o640);
  assert.equal(mode(paths.userdataDir), 0o700);

  const listBase = fresh();
  const listPaths = settingsPaths(listBase);
  mkdirSync(listPaths.userdataDir, { recursive: true });
  writeFileSync(listPaths.settingsFile, '[1, 2]\n');
  assert.equal((await seedSettings(listBase)).action, 'invalid');
  assert.equal(readFileSync(listPaths.settingsFile, 'utf8'), '[1, 2]\n');

  const linkBase = fresh();
  const linkPaths = settingsPaths(linkBase);
  mkdirSync(linkPaths.userdataDir, { recursive: true });
  const outside = path.join(linkBase, 'outside.json');
  writeFileSync(outside, '{"linkedEnvironmentsEnabled":false}\n');
  symlinkSync(outside, linkPaths.settingsFile);
  assert.equal((await seedSettings(linkBase)).action, 'skipped');
  assert.equal(readFileSync(outside, 'utf8'), '{"linkedEnvironmentsEnabled":false}\n');
  assert.equal(lstatSync(linkPaths.settingsFile).isSymbolicLink(), true);
});

test('the entrypoint seeds settings before t3 serve and the image copies the script', () => {
  const entry = readFileSync(path.join(here, 'entrypoint.sh'), 'utf8');
  const settingsAt = entry.indexOf('node /opt/jonbeckman-t3code/settings.mjs');
  const serveAt = entry.indexOf('exec node /opt/jonbeckman-t3code/serve.mjs');
  assert.ok(settingsAt > 0);
  assert.ok(serveAt > settingsAt);
  assert.match(entry, /warning: T3 settings were not seeded; t3 serve will continue/);

  const dockerfile = readFileSync(path.join(here, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /COPY serve\.mjs info\.mjs proxy\.mjs opencode-config\.mjs settings\.mjs info\.html page\.js/);
  const ignore = readFileSync(path.join(here, '.dockerignore'), 'utf8');
  assert.match(ignore, /^!settings\.mjs$/m);
});

test('the settings script writes under T3CODE_HOME and does not print the file', async () => {
  const base = fresh();
  const child = spawn(process.execPath, [path.join(here, 'settings.mjs')], {
    env: { ...process.env, T3CODE_HOME: base },
  });
  let stderr = '';
  let stdout = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const code = await new Promise((resolve) => child.once('exit', resolve));
  assert.equal(code, 0);
  assert.equal(stdout, '');
  assert.match(stderr, /wrote T3 settings/);
  assert.doesNotMatch(stderr, /linkedEnvironmentsEnabled/);
  const paths = settingsPaths(base);
  assert.equal(mode(paths.settingsFile), 0o600);
  assert.equal(JSON.parse(readFileSync(paths.settingsFile, 'utf8')).addProjectBaseDirectory, paths.projectsDir);

  const childAgain = spawn(process.execPath, [path.join(here, 'settings.mjs')], {
    env: { ...process.env, T3CODE_HOME: base },
  });
  let stderrAgain = '';
  childAgain.stderr.on('data', (chunk) => {
    stderrAgain += chunk;
  });
  const codeAgain = await new Promise((resolve) => childAgain.once('exit', resolve));
  assert.equal(codeAgain, 0);
  assert.equal(stderrAgain, '');
});

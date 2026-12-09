// Fill T3 Code settings before t3 serve. A file that is already there
// keeps every key it already has, including false and a custom directory.
// The values are written with JSON.stringify, not a shell substitution.
//
// OpenCode's driver defaults to disabled. providerInstances.opencode is
// added with enabled true only when that instance, or its enabled key, is
// absent. false stays false. Other instances are copied through.
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function settingsPaths(baseDir) {
  const root = baseDir || '/data';
  return {
    userdataDir: path.join(root, 'userdata'),
    settingsFile: path.join(root, 'userdata', 'settings.json'),
    projectsDir: path.join(root, 'projects'),
  };
}

const OPENCODE_INSTANCE = { driver: 'opencode', enabled: true };

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// null when providerInstances should be left exactly as it is.
function openCodeProviders(current) {
  if (!Object.hasOwn(current, 'providerInstances')) {
    return { opencode: { ...OPENCODE_INSTANCE } };
  }
  const instances = current.providerInstances;
  if (!isRecord(instances)) return null;
  if (!Object.hasOwn(instances, 'opencode')) {
    return { ...instances, opencode: { ...OPENCODE_INSTANCE } };
  }
  const instance = instances.opencode;
  if (!isRecord(instance) || Object.hasOwn(instance, 'enabled')) return null;
  const nextInstance = { ...instance, enabled: true };
  if (!Object.hasOwn(instance, 'driver')) nextInstance.driver = 'opencode';
  return { ...instances, opencode: nextInstance };
}

// Absent means the key is not in the object. false, "", null, and a custom
// directory are present and stay. Returns null when the value is not an object.
export function fillMissingSettings(current, projectsDir) {
  if (!isRecord(current)) return null;
  const next = { ...current };
  let changed = false;
  if (!Object.hasOwn(current, 'linkedEnvironmentsEnabled')) {
    next.linkedEnvironmentsEnabled = true;
    changed = true;
  }
  if (!Object.hasOwn(current, 'addProjectBaseDirectory')) {
    next.addProjectBaseDirectory = projectsDir;
    changed = true;
  }
  const providers = openCodeProviders(current);
  if (providers) {
    next.providerInstances = providers;
    changed = true;
  }
  return { settings: next, changed };
}

function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function writeExclusive(dest, text) {
  await writeFile(dest, text, { mode: 0o600, flag: 'wx' });
  await chmod(dest, 0o600);
}

export async function seedSettings(baseDir) {
  const { userdataDir, settingsFile, projectsDir } = settingsPaths(baseDir);
  await mkdir(userdataDir, { recursive: true, mode: 0o700 });
  await chmod(userdataDir, 0o700);
  await mkdir(projectsDir, { recursive: true });

  const created = fillMissingSettings({}, projectsDir);
  try {
    await writeExclusive(settingsFile, jsonText(created.settings));
    return { action: 'created' };
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }

  const info = await lstat(settingsFile);
  if (info.isSymbolicLink() || !info.isFile()) return { action: 'skipped' };

  let parsed;
  try {
    parsed = JSON.parse(await readFile(settingsFile, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) return { action: 'invalid' };
    throw error;
  }
  const merged = fillMissingSettings(parsed, projectsDir);
  if (!merged) return { action: 'invalid' };
  if (!merged.changed) return { action: 'unchanged' };

  const tmp = `${settingsFile}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, jsonText(merged.settings), { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, settingsFile);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
  await chmod(settingsFile, 0o600);
  return { action: 'updated' };
}

function warn(message) {
  process.stderr.write(`warning: ${message}; T3 settings were left unchanged\n`);
}

async function main() {
  const base = process.env.T3CODE_HOME || '/data';
  const result = await seedSettings(base);
  if (result.action === 'created') {
    process.stderr.write('wrote T3 settings\n');
    return;
  }
  if (result.action === 'updated') {
    process.stderr.write('filled missing T3 settings\n');
    return;
  }
  if (result.action === 'invalid') warn('settings.json is not a JSON object');
  if (result.action === 'skipped') warn('settings.json is not a regular file');
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirect) {
  try {
    await main();
  } catch (error) {
    warn(error?.message || 'settings seed failed');
    process.exitCode = 1;
  }
}

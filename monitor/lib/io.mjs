import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { newStore } from './engine.mjs';

export async function readJson(path, fallback) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${path} is not valid JSON; refusing to overwrite it`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path} is not a JSON object; refusing to overwrite it`);
  return value;
}

// Write to a temp file in the same directory, then rename, so readers never see half a file.
export async function writeJson(path, value, pretty) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, pretty ? 2 : 0) + '\n');
  await rename(tmp, path);
}

export const FILES = { status: 'status.json', history: 'history.json', state: 'state.json' };

/** Load all three data files over defaults. Throws (and so writes nothing) if any is corrupt. */
export async function loadStore(dir) {
  const store = newStore();
  for (const [name, file] of Object.entries(FILES)) store[name] = { ...store[name], ...(await readJson(join(dir, file), {})) };
  return store;
}

export async function saveStore(dir, store) {
  await writeJson(join(dir, FILES.history), store.history, false);
  await writeJson(join(dir, FILES.state), store.state, true);
  await writeJson(join(dir, FILES.status), store.status, true);
}

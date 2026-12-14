#!/usr/bin/env node
// Prints "true" (and records the time in state.json) when the data branch is due its weekly
// squash, otherwise "false". Used by the workflow before it commits.
import { join } from 'node:path';
import { squashDue } from './lib/engine.mjs';
import { parseArgs } from './lib/args.mjs';
import { FILES, loadStore, writeJson } from './lib/io.mjs';

const { data } = parseArgs(process.argv.slice(2));
const store = await loadStore(data);
const now = Date.now();
const due = squashDue(store.state, now);
if (due) await writeJson(join(data, FILES.state), { ...store.state, squashedAt: new Date(now).toISOString() }, true);
console.log(due);

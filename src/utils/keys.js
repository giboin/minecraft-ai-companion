import { readFileSync, writeFileSync } from 'fs';

const FILE = './keys.json';

let keys = {};
try {
    const data = readFileSync(FILE, 'utf8');
    keys = JSON.parse(data);
} catch (err) {
    console.warn('keys.json not found. Defaulting to environment variables.'); // still works with local models
}

// A key a player typed to try a model, before choosing it: it is used for the try and never written.
const lent = {};

export function getKey(name) {
    let key = lent[name] ?? keys[name];
    if (!key) {
        key = process.env[name];
    }
    if (!key) {
        throw new Error(`API key "${name}" not found in keys.json or environment variables!`);
    }
    return key;
}

export function hasKey(name) {
    return lent[name] || keys[name] || process.env[name];
}

export async function withKey(name, value, run) {
    if (!name || !value) return run();
    lent[name] = value;
    try {
        return await run();
    } finally {
        delete lent[name];
    }
}

// Read again before the write: a person may have edited the file since it was loaded.
export function saveKey(name, value) {
    let stored = {};
    try {
        stored = JSON.parse(readFileSync(FILE, 'utf8'));
    } catch { /* a missing or broken file is replaced */ }
    stored[name] = value;
    writeFileSync(FILE, JSON.stringify(stored, null, 4));
    keys = stored;
}

// What a player sends to the maintainer when the bot does something strange: a GitHub issue, opened in the player's
// browser already filled, that the player reads and sends with their own account. Nothing is sent from here: the
// MindServer only writes the address. No token of the maintainer is in the bot, so anyone can send one and no one can
// steal one. GitHub refuses an address longer than about 8 KB: the oldest events go first until the address fits.
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PACKAGE = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const REPOSITORY = String(PACKAGE.repository.url)
    .replace(/^git\+/, '').replace(/\.git$/, '');

/** Under GitHub's limit, with room for what a browser adds. */
const MAX_URL = 7800;
/** The end of the journal that is read: far more than an address can hold. */
const TAIL_BYTES = 128 * 1024;
const MAX_EVENT = 280;
const MAX_WARNINGS = 3;
/** The events kept before the older warnings start to go. */
const MIN_EVENTS = 15;
const MAX_TITLE = 70;
const MAX_ITEMS = 40;
/** What every line of the journal has and a reader of the issue does not need. */
const NOT_SHOWN = new Set(['type', 't', 'ms', 'seq', 'session', 'level']);

export interface Snapshot {
    readonly state?: Record<string, any> | null;
    readonly view?: readonly string[];
}

export interface Feedback {
    readonly agentName: string;
    readonly description: string;
    readonly inGame: boolean;
    readonly settings: Record<string, any>;
    readonly snapshot: Snapshot | null;
    readonly events: readonly Record<string, any>[];
}

/** The last records of bots/<name>/events.jsonl, oldest first. A line cut by the read or broken is left out. */
export function readRecentEvents(agentName: string, root = './bots'): Record<string, any>[] {
    const file = path.join(root, agentName, 'events.jsonl');
    if (!existsSync(file)) return [];
    const size = statSync(file).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    const fd = openSync(file, 'r');
    try {
        readSync(fd, buffer, 0, length, size - length);
    } finally {
        closeSync(fd);
    }
    const lines = buffer.toString('utf8').split('\n');
    if (length < size) lines.shift();
    return lines.flatMap(line => {
        try {
            const record = JSON.parse(line);
            return typeof record === 'object' && record !== null ? [record] : [];
        } catch {
            return [];
        }
    });
}

/** At most `length` characters, cut between two characters: a cut inside an emoji makes encodeURIComponent throw. */
export function cut(text: string, length: number): string {
    const characters = Array.from(text);
    return characters.length > length ? `${characters.slice(0, length).join('')}…` : text;
}

/** One event on one line: the day and time, the level when it is a warning or an error, the type, then the rest. */
export function formatEvent(record: Record<string, any>): string {
    const time = typeof record.t === 'string' ? record.t.slice(5, 19).replace('T', ' ') : '--';
    const level = record.level === 'warn' || record.level === 'error' ? ` ${record.level.toUpperCase()}` : '';
    const rest = Object.fromEntries(Object.entries(record).filter(([key]) => !NOT_SHOWN.has(key)));
    // Keys without quotes: each quote costs three characters of the address.
    const details = Object.keys(rest).length > 0 ? ` ${JSON.stringify(rest).replace(/"(\w+)":/g, '$1:')}` : '';
    const line = `${time}${level} ${record.type ?? '?'}${details}`;
    return cut(line, MAX_EVENT);
}

function stateLines(feedback: Feedback): string[] {
    const { settings, snapshot } = feedback;
    const model = settings.profile?.model;
    const lines = [
        `- agent: \`${feedback.agentName}\`, ${feedback.inGame ? 'in game' : 'not in game'}`,
        `- ${PACKAGE.version ? `bot: ${PACKAGE.version}, ` : ''}game: ${settings.minecraft_version ?? '?'}, model: \`${typeof model === 'string' ? model : JSON.stringify(model ?? '?')}\``,
    ];
    const state = snapshot?.state;
    if (state) {
        const play = state.gameplay ?? {};
        const at = play.position ? `${Math.round(play.position.x)} ${Math.round(play.position.y)} ${Math.round(play.position.z)}` : '?';
        lines.push(
            `- at ${at} in ${play.dimension ?? '?'} (${play.biome ?? '?'}), ${play.timeLabel ?? '?'}, ${play.weather ?? '?'}`,
            `- health ${play.health ?? '?'}/20, hunger ${play.hunger ?? '?'}/20, action: ${state.action?.current ?? '?'}`,
        );
        const counts = Object.entries(state.inventory?.counts ?? {}).slice(0, MAX_ITEMS).map(([name, count]) => `${name} ${count}`);
        if (counts.length > 0) lines.push(`- inventory: ${counts.join(', ')}`);
    }
    for (const line of snapshot?.view ?? []) lines.push(`- ${line}`);
    return lines;
}

function body(feedback: Feedback, description: string, warnings: readonly string[], events: readonly string[]): string {
    const parts = [
        '### What the player saw',
        description || '_No description._',
        '### Bot',
        ...stateLines(feedback),
    ];
    if (warnings.length > 0) parts.push('### Older warnings and errors', '```text', ...warnings, '```');
    if (events.length > 0) parts.push(`### Last ${events.length} events`, '```text', ...events, '```');
    parts.push('', '_Sent from the feedback button of the companion._');
    return parts.join('\n');
}

function address(title: string, text: string): string {
    return `${REPOSITORY}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`;
}

/** The address of a new issue, filled with the description, the state of the bot and as many recent events as fit. */
export function feedbackIssueUrl(feedback: Feedback): string {
    const description = feedback.description.trim();
    const summary = description.split('\n')[0];
    const title = `[feedback] ${summary ? cut(summary, MAX_TITLE) : `${feedback.agentName} behaves strangely`}`;
    const isWarning = (record: Record<string, any>) => record.level === 'warn' || record.level === 'error';
    let shown = feedback.events;
    let maxWarnings = MAX_WARNINGS;
    let text = description;
    // The oldest events go first, down to a few; then the warnings older than the events shown; then the remaining
    // events; the description last of all.
    for (;;) {
        const older = feedback.events.slice(0, feedback.events.length - shown.length);
        const warnings = maxWarnings > 0 ? older.filter(isWarning).slice(-maxWarnings) : [];
        const url = address(title, body(feedback, text, warnings.map(formatEvent), shown.map(formatEvent)));
        if (url.length <= MAX_URL) return url;
        if (shown.length > MIN_EVENTS) shown = shown.slice(Math.max(1, Math.floor(shown.length / 20)));
        else if (warnings.length > 0) maxWarnings = warnings.length - 1;
        else if (shown.length > 0) shown = shown.slice(1);
        else {
            // Nothing else can go: the address is sent as it is, longer than GitHub takes, rather than never.
            const shorter = cut(text, Math.floor(Array.from(text).length * 0.8));
            if (shorter.length >= text.length) return url;
            text = shorter;
        }
    }
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Stall, watchStalls } from './stall.ts';

/** Holds the main thread, as a search over the world that does not let go. */
function holdUpTheThread(ms: number): number {
    const end = Date.now() + ms;
    let turns = 0;
    while (Date.now() < end) turns++;
    return turns;
}

test('a main thread that holds up is caught where it stands, and goes on after', async () => {
    const stalls: Stall[] = [];
    const stop = watchStalls(400, stall => stalls.push(stall));
    // The watcher's thread takes a moment to start.
    await new Promise(resolve => setTimeout(resolve, 500));
    holdUpTheThread(2000);
    await new Promise(resolve => setTimeout(resolve, 300));
    stop();
    assert.equal(stalls.length, 1, JSON.stringify(stalls));
    assert.ok(stalls[0]!.ms >= 400);
    assert.match(stalls[0]!.frames[0] ?? '', /^holdUpTheThread .*stall\.test\.ts:\d+$/);
});

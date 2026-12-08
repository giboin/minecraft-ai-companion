// The shield is shared: up while anyone asks for it, down while the hands draw a bow or strike.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CompanionBot } from './shared.ts';
import { handsFree, lowerShield, raiseShield, shieldRaised } from './shield.ts';

function stub() {
    const calls: string[] = [];
    const bot = {
        inventory: { slots: { 45: { name: 'shield' } } },
        activateItem: (offHand?: boolean) => calls.push(offHand ? 'raise' : 'use'),
        deactivateItem: () => calls.push('lower'),
    };
    return { bot: bot as unknown as CompanionBot, calls };
}

test('the shield comes down only when nobody asks for it any more', () => {
    const { bot, calls } = stub();
    assert.equal(raiseShield(bot, 'fight'), true);
    raiseShield(bot, 'missile');
    lowerShield(bot, 'fight');
    assert.equal(shieldRaised(bot), true);
    lowerShield(bot, 'missile');
    assert.deepEqual(calls, ['raise', 'lower']);
});

test('the hands draw or strike with the shield down, and it goes back up after; nothing raises it meanwhile', async () => {
    const { bot, calls } = stub();
    raiseShield(bot, 'fight');
    await handsFree(bot, async () => {
        assert.equal(raiseShield(bot, 'missile'), false);
        lowerShield(bot, 'missile');
        calls.push('draw');
    });
    assert.deepEqual(calls, ['raise', 'lower', 'draw', 'raise']);
    assert.equal(shieldRaised(bot), true);
});

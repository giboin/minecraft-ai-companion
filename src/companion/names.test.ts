import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLanguages, ENGLISH, namesFrom } from './names.ts';

const FRENCH = {
    'language.name': 'Français',
    'language.region': 'France',
    'item.minecraft.raw_iron': 'Fer brut',
    'item.minecraft.iron_pickaxe': 'Pioche en fer',
    'block.minecraft.iron_ore': 'Minerai de fer',
    'entity.minecraft.zombie': 'Zombie',
    'entity.minecraft.spider': 'Araignée',
    'entity.minecraft.cave_spider': 'Araignée venimeuse',
    'entity.minecraft.vindicator': 'Vindicateur',
    'entity.minecraft.player': 'Joueur',
    'event.minecraft.raid': 'Invasion',
    'biome.minecraft.plains': 'Plaines',
};
const CREATURES = ['zombie', 'spider', 'cave_spider', 'vindicator'];

test("a thing of the game is named as the player's game names it, and an unknown one as words", () => {
    const names = namesFrom('fr_fr', FRENCH, CREATURES);
    assert.equal(names.language, 'Français (France)');
    assert.deepEqual(['raw_iron', 'iron_ore', 'plains', 'raid', 'any_log'].map(id => names.of(id)), ['Fer brut', 'Minerai de fer', 'Plaines', 'Invasion', 'any log']);
});

test('a sentence gets the names of its ids and of its creatures, and keeps its other words', () => {
    const names = namesFrom('fr_fr', FRENCH, CREATURES);
    assert.equal(
        names.text('a raid on the village, a vindicator 14 blocks away; 3 zombies and a cave spider; obtain 1 iron_pickaxe for the player'),
        'a Invasion on the village, a Vindicateur 14 blocks away; 3 Zombie and a Araignée venimeuse; obtain 1 Pioche en fer for the player',
    );
    // English is the ids read as words.
    assert.equal(ENGLISH.text('obtain 1 iron_pickaxe, a zombie near'), 'obtain 1 iron pickaxe, a zombie near');
});

/** Mojang's servers, as far as the languages go: what was asked is counted. */
function mojang() {
    const asked: string[] = [];
    const files: Record<string, unknown> = {
        'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json': { versions: [{ id: '26.1', url: 'https://meta/26.1.json' }] },
        'https://meta/26.1.json': { assetIndex: { url: 'https://meta/index.json' } },
        'https://meta/index.json': { objects: { 'minecraft/lang/fr_fr.json': { hash: 'aa11' }, 'minecraft/lang/fr_ca.json': { hash: 'bb22' }, 'minecraft/lang/pt_pt.json': { hash: 'cc33' }, 'minecraft/lang/pt_br.json': { hash: 'dd44' }, 'minecraft/sounds.json': { hash: 'ee55' } } },
        'https://resources.download.minecraft.net/aa/aa11': FRENCH,
        'https://resources.download.minecraft.net/bb/bb22': { ...FRENCH, 'language.region': 'Canada' },
        'https://resources.download.minecraft.net/dd/dd44': { 'language.name': 'Português', 'language.region': 'Brasil' },
    };
    let down = false;
    const fetch = (async (url: string) => {
        asked.push(url);
        if (down) throw new Error('offline');
        const body = files[url];
        return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body };
    }) as unknown as typeof globalThis.fetch;
    return { fetch, asked, goDown: () => (down = true) };
}

test("a language is had from the game's files, by its bare code or the game's, and kept for the next process", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lang-'));
    const server = mojang();
    const languages = createLanguages({ dir, version: '26.1', creatures: CREATURES, fetch: server.fetch });
    assert.equal((await languages.load('fr'))?.locale, 'fr_fr');
    assert.equal((await languages.load('fr_ca'))?.language, 'Français (Canada)');
    // A bare code means the variant most of its players have.
    assert.equal((await languages.load('pt'))?.locale, 'pt_br');
    assert.equal(await languages.load('xx'), null);
    assert.equal(await languages.load(''), ENGLISH);
    assert.equal(await languages.load('en'), ENGLISH);
    // Another process finds them on disk, network or not.
    server.goDown();
    const again = createLanguages({ dir, version: '26.1', creatures: CREATURES, fetch: server.fetch });
    const asked = server.asked.length;
    assert.equal((await again.load('fr'))?.of('raw_iron'), 'Fer brut');
    assert.equal(server.asked.length, asked);
    // The languages kept are those a first message is read with, before the bot knows the player's: English is not one.
    assert.deepEqual((await again.kept?.())?.map(names => names.locale).sort(), ['fr_ca', 'fr_fr', 'pt_br']);
});

test('a language that cannot be had is tried again the next time', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lang-'));
    const server = mojang();
    server.goDown();
    const languages = createLanguages({ dir, version: '26.1', creatures: CREATURES, fetch: server.fetch });
    await assert.rejects(languages.load('fr'));
    const tries = server.asked.length;
    await assert.rejects(languages.load('fr'));
    assert.ok(server.asked.length > tries);
});

test("what a player's message names in their language is found by id, plurals and the longest name first", () => {
    const names = namesFrom('fr_fr', { ...FRENCH, 'item.minecraft.breeze_rod': 'Bâton de breeze', 'item.minecraft.blaze_rod': 'Bâton de blaze' }, CREATURES);
    assert.deepEqual(names.find('récupère 2 bâtons de breeze'), ['breeze_rod']);
    assert.deepEqual(names.find('tue les araignées venimeuses et une araignée'), ['cave_spider', 'spider']);
    assert.deepEqual(names.find('une Pioche en fer, du fer brut'), ['iron_pickaxe', 'raw_iron']);
    assert.deepEqual(ENGLISH.find('breeze rods'), []);
});

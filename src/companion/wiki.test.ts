import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { clean, createWiki, EXCERPT_LENGTH, excerptOf, fileName, sections } from './wiki.ts';

const AXOLOTL = [
    'An axolotl is a passive aquatic mob.',
    '',
    '== Spawning ==',
    'Axolotls spawn in lush caves.',
    '',
    '== Behavior ==',
    'They attack drowned.',
    '=== Breeding ===',
    'Axolotls follow players holding buckets of tropical fish within 10‌[JE  only] / 16‌[BE  only] blocks.',
    'The parents cannot be bred again for 5 minutes.',
    '',
    '== Sounds ==',
    'They make sounds.',
    '== Trivia ==',
    'Fun.',
].join('\n');

type Pages = Record<string, { title: string; extract?: string; missing?: boolean }>;

/** A wiki that answers `pages` by title, `hits` to a search, and counts what was asked. */
function fakeFetch(pages: Pages, hits: string[] = []) {
    const asked: string[] = [];
    const get = (async (url: string) => {
        const params = new URL(url).searchParams;
        asked.push(params.get('titles') ?? `search:${params.get('srsearch')}`);
        if (params.get('list') === 'search') return Response.json({ query: { search: hits.map(title => ({ title })) } });
        const title = params.get('titles')!;
        const page = pages[title.toLowerCase()];
        return Response.json({ query: { pages: { '1': page ? { ...page } : { title, missing: true } } } });
    }) as unknown as typeof fetch;
    return { get, asked };
}

describe('clean and sections', () => {
    it('keeps the Java figure and drops what only Bedrock does', () => {
        assert.equal(clean('within 10‌[JE  only] / 16‌[BE  only] blocks.'), 'within 10 blocks.');
    });
    it('cuts at headings and calls what comes first the intro', () => {
        assert.deepEqual(sections(AXOLOTL).map(section => section.title), ['Intro', 'Spawning', 'Behavior', 'Breeding', 'Sounds', 'Trivia']);
    });
});

describe('excerptOf', () => {
    it('gives the intro and the sections that share words with what is asked', () => {
        const { text, sections: used } = excerptOf(AXOLOTL, 'breeding');
        assert.deepEqual(used.slice(0, 2), ['Intro', 'Breeding']);
        assert.match(text, /5 minutes/);
        assert.doesNotMatch(text, /16/);
    });
    it('leaves out sections that say nothing a player asks about', () => {
        assert.doesNotMatch(excerptOf(AXOLOTL, 'sounds').text, /Trivia|make sounds/);
    });
    it('stays within the length, ending on a sentence', () => {
        const long = `Intro.\n\n== Long ==\n${'A sentence that goes on. '.repeat(400)}`;
        const { text } = excerptOf(long, 'long');
        assert.ok(text.length <= EXCERPT_LENGTH);
        assert.ok(text.endsWith('.'));
    });
});

describe('the wiki', () => {
    let dir = '';
    beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'wiki-'))));
    afterEach(() => rm(dir, { recursive: true, force: true }));

    it('finds a page by its title, redirections followed, and keeps it', async () => {
        const { get, asked } = fakeFetch({ axolotl: { title: 'Axolotl', extract: AXOLOTL } });
        const wiki = createWiki({ dir, fetch: get });
        const first = await wiki.lookup({ page: 'Axolotl', about: 'breeding' });
        assert.equal(first?.page, 'Axolotl');
        assert.equal(first?.cached, false);
        const second = await createWiki({ dir, fetch: get }).lookup({ page: 'axolotl', about: 'spawning' });
        assert.equal(second?.cached, true);
        assert.match(second!.text, /lush caves/);
        assert.equal(asked.length, 1);
    });

    it('falls back to a search that skips the pages of versions', async () => {
        const { get, asked } = fakeFetch({ 'tutorials/iron farming': { title: 'Tutorials/Iron farming', extract: 'Iron farms make iron.' } }, ['Java Edition 1.14', 'Java Edition 19w14b', 'Tutorials/Iron farming']);
        const found = await createWiki({ fetch: get }).lookup({ page: 'Iron Farm', about: 'how to build' });
        assert.equal(found?.page, 'Tutorials/Iron farming');
        assert.deepEqual(asked, ['Iron Farm', 'search:Iron Farm how to build', 'Tutorials/Iron farming']);
    });

    it('is not fooled by a page that only lists others', async () => {
        const { get } = fakeFetch({ bat: { title: 'Bat', extract: 'Bat may refer to:\n- the mob' } });
        assert.equal(await createWiki({ fetch: get }).lookup({ page: 'Bat', about: 'x' }), null);
    });

    it('serves an old page when the wiki cannot be reached, and throws when it holds nothing', async () => {
        let up = true;
        const { get } = fakeFetch({ axolotl: { title: 'Axolotl', extract: AXOLOTL } });
        const broken = (async (...args: Parameters<typeof fetch>) => (up ? get(...args) : Promise.reject(new Error('offline')))) as typeof fetch;
        let clock = 0;
        const wiki = createWiki({ dir, fetch: broken, now: () => clock });
        await wiki.lookup({ page: 'Axolotl', about: 'breeding' });
        up = false;
        clock = 8 * 24 * 3_600_000; // past the week
        assert.equal((await wiki.lookup({ page: 'Axolotl', about: 'breeding' }))?.cached, true);
        await assert.rejects(wiki.lookup({ page: 'Wolf', about: 'taming' }), /offline/);
    });

    it('reads a damaged cache file as an empty one', async () => {
        const { get } = fakeFetch({ axolotl: { title: 'Axolotl', extract: AXOLOTL } });
        await writeFile(join(dir, 'axolotl.json'), '{not json');
        assert.equal((await createWiki({ dir, fetch: get }).lookup({ page: 'Axolotl', about: 'breeding' }))?.cached, false);
    });

    it('keeps two titles that only differ by a sign apart', async () => {
        const { get, asked } = fakeFetch({ 'nether portal': { title: 'Nether portal', extract: 'A portal to the Nether.' }, 'nether-portal': { title: 'Nether-portal', extract: 'Something else altogether.' }, 'nether/portal': { title: 'Nether/portal', extract: 'A third page.' } });
        const wiki = () => createWiki({ dir, fetch: get });
        assert.match((await wiki().lookup({ page: 'Nether portal', about: 'x' }))!.text, /A portal to the Nether/);
        // Each is read from the wiki, not from the file of the other, and answers for itself from then on.
        for (const [page, text] of [['Nether-portal', /Something else/], ['Nether/portal', /A third page/], ['Nether portal', /A portal to the Nether/]] as const) {
            const found = await wiki().lookup({ page, about: 'x' });
            assert.equal(found?.cached, page === 'Nether portal');
            assert.match(found!.text, text);
            assert.match((await wiki().lookup({ page, about: 'x' }))!.text, text);
        }
        assert.deepEqual(asked, ['Nether portal', 'Nether-portal', 'Nether/portal']);
        // A title of plain words keeps the file it always had; a sign is written out, and so is what is not ASCII.
        assert.deepEqual((await readdir(dir)).sort(), ['nether-portal.json', 'nether_2dportal.json', 'nether_2fportal.json'].sort());
        assert.equal(fileName('thé_1'), 'th_c3_a9_5f1.json');
        assert.equal(fileName('a'.repeat(201)), null);
    });

    it('keeps no more than a hundred pages, the oldest going first', async () => {
        const pages: Pages = {};
        for (let i = 0; i < 102; i++) pages[`page ${i}`] = { title: `Page ${i}`, extract: `Page ${i} text.` };
        const { get } = fakeFetch(pages);
        let clock = 1;
        const wiki = createWiki({ dir, fetch: get, now: () => clock++ });
        for (let i = 0; i < 102; i++) {
            await wiki.lookup({ page: `Page ${i}`, about: 'x' });
            await new Promise(resolve => setTimeout(resolve, 2)); // file times differ
        }
        const files = await readdir(dir);
        assert.equal(files.length, 100);
        assert.ok(!files.includes('page-0.json'));
        assert.ok(files.includes('page-101.json'));
    });

    it('chooses the sections by meaning when it can, and by words when the ranker fails', async () => {
        const { get } = fakeFetch({ axolotl: { title: 'Axolotl', extract: AXOLOTL } });
        // Scores follow the order of the sections kept: Spawning, Behavior, Breeding.
        const byMeaning = await createWiki({ fetch: get, rank: async () => [0.1, 0.9, 0.2] }).lookup({ page: 'Axolotl', about: 'breeding' });
        assert.deepEqual(byMeaning?.sections.slice(0, 2), ['Intro', 'Behavior']);
        const byWords = await createWiki({ fetch: get, rank: async () => Promise.reject(new Error('no model')) }).lookup({ page: 'Axolotl', about: 'breeding' });
        assert.deepEqual(byWords?.sections.slice(0, 2), ['Intro', 'Breeding']);
    });

    it('gives up when told to', async () => {
        const controller = new AbortController();
        controller.abort();
        const { get } = fakeFetch({});
        const aborting = (async (url: string, init: RequestInit) => (init.signal?.aborted ? Promise.reject(new Error('aborted')) : get(url))) as unknown as typeof fetch;
        await assert.rejects(createWiki({ fetch: aborting }).lookup({ page: 'Wolf', about: 'x' }, controller.signal), /aborted/);
    });
});

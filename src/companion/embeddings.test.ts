import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRanker } from './embeddings.ts';

/** An embedding server: each text is the vector the function gives, and the bodies sent are kept. */
function server(vectors: (text: string) => number[], status = 200) {
    const bodies: { model: string; input: string[] }[] = [];
    const get = (async (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as { model: string; input: string[] };
        bodies.push(body);
        return status === 200 ? Response.json({ data: body.input.map(text => ({ embedding: vectors(text) })) }) : new Response('no', { status });
    }) as unknown as typeof fetch;
    return { get, bodies };
}

describe('the ranker', () => {
    it('scores each text by how close it is to the query, in one call', async () => {
        const { get, bodies } = server(text => (text.includes('food') ? [1, 0] : text.includes('eat') ? [1, 0.1] : [0, 1]));
        const scores = await createRanker({ baseURL: 'http://x/v1/', model: 'some-model', fetch: get })('eat', ['food', 'sounds']);
        assert.ok(scores[0]! > 0.9 && scores[1]! < 0.2);
        assert.equal(bodies.length, 1);
        assert.deepEqual(bodies[0]!.input, ['eat', 'food', 'sounds']);
    });

    it('tells a nomic model which side of the search each text is on', async () => {
        const { get, bodies } = server(() => [1, 0]);
        await createRanker({ baseURL: 'http://x/v1', model: 'text-embedding-nomic-embed-text-v1.5', fetch: get })('eat', ['food']);
        assert.deepEqual(bodies[0]!.input, ['search_query: eat', 'search_document: food']);
    });

    it('leaves a failing server alone for a few minutes', async () => {
        const { get, bodies } = server(() => [1, 0], 404);
        let clock = 0;
        const rank = createRanker({ baseURL: 'http://x/v1', model: 'm', fetch: get, now: () => clock });
        await assert.rejects(rank('q', ['a']), /404/);
        await assert.rejects(rank('q', ['a']), /lately/);
        assert.equal(bodies.length, 1);
        clock = 6 * 60_000;
        await assert.rejects(rank('q', ['a']), /404/);
        assert.equal(bodies.length, 2);
    });
});

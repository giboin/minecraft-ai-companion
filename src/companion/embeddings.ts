// How much a few texts resemble a question, from an embedding model on the same server as the chat
// model (LM Studio serves both). Used to choose which sections of a wiki page to show the model: the
// words of a question and the title of its answer rarely match ("what do horses eat" is the section
// "Food"), and the meaning does. Optional: without the embedding model, the caller counts words.

/** Scores, one per text, the higher the closer to the query. */
export type Ranker = (query: string, texts: readonly string[], signal?: AbortSignal) => Promise<number[]>;

export interface RankerOptions {
    /** The OpenAI-compatible API, up to and including "/v1". */
    readonly baseURL: string;
    readonly model: string;
    readonly fetch?: typeof globalThis.fetch;
    readonly timeoutMs?: number;
    readonly now?: () => number;
}

/** After a failure the model is left alone this long: a server without it would cost a wait on every lookup. */
const RETRY_AFTER_MS = 5 * 60_000;
const MAX_TEXT = 600;

const cosine = (a: readonly number[], b: readonly number[]): number => {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i]! * b[i]!;
        normA += a[i]! ** 2;
        normB += b[i]! ** 2;
    }
    return dot / (Math.sqrt(normA * normB) || 1);
};

export function createRanker(options: RankerOptions): Ranker {
    const get = options.fetch ?? globalThis.fetch;
    const now = options.now ?? Date.now;
    // The nomic models are trained to be told which side of a search a text is on.
    const [asking, answering] = /nomic/i.test(options.model) ? ['search_query: ', 'search_document: '] : ['', ''];
    let failedAt = -Infinity;
    return async (query, texts, signal) => {
        if (now() - failedAt < RETRY_AFTER_MS) throw new Error('the embedding model failed lately');
        try {
            const timeout = AbortSignal.timeout(options.timeoutMs ?? 1500);
            const response = await get(`${options.baseURL.replace(/\/$/, '')}/embeddings`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: options.model, input: [`${asking}${query}`, ...texts.map(text => `${answering}${text.slice(0, MAX_TEXT)}`)] }),
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            });
            if (!response.ok) throw new Error(`the embedding model answered ${response.status}`);
            const { data } = (await response.json()) as { data: { embedding: number[] }[] };
            if (data.length !== texts.length + 1) throw new Error('the embedding model answered for a different number of texts');
            return data.slice(1).map(({ embedding }) => cosine(data[0]!.embedding, embedding));
        } catch (err) {
            if (!signal?.aborted) failedAt = now();
            throw err;
        }
    };
}

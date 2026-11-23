import { strictFormat } from '../utils/text.js';

/**
 * Schema-constrained chat completion on an OpenAI-compatible endpoint (OpenAI, LM Studio, vLLM…).
 * Streams the answer so that aborting `signal` closes the connection and stops the generation
 * on the server, and returns the raw JSON text.
 */
/** Several times the longest turn seen: a full set of tasks with free-form boxes. */
const MAX_ANSWER_TOKENS = 2000;

export async function streamStructured(openai, model, turns, systemMessage, schema, params, signal) {
    const messages = [{ role: 'system', content: systemMessage }].concat(strictFormat(turns));
    const stream = await openai.chat.completions.create({
        model,
        messages,
        response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } },
        stream: true,
        // A structured answer is short. Without a ceiling, a model that starts repeating itself
        // inside the JSON never stops, and every request behind it waits. The profile may set its own.
        max_tokens: MAX_ANSWER_TOKENS,
        ...(params || {}),
    }, { signal });
    let text = '';
    for await (const chunk of stream) {
        text += chunk.choices[0]?.delta?.content ?? '';
    }
    return stripThinking(text);
}

/** The most the servers send back; a closed question has far fewer options. */
const TOP_LOGPROBS = 20;

/**
 * The tokens the answer may start with, likeliest first, each with its log probability: how a
 * closed question is read off a model, in one token and with how sure it is. Nothing is sampled.
 * An OpenAI-compatible endpoint that returns `logprobs` (LM Studio, llama.cpp's server) is all it takes.
 */
export async function firstTokenLogprobs(openai, model, systemMessage, userMessage, params, signal) {
    const completion = await openai.chat.completions.create({
        model,
        messages: [{ role: 'system', content: systemMessage }, { role: 'user', content: userMessage }],
        max_tokens: 1,
        temperature: 0,
        logprobs: true,
        top_logprobs: TOP_LOGPROBS,
        ...(params || {}),
    }, { signal });
    const top = completion.choices[0]?.logprobs?.content?.[0]?.top_logprobs;
    if (!top) throw new Error(`The server sent no log probabilities for ${model}: it cannot answer a closed question.`);
    return top.map(({ token, logprob }) => ({ token, logprob }));
}

/** Remove the reasoning block some local models emit before their answer. */
export function stripThinking(text) {
    if (text.includes('</think>')) {
        if (!text.includes('<think>')) text = '<think>' + text;
        text = text.replace(/<think>[\s\S]*?<\/think>/g, '');
    }
    return text.trim();
}

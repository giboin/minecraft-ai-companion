import { strictFormat } from '../utils/text.js';

/**
 * Schema-constrained chat completion on an OpenAI-compatible endpoint (OpenAI, LM Studio, vLLM…).
 * Streams the answer so that aborting `signal` closes the connection and stops the generation
 * on the server, and returns the raw JSON text.
 */
export async function streamStructured(openai, model, turns, systemMessage, schema, params, signal) {
    const messages = [{ role: 'system', content: systemMessage }].concat(strictFormat(turns));
    const stream = await openai.chat.completions.create({
        model,
        messages,
        response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } },
        stream: true,
        ...(params || {}),
    }, { signal });
    let text = '';
    for await (const chunk of stream) {
        text += chunk.choices[0]?.delta?.content ?? '';
    }
    return stripThinking(text);
}

/** Remove the reasoning block some local models emit before their answer. */
export function stripThinking(text) {
    if (text.includes('</think>')) {
        if (!text.includes('<think>')) text = '<think>' + text;
        text = text.replace(/<think>[\s\S]*?<\/think>/g, '');
    }
    return text.trim();
}

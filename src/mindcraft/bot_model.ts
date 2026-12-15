// The model that the agents a client made play with. A client chooses it for all of them at once: the model
// that its own app serves, a server that the player runs (Ollama, LM Studio...), or a service on the internet
// with the player's key. It is kept in bots/_model.json, beside the agents, so that it survives a restart.
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export type ModelSource = 'app' | 'server' | 'service';

export type ModelChoice = { source: ModelSource; model: string; api?: string; url?: string };

export type ModelTest = {
    result: 'complete' | 'partial' | 'failed';
    reason: 'unreachable' | 'format' | 'no_logprobs' | null;
    detail: string | null;
    took: number | null;
};

type ServerSource = { id: string; name: string | null; url: string };
type ServiceSource = { api: string; name: string; key: string; hint: string };

export type ModelProfile = { api: string; model: string; url?: string; params?: Record<string, unknown> };

/**
 * What a client may offer: the models MODELS.md compares (smarter and slower than andy-4.2, the machine they need,
 * the address of the GGUF file a client downloads and its size),
 * the servers a player often runs, and the services the bot has a model class for. Keep the models in step with MODELS.md.
 */
export const modelSources: { guide: string; models: object[]; servers: ServerSource[]; services: ServiceSource[] } = JSON.parse(
    readFileSync(path.join(__dirname, 'model_sources.json'), 'utf8'));

const FILE = '_model.json';

// The model of the default profile: what an agent plays with until a client chooses another one.
export const DEFAULT_CHOICE: ModelChoice = { source: 'app', model: 'andy-4.2' };

// The app and a local server both speak the OpenAI API, which the class of the lmstudio api reaches at any address.
const LOCAL_API = 'lmstudio';
const LOCAL_PARAMS = { reasoning_effort: 'none' };

export function serviceOf(api: string | undefined): ServiceSource | undefined {
    return modelSources.services.find(service => service.api === api);
}

export function choiceRefusal(choice: unknown): string | null {
    if (typeof choice !== 'object' || choice === null) return 'The model choice is not an object.';
    const { source, model, api, url } = choice as Partial<ModelChoice>;
    if (typeof model !== 'string') return 'The model choice has no model name.';
    switch (source) {
        case 'app':
            return model.trim() ? null : 'The model of the app has no name.';
        case 'server':
            if (!model.trim()) return 'The model of the server has no name.';
            return typeof url === 'string' && /^https?:\/\/\S+$/.test(url) ? null : 'The address of the server is not an http address.';
        case 'service':
            return serviceOf(api) ? null : `The service ${String(api)} is not one of the services of the bot.`;
        default:
            return `The model source ${String(source)} is not app, server or service.`;
    }
}

export function profileModel(choice: ModelChoice): ModelProfile {
    switch (choice.source) {
        case 'app':
            return { api: LOCAL_API, model: choice.model, params: LOCAL_PARAMS };
        case 'server':
            return { api: LOCAL_API, model: choice.model, url: choice.url!, params: LOCAL_PARAMS };
        case 'service':
            // A model left empty is the api name: the class then uses its own default model.
            return { api: choice.api!, model: choice.model.trim() || choice.api! };
    }
}

export type StoredModel = { choice: ModelChoice; decider: boolean };

export function readModel(root = './bots'): StoredModel | null {
    try {
        const stored = JSON.parse(readFileSync(path.join(root, FILE), 'utf8')) as StoredModel;
        return choiceRefusal(stored.choice) ? null : stored;
    } catch {
        return null;
    }
}

export function saveModel(stored: StoredModel, root = './bots'): void {
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, FILE), JSON.stringify(stored, null, 4));
}

/** The parts of a profile that the model choice sets: an agent of a model without log probabilities reads no closed question. */
export function profileOf(stored: StoredModel | null): { model: ModelProfile; decider?: false } {
    if (!stored) return { model: profileModel(DEFAULT_CHOICE) };
    return { model: profileModel(stored.choice), ...(stored.decider ? {} : { decider: false }) };
}

export type TestedModel = {
    sendRequest(turns: { role: string; content: string }[], system: string): Promise<string>;
    sendStructured?(turns: { role: string; content: string }[], system: string, schema: object): Promise<string>;
    firstToken?(system: string, user: string): Promise<readonly unknown[]>;
};

const SYSTEM = 'You answer questions about Minecraft.';
const QUESTION = 'Is a creeper a hostile mob?';
const SCHEMA = {
    type: 'object',
    properties: { answer: { type: 'string', enum: ['yes', 'no'] } },
    required: ['answer'],
    additionalProperties: false,
};
const CLOSED_QUESTION = `${QUESTION} Answer with one letter: A for yes, B for no.`;
// The model classes of the services catch their own errors and answer one of these sentences instead.
const FAILURE_ANSWER = /^(My brain disconnected|An unexpected error occurred|No response)/;

function isAnswer(text: string): boolean {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end <= start) return false;
    try {
        const value = JSON.parse(text.slice(start, end + 1)) as { answer?: unknown };
        return value.answer === 'yes' || value.answer === 'no';
    } catch {
        return false;
    }
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The two calls an agent makes, each once: an answer held to a JSON schema (the turn), and the tokens an answer
 * starts with (the closed questions). A model that does the first only is partial: the agent plays, without the
 * closed questions that read a message before the turn.
 */
export async function testModel(model: TestedModel, now = Date.now): Promise<ModelTest> {
    const started = now();
    let answer: string;
    try {
        const turns = [{ role: 'user', content: QUESTION }];
        answer = model.sendStructured
            ? await model.sendStructured(turns, SYSTEM, SCHEMA)
            : await model.sendRequest(turns, `${SYSTEM}\n\nAnswer with one JSON object and nothing else, matching this JSON schema:\n${JSON.stringify(SCHEMA)}`);
    } catch (err) {
        return { result: 'failed', reason: 'unreachable', detail: errorText(err), took: null };
    }
    const took = now() - started;
    if (FAILURE_ANSWER.test(answer.trim())) return { result: 'failed', reason: 'unreachable', detail: answer.trim(), took: null };
    if (!isAnswer(answer)) return { result: 'failed', reason: 'format', detail: answer.slice(0, 200), took };
    if (!model.firstToken) return { result: 'partial', reason: 'no_logprobs', detail: null, took };
    try {
        const tokens = await model.firstToken(SYSTEM, CLOSED_QUESTION);
        if (tokens.length === 0) return { result: 'partial', reason: 'no_logprobs', detail: null, took };
    } catch (err) {
        return { result: 'partial', reason: 'no_logprobs', detail: errorText(err), took };
    }
    return { result: 'complete', reason: null, detail: null, took };
}

/** The models a server lists at its OpenAI route: what a player picks from. */
export async function listServerModels(url: string, get: typeof fetch = fetch): Promise<string[]> {
    const response = await get(`${url.replace(/\/$/, '')}/models`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`The server answered ${response.status}.`);
    const body = await response.json() as { data?: { id?: unknown }[] };
    return (body.data ?? []).map(entry => entry.id).filter((id): id is string => typeof id === 'string');
}

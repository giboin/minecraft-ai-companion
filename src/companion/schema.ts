// What the LLM answers on every turn. This single definition is the JSON schema sent to
// the inference server, the runtime validator and the source of the static type.
import { type Static, type TSchema, Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

const strict = { additionalProperties: false } as const;

// Every field is required and nullable rather than optional: OpenAI's strict mode refuses optional fields.
const Count = Type.Union([Type.Integer(), Type.Null()]);

const Direction = Type.Union([
    Type.Literal('north'),
    Type.Literal('south'),
    Type.Literal('east'),
    Type.Literal('west'),
    Type.Null(),
]);

const TaskRequest = Type.Union([
    Type.Object({ type: Type.Literal('obtain'), item: Type.String(), count: Count }, strict),
    Type.Object({ type: Type.Literal('give'), item: Type.String(), count: Count }, strict),
    Type.Object({ type: Type.Literal('store'), item: Type.String(), count: Count }, strict),
    Type.Object({ type: Type.Literal('come') }, strict),
    Type.Object({ type: Type.Literal('goto'), place: Type.String() }, strict),
    Type.Object({ type: Type.Literal('mark'), place: Type.String() }, strict),
    Type.Object({ type: Type.Literal('explore') }, strict),
    Type.Object(
        {
            type: Type.Literal('build'),
            shape: Type.Union([
                Type.Literal('single'),
                Type.Literal('wall'),
                Type.Literal('floor'),
                Type.Literal('pillar'),
                Type.Literal('hole'),
                Type.Literal('box'),
                Type.Literal('hollow_box'),
                Type.Literal('portal'),
                Type.Literal('fill_space'),
                Type.Literal('light_space'),
                Type.Literal('boxes'),
            ]),
            block: Type.Union([Type.String(), Type.Null()]),
            width: Count,
            length: Count,
            height: Count,
            at: Type.Union([Type.String(), Type.Null()]),
            direction: Direction,
            boxes: Type.Array(
                Type.Object(
                    {
                        block: Type.String(),
                        from: Type.Array(Type.Integer(), { minItems: 3, maxItems: 3 }),
                        to: Type.Array(Type.Integer(), { minItems: 3, maxItems: 3 }),
                    },
                    strict,
                ),
            ),
        },
        strict,
    ),
    Type.Object(
        {
            type: Type.Literal('dig'),
            width: Type.Integer(),
            length: Type.Integer(),
            height: Type.Integer(),
            depth: Count,
            at: Type.Union([Type.String(), Type.Null()]),
            direction: Direction,
        },
        strict,
    ),
]);

// Decisions come before the reply so the model commits to what it does before describing it.
export const TurnSchema = Type.Object(
    {
        queue: Type.Union([Type.Literal('keep'), Type.Literal('replace'), Type.Literal('append')]),
        tasks: Type.Array(TaskRequest),
        stance: Type.Union([
            Type.Literal('keep'),
            Type.Literal('free'),
            Type.Literal('follow'),
            Type.Literal('guard'),
            Type.Literal('stay'),
        ]),
        remember: Type.Array(Type.String()),
        reply: Type.String(),
    },
    strict,
);

export const FactsSchema = Type.Object({ facts: Type.Array(Type.String()) }, strict);

export type Turn = Static<typeof TurnSchema>;
export type TaskRequest = Static<typeof TaskRequest>;

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** Parse a model answer against a schema. Tolerates text around the JSON object, for unconstrained models. */
export function parseAs<S extends TSchema>(schema: S, raw: string): Parsed<Static<S>> {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end <= start) return { ok: false, error: 'the answer is not a JSON object' };
    let value: unknown;
    try {
        value = JSON.parse(raw.slice(start, end + 1));
    } catch (err) {
        return { ok: false, error: `invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (!Value.Check(schema, value)) {
        const first = Value.Errors(schema, value).First();
        return { ok: false, error: first ? `${first.path || '/'}: ${first.message}` : 'does not match the schema' };
    }
    return { ok: true, value };
}

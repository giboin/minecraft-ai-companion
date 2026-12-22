// What the LLM answers on every turn. This single definition is the JSON schema sent to
// the inference server, the runtime validator and the source of the static type.
import { type Static, type TObject, type TSchema, Type } from '@sinclair/typebox';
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

/** Where a pattern goes: null or "free" for the nearest clear spot, "exact" for right on the spot named. */
const Site = Type.Union([Type.Literal('free'), Type.Literal('exact'), Type.Null()]);
/** What is done to the ground first: nothing, remove what is in the way, or that and fill the holes. */
const Terrain = Type.Union([Type.Literal('none'), Type.Literal('clear'), Type.Literal('level'), Type.Null()]);

/** One schema per kind of task. A pattern step is checked against the same ones. */
export const TASK_REQUESTS = [
    Type.Object(
        {
            type: Type.Literal('obtain'),
            item: Type.String(),
            count: Count,
            // Left out by the model: that many whole trees felled and sown back, asked for through the "fell_and_replant" pattern.
            trees: Type.Optional(Type.Integer({ minimum: 1, maximum: 64 })),
        },
        strict,
    ),
    Type.Object({ type: Type.Literal('give'), item: Type.String(), count: Count }, strict),
    Type.Object({ type: Type.Literal('store'), item: Type.String(), count: Count, into: Type.Union([Type.String(), Type.Null()]) }, strict),
    Type.Object({ type: Type.Literal('come') }, strict),
    Type.Object({ type: Type.Literal('goto'), place: Type.String() }, strict),
    // "kind": what the spot is, when the player says it is something the bot can use there (an xp farm: mobs come to be killed for their experience).
    // "use": how an xp farm is worked from that spot, as the player says it: gestures done in order each time mobs come.
    Type.Object(
        {
            type: Type.Literal('mark'),
            place: Type.String(),
            at: Type.Union([Type.String(), Type.Null()]),
            kind: Type.Union([Type.Literal('xp_farm'), Type.Null()]),
            use: Type.Optional(
                Type.Array(
                    Type.Union([
                        Type.Object({ do: Type.Literal('press') }, strict),
                        Type.Object({ do: Type.Literal('wait'), seconds: Type.Integer({ minimum: 1, maximum: 120 }) }, strict),
                        Type.Object({ do: Type.Literal('strike'), with: Type.Union([Type.Literal('hand'), Type.Literal('blade')]) }, strict),
                    ]),
                    { maxItems: 8 },
                ),
            ),
        },
        strict,
    ),
    // A machine the player built (a farm) kept running: "place" null for the one the player stands in, "hit", coordinates or a place.
    Type.Object({ type: Type.Literal('tend'), place: Type.Union([Type.String(), Type.Null()]) }, strict),
    // Something the bot built, looked over against its plan and put right: "place" null for the one the player stands by, "hit", coordinates or a place.
    Type.Object({ type: Type.Literal('check'), place: Type.Union([Type.String(), Type.Null()]) }, strict),
    // A task in progress or put aside, by the number [STATE] gives it: taken back with what it already did.
    Type.Object({ type: Type.Literal('resume'), task: Type.Integer({ minimum: 1 }) }, strict),
    Type.Object({ type: Type.Literal('locate'), what: Type.String(), go: Type.Boolean(), y: Count }, strict),
    Type.Object({ type: Type.Literal('take'), item: Type.Union([Type.String(), Type.Null()]), count: Count, place: Type.Union([Type.String(), Type.Null()]) }, strict),
    Type.Object({ type: Type.Literal('reserve'), item: Type.Union([Type.String(), Type.Null()]), place: Type.Union([Type.String(), Type.Null()]), allowed: Type.Boolean() }, strict),
    Type.Object({ type: Type.Literal('explore') }, strict),
    Type.Object({ type: Type.Literal('sleep'), when: Type.Union([Type.Literal('now'), Type.Literal('with_players'), Type.Literal('never')]) }, strict),
    Type.Object({ type: Type.Literal('search'), item: Type.String(), count: Count }, strict),
    Type.Object({ type: Type.Literal('breed'), animal: Type.String(), count: Count }, strict),
    // "as_is": the player said to go as the bot is, without getting ready first (threats.ts, provisions; the boss's blade).
    // "risky": the player, told of a risk the fight runs (a column to climb over a fall that kills), said to take it.
    Type.Object({ type: Type.Literal('kill'), mob: Type.String(), count: Count, as_is: Type.Boolean(), risky: Type.Boolean() }, strict),
    Type.Object({ type: Type.Literal('herd'), animal: Type.String(), count: Count, to: Type.String() }, strict),
    // "chest": a chest put on its back as well, for one that carries (a donkey, a mule, a llama).
    Type.Object({ type: Type.Literal('tame'), animal: Type.String(), count: Count, chest: Type.Boolean() }, strict),
    // A pet of the bot's own told to sit, or to stand up and follow: "animal" null for all of them.
    Type.Object({ type: Type.Literal('pet'), animal: Type.Union([Type.String(), Type.Null()]), sit: Type.Boolean() }, strict),
    // "enchantments": those the player wants, the most wanted first ([] for none in particular). "level": the level of the offer
    // aimed at, gathered first. "spend": the most levels one enchanting may cost, 1 to 3. Null for the usual.
    Type.Object(
        {
            type: Type.Literal('enchant'),
            item: Type.String(),
            count: Count,
            enchantments: Type.Array(Type.String()),
            level: Type.Union([Type.Integer({ minimum: 1, maximum: 30 }), Type.Null()]),
            spend: Type.Union([Type.Integer({ minimum: 1, maximum: 3 }), Type.Null()]),
        },
        strict,
    ),
    // "with": what goes beside the item on an anvil: an enchanted book, its material to repair it, another of the same item; null
    // for its material; "grindstone" to take its enchantments off there. "enchantments": which book, by what it bears ([] for any).
    Type.Object({ type: Type.Literal('combine'), item: Type.String(), with: Type.Union([Type.String(), Type.Null()]), enchantments: Type.Array(Type.String()) }, strict),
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
                Type.Literal('frame'),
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
            // Left out by the model: a field without water is asked for through the "field" pattern.
            irrigate: Type.Optional(Type.Boolean()),
            boxes: Type.Array(
                Type.Object(
                    {
                        block: Type.String(),
                        from: Type.Array(Type.Integer(), { minItems: 3, maxItems: 3 }),
                        to: Type.Array(Type.Integer(), { minItems: 3, maxItems: 3 }),
                        // Left out by the model: which way a gate or stairs face is written in a pattern.
                        facing: Type.Optional(Type.Union([Type.Literal('forward'), Type.Literal('back'), Type.Literal('left'), Type.Literal('right')])),
                        // Left out by the model too: the state a block stands in comes from a pattern, most often one read from a schematic.
                        state: Type.Optional(Type.Record(Type.String(), Type.String())),
                        // A pattern's too: put only where the cell is open.
                        only: Type.Optional(Type.Literal('open')),
                    },
                    strict,
                ),
            ),
        },
        strict,
    ),
    // A pattern of the library, by name. This loose form is the static type; what is sent to the
    // model is one variant per pattern, with its own parameters and their ranges (turnSchemaFor).
    Type.Object(
        {
            type: Type.Literal('do'),
            pattern: Type.String(),
            // A number, a name for a parameter that is a choice, true or false for a flag.
            args: Type.Record(Type.String(), Type.Union([Type.Integer(), Type.String(), Type.Boolean(), Type.Null()])),
            at: Type.Union([Type.String(), Type.Null()]),
            direction: Direction,
            site: Site,
            terrain: Terrain,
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
] as const;

const TaskRequest = Type.Union([...TASK_REQUESTS]);

/**
 * The language the bot speaks from now on, when the player writes in another one: a bare code ("fr") or the game's
 * ("fr_ca"). Null leaves it as it is. Before the reply, so that the reply is written in the language just chosen.
 */
const LANGUAGE = Type.Union([Type.Null(), Type.String({ pattern: '^[a-z]{2,3}(_[a-z]{2,4})?$' })]);

// Decisions come before the reply so the model commits to what it does before describing it.
const turnOf = <T extends TSchema>(task: T, most?: number) =>
    Type.Object(
        {
            queue: Type.Union([Type.Literal('keep'), Type.Literal('replace'), Type.Literal('append')]),
            tasks: Type.Array(task, most === undefined ? {} : { maxItems: most }),
            stance: Type.Union([
                Type.Literal('keep'),
                Type.Literal('free'),
                Type.Literal('follow'),
                Type.Literal('guard'),
                Type.Literal('stay'),
            ]),
            remember: Type.Array(Type.String()),
            language: LANGUAGE,
            reply: Type.String(),
        },
        strict,
    );

export const TurnSchema = turnOf(TaskRequest);

/**
 * The turn that tells the player what became of their tasks, when none of them was blocked:
 * nobody asked for anything new, so there is nothing to start. The one task it may hold is the
 * handing over of what was just obtained, when something was. Written into the schema, a small
 * model cannot send again the task it has just seen done; told in the prompt only, it did.
 */
export function reportSchema(obtained: boolean): typeof TurnSchema {
    const give = TASK_REQUESTS.find(variant => variant.properties.type.const === 'give')!;
    return turnOf(give, obtained ? 2 : 0) as unknown as typeof TurnSchema;
}

/** What a turn may not do, whatever the model would write: see `narrowTurn`. */
export interface TurnLimits {
    /** What may be done with the queue; left out, anything. */
    readonly queue?: readonly Turn['queue'][];
    /** No task at all. */
    readonly noTasks?: boolean;
    /** The stance stays as it is. */
    readonly keepStance?: boolean;
    /** No risk was told to the player, so none can have been agreed to: a kill's "risky" is false. */
    readonly noRisk?: boolean;
    /** The player set the language: the bot keeps to it, and "language" is null. */
    readonly languageSet?: boolean;
}

/**
 * The tasks with a kill's "risky" held to false. Offered the choice before any risk was told, the model took it on every
 * first try at the dragon, and the turn was refused and written again.
 */
function withoutRisk(items: TSchema): TSchema {
    const variants = (items as { anyOf?: TSchema[] }).anyOf ?? [items];
    return Type.Union(
        variants.map(variant => {
            const properties = (variant as TObject).properties;
            if ((properties?.type as { const?: string } | undefined)?.const !== 'kill') return variant;
            return Type.Object({ ...properties, risky: Type.Literal(false) }, strict);
        }),
    );
}

/**
 * A turn schema held to limits, its tasks and its other fields as they were. As for the report
 * of tasks done: what a turn may not do is taken out of what the model can write, not asked of it.
 */
export function narrowTurn(base: typeof TurnSchema, limits: TurnLimits): typeof TurnSchema {
    const { queue, tasks, stance, remember, language, reply } = base.properties;
    return Type.Object(
        {
            queue: limits.queue ? Type.Union(limits.queue.map(mode => Type.Literal(mode))) : queue,
            tasks: limits.noTasks ? Type.Array(tasks.items, { maxItems: 0 }) : limits.noRisk ? Type.Array(withoutRisk(tasks.items)) : tasks,
            stance: limits.keepStance ? Type.Literal('keep') : stance,
            remember,
            language: limits.languageSet ? Type.Null() : language,
            reply,
        },
        strict,
    ) as unknown as typeof TurnSchema;
}

/** What a turn needs to know of a pattern: its name, and the range of each parameter. */
export interface PatternSignature {
    readonly name: string;
    readonly params?: Readonly<Record<string, { readonly min: number; readonly max: number } | { readonly choices: readonly string[] } | { readonly default?: boolean }>>;
}

/**
 * The turn schema for a given set of patterns: "do" becomes one variant per pattern, so the
 * name is one of those that exist and each argument is a parameter of that pattern, within
 * its range. A wrong call is then refused while the model writes it, or by the parser right after.
 */
export function turnSchemaFor(patterns: Iterable<PatternSignature>): typeof TurnSchema {
    const calls = [...patterns].map(pattern =>
        Type.Object(
            {
                type: Type.Literal('do'),
                pattern: Type.Literal(pattern.name),
                args: Type.Object(
                    Object.fromEntries(
                        Object.entries(pattern.params ?? {}).map(([name, param]) => [
                            name,
                            'choices' in param
                                ? Type.Union([...param.choices.map(choice => Type.Literal(choice)), Type.Null()])
                                : 'min' in param
                                  ? Type.Union([Type.Integer({ minimum: param.min, maximum: param.max }), Type.Null()])
                                  : Type.Union([Type.Boolean(), Type.Null()]),
                        ]),
                    ),
                    strict,
                ),
                at: Type.Union([Type.String(), Type.Null()]),
                direction: Direction,
                site: Site,
                terrain: Terrain,
            },
            strict,
        ),
    );
    const others = TASK_REQUESTS.filter(variant => variant.properties.type.const !== 'do');
    return turnOf(Type.Union([...others, ...calls])) as unknown as typeof TurnSchema;
}

export const FactsSchema = Type.Object({ facts: Type.Array(Type.String()) }, strict);

/**
 * A turn. The model always writes "language" (the schema holds it to), but a turn written by code (a debug command, a
 * test) says nothing of the language, and nothing changes then.
 */
export type Turn = Omit<Static<typeof TurnSchema>, 'language'> & { readonly language?: string | null };
export type TaskRequest = Static<typeof TaskRequest>;

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

const literal = (variant: TObject, key: string): unknown => (variant.properties[key] as { const?: unknown } | undefined)?.const;

/**
 * What is wrong with a value that must fit one of several object schemas told apart by "type"
 * (and by "pattern" for the calls of a pattern). A union only says "no variant fits"; this
 * finds the variant that was meant and says what is wrong with it. Null when nothing is.
 */
export function explainVariant(variants: readonly TObject[], value: unknown, path: string): { path: string; message: string } | null {
    const fields = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
    let candidates = [...variants];
    for (const key of ['type', 'pattern']) {
        if (candidates.every(variant => literal(variant, key) === undefined)) continue;
        const matching = candidates.filter(variant => literal(variant, key) === fields[key] || literal(variant, key) === undefined);
        if (matching.length === 0) {
            const allowed = [...new Set(candidates.map(variant => literal(variant, key)))].join(', ');
            return { path: `${path}/${key}`, message: `${JSON.stringify(fields[key])} is not allowed here; it is one of: ${allowed}` };
        }
        candidates = matching;
    }
    const meant = candidates[0];
    if (!meant || Value.Check(meant, value)) return null;
    const first = Value.Errors(meant, value).First();
    if (!first) return null;
    // The fields the model writes: an optional one (water in a field, trees sown back) is for patterns, and naming it here would teach it to the model.
    const expected = Object.keys(meant.properties).filter(key => (meant.required ?? []).includes(key)).join(', ');
    return { path: `${path}${first.path}`, message: `${first.message} (a "${String(fields.type)}" has exactly these fields: ${expected})` };
}

/** The first thing wrong with a parsed answer, as precisely as it can be said. */
function firstProblem(schema: TSchema, value: unknown): string {
    const items = (schema as { properties?: { tasks?: { items?: { anyOf?: TObject[] } } } }).properties?.tasks?.items;
    const tasks = (value as { tasks?: unknown } | null)?.tasks;
    if (items?.anyOf && Array.isArray(tasks)) {
        for (const [index, task] of tasks.entries()) {
            if (Value.Check(items as TSchema, task)) continue;
            const problem = explainVariant(items.anyOf, task, `/tasks/${index}`);
            if (problem) return `${problem.path}: ${problem.message}`;
        }
    }
    const first = Value.Errors(schema, value).First();
    return first ? `${first.path || '/'}: ${first.message}` : 'does not match the schema';
}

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
    value = withNulls(schema, value);
    if (!Value.Check(schema, value)) return { ok: false, error: firstProblem(schema, value) };
    return { ok: true, value };
}

/**
 * The object with each of its fields that may be null and was left out set to null: a field added to the turn ("language")
 * is written by a model held to the schema, and a turn without it (a model that is not, an older conversation) still means
 * what it says.
 */
function withNulls(schema: TSchema, value: unknown): unknown {
    const properties = (schema as { properties?: Record<string, TSchema> }).properties;
    if (!properties || typeof value !== 'object' || value === null || Array.isArray(value)) return value;
    const missing = Object.entries(properties).filter(([key, property]) => !(key in value) && Value.Check(property, null));
    return missing.length === 0 ? value : { ...value, ...Object.fromEntries(missing.map(([key]) => [key, null])) };
}

// A pattern: something the bot is taught once and can be asked for by name. It is plain data,
// written as JSON. This file is its syntax: the JSON schema, the runtime validator and the
// static type all come from the single definition below. What a pattern means is in expand.ts,
// what makes one coherent beyond its shape is in check.ts.
import { type Static, Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

const strict = { additionalProperties: false } as const;

/** Lowercase identifier: pattern, parameter and mark names. */
const Name = Type.String({ pattern: '^[a-z][a-z0-9_]*$', maxLength: 40 });

/** A whole number, or a formula over the parameters, written after an "=": "=size - 1". See expr.ts. */
const Expr = Type.Union([Type.Integer(), Type.String({ pattern: '^=.+', maxLength: 60 })]);

/** [right, up, forward] inside the structure. */
const Coords = Type.Tuple([Expr, Expr, Expr]);

/**
 * A parameter without a "default" has no usual value: whoever calls the pattern has to give it.
 * The player is asked for it when they did not say, before anything is started.
 */
const NumberParam = Type.Object(
    {
        default: Type.Optional(Type.Integer()),
        min: Type.Integer(),
        max: Type.Integer(),
        doc: Type.Optional(Type.String()),
    },
    strict,
);

/** A name picked from a list: which crop, which wood. Written "=crop" where a block or an item goes. */
const ChoiceParam = Type.Object(
    {
        default: Type.Optional(Type.String()),
        choices: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 24 }),
        doc: Type.Optional(Type.String()),
    },
    strict,
);

/** Yes or no: whether to water a field. Written "=irrigate" where a task takes true or false. */
const FlagParam = Type.Object(
    {
        default: Type.Optional(Type.Boolean()),
        doc: Type.Optional(Type.String()),
    },
    strict,
);

const Param = Type.Union([NumberParam, ChoiceParam, FlagParam]);

const Char = Type.String({ minLength: 1, maxLength: 1 });

/**
 * Which way a block put down faces (a gate, stairs, a door, a furnace), in the frame of the build:
 * "forward" is away from the builder. Only for blocks the game orients.
 */
const Heading = Type.Union([Type.Literal('forward'), Type.Literal('back'), Type.Literal('left'), Type.Literal('right')]);

const Structure = Type.Object(
    {
        /** Height of the lowest layer above the bot's feet: 0 stands on the ground, -1 replaces it. */
        base: Type.Optional(Expr),
        /** One character -> a block id, "air" (dug out) or "keep" (left as it is). A space always keeps. */
        legend: Type.Optional(Type.Record(Char, Type.String())),
        /** Bottom layer first. In a layer, the first row is the far side; in a row, the first character is the left. */
        layers: Type.Optional(Type.Array(Type.Array(Type.String()))),
        /**
         * Filled boxes, both corners included, applied after the layers; a later one overrides what is under it.
         * `state`: what the game says of the block beyond its name (`half: top`, `axis: x`, `type: double`), the
         * directions written as if forward were north; only what putting it down sets is kept.
         */
        boxes: Type.Optional(
            Type.Array(
                Type.Object(
                    { block: Type.String(), from: Coords, to: Coords, facing: Type.Optional(Heading), state: Type.Optional(Type.Record(Type.String({ pattern: '^[a-z_]+$' }), Type.String({ pattern: '^[a-z0-9_]+$' }))), only: Type.Optional(Type.Literal('open', { description: 'the block goes only where the cell is open (air, water, what is walked through): rock in place is left as it stands. The walls of something dug, where a cave opens into it' })) },
                    strict,
                ),
            ),
        ),
        /** Named spots: a legend character that appears exactly once in this structure, or coordinates. */
        marks: Type.Optional(Type.Record(Name, Type.Union([Char, Coords]))),
    },
    strict,
);

/** What must be true once a script has run. */
const Ensures = Type.Union([
    Type.Object({ has: Type.String(), count: Type.Optional(Expr) }, strict),
    Type.Object({ block: Type.String({ pattern: '^@[a-z][a-z0-9_]*$' }), is: Type.Array(Type.String(), { minItems: 1 }) }, strict),
    // At least `count` creatures of a kind within `within` blocks of a mark: "two chickens in the pen".
    Type.Object({ creatures: Type.String(), near: Type.String({ pattern: '^@[a-z][a-z0-9_]*$' }), within: Type.Optional(Expr), count: Type.Optional(Expr) }, strict),
]);

/**
 * A step is a task, written exactly as the model writes one in a turn ("obtain", "build",
 * "dig", "goto", "do"...; see ../schema.ts), fields left out being null. Two kinds of steps
 * exist only here: building a structure of the pattern, and a script.
 */
export const StructureStep = Type.Object({ type: Type.Literal('structure'), name: Name }, strict);
export const ScriptStep = Type.Object(
    { type: Type.Literal('script'), ensures: Ensures, do: Type.Array(Type.String(), { minItems: 1, maxItems: 24 }) },
    strict,
);
/**
 * `optional`: a task or a `do` that is done when it can be, and left out, with the reason said, when it cannot
 * (a potion before blaze powder can be had): the rest of the pattern goes ahead without it. A mistake in how the
 * step is written is still refused.
 *
 * `if_carried`: an item of the game, by its exact name; the step is kept only when the bot carries one (worn included) as the
 * pattern is asked for, and silently left out otherwise: rockets are fuel for wings, taken along by one who has wings.
 */
const Step = Type.Object({ type: Type.String(), optional: Type.Optional(Type.Boolean()), if_carried: Type.Optional(Type.String({ minLength: 1 })) }, { additionalProperties: true });

export const PatternSchema = Type.Object(
    {
        format: Type.Literal(1),
        name: Name,
        /** One line, shown to the model in its catalogue. */
        doc: Type.String({ minLength: 1, maxLength: 200 }),
        /** Something a player would say to ask for it; shown to the model as an example. */
        example: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
        /** The parameters that example states ("5 by 7"), as a call would write them: the model is shown them filled in, the rest left to their usual value. */
        exampleArgs: Type.Optional(Type.Record(Name, Type.Union([Type.Number(), Type.String(), Type.Boolean()]))),
        params: Type.Optional(Type.Record(Name, Param)),
        /** What it builds, by name. All the structures of a pattern are laid out in the same frame, so they line up. */
        structures: Type.Optional(Type.Record(Name, Structure)),
        /**
         * The cell of the structures' coordinates that goes on the spot the pattern is asked at, for what is built round
         * something already there (a spawner): without it, the structures are centred across and laid one block ahead.
         */
        anchor: Type.Optional(Type.Tuple([Type.Integer(), Type.Integer(), Type.Integer()], { description: 'right, up, forward: the cell put on the spot the pattern is asked at; without it the build is centred one block ahead' })),
        steps: Type.Array(Step, { minItems: 1, maxItems: 32 }),
    },
    strict,
);

/** A step carries the fields of its kind, which the checker reads; the schema here only asks for a "type". */
export type Step = { type: string; optional?: boolean; if_carried?: string } & Record<string, unknown>;

/** A script step whose fields have the right shape (the checker says what is wrong otherwise). */
export const isScript = (step: Step): step is Step & ScriptStep => step.type === 'script' && Value.Check(ScriptStep, step);
export type Pattern = Omit<Static<typeof PatternSchema>, 'steps'> & { steps: Step[] };
export type Structure = Static<typeof Structure>;
export type ScriptStep = Static<typeof ScriptStep>;
export type Ensures = Static<typeof Ensures>;
export type Expr = Static<typeof Expr>;
export type Heading = Static<typeof Heading>;
export type Param = Static<typeof Param>;
export type ChoiceParam = Static<typeof ChoiceParam>;
export type FlagParam = Static<typeof FlagParam>;
export type NumberParam = Static<typeof NumberParam>;
export const isChoice = (param: Param): param is ChoiceParam => 'choices' in param;
/** A flag is what has neither a range nor a list: with no default, there is nothing else to tell it by. */
export const isFlag = (param: Param): param is FlagParam => !('choices' in param) && !('min' in param);
/** What a parameter takes, in words: for the catalogue of the model, and for what it is told to ask. */
export const rangeOf = (param: Param): string => (isChoice(param) ? `one of ${param.choices.join('|')}` : isFlag(param) ? 'true|false' : `${param.min}-${param.max}`);

/** What a call gives a parameter: a number, a name for a choice, true or false for a flag, or null for the default. */
export type Arg = number | string | boolean | null;

/** Something wrong with a pattern: where in the JSON, and what. */
export type { Diagnostic } from '../problems.ts';

/** Legend values that are not blocks. */
export const AIR = 'air';
export const KEEP = 'keep';

/** Place name under which a mark of a pattern is remembered once built. */
export const markPlace = (pattern: string, mark: string): string => `${pattern}.${mark}`;

// What is wrong with a task or a pattern, as data. A union discriminated by `code`, as the issues of a schema
// validator are: a client words each code its own way, from the fields, and the `message` is the English sentence
// the model and the command line read. A code a client does not know still has its message.

/** What a name was expected to be. */
export type NameKind = 'block' | 'item' | 'game_name' | 'brick' | 'pattern' | 'structure' | 'mark' | 'parameter' | 'step_type' | 'legend_key' | 'bot';

type Value = number | string | boolean | null;

interface Told {
    readonly message: string;
    /** The values of the parameters the problem shows with, when they are not the usual ones. */
    readonly with?: Readonly<Record<string, Value>>;
}

export type Problem = Told &
    (
        | { readonly code: 'unknown_name'; readonly name: string; readonly expected: NameKind; readonly actual?: NameKind; readonly known: readonly string[] }
        | { readonly code: 'invalid_choice'; readonly value: string; readonly choices: readonly string[]; readonly parameter?: string }
        | { readonly code: 'out_of_range'; readonly value: number; readonly min: number; readonly max: number; readonly parameter?: string }
        | { readonly code: 'wrong_type'; readonly expected: 'flag' | 'number' | 'choice'; readonly parameter?: string }
        | { readonly code: 'missing_value'; readonly parameter: string }
        | { readonly code: 'calls_itself'; readonly chain: readonly string[] }
        | { readonly code: 'too_big'; readonly structure: string; readonly limit: 'cells' | 'reach'; readonly max: number }
        | { readonly code: 'not_built'; readonly structure: string }
        | { readonly code: 'name_taken'; readonly name: string; readonly bot: string | null }
        | { readonly code: 'in_pattern'; readonly pattern: string; readonly problem: Diagnostic }
        // The engine refuses the task: its reasons are worked out from the knowledge tables, for the model to read.
        | { readonly code: 'refused' }
        // Not written as the schema says, or one of the rarer faults: only the message tells it.
        | { readonly code: 'invalid' }
    );

/** A problem at a place of a pattern, a JSON pointer. */
export type Diagnostic = Problem & { readonly path: string };

/** A task has a `type`, a problem never: a task with a `code` (a door's) stays a task. */
export const isProblem = (value: object): value is Problem => 'code' in value && !('type' in value);

export const invalid = (path: string, message: string): Diagnostic => ({ path, code: 'invalid', message });

export const atPath = (path: string, problem: Problem): Diagnostic => ({ ...problem, path });

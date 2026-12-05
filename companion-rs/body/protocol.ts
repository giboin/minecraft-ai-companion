// The messages between the Rust bot and its body, one JSON object per line on a local socket.
// `crates/bridge/src/protocol.rs` describes the same messages: a change here is a change there.
//
// The Rust side leads: it starts this process, tells it who it is (`init`), then calls the ports.
// The body answers each call once (`result`) and tells what happens to it unasked (`event`).
import type { Trace } from '../../src/companion/bricks/index.ts';
import type { AccessRule, ContainerSeen, Position, Stump } from '../../src/companion/types.ts';
import type { GameDataDump } from './game_data_dump.ts';

/** The ports a call may address: the two of `adapter.ts`, and the little the bot itself is asked. */
export type Port = 'world' | 'skills' | 'bot';

export type ToBody =
    /** Sent once, in answer to `hello`: the body then logs in. */
    | {
          readonly t: 'init';
          readonly name: string;
          /** The `modes` of the profile: Mindcraft's reflexes, on or off. */
          readonly modes: Readonly<Record<string, boolean>> | null;
          /** The settings as the Rust side wants them (what the command line overrode). */
          readonly settings: Readonly<Record<string, unknown>>;
          /** The blocks the bot put down in earlier lives, "x,y,z". */
          readonly ownBlocks: readonly string[];
          readonly access: Access;
      }
    /** The rules on chests changed. */
    | { readonly t: 'access'; readonly access: Access }
    | { readonly t: 'call'; readonly id: number; readonly port: Port; readonly method: string; readonly args: readonly unknown[] };

/** What `chests.ts` needs to say whether an item may be taken out of a container. */
export interface Access {
    readonly rules: readonly AccessRule[];
    readonly chestsOpen: boolean;
}

export type FromBody =
    /** First message: the settings of `settings.js`, which only Node can read. */
    | { readonly t: 'hello'; readonly token: string; readonly settings: Readonly<Record<string, unknown>> }
    /** The bot is in the game: its version, and the game data of that version. */
    | { readonly t: 'spawned'; readonly version: string; readonly gameData: GameDataDump }
    | { readonly t: 'result'; readonly id: number; readonly ok: true; readonly value: unknown }
    | { readonly t: 'result'; readonly id: number; readonly ok: false; readonly error: string }
    | { readonly t: 'event'; readonly event: BodyEvent };

export type BodyEvent =
    | { readonly type: 'chat'; readonly username: string; readonly message: string; readonly whisper: boolean }
    /** The bot died: where, and the message of the game. */
    | { readonly type: 'death'; readonly at: Position; readonly dimension: string; readonly message: string }
    /** A reflex of Mindcraft has something to say in chat ("Picking up item!"). */
    | { readonly type: 'narrate'; readonly message: string }
    /** Something the conversation should remember (a gesture that timed out). */
    | { readonly type: 'history'; readonly name: string; readonly content: string }
    /** What the hands and the bricks did, for the monitor. */
    | { readonly type: 'trace'; readonly trace: Trace }
    | { readonly type: 'container_seen'; readonly seen: ContainerSeen }
    | { readonly type: 'container_gone'; readonly at: Position; readonly dimension: string }
    /** The blocks the bot owns changed: the whole list, to be saved. */
    | { readonly type: 'own_blocks'; readonly keys: readonly string[] }
    /** A tree was begun by the `mine` call `call`. */
    | { readonly type: 'felled'; readonly call: number; readonly stump: Stump }
    /** An error of the connection to the game that the bot survives. */
    | { readonly type: 'bot_error'; readonly message: string }
    /** The body is about to exit: `code` as the Node bot's `cleanKill`. */
    | { readonly type: 'ending'; readonly kind: 'disconnected' | 'killed' | 'restart'; readonly message: string; readonly code: number };

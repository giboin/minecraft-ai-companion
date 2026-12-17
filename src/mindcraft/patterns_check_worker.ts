// The check of the patterns of some folders, on a thread of its own: each step of a pattern is planned, which takes
// seconds, and on the MindServer's own thread it would hold every event of every client that long.
import { parentPort, workerData } from 'node:worker_threads';
import { createGameData } from '../companion/game_data.ts';
import { loadLibrary } from '../companion/patterns/library.ts';

const { folders, version } = workerData as { folders: string[]; version: string };
parentPort!.postMessage(loadLibrary(folders, createGameData(version)).rejected);

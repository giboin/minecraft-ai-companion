import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'fs';
import settings from './settings.js';

// What the model classes answer when the call failed, in place of an answer.
const FAILED_ANSWER = 'My brain disconnected, try again.';

/**
 * Whether an answer to the summary prompt is a summary. A small model shown turns written as JSON
 * answered with one more turn, and an answer of a failed call is a sentence about the failure: saved,
 * either became the memory the next prompts start from, and the bot kept doing what it read there.
 */
export function isSummary(answer) {
    const text = (answer ?? '').trim();
    return text.length > 0 && !text.startsWith('{') && !text.startsWith('[') && text !== FAILED_ANSWER;
}


export class History {
    constructor(agent) {
        this.agent = agent;
        this.name = agent.name;
        this.memory_fp = `./bots/${this.name}/memory.json`;
        this.full_history_fp = undefined;

        mkdirSync(`./bots/${this.name}/histories`, { recursive: true });

        this.turns = [];

        // Natural language memory as a summary of recent messages + previous memory
        this.memory = '';

        // Maximum number of messages to keep in context before saving chunk to memory
        this.max_messages = settings.max_messages;

        // Number of messages to remove from current history and save into memory
        this.summary_chunk_size = 5;
        // chunking reduces expensive calls to promptMemSaving and appendFullHistory
        // and improves the quality of the memory summary

        // The summary runs in the background, one at a time: a player waits for no summary before
        // being answered, and two summaries never start from the same old notes and overwrite each
        // other. Bumped by clear(), so that a summary of turns that are gone is dropped.
        this.summarizing = null;
        this.generation = 0;
    }

    getHistory() { // expects an Examples object
        return JSON.parse(JSON.stringify(this.turns));
    }

    async summarizeMemories(turns) {
        console.log("Storing memories...");
        const answer = await this.agent.prompter.promptMemSaving(turns);
        if (!isSummary(answer)) {
            console.log("The summary was not one, the memory stays as it was: ", answer);
            return;
        }
        this.memory = answer.trim();

        if (this.memory.length > 500) {
            this.memory = this.memory.slice(0, 500);
            this.memory += '...(Memory truncated to 500 chars. Compress it more next time)';
        }

        console.log("Memory updated to: ", this.memory);
    }

    async appendFullHistory(to_store) {
        if (this.full_history_fp === undefined) {
            const string_timestamp = new Date().toLocaleString().replace(/[/:]/g, '-').replace(/ /g, '').replace(/,/g, '_');
            this.full_history_fp = `./bots/${this.name}/histories/${string_timestamp}.json`;
            writeFileSync(this.full_history_fp, '[]', 'utf8');
        }
        try {
            const data = readFileSync(this.full_history_fp, 'utf8');
            let full_history = JSON.parse(data);
            full_history.push(...to_store);
            writeFileSync(this.full_history_fp, JSON.stringify(full_history, null, 4), 'utf8');
        } catch (err) {
            console.error(`Error reading ${this.name}'s full history file: ${err.message}`);
        }
    }

    async add(name, content) {
        let role = 'assistant';
        if (name === 'system') {
            role = 'system';
        }
        else if (name !== this.name) {
            role = 'user';
            content = `${name}: ${content}`;
        }
        this.turns.push({role, content});
        // Saved at once: a crash between two answers must not lose what happened in between.
        this.save();
        this.summarizeOverflow();
    }

    /**
     * Fold the oldest turns into the summary once the window is full. They stay in the window
     * until their summary is written, so the model never loses sight of them in between; turns
     * that arrive meanwhile are only appended, which keeps the indices of the chunk valid.
     */
    summarizeOverflow() {
        // Written so that a missing max_messages setting means "never", not "always" (an empty chunk in a loop).
        if (this.summarizing || !(this.turns.length >= this.max_messages) || this.turns.length === 0) return;
        let size = Math.min(this.summary_chunk_size, this.turns.length);
        while (size < this.turns.length && this.turns[size].role === 'assistant')
            size++; // the window must go on starting with a system or user message
        const chunk = this.turns.slice(0, size);
        const generation = this.generation;
        this.summarizing = (async () => {
            try {
                await this.summarizeMemories(chunk);
                if (generation !== this.generation) return;
                this.turns.splice(0, size);
                this.save();
                await this.appendFullHistory(chunk);
            } catch (error) {
                // The turns stay in the window: the next message tries again.
                console.error('Failed to summarize history:', error);
            } finally {
                this.summarizing = null;
            }
            if (generation === this.generation) this.summarizeOverflow();
        })();
    }

    save() {
        try {
            const data = {
                memory: this.memory,
                turns: this.turns,
            };
            writeFileSync(this.memory_fp, JSON.stringify(data, null, 2));
        } catch (error) {
            console.error('Failed to save history:', error);
            throw error;
        }
    }

    load() {
        try {
            if (!existsSync(this.memory_fp)) {
                console.log('No memory file found.');
                return null;
            }
            const data = JSON.parse(readFileSync(this.memory_fp, 'utf8'));
            this.memory = data.memory || '';
            this.turns = data.turns || [];
            console.log('Loaded memory:', this.memory);
            return data;
        } catch (error) {
            console.error('Failed to load history:', error);
            throw error;
        }
    }

    clear() {
        this.generation++;
        this.turns = [];
        this.memory = '';
    }
}
import { readFileSync, mkdirSync, writeFileSync } from 'fs';
import { stringifyTurns } from '../utils/text.js';
import settings from '../agent/settings.js';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { selectAPI, createModel } from './_model_map.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Loads the agent profile (defaults < base profile < individual profile), creates the chat
 * model, and runs the two prompts that are plain text: the history summary and its log.
 * The companion turn itself is prompted by src/companion/brain.ts.
 */
export class Prompter {
    constructor(agent, profile) {
        this.agent = agent;
        this.profile = profile;
        const defaults_dir = path.join(__dirname, '../../profiles/defaults');
        let default_profile = JSON.parse(readFileSync(path.join(defaults_dir, '_default.json'), 'utf8'));
        let base_fp = '';
        if (settings.base_profile.includes('survival')) {
            base_fp = path.join(defaults_dir, 'survival.json');
        } else if (settings.base_profile.includes('assistant')) {
            base_fp = path.join(defaults_dir, 'assistant.json');
        } else if (settings.base_profile.includes('creative')) {
            base_fp = path.join(defaults_dir, 'creative.json');
        } else if (settings.base_profile.includes('god_mode')) {
            base_fp = path.join(defaults_dir, 'god_mode.json');
        }
        let base_profile = JSON.parse(readFileSync(base_fp, 'utf8'));

        // first use defaults to fill in missing values in the base profile
        for (let key in default_profile) {
            if (base_profile[key] === undefined)
                base_profile[key] = default_profile[key];
        }
        // then use base profile to fill in missing values in the individual profile
        for (let key in base_profile) {
            if (this.profile[key] === undefined)
                this.profile[key] = base_profile[key];
        }
        // base overrides default, individual overrides base

        let name = this.profile.name;
        this.cooldown = this.profile.cooldown ? this.profile.cooldown : 0;
        this.last_prompt_time = 0;

        let chat_model_profile = selectAPI(this.profile.model);
        this.chat_model = createModel(chat_model_profile);

        mkdirSync(`./bots/${name}`, { recursive: true });
        writeFileSync(`./bots/${name}/last_profile.json`, JSON.stringify(this.profile, null, 4));
    }

    /**
     * One screenshot and a question about it, in the vision model's hands only: nothing here is kept in the conversation.
     * The model is the `vision_model` entry of the profile, else the chat model if it can read images; it is made on first use.
     */
    async promptVision(question, imageBuffer) {
        this.vision_model ??= this.profile.vision_model ? createModel(selectAPI(this.profile.vision_model)) : this.chat_model;
        if (!this.vision_model.sendVisionRequest) throw new Error('The vision model cannot read images.');
        await this.checkCooldown();
        return await this.vision_model.sendVisionRequest([], question, imageBuffer);
    }

    getName() {
        return this.profile.name;
    }

    getInitModes() {
        return this.profile.modes;
    }

    async checkCooldown() {
        let elapsed = Date.now() - this.last_prompt_time;
        if (elapsed < this.cooldown && this.cooldown > 0) {
            await new Promise(r => setTimeout(r, this.cooldown - elapsed));
        }
        this.last_prompt_time = Date.now();
    }

    async promptMemSaving(to_summarize) {
        await this.checkCooldown();
        let prompt = this.profile.saving_memory
            .replaceAll('$NAME', this.agent.name)
            .replaceAll('$MEMORY', this.agent.history.memory)
            .replaceAll('$TO_SUMMARIZE', stringifyTurns(to_summarize));
        let resp = await this.chat_model.sendRequest([], prompt);
        await this.saveLog(prompt, to_summarize, resp, 'memSaving');
        if (resp?.includes('</think>')) {
            const [_, afterThink] = resp.split('</think>')
            resp = afterThink;
        }
        return resp;
    }

    /** Write a prompt and its answer to bots/<name>/logs when `log_all_prompts` is on. */
    async saveLog(prompt, messages, generation, tag) {
        if (!settings.log_all_prompts)
            return;
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const logEntry = `[${timestamp}] \nPrompt:\n${prompt}\n\nConversation:\n${JSON.stringify(messages, null, 2)}\n\nResponse:\n${generation}\n\n`;
        const logDir = path.join(__dirname, `../../bots/${this.agent.name}/logs`);
        await fs.mkdir(logDir, { recursive: true });
        await fs.appendFile(path.join(logDir, `${tag}_${timestamp}.txt`), String(logEntry), 'utf-8');
    }
}

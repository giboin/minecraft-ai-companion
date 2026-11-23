# Decision models ("System One" models) and the companion

Research notes from 2026-11-19, and what was measured and built from them on 2026-11-23 (last section).

## The question

Would a decision model such as Jev pick tasks better than our current brain, a small local
conversational LLM whose output is constrained by a JSON schema?

## What these models are

A decision model does not generate text. It reads a state (text) and one or more closed questions,
each with an explicit list of options, and returns the chosen option and a probability for each
option, in a single forward pass. The models share one HTTP protocol, called SystemOne.

- **Jev** (iajev.com, TypeSafe): hosted and paid, 2 to 8 choices, 8,000 characters of context.
  Not usable for us as is: the brain is local by design.
- **Open weights, runnable locally** (mostly Apache 2.0): Perplexity Decider 27B, Decision 3.0
  (0.6B to 27B), Jebadiah 4B, Kev (0.8B to 9B), Mapika Decider (2B, 4B and larger).
- **Small encoders** (140M to 420M parameters, BERT family): Laya, Julia-1, GLiNER-Decide. They are
  meant to be fine-tuned on one's own task.
- **Same idea in research**: SayCan scores a closed list of skills by LLM likelihood times a
  feasibility score. XENON, on Minecraft, removes actions that keep failing from the candidates
  the LLM may choose from.

## What the measurements say

Only one comparison was found: a blogger's synthetic benchmark (168 cases, 3 to 4 options, written
with AI help, no independent human annotation). Treat it as a snapshot.

| Model | Accuracy |
|---|---|
| Perplexity Decider 27B, Decision 3.0 27B | 99.4 % |
| Jev (hosted) | 97.6 % |
| Jebadiah 4B | 90.5 % |
| Kev 9B | 88.1 % |
| Mapika Decider 4B | 87.5 % |
| Stock Qwen 4B, read through its answer-token probabilities | 74.4 % |

- **Dedicated training matters.** At 4B, a decision model is 13 to 16 points above a stock LLM of
  the same size read through its token probabilities.
- **Nobody compared against schema-constrained JSON output**, which is what we do. The gain for us
  is unknown.
- **Calibration is fragile.** The best model answered 0.73 for an event with a 1-in-4 chance, and
  Mapika's own model card reports poor calibration on its sample.

## What it means for the companion

- **Our decision is not one choice in a short list.** The brain emits a list of tasks with
  parameters (which item, how many, which shape, where). Schema-constrained decoding is already a
  chain of closed choices, token by token.
- **One pass only.** Mapika's card says it: multi-step tasks are not solved by reading harder. The
  benchmarks test 3 or 4 options, not a choice among hundreds of items.
- **The bot still has to talk.** The reply to the player needs a generative model, so a decision
  model would come beside the current one, not instead of it.
- **Integration cost.** These models run behind their own Python server. Loading them in LM Studio
  is not confirmed (Mapika mentions GGUF builds, without instructions).

## Ideas worth trying

1. **The engine proposes, the model chooses.** Today the LLM generates and `validate.ts` refuses.
   The reverse: narrow the schema at each turn to the tasks the dry run accepts in the current
   world, so the model can only pick something feasible. This needs no new model.
2. **A confidence signal.** Read the token probabilities (`logprobs`) of the local model on the task
   choice, and ask the player when it is low, instead of trying a doubtful task.
3. **A local 4B decision model for the kind of request** (order, question, chat, unclear), the
   current model keeping the parameters and the reply.

## Before any of it

- Check in `bots/<name>/events.jsonl` (`node scripts/events.ts --summary`) that wrong task choices
  and REJECTED turns are a large share of the failures.
- Build a small set of our own cases (player messages and the tasks expected) and compare each
  candidate against the current brain on it.

## What was measured and built (2026-11-23)

Measured on `scripts/bench-decide.ts`: 61 player messages, mostly French, that are plainly talk,
an order, something to add or a stop, one pass per model.

- **Asked as a closed question, a general model reads the message better than it does while
  writing its turn.** `andy-4.2`: 84 % right in the turn it writes, 90 to 95 % on the closed
  question read through its first token, depending on how the options are worded.
- **The dedicated decision models bring nothing here.** Jebadiah 4B (92 %) and 9B (93 %) are
  within two messages of `andy-4.2` on French, for a second model to ship and to hold in memory.
  Their confidence was more usable (no wrong reading above 0.7), on five mistakes in all.
- **The wording of the options moves the result as much as the model**, and fixing one mistake by
  rewording makes another: short orders ("follow me") are read as talk at little more than half.
- **A wrong reading costs more than none**: a turn held to "talk" cannot do what was asked. So
  the reading holds the turn only when the model is sure, and is dropped otherwise.

Built: `decider.ts` (a closed question read through the first token, on any OpenAI-compatible
server that returns `logprobs`, the model of the bot itself), `triage.ts` (the kind of message,
the kinds on offer coming from the state, the turn schema narrowed to the reading). Idea 3 of the
list above, with the confidence of idea 2.

Idea 1 was tried and dropped. The item of an "obtain" was held to the 760 names the dry run
accepts, the animal of a "breed" or a "herd" to those that are kept, on `scripts/bench-turns.ts`
(43 messages, two passes, `andy-4.2`):

- **Little is gained.** Turns that do what was asked: 72 of 86, against 70 with free names. The
  two are one message, a made-up name ("milk") the list turns into the right one.
- **A name taken out is replaced without a word.** Asked for a saddle, which cannot be had, the
  model sent a valid `obtain` of a skeleton skull and announced it. With free names it asks for
  the saddle and the refusal has it tell the player.
- **Most refusals are not about a name**: nothing to breed yet, no room to light, a field to sow
  first. Only the refusal can say those.
- About 300 ms more per turn (2.5 s to 2.8 s).

What it showed was fixed in the refusals instead: a word of a longer name is suggested first
("milk": `milk_bucket`), and a `search` for what cannot be had says so, where it sent the model
to an `obtain` refused in turn.

Not usable for a packaged product: the models that need their own Python server (Kev, Decision
3.0, Mapika). llama.cpp's server runs any standard GGUF and speaks the same protocol as LM Studio.

The models compared as the brain itself are in [MODELS.md](MODELS.md).

## Sources

- [Jev](https://iajev.com/fr/)
- [Which Jev-like AI Decision/Classifier Model Is Best? (akitaonrails)](https://akitaonrails.com/en/2026/10/10/which-jev-like-ai-decision-classifier-model-is-best/)
- [Mapika decider-2b model card](https://huggingface.co/Mapika/decider-2b)
- [SayCan](https://arxiv.org/pdf/2204.01691.pdf)
- [SayCanPay](https://arxiv.org/html/2308.12682v2)
- [XENON: Experience-based Knowledge Correction for Robust Planning in Minecraft](https://arxiv.org/pdf/2505.24157)
- [DEPS: Describe, Explain, Plan and Select](https://arxiv.org/html/2302.01560v3)
- [LM Studio structured output](https://lmstudio.ai/docs/developer/core/structured-output)

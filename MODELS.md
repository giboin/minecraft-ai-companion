# Choosing the model of the companion

The companion runs on a local model: nothing leaves the machine. Three models are supported, and
the choice is a trade between the memory of the machine, how often the bot understands a request,
and how long it takes to answer.

| Model | Pick it when |
|---|---|
| `andy-4.2` | The machine has 16 GB. The lightest and the quickest of the small ones. |
| `gemma-4-12b-it-qat` | The machine has 16 GB and little else running, and an answer may take twice as long. |
| `qwen3.6-35b-a3b` | The machine has 32 GB or more. |

## Measures

<!-- bench:start -->
<!-- bench:end -->

How to read the table:

- **Memory for the model**: the weights once loaded, as LM Studio reports them, with a context
  of 8,192 tokens. **Machine to run it** adds 6 GB for the game and the system and rounds up to
  a common size. On a PC the model has to fit in the memory of the graphics card to keep these
  times.
- **Requests done right**: 38 requests a player makes ("build a pen 7 by 5", "make me an iron
  pickaxe"...), mostly in French; the answer counts when the tasks it holds do what was asked and
  the game accepts them.
- **Kind of message right**: 61 messages that are plainly talk, an order, something to do
  afterwards or a stop. *Model alone* is the model writing its answer with nothing to help;
  *read first* is how the companion runs: the kind of message is asked first, as a closed
  question, and the answer is held to it when the model is sure.
- **Readings not sure enough**: how often that first question holds nothing, the model being left
  to decide as it writes.
- **Time to answer**: one whole answer to a request, the reading of the message included.

What the table does not say:

- One pass per model: between two models a few points apart, another pass may swap them.
- The times are those of the machine named above the table, and grow with the conversation.
- The prompt was written while testing with `andy-4.2`, which helps it a little.

## Getting the models

In LM Studio, search for the name and take the file given here.

| Model | Repository | File | Size |
|---|---|---|---|
| `andy-4.2` | `Mindcraft-CE/Andy-4.2-GGUF` | `andy-4.2.q4_k_m.gguf` | 5.6 GB |
| `gemma-4-12b-it-qat` | `lmstudio-community/gemma-4-12B-it-QAT-GGUF` | `gemma-4-12B-it-QAT-Q4_0.gguf` | 7.0 GB |
| `qwen3.6-35b-a3b` | `lmstudio-community/Qwen3.6-35B-A3B-GGUF` | `Qwen3.6-35B-A3B-Q4_K_M.gguf` | 21.2 GB |

`andy-4.2` also comes with a vision file (`mmproj-BF16.gguf`), which the companion does not use.

## Models tried and left out

Measured once in November 2026, before the message was read first, so not comparable with the
table above: Qwen3.5-9B (the base of `andy-4.2`, no better than it), Granite 4.2 8B (well under
on every measure), Qwen3.8-27B (as right as the best, but 3 to 5 seconds an answer), and the
Jebadiah decision models (see [DECISION_MODELS.md](DECISION_MODELS.md)).

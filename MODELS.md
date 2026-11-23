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
Measured in November 2026 on Apple M5 Pro, 48 GB, one pass per model, when six models were
compared to choose the three kept. The kind of message was not yet read first inside the answer:
the two were measured apart.

| Model | Memory for the model | Machine to run it | Requests done right (38) | Kind of message right, model alone (61) | Kind right, asked as a closed question (61) | Time to answer |
|---|---|---|---|---|---|---|
| `andy-4.2` | ~8 GB | 16 GB | 87 % | 84 % | 95 % | 1.6 to 2.4 s |
| Qwen3.5-9B (its base) | ~6.5 GB | 16 GB | 82 % | 75 % | 93 % | 1.7 to 2.7 s |
| Granite 4.2 8B | ~7 GB | 16 GB | 71 %, on the requests without a pattern | 67 % | 84 % | 3.6 s |
| `gemma-4-12b-it-qat` | ~9 GB | 16 GB, with little to spare | 92 % | 85 % | 100 % | 3.8 to 4.7 s |
| `qwen3.6-35b-a3b` | ~22 GB | 32 GB | 89 % | 89 % | 100 % | 1.1 to 1.6 s |
| Qwen3.8-27B | ~20 GB | 32 GB | 92 % | 98 % | 100 % | 3.2 to 5.1 s |
<!-- bench:end -->

How to read the table:

- **Memory for the model**: the weights once loaded, as LM Studio reports them, with a context
  of 8,192 tokens, plus the working memory of its process: within 1 GB. **Machine to run it**
  adds the game and the system and rounds up to a common size. On a PC the model has to fit in
  the memory of the graphics card to keep these times.
- **Requests done right**: 38 requests a player makes ("build a pen 7 by 5", "make me an iron
  pickaxe"...), mostly in French; the answer counts when the tasks it holds do what was asked and
  the game accepts them.
- **Kind of message right**: 61 messages that are plainly talk, an order, something to do
  afterwards or a stop. *Model alone* is the model writing its answer with nothing to help;
  *asked as a closed question* is the kind asked on its own, read on the model's first token:
  what the companion now asks first, holding the answer to it when the model is sure.
- **Time to answer**: one whole answer to a request, from the quickest run to the slowest.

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

Four more were measured, the first three in the table above: Qwen3.5-9B (the base of `andy-4.2`,
no better than it), Granite 4.2 8B (well under on every measure), Qwen3.8-27B (as right as the
best, but 3 to 5 seconds an answer), and the Jebadiah decision models (see
[DECISION_MODELS.md](DECISION_MODELS.md)).

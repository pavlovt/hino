# Evaluation

Can an AI model that has never seen Hino write correct code from its documentation alone? Each of the
30 tasks in `tasks/` asks for one file. The model gets the index of the docs and a tool that reads a
page, and hidden tests decide over HTTP whether the app does what was asked. The result is a pass rate
at the first attempt, and one after at most three rounds in which the model hears what a developer
would: the compiler's errors, and why the app did not start. That a hidden test failed is never sent
back.

What it is good for: which page is missing or misleading (`pages` in the results says what was read for
each task), whether a change of the docs or the API helps, and which mistakes come again and again.
It is one answer for each task and model, so a difference of two or three tasks is noise.

## Running it

```sh
pnpm eval verify                      # our solutions pass, in this process; also a part of pnpm test
pnpm eval verify --docker             # the same in the container, as a model's answer is graded
pnpm eval run --dry-run               # what would be sent and an estimate; no key, no call

export HINO_EVAL_API_KEY=...          # its own name, so that no other key is spent by accident
pnpm eval run --max-usd 5 --out .tmp/eval/guides
pnpm eval run --max-usd 5 --resume .tmp/eval/guides             # after a stop; the limit is for both
pnpm eval run --replay .tmp/eval/guides/answers --out .tmp/eval/again    # grade again; no call
```

`pnpm eval --help` lists the options. `--docs` chooses what the model may read:

| `--docs` |                                                       |
| -------- | ----------------------------------------------------- |
| `guides` | the pages of `docs/`, one at a time; the default      |
| `all`    | the guides and the examples                           |
| `agents` | only `docs/for-agents.md`, in the prompt, and no tool |

A task may take 12 pages and 20 turns, which the model is told. An example longer than 30,000
characters comes as its README and a list of its files, each of which is a page.

A run needs Docker with Linux containers: a model's answer is run nowhere else. The image is built
once for each state of the sources, from the packed package and the versions of the lockfile.

### Results

In the folder of `--out`: `results.jsonl` with a line for each finished task, `summary.txt`,
`answers/` with every message as it came, `work/` with every program, and `calls.jsonl`, the ledger.

| Verdict                                                                  | Goes back to the model                                                   |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `passed`                                                                 |                                                                          |
| `compile_error`, `interface_error` (no `build`, or no app), `boot_error` | yes, with the message                                                    |
| `tests_failed`, `timeout`, `crash`                                       | no; the task has failed                                                  |
| `refusal`, `max_tokens`, `turn_limit`                                    | no; the task has failed                                                  |
| `api_error`                                                              | not measured, and not a part of the pass rate; `--resume` tries it again |

A run that did not get to its end says `INCOMPLETE` and why.

### Costs

`--max-usd` cannot be passed. Before a call its worst case is set aside: a token for each byte of the
request, and all of `--max-tokens`. What does not fit is not sent, also with several calls in flight. A
call whose answer was lost counts with its worst case. A model without a price in `src/price.ts` is
refused. The estimate of `--dry-run` is made of assumptions, which it prints.

## Isolation

The hidden tests run on the host and drive the answer over its standard input and output: requests go
in and responses come out. So nothing about the tests is in the container, and what the answer prints
is not a result. `test/docker.test.ts` shows it with answers that try to cheat.

The container has no network, a read-only root with a small `/tmp`, no capabilities, `no-new-privileges`,
a user that is not root, limits of memory, processors, processes and time, nothing of the host's
environment, and one folder of the host, read-only: that of the attempt.

What it does not hold:

- It is a container and not a virtual machine: a hole in the kernel or in Docker is a way out.
- An answer sees the requests of the tests while they run, and could keep nothing of them: each
  attempt has a new container, and no test result goes back.
- One attempt's processes share a container, so an answer could disturb its own tests.
- `verify` without `--docker` and `pnpm test` run our own solutions with no isolation at all.

## A new task

A folder `tasks/NN-name` with three files:

- `prompt.md`: what a developer would ask for, with the exact paths, names and shapes that the tests
  use. It does not name Hino's API, since finding that is what is measured. Everything that a hidden
  test checks has to be said here.
- `solution.ts`: ours. It exports `build(deps)`, which returns the app.
- `hidden.test.ts`: `hidden({ level, feature, pages, deps, env, tests })`; see `src/hidden.ts`. Every
  test starts its own app. Functions in `deps` stay in the test and are called over the channel, so
  their arguments and results are JSON. Wait with `eventually()` for what happens after an answer.

Then `pnpm eval verify --only NN`, with and without `--docker`. Write a plausible wrong solution, the
mistake that the task is about, and see that it is refused; do not keep it.

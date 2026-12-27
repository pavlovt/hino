# Results of 2026-12-27

What the numbers in `docs/performance.md` and `docs/benchmarks.md` of that day came from. Paths of the
machine are replaced by `<temp>`, `<brace-cms>`, `<hino>` and `<home>`.

| File                    | What it is                                                                                                                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applications.tar.gz`   | The load tests of the two applications (M38): the orders API and Brace CMS with 10,000 and 100,000 posts, the outbox, the body limit and a `pnpm bench` of that run. Logs, and the JSON of each run |
| `in-process-0.56.1.txt` | Three runs of `pnpm bench` on 0.56.1. The third is the one in the docs                                                                                                                              |
| `frameworks-0.56.1.md`  | The timings of M46, as figures only                                                                                                                                                                 |

Unpack with `tar -xzf applications.tar.gz`.

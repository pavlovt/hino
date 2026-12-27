# M46 timings, 0.56.0 against 0.56.1

`bench/frameworks`, 64 connections, on 2026-12-27, Node 26.15.1, Windows, with other work going on (16%
busy at the median, 44% at most). The runs alternated: before, after, after, before. Ten rounds for each
side of each row.

**The files with the single rounds were not kept.** These are the figures computed from them at the time.
Requests a second are the median, with the lowest and highest round. CPU is the median processor time of
one request in milliseconds.

`--only hino,hono-fast --groups equal --requests not-found,body-invalid,error,upload,upload-stream --kinds throughput-64,upload --force`

| Request, variant        |           0.56.0 a second |    CPU |           0.56.1 a second |    CPU | Change a second |    CPU |
| ----------------------- | ------------------------: | -----: | ------------------------: | -----: | --------------: | -----: |
| body-invalid, hino      | 26,543 (23,977 to 30,757) | 0.0413 | 26,930 (24,369 to 31,272) | 0.0386 |           +1.5% |  -6.6% |
| body-invalid, hono-fast | 28,092 (22,583 to 30,799) | 0.0383 | 27,945 (24,919 to 31,322) | 0.0377 |           -0.5% |  -1.5% |
| error, hino             | 40,125 (37,315 to 44,238) | 0.0255 | 43,034 (36,969 to 45,549) | 0.0240 |           +7.3% |  -6.1% |
| not-found, hino         | 50,657 (45,400 to 53,422) | 0.0211 | 52,448 (47,885 to 61,095) | 0.0203 |           +3.5% |  -3.9% |
| upload, hino            |             35 (34 to 38) |  45.96 |             35 (33 to 36) |  47.73 |           -0.9% |  +3.8% |
| upload, hono-fast       |             35 (33 to 37) |  45.82 |             34 (33 to 36) |  47.84 |           -1.2% |  +4.4% |
| upload-stream, hino     |             68 (64 to 73) |  20.14 |            97 (89 to 108) |  14.56 |          +41.3% | -27.7% |

## Step 2, the check of the log's level

0.56.0, `hino`, the `error` request, ten rounds for each side, the built file patched for "without":

|                | Requests a second, median | Lowest to highest |
| -------------- | ------------------------: | ----------------- |
| with the check |                    42,495 | 37,737 to 45,217  |
| without it     |                    42,814 | 38,773 to 47,037  |

## Step 7, the stack of a ValidationException

100,000 throws and catches 15 calls deep, median of 9 rounds: 2.09 µs with the stack, 0.51 µs without.

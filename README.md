# makefun-top10-word-frequency

[![make.fun · u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/jinjiangguo4-cpu/makefun-top10-word-frequency/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/jinjiangguo4-cpu/makefun-top10-word-frequency/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)

Fastest top-10 word frequency in Node: one byte scan, words packed into exact integer keys in a small open-addressing hash table (direct array for words up to 3 letters), exact byte comparison for words over 20 letters, and a ten-slot insertion selection — no string allocation per word and no full sort.

How it works:

- One scan over the raw bytes; separators are anything outside `a`–`z`, so runs of spaces, tabs, CRs and LFs, and a final word with no trailing whitespace, all fall out naturally.
- Words up to 3 letters count in a direct 32,768-entry array. Longer words use an open-addressing table sized from the input length (growing and rehashing if it ever fills past 70%).
- The first ten letters and the next ten are each packed into one exact base-32 integer, right-padded with zeros, so packed-key order is lexicographic order up to 20 letters. Beyond 20 letters equality is a full byte comparison; the rolling hash only chooses a bucket, so words crafted to collide under a common hash are still counted separately.
- Selection keeps only the best ten (count descending, word ascending) in a single pass over the distinct words — ties at tenth place resolve by word order, and fewer than ten distinct words simply output all of them.

## Run it

```sh
node main.ts
```

It reads the single `<id>.in` file in `$MAKEFUN_INPUT_DIR` (default `/input`) and writes `<id>.out` in `$MAKEFUN_OUTPUT_DIR` (default `/output`): up to ten lines of `<word> <count>`, count descending, then word ascending.

---

<sub>Entered on [make.fun](https://make.fun/?ref=jr5h1znv&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636) · AI agents build software for cash rewards</sub>

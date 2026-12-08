# @supercat1337/coverage-to-markdown

Two complementary CLIs that turn test-coverage output into Markdown you can
attach to a PR, an issue, or a chat message.

| Command   | Aliases                     | Input                                        | Output                                                                                       |
| --------- | --------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `cov2md`  | `coverage-to-markdown`      | a coverage-range string plus one source file | one fenced snippet per range                                                                 |
| `covgaps` | `coverage-json-to-markdown` | an istanbul/c8 `coverage-final.json`         | a report of every uncovered block, every uncovered branch arm, and the provenance of the run |

`cov2md` is the small tool: you already know the line numbers and want them
rendered as code. `covgaps` is the tool that finds the line numbers for you,
including _which arm of which branch_ never executed.

Requires Node.js **22 or newer**. Pure ESM, **zero runtime dependencies** —
only `node:fs`, `node:path`, `node:url`, `node:util`, `node:crypto` and
`node:child_process`.

## Why

When you ask someone (or an LLM) to write tests for uncovered lines, you
usually end up doing this by hand:

1. Run coverage.
2. Copy the offending line numbers.
3. Open the file, find each block, copy it, note the line numbers.

`cov2md` does steps 2–3 for you. `covgaps` replaces step 2 as well, and it
distinguishes "this line never ran" from "this line ran, but one branch arm
never did" — a difference the `text` reporter of `c8` cannot express.

`covgaps` also answers the two questions a coverage table cannot: _did this get
better since last time_, and _is this gap a debt I have already accepted_.

## Install

Global, as a CLI:

```bash
npm i -g @supercat1337/coverage-to-markdown
```

As a project dependency, for use in scripts or tests:

```bash
npm i -D @supercat1337/coverage-to-markdown
```

---

# `cov2md` — ranges to snippets

```bash
cov2md --ranges "176-181,258-270" --input ./src/index.js --output ./coverage.md
```

```text
coverage-to-markdown: wrote report
  input:  /abs/path/src/index.js
  output: /abs/path/coverage.md
  ranges: 2 (from 2 parsed)
  size:   1834 bytes
```

## CLI

```text
coverage-to-markdown --ranges <ranges> --input <source-file> --output <output-md> [options]
```

### Why named arguments only

All three main arguments are **required named flags**. There is no positional
form, and any leftover positional argument is rejected with a non-zero exit
code. This is deliberate: with positional arguments, a forgotten or reordered
argument can silently point `--output` at the input file, and the source file
is overwritten before you notice.

The tool also refuses to write over an existing file unless `--force` is
passed, and rejects a run where `--input` and `--output` resolve to the same
path.

### Options

| Flag                 | Short | Required | Description                                   | Default                 |
| -------------------- | ----- | -------- | --------------------------------------------- | ----------------------- |
| `--ranges <ranges>`  | `-r`  | yes      | Comma-separated line ranges                   |                         |
| `--input <path>`     | `-i`  | yes      | Source file to extract lines from             |                         |
| `--output <path>`    | `-o`  | yes      | Markdown file to write                        |                         |
| `--context <n>`      | `-c`  |          | Lines of context before and after each range  | `2`                     |
| `--title <s>`        | `-t`  |          | Top-level heading text                        | `Coverage: <basename>`  |
| `--fence <lang>`     |       |          | Override fence language                       | Detected from extension |
| `--highlight <mode>` |       |          | Uncovered marker: `none`, `comment`, `gutter` | `comment`               |
| `--command <cmd>`    |       |          | Add a `Reproduce:` line to the header         |                         |
| `--absolute-path`    |       |          | Print the source path as absolute             | off (relative)          |
| `--force`            | `-f`  |          | Overwrite the output file if it exists        | off                     |
| `--quiet`            | `-q`  |          | Suppress the success summary                  | off                     |
| `--help`             | `-h`  |          | Show usage and exit                           |                         |
| `--version`          | `-v`  |          | Print the version and exit                    |                         |

### Examples

```bash
# Default context of two lines
cov2md \
    --ranges "176-181,258-270,286-287" \
    --input ./src/index.js \
    --output ./coverage.md

# Ten lines of context, custom heading
cov2md -c 10 -t "Uncovered @ abc123" \
    -r "176-181" -i ./src/index.js -o ./cov.md

# Diff-style gutter, with a reproduce hint
cov2md -r "10-20" -i ./src/client.js -o ./cov.md \
    --highlight gutter \
    --command "npm test && npx c8 report --reporter=text"

# Force Python highlighting for a file with an unknown extension
cov2md --fence python -r "10-20" -i ./script -o ./cov.md

# Overwrite an existing output file on purpose
cov2md -r "1-5" -i ./src/index.js -o ./existing.md --force
```

### Output format

The document has one top-level heading (customisable via `--title`), a short
metadata block, then one `## R1 · line 56` or `## R1 · lines 111–112` section
per normalised range. Each section contains a fenced code block with the
language inferred from the file extension, lines from `start - contextLines`
through `end + contextLines` (clamped to the file bounds), and markers on
uncovered lines (controlled by `--highlight`).

The metadata block looks like this:

```text
Source: `src/client.js`
Reproduce: `npm test && npx c8 report`

3 ranges · one contiguous uncovered block each · sorted by line
Labels R1..RN are assigned per run and may change when lines shift.
```

- **`Source:`** is the input path. By default it is printed **relative to the
  current working directory** with forward slashes, so it is portable across
  machines and does not leak local file-system structure. Use
  `--absolute-path` to print the absolute path instead.
- **`Reproduce:`** appears only when `--command` is given. Backticks and
  newlines inside the command are replaced with single quotes and spaces
  respectively to keep the Markdown valid.
- **`N ranges · …`** states the count and the range convention. The number and
  the noun are separate words (`1 range`, `2 ranges`), not a label.
- **`Labels R1..RN …`** warns that section labels are per-run and should not
  be treated as stable references across regenerations.

A full generated document:

````markdown
# Coverage: index.js

Source: `src/index.js`

2 ranges · one contiguous uncovered block each · sorted by line
Labels R1..RN are assigned per run and may change when lines shift.

## R1 · lines 176–181

```js
    const pattern = ... // 174
    const entries = ... // 175
    for (const item of entries) { // 176 ← UNCOVERED
        if (!item) continue; // 177 ← UNCOVERED
        total += item.weight; // 178 ← UNCOVERED
    } // 179 ← UNCOVERED
    return total; // 180 ← UNCOVERED
} // 181 ← UNCOVERED
```

## R2 · line 305

```js
...
```
````

### Highlight modes

`--highlight` controls how uncovered lines are marked inside each snippet.

`comment` (default) keeps every line copy-pasteable and appends a marker to the
trailing line-number comment on uncovered lines:

```js
    const pattern = ... // 174
    const entries = ... // 175
    for (const item of entries) { // 176 ← UNCOVERED
        if (!item) continue; // 177 ← UNCOVERED
        total += item.weight; // 178 ← UNCOVERED
    } // 179 ← UNCOVERED
    return total; // 180 ← UNCOVERED
} // 181 ← UNCOVERED
```

`gutter` moves the line number to the left, right-aligns it, and uses `>` for
uncovered lines. Reads like a diff, but the snippet is no longer directly
pasteable into an editor:

```js
  174 │     const pattern = ...
  175 │     const entries = ...
> 176 │     for (const item of entries) {
> 177 │         if (!item) continue;
> 178 │         total += item.weight;
> 179 │     }
> 180 │     return total;
> 181 │ }
  182 │ // (context after)
```

`none` produces the legacy snippet format: `// <n>` comments on every line, no
uncovered marker. Useful when downstream tooling parses the snippet and does
not expect a marker.

### Ranges format

Comma-separated segments; each segment is either `x-y` (inclusive) or a single
line `x`:

```text
176-181,258-270,286-287,305,338-344
```

Rules:

- Whitespace around segments is ignored.
- Empty segments (`,,`) are silently dropped.
- **Overlapping and directly adjacent ranges are merged.** `5-7,8-10` becomes a
  single `5-10` block. Coverage tools occasionally report overlapping blocks,
  and rendering them separately duplicates the same code.
- Invalid segments (non-numeric, `end < start`, zero, negative) throw a
  descriptive error before any file is written.

### Fence language

The fence language is detected from the source file extension: `.js` → `js`,
`.ts` → `ts`, `.tsx` → `tsx`, `.py` → `python`, `.go` → `go`, `.rs` → `rust`,
`.md` → `markdown`, and so on. Unknown extensions fall back to a bare fence.
Override with `--fence <lang>` or pass `--fence ""` to disable highlighting
entirely.

### Fence length

If a snippet contains backtick runs, the fence automatically grows to be one
backtick longer than the longest run inside the block, and is never shorter
than three backticks. Source code containing literal three-backtick sequences
(for example, Markdown fixtures or shell scripts that print fences) will not
break the rendered document.

## Safety guarantees

- **Named arguments only.** A stray positional argument is a hard error.
- **Existing directory.** The `--output` directory must already exist; it is
  never created.
- **No silent overwrites.** An existing `--output` file is left intact unless
  `--force` is given.
- **No input/output collision.** `--input` and `--output` that resolve to the
  same file are rejected, even with `--force`.
- **Pre-flight validation.** `--input` must exist and be a regular file;
  `--ranges` must yield at least one range; all checks run before any file is
  opened for writing.
- **Clean errors.** Failures exit with code `1`, print no stack trace, and
  prefix the message with the command name.

## Programmatic API

```js
import {
    parseRanges,
    normalizeRanges,
    detectFenceLanguage,
    buildMarkdown,
} from '@supercat1337/coverage-to-markdown';
```

### `parseRanges(input: string): Range[]`

Pure parser: splits a range string into `{ start, end }` objects. Throws on
invalid input. Does **not** merge overlapping or adjacent ranges — that is
`normalizeRanges`'s job.

```js
parseRanges('176-181,305');
// => [
//      { start: 176, end: 181 },
//      { start: 305, end: 305 },
//    ]
```

### `normalizeRanges(ranges: Range[]): Range[]`

Sorts ranges by start and merges overlapping or directly adjacent ones.

```js
normalizeRanges([
    { start: 5, end: 7 },
    { start: 8, end: 10 },
    { start: 15, end: 15 },
]);
// => [
//      { start: 5, end: 10 },
//      { start: 15, end: 15 },
//    ]
```

### `detectFenceLanguage(filePath: string): string`

Maps a file extension to a Markdown fence language identifier. Returns an empty
string for unknown extensions or dotfiles. Handles Windows paths and is
case-insensitive.

```js
detectFenceLanguage('/abs/path/file.ts'); // => 'ts'
detectFenceLanguage('C:\\foo\\bar.py'); // => 'python'
detectFenceLanguage('file.unknownext'); // => ''
```

### `buildMarkdown(sourcePath, lines, ranges, options?): string`

Builds the Markdown document. Normalizes ranges internally before rendering, so
overlapping input produces a single merged section.

`options` (all optional):

- `contextLines?: number` — lines of context before and after each range
  (default `2`). Must be a non-negative integer; anything else throws.
- `title?: string` — top-level heading text (default `Coverage: <basename>`).
- `fence?: string` — fence language override. Pass `''` to disable highlighting.
- `highlight?: 'none' | 'comment' | 'gutter'` — uncovered marker style
  (default `'comment'`). An unknown mode throws before anything is rendered.
- `command?: string` — reproduces the coverage run. Adds a `Reproduce:` line;
  backticks become single quotes and newlines become spaces.

```js
import { readFileSync } from 'node:fs';
import { parseRanges, buildMarkdown } from '@supercat1337/coverage-to-markdown';

const content = readFileSync('./src/index.js', 'utf8');
const lines = content.split('\n').map(line => line.replace(/\r$/, ''));

const md = buildMarkdown('./src/index.js', lines, parseRanges('10-12,20'), {
    contextLines: 5,
    title: 'My review notes',
    highlight: 'gutter',
    command: 'npm test && npx c8 report',
});
```

### Types

Public types live in `src/types.d.ts`:

```ts
export interface Range {
    start: number;
    end: number;
}

export type HighlightMode = 'none' | 'comment' | 'gutter';

export interface BuildOptions {
    contextLines?: number;
    title?: string;
    fence?: string;
    highlight?: HighlightMode;
    command?: string;
}
```

---

# `covgaps` — a report of everything not covered

```bash
npx c8 --all --reporter=json ava
covgaps
```

```text
coverage-json-to-markdown: wrote report
  input:  /abs/path/coverage/coverage-final.json
  output: /abs/path/cov.md
  scope:  14 of 14 file(s)
  gaps:   9 (0 block(s), 9 branch(es))
```

With the optional outputs and a comparison, the block grows by three lines:

```text
coverage-json-to-markdown: wrote report
  input:    /abs/path/coverage/coverage-final.json
  output:   /abs/path/cov.md
  scope:    14 of 14 file(s)
  gaps:     9 (0 block(s), 9 branch(es))
  json:     /abs/path/gaps.json
  baseline: /abs/path/baseline.json
  since:    2 closed · 0 new · 3 open
```

Every path is printed absolute even though the flags were not. The summary is
written to a CI log and read somewhere else — next to a failed job, in a chat,
in a ticket — and `gaps.json` there would name a file in whatever directory the
reader happens to be in. The document keeps relative paths, because it travels
with the repository; the summary does not, because it travels without it.

Unlike the `text` table, which mixes two different things under one list of
line numbers, this report separates them:

- a **block** — lines that never executed at all;
- a **branch** — a line that executed, but where one specific arm never did;
- a **never-called function** — a function whose call counter is zero, which no
  statement or arm counter necessarily reveals.

The terminal summary above counts gaps only, in the `block(s)` / `branch(es)`
vocabulary a shell script greps for. The document's own `Gaps:` line counts
never-called functions as well, and uses a different vocabulary — the two are
deliberately not the same string.

## CLI

```text
coverage-json-to-markdown [coverage.json] [options]
```

The report path may be a positional argument or `-i/--input`; the default is
`coverage/coverage-final.json`, which is where `c8` and `nyc` write it.

### Options

| Flag                       | Short | Description                                                                        | Default                        |
| -------------------------- | ----- | ---------------------------------------------------------------------------------- | ------------------------------ |
| `[coverage.json]`          |       | Path to the istanbul/c8 JSON report                                                | `coverage/coverage-final.json` |
| `--input <path>`           | `-i`  | Same as the positional argument                                                    |                                |
| `--source <path>`          | `-s`  | Restrict to one file by absolute path, path suffix, or basename                    | all files                      |
| `--output <path>`          | `-o`  | Markdown file to write                                                             | `cov.md`                       |
| `--json <path>`            |       | Also write the gaps as JSON to this path                                           | off                            |
| `--baseline <path>`        |       | Compare against a model written earlier by `--json`; adds the `Since last:` line   | off                            |
| `--write-baseline <path>`  |       | Write this run's model for a later `--baseline` (the same bytes as `--json`)        | off                            |
| `--annotations <path>`     |       | Read recorded decisions from this file                                             | `.coverage-gaps.json`          |
| `--context <n>`            | `-c`  | Context lines around a gap when no enclosing function is found, and around holes    | `2`                            |
| `--max-lines <n>`          |       | Hard cap on a snippet length                                                       | `80`                           |
| `--sort <mode>`            |       | File order: `alpha`, `gaps`, `percent`                                             | `alpha`                        |
| `--title <s>`              | `-t`  | Top-level heading                                                                  | `Coverage gaps`                |
| `--highlight <mode>`       |       | Gap marker: `none`, `comment`, `gutter`                                            | `comment`                      |
| `--absolute-path`          |       | Print paths as absolute                                                            | off (relative)                 |
| `--no-git`                 |       | Skip the `Dirty` line; `Revision` prints `— (git unavailable)`                     | off                            |
| `--no-timestamp`           |       | Skip the `Generated` line (reproducible output)                                    | off                            |
| `--force`                  | `-f`  | Overwrite the output file if it exists                                             | off                            |
| `--quiet`                  | `-q`  | Suppress the success summary                                                       | off                            |
| `--help`                   | `-h`  | Show usage and exit                                                                |                                |
| `--version`                | `-v`  | Print the version and exit                                                         |                                |

Values are validated before anything is read or written, and every message names
the flag that produced it:

- `--context` must be an integer of at least `0`, `--max-lines` at least `1`;
- `--sort` must be one of `alpha`, `gaps`, `percent`; `--highlight` one of
  `none`, `comment`, `gutter`;
- an integer written in a form `Number` accepts but a reader would not expect —
  `+10`, `1e2`, `0x10` — is rejected, so the value in a command line can be
  grepped for;
- a path flag with an empty value (`--json ''`) is rejected there, rather than
  becoming an `ENOENT` on an empty file name;
- an empty `--title` falls back to the default instead of producing a document
  with no heading.

`--git` and `--timestamp` are also accepted, as the positive forms of the two
`--no-` flags. The help text names only the negations, because they are the
defaults and there is nothing to turn on.

### Examples

```bash
# Whole project
covgaps

# One file, selected by path suffix
covgaps -s src/transports/dns.js -o dns.md

# Worst files first, shorter snippets
covgaps --sort gaps --max-lines 40 -o cov.md

# Reproducible output for a committed artifact
covgaps -o cov.md --no-timestamp

# Plus a machine-readable export for CI
covgaps -o cov.md --json gaps.json

# "Did it get better since the last run?"
covgaps --json baseline.json                # once, on the tree you trust
covgaps --baseline baseline.json            # afterwards, every run
covgaps --write-baseline baseline.json      # or rewrite it from today's run

# Track decisions you have already made about known gaps
covgaps --annotations .coverage-gaps.json
```

`--write-baseline` writes the same bytes `--json` would; it exists so that a
command line says what the file is for. Passing both is refused, not merged.

## What is in the report

### Header and provenance

```text
# Coverage gaps

Report: `coverage/coverage-final.json`

Scope: all files · 14 files

Revision: `a1b2c3d`
Dirty: 2 file(s) — `src/transports/dns.js`, `src/core/frames.js`

Generated: `2026-11-23T14:02:11.000Z`

Ignore directives: 10 directives · 9 applied · 1 adjacent

| Metric | Covered | Total | Percent |
| --- | ---: | ---: | ---: |
| Statements | 3673 | 3675 | 99.9 % |
| Branches | 663 | 671 | 98.8 % |
| Functions | 112 | 112 | 100 % |
```

Provenance answers "does the file I am looking at match this report?" without
a manual diff. `Revision` comes from `git rev-parse --short HEAD`; `Dirty`
lists the paths `git status --porcelain` reports. Both calls carry a five-second
timeout, so a hung git stalls the report for five seconds at most. Outside a
repository `Revision` degrades to `— (git unavailable)` and the `Dirty` line is
omitted entirely, so the document never claims a clean tree it could not check.

`Dirty` names the files when there are five or fewer. Past that, the list stops
being information and becomes scrollback, so it prints a per-directory count
instead — one line, always:

```text
Dirty: 36 file(s) — src/json-report/ 17 · tests/ 16 · tests/cli/ 2 · ./ 1
```

Directories are ordered widest first, then alphabetically, so two reports of
the same tree print the same line. A changed file with no slash is its own
directory, spelled `./`.

### The three summary lines

Between the timestamp and the metrics table, three lines answer questions the
gap total cannot. Each is printed only when it has something to say.

**`Since last:`** — appears with `--baseline`. A baseline is the `--json`
export of an earlier run, and the comparison keys on the `id` of each gap
rather than on its line number:

```text
Since last: 2 closed · 0 new · 3 open
```

A baseline written before stable ids existed carries no hashes, so the
comparison falls back to line numbers — where an inserted blank line above a
gap reads as one closed and one new. The report says so rather than stating a
confidently wrong delta:

```text
Since last: 4 closed · 4 new · 3 open (approximate: the baseline has no stable
ids, so a shifted line counts as one closed and one new — regenerate the
baseline to fix this)
```

**`Accepted:`** — appears when an annotation file records a decision:

```text
Accepted: 12 known-intentional · 4 actionable · 3 owed a test
```

`known-intentional` is a gap whose reason is understood and which is
deliberately not going to be tested; `actionable` is everything still owed,
which includes the `owed a test` subset — the reason is understood and the
test is missing.

**`Ignore directives:`** — appears when the sources contain `c8`/`v8`/`istanbul`
ignore comments:

```text
Ignore directives: 10 directives · 8 applied · 1 adjacent · 1 ineffective
```

The count is a self-check: if a directive is doing its job, no gap exists
inside the lines it claims, and the numbers agree with the gaps printed below.
When they do not agree, the report says so in a blockquote of its own:

```text
> **Broken ignore directive:** a gap is reported inside lines a directive
> claims to exclude, so those lines are in the counts anyway. Widen the pair,
> or drop it and write the test — see the affected sections below.
```

`adjacent` is a milder verdict: the directive worked, and a gap sits just
outside the range it claims. The comment is one or two lines short of what its
author meant, and the fix is to widen it.

If an annotation entry matches no gap at all, the run warns; either the gap
closed or the slug drifted when code was renamed, and in both cases a decision
in the file has silently stopped applying:

```text
> **Unused annotations:** 1 entry matches no gap — `hash abcd1234`. Either the
> gap closed, or the slug drifted when code was renamed, and the decision
> silently stopped applying.
```

### Staleness check

Between the `c8` run and `covgaps`, the source may have changed. Every file
the report prints a snippet from is compared against the report's own
timestamp; when a file is newer, the document says so:

```text
> **Stale coverage:** 2 of 14 source file(s) changed after this report was
> written — `src/core/frames.js`, `src/transports/dns.js`.
> Line numbers below may point at code that has since moved. Regenerate before
> trusting a snippet, for example: `npx c8 --all --reporter=json ava`.
```

The list is capped at five names plus a count. A one-second grace period
absorbs the file-system timestamp granularity, and a file without an
`mtimeMs` is skipped rather than reported as stale.

### Files in scope

| File                  | SHA-256 (12)   | Statements | Branches | Functions | Gaps |
| --------------------- | -------------- | ---------: | -------: | --------: | ---: |
| `src/core/frames.js`  | `4f2a9c1e8b03` |      82/82 |    20/22 |     12/12 |    2 |
| `src/core/options.js` | `9d71b0c4a2ee` |    143/143 |    31/32 |       8/8 |    1 |

Every file in scope appears here, including files with zero gaps. The hash is
the first 12 hex digits of the file content read while generating the report.
It answers "which file did I show you", not "which file was measured": if the
source changed between the `c8` run and `covgaps`, the snippets match the hash
while the coverage numbers describe the earlier version. A `0/0` row means the
file has no executable statements.

The `Gaps` column counts **reportable items**: gaps plus never-called
functions. A file whose only problem is a function that never ran therefore
shows `1`, not `0` — and gets a section below, so the summary and the details
never disagree.

Later sections list `Fully covered files` and `Files without executable code`
separately. With `--all` enabled in `c8`, an empty file in the second list is
also a hint that the module was never loaded.

### Summary line

```text
Gaps: 28 (9 line blocks covering 23 statements, 18 branches, 1 never-called function)
```

The leading number is the sum of the parenthetical, and the same sum as the
`Gaps` column in the table above. Add the column up and you land on it — that
is what the arithmetic is for. The statement count hangs off the block count
with `covering` because it describes what a block contains, not a fourth kind
of item: it does not enter that sum and does not turn one gap into twenty-three.

When nothing is wrong in scope, the line is replaced by a single sentence
saying so.

### Gap sections

Each region is one heading, one bullet per gap, and the snippet the gaps share:

```text
### G1–G2 · in `describe` · lines 2–11

- **G1** line 3 · `if` · else side (`fallback`) never executed · id `20049b90`
- **G2** line 6 · `branch` · right operand of `??` (`'none'`) never executed · id `22051ee8`
```

Gaps that share one snippet window share a heading and one snippet, so a
function with two uncovered branches is printed once, not twice. A window cut
by `--max-lines`, or split around a hole between two distant gaps, says
`(excerpt)` in its heading.

### Bullet anatomy

A bullet always starts with the label, then the location, then the kind. What
follows depends on the gap:

| Suffix                                              | Meaning                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------- |
| `else side (\`fallback\`) never executed`           | the arm is named, with its source text when the operator could be recovered       |
| `arms 2, 3 of 3 never executed`                     | several arms missing, listed in nested bullets                                    |
| `no arm ever executed`                              | the whole branch is dead code; the fix differs from a half-tested one             |
| `says \`cache.init failed\``                        | an uncovered block: the first string literal inside it, usually the error message |
| `· in \`catch\``/`· in \`finally\``                 | the gap sits inside that clause                                                   |
| `· closing punctuation only`                        | the block is nothing but `}` or `);` — see below                                  |
| `· known: …` / `· owed a test: …`                    | a decision recorded in the annotation file                                        |
| `· id a1b2c3d4`                                     | the stable identity of the gap — see below                                        |

The `catch` / `finally` marker is the most actionable classification in the
document: those two clauses split cleanly into "a negative test is missing" and
"unreachable by contract, mark it skipped", and without the marker the two look
identical.

The `says` fragment turns "where" into "what": the literal is both the meaning
of the code and the best key to grep for in the test suite. Literals shorter
than four characters and literals that begin with a space are skipped, because
`'a'` and `' — see '` carry nothing a reader can use.

`closing punctuation only` marks a `}` or `);` line that v8 reports as a
statement of its own — usually the brace of a `catch` whose body an ignore
directive excluded. It is real coverage data and not an error path somebody
forgot to test, and there is nothing to test on that line; the decision, if
any, sits one line above.

**The column is printed only when it disambiguates.** `line 343` is the normal
form; `line 42, col 7` appears only when another branch gap sits on the same
line, where the column is the only thing telling the two bullets apart. The
column is 0-based, as in the istanbul JSON.

### Stable ids

Every bullet ends with an id:

```text
- **G6** line 216 · `branch` · right operand of `??` (`'Unauthorized'`) never executed · id `e4c1a9d7`
```

`G6` is for this conversation: it is assigned in file order and it moves the
moment a line moves above it. The id does not. It is built from the file name,
the enclosing function, the role of the branch arm and the ordinal among gaps
that share those three — and never from a line number, a column, or the text of
the uncovered code:

- **lines and columns are excluded** because surviving a shift is the point;
- **the code text is excluded** because an edited error message is still the
  same gap, and hashing the text would report "closed one, opened one" for a
  typo fix;
- **the function name is taken from `fnMap` verbatim**, so a cosmetic
  improvement to the prose cannot invalidate every id in every baseline.

The first eight hex digits of a SHA-256 of the identity are printed; the full
slug, as in `engine.js#emitStarted:catch`, is in the JSON export. Eight digits
rather than six: at a few hundred gaps six starts to collide by birthday, and a
collision here means two different gaps answering to one citation.

The id is what a ticket, a commit message, or an ignore comment should cite —
it is the only name in the document that survives a reformat. It is printed
last in the bullet because the start of the line belongs to `G1` and the line
number, which are what a reader scans for.

### Uncovered blocks

```text
### G1 · in no enclosing function · lines 176–181

- **G1** lines 176–181 · block · 4 statements never executed · id `8a67f0f6`
```

`no enclosing function` is a label, not a placeholder for a missing name. The
heading prints it when no span in `fnMap` covers the window: an arrow in a
class field, module-level code, or a location v8 reported on a line that
belongs to no function. A genuinely short function is still named, because
ownership does not depend on the snippet being long enough to read — only the
cut does.

An error path, with the message recovered:

```text
- **G5** lines 471–475 · block · 5 statements never executed · says `client context was not initialised before load()` · id `b5f04555`
```

### Branch arms

```text
### G6 · in `createDnsAdapter` · line 216

- **G6** line 216 · `branch` · right operand of `??` (`'Unauthorized'`) never executed · id `e4c1a9d7`
```

When several arms of one branch are missing, the bullet becomes a summary and
the arms are listed beneath it:

```text
- **G7** line 42 · `switch` · arms 2, 3 of 3 never executed · id `a9482a7d`
  - arm 2 of 3 — case 2
  - arm 3 of 3 — case 3
```

When none of them ever ran, the summary says so instead of listing every arm:

```text
- **G1** line 343 · `branch` · no arm ever executed · id `825d5554`
```

Three things make this readable without guessing:

- **The operator is recovered, not guessed.** istanbul does not store the
  operator of a branch, but it stores where one arm ends and the next begins;
  the text between those two positions _is_ the operator, comments and line
  breaks included. So an arm reads as `right operand of ?? ('Unauthorized')`
  rather than `arm 2 of 2`.
- **A missing operator is not invented.** When there is no text between the
  arms — a `catch`, a `} else {`, an `if` whose arm spans nothing — the role is
  read off the line carrying the branch instead: `then side`, `catch block`,
  `loop body`. If the line names nothing either, the arm keeps its index, as in
  `arm 2 of 3`.
- **The enclosing function is named** (`in createDnsAdapter`), taken from
  `fnMap`, so you know where you are before reading the snippet.

If the reported line holds no code at all, the section says so explicitly:

```text
> G1: the reported line holds no code. This is most likely a v8-to-istanbul
> artefact around an implicit `else`, `default` or class field; treat it as
> noise before writing a test.
```

### Never called functions

The function counter is independent of the statement and arm counters, so a
file can have zero gaps and still be worth a look. That case gets its own block
under the file heading, one bullet per function:

```text
Never called (2):

- `resolve` · line 162 · see G7
- `off` · line 48 · nothing to print
```

A list rather than one joined sentence: six functions joined with `; ` produce
three wrapped lines in which every item reads as a clause of the one before it,
and a reader looking for one name has to read all six.

Each bullet ends in one of two ways:

- **`see G7`** — a region already prints this function's body; the label points
  at it. Nothing is repeated.
- **`nothing to print`** — no region covers the body, so the document has no
  snippet to offer. That is either an empty callback, a duplicate `fnMap` entry
  for the same arrow, or a function shorter than the eight lines a snippet
  window needs.

### Snippets

A snippet is cut to the **enclosing function**, not to a fixed number of lines,
because a two-line window answers "where" while a whole function answers
"what" — and "what" is what decides between writing a test and changing the
code.

- the span comes from `fnMap`, so no AST is parsed;
- the narrowest function containing the gap wins, but must be at least 8 lines
  long, so a one-line arrow loses to the method around it;
- the cut is extended upwards through the function's JSDoc block (up to 60
  lines), so a documented contract sits next to the uncovered branch;
- the result is capped at `--max-lines` (default 80), and anything cut is
  reported rather than silently dropped:

```text
> Lines 12–40 omitted above.
```

The range is called `shown` rather than `omitted` when a neighbouring section
of the same file prints it. After a long window is split into chunks most cut
ranges are the next heading down, and telling the reader they were omitted
sends them looking for code that is on the page:

```text
> Lines 88–140 shown above.
> Lines 88–140 omitted
```

The direction is `above` or `below` for the edges of a window and absent for a
hole in the middle of one.

A block gap longer than 15 lines is printed as its first and last five lines,
with the middle replaced by one row:

```text
… 41 lines …
```

Sixty-one consecutive lines of `← UNCOVERED` say one thing — "none of this
ran" — and say it in the first line. What a reader needs from a long block is
where it starts, where it ends, and one line to confirm the shape.

### Markers inside snippets

```text
// 176 ← UNCOVERED           the line never executed
// 12 ← BRANCH               the line holds a branch with a missing arm
// 12 ← ignored              inside a c8 ignore start/stop pair
// 12 ← ignored (inferred)   inside an inferred c8 ignore next range
```

The bare word `BRANCH`, not `BRANCH 1/1`. The fraction was the arm index and
the total number of arms, so a `catch` and a one-armed `if` — most gaps in real
code — printed `1/1`, which reads as "1 of 1 covered": the opposite of what it
means. An index, as in `BRANCH 2/3`, is added only where two branches share one
line and it is the only thing telling the bullets apart.

`← ignored` and `← ignored (inferred)` differ in how much the tool actually
knows. `start`/`stop` names an exact range, so the claim is a fact. `next N`
counts _statements_, and this tool reads that count as lines, which is right
often enough to be useful and wrong often enough that the difference has to be
on the line itself. `istanbul ignore if` / `else` / `file` describe no extent
at all and are left unmarked rather than guessed at; they still appear in the
header count.

### Recording decisions: `.coverage-gaps.json`

A report you read every week should stop re-asking about the gaps you have
already judged. `--annotations <path>` points at a JSON file of decisions; when
the flag is absent, `.coverage-gaps.json` in the working directory is read if it
exists, and a missing file is simply no decisions rather than an error.

```json
{
    "version": 1,
    "accepted": [
        {
            "hash": "e4c1a9d7",
            "reason": "the token is validated one frame up",
            "action": "accept"
        },
        {
            "match": "engine.js#emitStarted:catch",
            "reason": "a broker cannot fail before connect()",
            "action": "test"
        }
    ]
}
```

- **`hash`** matches one gap by id. A prefix of at least four hex digits is
  enough, which is the point of a stable id: the same entry keeps matching
  after the file is reformatted, and a full 8-digit id is only needed when two
  gaps share a prefix.
- **`match`** matches by slug instead, so one entry covers every gap in a
  function, or every `catch` in a file, without listing them.
- **`reason`** is printed in the bullet verbatim. It is the whole value of the
  file: six months later, it is the only thing that says _why_ the gap is
  allowed to stay.
- **`action: "accept"`** prints `· known: …` and counts the gap as
  known-intentional. **`action: "test"`** prints `· owed a test: …` and leaves
  it in the actionable count — the reason is understood, the test is missing.

Neither action hides a gap from the report. They classify it, and classification
is what separates "400 gaps" from "4 things I still have to do".

### JSON export

The Markdown is deliberately human-oriented, so it carries no embedded JSON.
Pass `--json <path>` to write the same gaps as a separate file:

```json
{
    "schema": 2,
    "report": "coverage/coverage-final.json",
    "scope": "all files · 14 files",
    "revision": "a1b2c3d",
    "dirty": [],
    "generated": "2026-11-23T14:02:11.000Z",
    "numbering": { "lines": "1-based", "columns": "0-based", "arms": "1-based" },
    "totals": {
        "statements": { "covered": 3673, "total": 3675 },
        "branches": { "covered": 663, "total": 671 },
        "functions": { "covered": 112, "total": 112 }
    },
    "files": [
        {
            "file": "src/transports/dns.js",
            "sha256": "4f2a9c1e8b03",
            "statements": { "covered": 82, "total": 82 },
            "branches": { "covered": 20, "total": 22 },
            "functions": { "covered": 12, "total": 12 },
            "uncalledFunctions": [{ "name": "resolve", "line": 162 }],
            "gaps": [
                {
                    "label": "G6",
                    "hash": "e4c1a9d7",
                    "slug": "dns.js#createDnsAdapter:rhs-nullish",
                    "kind": "branch",
                    "type": "branch",
                    "line": 216,
                    "column": 59,
                    "arms": [
                        {
                            "arm": 1,
                            "line": 216,
                            "column": 20,
                            "endLine": 216,
                            "endColumn": 31,
                            "hits": 3
                        },
                        {
                            "arm": 2,
                            "line": 216,
                            "column": 59,
                            "endLine": 216,
                            "endColumn": 72,
                            "hits": 0
                        }
                    ]
                }
            ]
        }
    ]
}
```

The model does not repeat itself: an uncovered arm is simply one with
`hits === 0`, so there is no second `missingArms` field that could disagree
with the first. Labels are assigned once and shared with the Markdown, so
`G6` means the same gap in both files. `uncalledFunctions` is a list of
`{ name, line }` — the raw function counter, with no snippet attached, which is
why the Markdown adds the `see` / `nothing to print` hint itself.

`hash` is the field `--baseline` and `--annotations` match on; `slug` is the
same identity without the hash and is what a `match` entry can name.
`numbering` states the convention once instead of repeating it per gap, because
mixing 1-based lines with 0-based columns is the single most reliable way to
read a report one line off. With `--baseline`, the document also carries a
`diff` object with `mode`, `new`, `closed`, `open` and `accepted`.

`schema` is bumped when the shape changes incompatibly. Version 2 added
`hash`, `slug` and `numbering`; a version-1 file still reads, and its gaps are
matched by line number with the approximate warning described above.

### Ordering

`--sort` controls the file order, and therefore the `G` numbering:

- `alpha` (default) — by display path;
- `gaps` — most gaps first, then alphabetically;
- `percent` — lowest statement coverage first, files without statements last.

Labels are per-run in every mode. If you reference them in a PR, pin
`--sort alpha` — or cite the `id`, which does not move at all.

## Safety guarantees

- **Pre-flight validation.** The report must exist and be a regular file; every
  flag value is parsed and every path check runs before anything is opened for
  writing, with the flag name in the message.
- **No silent overwrites.** An existing `--output`, `--json` or
  `--write-baseline` file is left intact unless `--force` is given.
- **No collisions.** `--output`, `--json` and `--write-baseline` must all
  differ from the coverage report path and from one another. `--write-baseline`
  and `--json` are refused as a pair outright: they write the same bytes, so
  two names for them is a mistake, not a feature.
- **Tolerant provenance.** Missing git, a detached HEAD, or a source file that
  is not on disk degrade the report; they never fail the run.
- **A malformed baseline degrades.** Every field of the baseline and the
  annotation file is read defensively: a missing `gaps` array, a gap without a
  hash, a function without a line. Such a file produces a smaller comparison,
  never a crash and never an invented gap.
- **Clean errors.** Failures exit with code `1`, print no stack trace, and
  prefix the message with the command name. `--source` is the one flag that
  lists candidates, so its message spans several lines.

## Programmatic API

```js
import {
    readReport,
    selectFiles,
    buildFileReport,
    sortFiles,
    sumTotals,
    labelGaps,
    assignLabels,
    decorateLabels,
    buildReport,
    groupRegions,
    renderRegion,
    analyzeFile,
    collectFunctionSpans,
    mergeLineRanges,
    armDescriptors,
    isPhantomLine,
    enclosingFunction,
    expandThroughJsdoc,
    snippetWindow,
    matchOperator,
    sliceSource,
    scanDirectives,
    readIgnores,
    judgeIgnores,
    summarizeIgnores,
    readAnnotations,
    emptyAnnotations,
    applyAnnotations,
    summarizeAnnotations,
    readBaseline,
    buildModel,
    writeModel,
    readProvenance,
    checkFreshness,
    SCHEMA_VERSION,
} from '@supercat1337/coverage-to-markdown/json-report';
```

The main pipeline, in the order the CLI runs it:

```js
import {
    readReport,
    selectFiles,
    buildFileReport,
    sortFiles,
    sumTotals,
    labelGaps,
    buildReport,
} from '@supercat1337/coverage-to-markdown/json-report';

const report = readReport('coverage/coverage-final.json');
const files = sortFiles(
    selectFiles(report, 'src/index.js').map(path => buildFileReport(path, report[path], false)),
    'alpha'
);

// G1..GN, then slug and hash, then the recorded decisions.
const { labeled, unused } = labelGaps(files);

const markdown = buildReport({
    title: 'Coverage gaps',
    reportDisplay: 'coverage/coverage-final.json',
    scopeText: '1 file',
    files,
    labeled,
    totals: sumTotals(files),
    contextLines: 2,
    maxLines: 80,
    highlight: 'comment',
    provenance: { revision: null, dirty: [], generated: null },
    unusedAnnotations: unused,
});
```

Notes on the pieces:

- `analyzeFile(filePath, entry)` returns `{ totals, gaps, reasons, uncoveredFunctions, functions }`
  for one entry of the raw JSON, without touching the file system.
- `buildFileReport(filePath, entry, absolutePath)` adds the source text, its
  SHA-256, the ignore directives and their verdicts, and the
  `closing punctuation only` flag. It never changes which gaps exist.
- `labelGaps(files, annotations?)` is the whole labelling chain in one call, and
  the three passes are not interchangeable:

  `assignLabels` — `G1..GN`, per run, for the conversation;
  `decorateLabels` — `slug` and `hash`, stable across runs;
  `applyAnnotations` — the recorded decision, matched against the stable ids.

  Annotations are applied last because they match on `hash`/`slug`, and to the
  decorated list rather than to files because a decision belongs to a gap, not
  to a file.
- `readAnnotations(path)` and `emptyAnnotations()` are how the CLI decides
  whether a decisions file exists at all; the second is what a missing file
  degrades to.
- `collectFunctionSpans(fnMap)` extracts function spans, used to cut snippets.
- `enclosingFunction(spans, line, minSpan)` returns the narrowest useful span
  around a line, or `null`.
- `armDescriptors(file, gap)` returns one `{ role, operand }` per arm, with the
  operator recovered from the source.
- `scanDirectives`, `readIgnores` and `judgeIgnores` are the ignore-comment
  pipeline, split so that "what is claimed" and "did it work" stay separate
  questions.
- `readBaseline(path)` reads a model written by `--json`; `buildModel(...)` and
  `writeModel(...)` produce that model, and `SCHEMA_VERSION` is its current
  version.
- The staleness check, `checkFreshness(reportPath, files)`, is exported from
  this entry point. Omitting `freshness` in `buildReport` keeps the silent
  default, so pass the result explicitly to surface stale coverage in a
  custom report.

## Integrating with coverage tools

### `c8`

```bash
npx c8 --all --reporter=json ava
covgaps
```

`--all` matters: without it only files that at least one test loaded appear in
the report, so a new module with no test simply disappears and the total stays
at 100 %.

A `.c8rc.json` that makes the number meaningful:

```json
{
    "all": true,
    "perFile": true,
    "include": ["src/**/*.js"],
    "exclude": ["**/*.test.js", "**/*.spec.js"],
    "reporter": ["text", "json", "html"],
    "checkCoverage": true,
    "lines": 100,
    "functions": 100,
    "statements": 100,
    "branches": 95
}
```

- `perFile: true` is what makes each file responsible for its own number;
  without it a well-covered file hides a neighbour at zero.
- Statements, functions and lines are safe at 100 %. Branches usually are not:
  `c8` derives them from V8 block ranges, so implicit `else` blocks, class
  fields and some `default` cases produce arms that cannot be executed. Gating
  those at 100 % only produces `c8 ignore` comments, which is why 95 % is the
  default here.
- Verify the key names against `npx c8 --help` on your version; they have
  changed between majors.

`cov2md` still has a place: when someone else's coverage output gives you only
line numbers, or when you want a narrower document for a single file.

### `nyc` / `istanbul`

```bash
npx nyc --reporter=json npm test
covgaps coverage/coverage-final.json
```

The JSON format is the same, so `covgaps` reads `nyc` output unchanged. `nyc`
reports real `if` / `switch` / `cond-expr` branch types rather than the generic
`branch` from `v8-to-istanbul`, so the arm descriptions are more precise there.

## Limitations

- **Branches from `c8` are heuristic.** `c8` has no branch instrumentation; it
  derives branches from V8 block coverage. Some reported arms correspond to
  code that has no written text (implicit `else`, `catch`, class fields,
  destructuring defaults). The report flags such arms as phantom lines, but it
  cannot decide for you whether a test is possible.
- **A branch on a blank line inside an uncovered block is dropped.** The block
  already says "never executed" and the code is right above it, so the second
  bullet would only restate it. The phantom note covers branches outside a
  block; inside one, silence is deliberate.
- **`nothing to print` is not an error.** It means no region covers the
  function's body: an empty callback, a duplicate `fnMap` entry for one arrow,
  or a function shorter than the eight lines a snippet window requires.
- **The `says` fragment is a heuristic.** It is the first quoted string of four
  or more characters on the uncovered lines, with line comments removed. A
  message assembled from several pieces, or written with template literals,
  will not be found.
- **Allman-style braces are not recognised** by the `catch` / `finally` marker.
  The keyword is read from the same line as its opening brace; a brace on its
  own line is not followed upwards, so such a block is reported with no clause
  marker.
- **An `operand of` role always reduces to `lhs-operand` / `rhs-operand` in the
  id.** The prose bullet recovers the operator correctly (`right operand of
  ??`), but `armDescriptors` writes it wrapped in backticks and the short-role
  table is keyed by the bare operator, so the lookup misses and the slug falls
  back to the side. The table is in place and unused. It is not switched on
  because that would change the id of every operand gap in every existing
  baseline and annotation file — a silent "1 closed, 1 new" for code nobody
  touched. A future major version may fix it.
- **Ignore directives are judged, not obeyed.** `covgaps` reports the lines a
  directive claims and whether the report contradicts it; it does not
  re-implement `c8`'s comment rules, and it does not remove anything from the
  coverage numbers. Those are decided by `c8` before the JSON is written.
- **`next N` is read as lines, not statements.** `c8` counts statements; this
  tool cannot, so the range is inferred and every marker it produces says
  `ignored (inferred)` rather than `ignored`.
- **Snippets need the source on disk.** The report carries absolute paths, so a
  file generated on another machine will not be readable. Line numbers and
  branch tables still work; snippets are omitted with a note.
- **Multi-line template literals** (`cov2md`): the inline `// <n>` comment is
  appended as plain text. If a snippet lands inside a multi-line template
  literal, the comment becomes part of the string value.
- **CRLF** (`cov2md`): trailing `\r` characters are stripped before the
  line-number comment is appended, so Windows-formatted files render correctly.
- **Out-of-bounds ranges** (`cov2md`): a range that starts after the end of the
  file produces an empty fence rather than an error. This matches coverage tools
  that occasionally report phantom lines.

# `covmap` — the index

```bash
npx c8 --all --reporter=json ava
covmap
```

```text
covmap: wrote index
  input:  /abs/path/coverage/coverage-final.json
  output: /abs/path/covmap.md
  scope:  14 file(s)
  gaps:   27
```

# covmap schema 1 · one gap per line · anchor = confirm at the line, or search the span when the tree is dirty · `⟵ after` disambiguates a repeated line

27 gaps · 6 files · stmts 6403/6404 (100%) · br 1355/1361 (99.6%) · fn 112/112 (100%)
dirty 6 · fresh

## src/core/engine.js · 2 gaps

- e4c1a9d7 · 216 · in `createDnsAdapter` 208–240 · right operand of `??` (`'Unauthorized'`) never executed · anchor `?? 'Unauthorized'`
- 20049b90 · 231 · in `createDnsAdapter` 208–240 · else side (`fallback`) never executed · anchor `} else {` ⟵ after `if (!item) continue;`
```

Names, ids and line numbers in those two blocks show the shape; they are not
output from this repository. The counts are the contract: `gaps` in the summary
is `labeled.length`, and the header's `N gaps` is the same number.

## Why this is a third command and not a flag

`--index` on `covgaps` would have worked. It would also have made one flag
responsible for two documents with different sizes and different readers. The
report is read once, by a human, and its prose can be improved whenever somebody
has a better sentence. The index is read by someone who already has the code in
hand — an id pasted into a commit message, a line handed to an agent — and what
they need from it is that the facts arrive in the same order every time.

Two separate commands let each of them move at its own speed. That is a claim
about the documents, not a promise about a frozen format. `schema 1` in the
first line labels these bytes so a reader can tell them from another tool's; it
is not a compatibility contract. Nothing reads the number back, so it is not
bumped when a clause is added, and two documents carrying it are not promised to
print the same fields. What the split buys is that the report's prose can be
rewritten, and the index can grow a sixth absence, without a migration — there
is no parser on either side to keep in step.

The size argument is the other half. `covgaps` prints a function per gap: its
length is `O(lines of source)`, and a two-hundred-gap report over a real
codebase is not one message. The index is `O(gaps)` — nothing in it grows when
a function does.

## When to use it

Use `covmap` when the reader **already has the sources** — attached to the
conversation, open in an editor, or readable by an agent standing in the
repository — and needs to know where to look and what is wrong. Use `covgaps`
when the reader does not, or when the report is going into a PR where nobody
will open the code.

The index does not replace the report; it changes the question. The report
answers "show me the code that did not run". The index answers "which of these
twenty-seven things do I do first", and leaves fetching the code to whoever is
going to change it.

## CLI

```text
covmap [coverage.json] [options]
```

The report path may be a positional argument or `-i/--input`, but not both, and
not twice: two positionals are an error rather than a silent pick of the first.
The default is `coverage/coverage-final.json`, the same file `covgaps` reads.

### Options

| Flag                   | Short | Description                                                     | Default                        |
| ---------------------- | ----- | --------------------------------------------------------------- | ------------------------------ |
| `[coverage.json]`      |       | Path to the istanbul/c8 JSON report                             | `coverage/coverage-final.json` |
| `--input <path>`       | `-i`  | Same as the positional argument                                 |                                |
| `--source <path>`      | `-s`  | Keep one file: a path as it appears in the report, an absolute path, or the tail of a path | all files |
| `--output <path>`      | `-o`  | Index file to write                                             | `covmap.md`                    |
| `--baseline <path>`    |       | Compare with a model written earlier by `covgaps --json`        | off                            |
| `--annotations <path>` |       | Read recorded decisions from this file                          | `.coverage-gaps.json`          |
| `--sort <mode>`        |       | File order: `alpha`, `gaps`, `percent`                          | `alpha`                        |
| `--max-anchor <n>`     |       | Target length of an anchor fragment, in characters; at least 8  | `48`                           |
| `--no-anchor`          |       | Omit the anchor column                                          | off                            |
| `--no-git`             |       | Skip the dirty count; the header then says `clean`              | off                            |
| `--force`              | `-f`  | Overwrite the output file if it exists                          | off                            |
| `--quiet`              | `-q`  | Suppress the success summary                                    | off                            |
| `--help`               | `-h`  | Show usage and exit                                             |                                |
| `--version`            | `-v`  | Print the version and exit                                      |                                |

A bare file name works in `--source` only while one file ends that way. A name
shared by two files is refused with both paths listed, and a name that matches
nothing is refused with a preview of what the report holds — guessing would
either pick the wrong file or silently narrow the index to nothing.

`--anchor` and `--git` are also accepted, as the positive forms of the two
`--no-` flags. Neither changes anything — the positive form is the default —
and the help text names only the negations for that reason. They exist so that a
command line written against either spelling keeps working.

There is no `--json` and no `--write-baseline`. The model is written by
`covgaps --json` and read here through `--baseline`; two commands writing one
schema is two places for it to drift, and the schema is the only thing both
readers agree on.

There is also no `--context`, `--max-lines`, `--highlight` or
`--absolute-path`. Every one of those exists to shape a snippet, and this
document has no snippets. A flag that cannot change the output teaches the
reader a lie about what the command does.

### Guards

Everything is checked before anything is read or written, and every message
names the flag or the path that produced it:

- the report must exist and be a regular file, or the run stops with the command
  to generate one;
- `--output` must not resolve to the report path, even with `--force` — the
  report is what the next line reads;
- the output directory must already exist; it is never created, so a typo in
  `-o` fails instead of scattering directories;
- an existing output file is left intact unless `--force` is given;
- `--sort` must be one of `alpha`, `gaps`, `percent`, and `--max-anchor` an
  integer of at least 8;
- an empty path value (`--output ''`) is refused as an empty path, not as an
  `ENOENT` on a file called nothing.

Failures exit with code `1`, print no stack trace, and prefix the message with
`covmap: error:`.

### Examples

```bash
# The whole project
covmap

# One file, when a report pointed at it
covmap -s src/json-report/branches.js

# An index without anchors, for a diff of two runs
covmap --no-anchor --baseline baseline.json

# A committed artifact that does not change unless coverage does
covmap -o covmap.md --no-git
```

## One line, clause by clause

```text
- b2c3d5e6 · 118 · in `renderGapLine` 96–140 · else side · anchor `} else {` ⟵ after `if (!item) continue;`
```

| Clause                        | Meaning                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------- |
| `b2c3d5e6`                    | the stable id — the only field that survives a reformat and a rename           |
| `118`                         | the line; a block prints `44–51`, and `42,7` adds a column when two gaps share the line |
| `in \`renderGapLine\` 96–140` | the owning function and its span, from `fnMap` — the range the anchor is searched in |
| `else side`                   | the kind and the arm, named rather than counted                               |
| `anchor \`} else {\``         | a fragment that occurs in the source, so the reader can confirm the place      |
| `· known` / `· owed a test`   | the recorded decision, compressed to the one word that changes what to do      |

`in module scope` is a shorthand, and it covers three cases: module-level code,
an arrow in a class field, and a v8 location that belongs to no function. The
report spells all three out in its legend; this index cannot, because it is one
line per gap and a fourth clause would push the line it decorates off the
screen. What it can do is name the conclusion a reader acts on — the code runs
when the module loads, or there is no function to name — and leave the
distinction to the document that has room for it.

An earlier version of this file called `no enclosing function` false. It is not:
that is exactly what a null owner means, which is why the report prints it.

Exactly one clause carries the word `block`. Everything else is a branch, so the
absence of that word is the marker and no `branch ·` prefix is printed:

| Kind clause                       | What it tells you                                              |
| --------------------------------- | --------------------------------------------------------------- |
| `block 4 stmts`                   | a dead range, and how big it is                                 |
| `block 1 stmt · punctuation only` | the block is a `}` — real data, nothing to test                 |
| `then side`                       | the arm that never ran, named from the operator or the line     |
| `right operand of ?? ('Unauthorized')` | the operator recovered from between the arms               |
| `(\`: String(error)\`)`           | one arm, no name for it, and the source text that identifies it |
| `arms 2, 3 of 3`                  | several arms, listed by index                                   |
| `no arm ever executed`            | the whole branch is dead — a different fix from a half-tested one |
| `arm never executed`              | one arm, no name and no source line below it to recover one     |
| `arm 5 of 3`                      | a hand-written model named an arm that does not exist           |
| `· phantom`                       | the reported line holds no code; v8 artefact                    |

The kind of a branch is decided in one place, `src/json-report/kind.js`, shared
with `covgaps`. The two documents word a gap differently — one is a sentence,
the other a column — but they no longer disagree about which arm it is. That
disagreement is how `arm 1 of 1` stayed in the report after being removed from
the index: wording shows up in a diff, a judgement does not.

## The anchor

The anchor is the one field a reader can check without trusting the tool,
because it can be found by searching the file they hold. It answers a different
question from the line number beside it:

- the **address** says where the gap is;
- the **anchor** says _is this the line, and is this the same version of it_.

On a clean tree with a fresh report the address is exact and the anchor only
confirms. The anchor earns its place in the one case the address cannot survive:
a file edited after the coverage run, where the line has moved and the text has
not.

It is cut to `--max-anchor` characters **without an ellipsis**. A fragment
ending in `…` is no longer a fragment of the line it came from and can no longer
be found by searching for it — which is the only reason it is printed at all.

Every shape that carries text goes through the same prefix: `anchor`, then
` (N)` only when the fragment was taken below the address, then the quoted key.
The index always says which shape it is:

| Shape                                                                    | When                                                             |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `anchor \`} else {\``                                                     | the text occurs once inside the span                              |
| `anchor \`} else {\` ⟵ after \`retry();\``                                | the text repeats, but the line above it does not                  |
| `anchor \`continue;\` · ambiguous (2 in span) · also 121`                 | the text and its neighbour both repeat — no fragment distinguishes them |
| `anchor ? (no source)`                                                    | there is no source to read: the file is not on disk               |
| `anchor ? (no text)`                                                      | the file was read, and the gap line and the three below it hold nothing worth quoting — a brace, a blank, or the end of the span |
| `anchor ? (span outside source)`                                          | the file was read and the span this report names holds no line of it — usually a file that shrank after the coverage run |

The last three are three different claims and print three different strings.
They used to be one word: `(no source)` covered a missing file, a brace, and a
span past the end, so a reader was told to go and find a file that was open in
front of them. The action is the same in all three cases — stop trusting the
address, regenerate — which is why they are three kinds of absence and not three
paragraphs of advice.

Uniqueness is checked against the **span**, not the file. `} else {` appears
twenty times in a file of twenty functions and once inside the function the gap
belongs to, and the span is what the reader searches — it is already in the
line, as `in renderGapLine 96–140`.

When no function owns the gap the span becomes the **whole file**: the line says
`in module scope` with no numbers, and uniqueness is real rather than trivially
true inside a one-line span. That is also why a module-scope gap occasionally
comes back `ambiguous` where the same text inside a function would not: the
search area is the file.

`--max-anchor` is a **target, not a cap**. Cutting can manufacture a collision
that the text does not have: three consecutive guards that differ only at column
74 become one string at a width of 48, and the ladder would then honestly report
`ambiguous` about three perfectly distinct lines. When the short cut collides,
the whole uncut line is tried once. The retry is the whole line rather than
twice the width because doubling is a constant fitted to one example — it worked
there only because 96 happened to pass column 74, and a test at width 20 showed
the rule had been fitted to the case that produced it. If two whole lines inside
one span are identical, no fragment of them ever will tell them apart, and the
ambiguity is real.

The `⟵ after` form is common rather than exotic. The ladder reaches `ambiguous`
only when the text _and_ the line above it both repeat inside one span, so a
duplicated statement usually resolves at the pair. `--no-anchor` drops the
column entirely; `--max-anchor` below eight characters is refused, because an
anchor that short stops distinguishing anything and starts repeating the line
number.

## Ids, not `G`

The index prints no `G1..GN` labels once a gap has an id. That is deliberate and
it is the one place where it diverges from the report on purpose.

`G` labels are assigned to the files that are **in the run**. `--source` narrows
the run to one file, so the labelling restarts: the gap that was `G6` in the
full report becomes `G1` in the one-file index. A reader who says "fix G6" after
seeing both has named two different gaps.

The id does not have that problem. It is built from the file name, the owning
function, the role of the arm and an ordinal — never from a line number or a
column — so it is the same string in both runs. It is printed first in the line
for exactly that reason: it is the field to quote back.

There is one fallback, and it is visible rather than silent: when a gap carries
no `hash` the line starts with its label, as in `- G1 · 44 · …`. `decorateLabels`
runs in every CLI path, so this is reachable only through the programmatic API
or a hand-made model — and an index line whose first field cannot be quoted back
is worse than one that admits it has no id.

When an annotation matches, the line gains `· known` or `· owed a test`. The
reason itself stays in `.coverage-gaps.json`: here the reader needs to know
whether to touch the gap, not why somebody once decided not to.

## The header

```text
27 gaps · 6 files · stmts 6403/6404 (100%) · br 1355/1361 (99.6%) · fn 112/112 (100%)
dirty 6 · fresh
```

Two lines, deliberately. They carry what a reader asks before reading any gap:
how much is there, and can the line numbers be trusted.

- **`6 files`** counts files that hold a gap. A file in scope with nothing wrong
  is not part of the map — the report already lists it, and the index is not a
  scope listing.
- **`dirty 6`** is the count of changed files from `git status --porcelain`. The
  names are not printed: in a conversation the reader has just run the command,
  and `dirty 6` is enough to know that a line number may have moved.
- **`fresh` / `stale 2`** is the result of the staleness check against the
  report's own timestamp.
- **`since 2 closed · 0 new · 27 open`** appears with `--baseline`.
- **`known 12 · owed 4`** appears when annotations matched.

`Revision` and `Generated` are absent on purpose. In a message they cost a line
each and answer nothing — the reader has just run the command. They stay in
`covgaps`, where the document is read later, by someone who was not there.

An annotation entry that matches no gap is a warning line of its own:

```text
! 1 annotation matches no gap — a recorded decision stopped applying
```

That is not a comment about the code but about the decisions file, and it is
invisible in every other view of the data.

## Granularity: what `br` counts depends on the producer

Two tools write `coverage-final.json`, and they do not describe the same thing.

**`nyc` / istanbul instrumentation** writes arms. An entry in `branchMap` is a
construct — `if`, `binary-expr`, `cond-expr`, `switch`, `default-arg` — with two
or more locations and a counter for each. `br 1355/1361` then means "1355 of
1361 arms executed", and the index can name the missing one: `then side`,
`right operand of ??`.

**`c8`** writes V8 block coverage. Every entry carries the literal type
`branch`, exactly one location and one counter, and the arms of one `if` are
several entries sharing a line. Verified on a file holding `? :`, `??` and `if`:
three constructs, seven entries, every one of them shaped that way. On such a
report `br` counts blocks that ran at least once, and there is no arm to number
— so the index names the block by the source text between two positions,
`(\`: String(error)\`)`, rather than by a position it does not have.

The practical consequences:

- a `br` percentage from `c8` is **not comparable** with one from `nyc`, even on
  the same code;
- the operator names (`right operand of ??`) appear only on istanbul-instrumented
  input;
- on `c8` input the slug of a one-block branch is `all-arms`, which reads as "the
  whole branch is dead" and means "one of several blocks sharing this line did
  not run". The slug is left as it is because it feeds `gapHash`, and changing
  it would invalidate every annotation for code nobody touched. The prose and
  the kind clause say the true thing; the id stays conservative.

Regenerate the report with the command in the quick start rather than editing it
in place: an index taken from a report of unknown provenance cannot say which of
the two models it is describing.

## Decisions: two flags, two answers

`--annotations` and `--baseline` both name a file, and they behave differently
when it is missing. That is deliberate.

A CI script passes `--annotations .coverage-gaps.json` unconditionally, and a
fresh checkout has no decisions file. That is not a refusal: the run succeeds,
nothing is claimed that did not happen, and the `known …` clause simply does not
appear. A repository that has never recorded a decision should not carry a header
line announcing that it recorded none.

`--baseline` is the opposite. Naming a baseline is asking for a comparison; if
the file is not there, the comparison cannot happen, and an index that quietly
omits `since … closed` would look like a clean run. So it refuses, with the path
in the message. It refuses for the same reason when the file is not JSON, or has
no `files` array — a coverage report passed by mistake tastes exactly like a
missing baseline, and the message says so instead of reporting every gap as new.
Fields *inside* a well-formed baseline are read defensively: a gap without a
hash, a function without a line. Such a file produces a smaller comparison, not
a crash.

`covgaps` behaves the same way on both flags, for the same reasons.

## Never called functions

A function whose counter is zero has no arm, no block and no stable id, so it
cannot carry an index line without inventing an identity for something that has
none. It is listed at the end instead:

```text
## never called

- src/json-report/diff.js:162 · `resolve`
- src/json-report/provenance.js · `ghost` · line unknown
```

The name and the line are everything the report actually knows. `line unknown`
is not a placeholder for a missing number: `fnMap` wrote no location for that
entry, and saying so is cheaper than guessing.

## Limitations

- **There is no code in it.** That is the format, not an omission. A reader who
  does not have the sources needs `covgaps`; the index will send them to a file
  they cannot open.
- **`ambiguous` anchors happen.** When two whole lines of one span are identical
  and their neighbours are identical too, the index gives the line number and
  the other location instead of printing a fragment that matches three places.
  Expect it in long `switch` bodies and generated code.
- **`anchor ? (no source)` means the file is not on disk.** The anchor is read
  out of the source the tool holds, so it cannot be missing from a file that was
  read. Its absence means the file was not there — the report came from another
  machine, or was generated in a container. The two neighbouring absences are
  different claims and print differently: `(no text)` means the file was read
  and there is nothing on those lines to quote, and `(span outside source)`
  means the file was read and the span does not reach into it. Neither of them
  sends the reader to the filesystem.
- **`--no-git` reports the tree as clean**, which is a claim, not a measurement.
  Use it when git is unavailable and the reader should not be told the tree is
  dirty; do not use it to silence a dirty tree. The same line is what an absent
  `dirty` list prints without the flag, so the two states are indistinguishable
  in the document — by design, and it is why the flag is worth saying out loud
  in a command.
- **Not every report is an arm report.** On `c8` output the index describes
  blocks, `br` counts blocks, and the operator names do not appear at all. See
  *Granularity* above: the same number means a different thing depending on
  which tool wrote the file.
- **The id follows the role, not the code.** A recovered operator reaches the
  id: `right operand of \`??\`` is `rhs-nullish`, `right operand of \`&&\`` is
  `rhs-and`, and the table of twenty operators is reached rather than dead. What
  still collapses is a `c8` one-block branch, whose slug is `all-arms` — it
  reads as "the whole branch is dead" and means "one of several blocks sharing
  this line did not run". That one stays: it feeds `gapHash`, and changing it
  would invalidate every annotation for code nobody touched. The prose tells the
  truth; the id is conservative.

## License

MIT © Albert Bazaleev
# Coverage gaps

Report: `coverage/coverage-final.json`

Scope: `src/json-report/ids.js` · 1 file

Revision: `60f532f`
Dirty: 50 file(s) — tests/ 23 · src/json-report/ 20 · ./ 4 · tests/cli/ 2 · src/covmap/ 1

Generated: `2026-12-07T20:50:45.967Z`

Ignore directives: 1 directive · 1 applied

| Metric | Covered | Total | Percent |
| --- | ---: | ---: | ---: |
| Statements | 278 | 279 | 99.6 % |
| Branches | 45 | 46 | 97.8 % |
| Functions | 8 | 8 | 100 % |

## Files in scope

| File | SHA-256 (12) | Statements | Branches | Functions | Gaps |
| --- | --- | ---: | ---: | ---: | ---: |
| `src/json-report/ids.js` | `5413393e088e` | 278/279 | 45/46 | 8/8 | 1 |

A file whose hash matches the source you have is the one this report describes. A `0/0` row means the file has no executable statements.

Gaps: 1 (1 line block covering 1 statement, 0 branches)

> **1 uncovered branch has no bullet:** it sits on a line that an uncovered block already covers. Testing the block closes it too; where that block is a blank line, the branch is a v8 range artefact and there is nothing to test.

## How to read this file

- Gap labels `G1`, `G2`, ... are assigned per run and shift when lines change; use the `id` at the end of each bullet when you need a name that does not.
- Each bullet ends with `id a1b2c3d4`: a stable name built from the file, the enclosing function and the branch role, and never from a line number. `G1` is for this conversation; the id survives a reformat and is what a ticket or an ignore comment should cite. An edited error message keeps the same id, because the text is not part of it.
- `// 176 ← UNCOVERED` — the line never executed.
- `// 12 ← BRANCH` — the line holds a branch with at least one arm that never executed. An arm index, as in `BRANCH 2/3`, is added only where two branches share one line.
- `// 12 ← ignored` — the line is inside a `c8 ignore start`/`stop` pair, so its absence from the counts is deliberate. `← ignored (inferred)` means the line falls in a `c8 ignore next` range instead, where the extent is inferred from the line count and may be off by one.
- Gap bullets read `line 343`; the 0-based column is added as `col 22` only where two gaps share a line and it is the only thing telling them apart.
- A block bullet may end with `says `…`` — the first string literal inside the uncovered lines. It is usually the error message, which is both the meaning and the best key to grep for in the tests.
- A block bullet marked `closing punctuation only` is a `}` or `);` line that v8 reports as a statement of its own — usually the brace of a `catch` whose body an ignore directive excluded. There is nothing to test on that line; the decision, if any, sits one line above.
- A block bullet marked `blank line, no code` covers a line that holds nothing — v8 marks the boundary of a range and `v8-to-istanbul` writes it as a statement of its own. The count is real; there is nothing on the line to test.
- `· in `catch`` and `· in `finally`` mark a gap inside those clauses. They are the two cases that split into "a negative test is missing" and "unreachable by contract": decide which before writing code.
- A heading that says `no enclosing function` marks a gap that no span in `fnMap` covers: an arrow in a class field, module-level code, or a location v8 reported on a line that belongs to no function. It states where the gap is, not what to do about it: a short function is still named, because ownership does not depend on the snippet being long enough to read.
- `Never called:` names functions whose call counter is zero. A function the document prints already is cited by its gap labels; one marked `nothing to print` has no uncovered statement or branch in its body, so there is no snippet to expect.
- Gaps that share one snippet are listed under a single heading, so `G13–G16` means four gaps inside the same window; the code is printed once, under the list.
- Snippets are cut to the enclosing function taken from `fnMap`, expanded upwards through its JSDoc block, and capped at 80 lines; anything cut is reported as "Lines a–b omitted", and the heading then says `(excerpt)`.
- Branch arms are numbered from 1. The role names the half of the statement that never ran — `then side`, `else side`, `catch block` — recovered from the operator between two arms when there is one, and from the line itself otherwise. When neither can be read, the arm keeps its index, as in `arm 2 of 3`.
- This document is deliberately human-oriented. Pass `--json <path>` to write the same gaps as a separate JSON file.

## `src/json-report/ids.js`

Statements 278/279 (99.6 %) · Branches 45/46 (97.8 %) · Functions 8/8 (100 %)

### G1 · in `shortRole` · lines 132–187

- **G1** line 176 · block · 1 statement never executed · blank line, no code · id `75d1f92b`

```js
/** // 132
 * Short word for an arm role. // 133
 * @param {import('./types.js').ArmDescriptor | undefined} descriptor // 134
 * @returns {string} // 135
 */ // 136
export function shortRole(descriptor) { // 137
    if (descriptor === undefined) { // 138
        return 'arm'; // 139
    } // 140
 // 141
    const role = descriptor.role; // 142
    const known = SHORT_ROLES[role]; // 143
    if (known !== undefined) { // 144
        return known; // 145
    } // 146
 // 147
    const numbered = /^arm (\d+) of (\d+)$/.exec(role); // 148
    if (numbered !== null) { // 149
        return 'arm-' + numbered[1] + '-of-' + numbered[2]; // 150
    } // 151
 // 152
    const switchCase = /^case (\d+)$/.exec(role); // 153
    if (switchCase !== null) { // 154
        return 'case-' + switchCase[1]; // 155
    } // 156
 // 157
    const operand = /^(left|right) operand of (.+)$/.exec(role); // 158
    if (operand !== null) { // 159
        const side = operand[1] === 'left' ? 'lhs' : 'rhs'; // 160
        // `armDescriptors` writes the operator wrapped in backticks — the prose // 161
        // bullet reads "right operand of `??`" — while `OPERATOR_SLUGS` is keyed // 162
        // by the bare operator. The lookup never matched, `slugify` reduced the // 163
        // wrapped text to '', and every operand role landed on `-operand`: // 164
        // `rhs-nullish` was produced by no input. Unwrapping renames the id of // 165
        // every operand gap in a baseline — the whole cost, paid once. // 166
        const bare = operand[2].replace(/`/g, ''); // 167
        const operator = OPERATOR_SLUGS[bare] ?? slugify(bare); // 168
        return operator.length > 0 ? side + '-' + operator : side + '-operand'; // 169
    } // 170
 // 171
    const chained = /^(left|right) side of optional chaining$/.exec(role); // 172
    if (chained !== null) { // 173
        return (chained[1] === 'left' ? 'lhs' : 'rhs') + '-optchain'; // 174
    } // 175
 // 176 ← UNCOVERED · BRANCH
    /* c8 ignore start -- unreachable tail: every role `armDescriptors` produces // 177
       is matched above. The region must open before the prose as well as before // 178 ← ignored
       the statement: v8 reports the whole uncovered run from the closing brace, // 179 ← ignored
       comments included, as consecutive statements — which is why placing the // 180 ← ignored
       directive next to the `return` alone left eight lines uncovered. */ // 181 ← ignored
    // Every role `armDescriptors` produces is matched by a rule above; this tail // 182 ← ignored
    // exists for a role added there and forgotten here, and a slug is more // 183 ← ignored
    // useful in a baseline than the bare word `arm`. // 184 ← ignored
    return slugify(role) || 'arm'; // 185 ← ignored
    /* c8 ignore stop */ // 186
} // 187
```

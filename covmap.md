# covmap schema 1 · one gap per line · anchor = confirm at the line, or search the span when the tree is dirty · `⟵ after` disambiguates a repeated line

32 gaps · 7 files · stmts 8061/8088 (99.7%) · br 1689/1714 (98.5%) · fn 198/198 (100%)
dirty 50 · fresh

## src/covmap/anchor.js · 9 gaps

- ba060a25 · 85 · in `anchorLine` 82–90 · then side · anchor `if (usable(sourceLines[n - 1] ?? '')) {`
- a167b37a · 105 · in `occurrences` 101–114 · then side · anchor `if (key.length === 0) {`
- dde6130f · 106–107 · in `occurrences` 101–114 · block 2 stmts · anchor `return hits;` ⟵ after `if (key.length === 0) {`
- 58208537 · 109 · in `occurrences` 101–114 · then side · anchor `if (cut(sourceLines[n - 1] ?? '', width) === key`
- 8cfdae22 · 131 · in `pairOccurrences` 126–136 · then side · anchor `if (n > from && cut(sourceLines[n - 2] ?? '', wi`
- 22732a5a · 163 · in `attempt` 151–192 · (?? '') · anchor `const text = cut(sourceLines[at - 1] ?? '', widt`
- 6d44b095 · 180 · in `attempt` 151–192 · (?? '') · anchor `const candidate = sourceLines[n - 1] ?? '';`
- e76e1a19 · 181 · in `attempt` 151–192 · then side · anchor `if (!usable(candidate)) {`
- 644edb08 · 182–183 · in `attempt` 151–192 · block 2 stmts · anchor `continue;`

## src/covmap/cli.js · 8 gaps

- a878ca58 · 113 · in `summaryLine` 112–115 · (? label + ' ') · anchor `const padded = label.length >= LABEL_WIDTH ? lab`
- a8afcd03 · 170 · in `run` 145–299 · (? positionals[0]) · anchor `const reportArg = positionals.length === 1 ? pos`
- 624d1c1b · 228 · in `run` 145–299 · arm never executed · anchor `? readAnnotations(annotationsPath)`
- 991bcc88 · 243 · in `run` 145–299 · (: diffAgainst(labeled, files, baseline)) · anchor `const diff = baseline === null ? null : diffAgai`
- 219e610e · 282 · in `run` 145–299 · (: [summaryLine('baseline:', resolve(baselinePat…) · anchor `...(baselinePath === null ? [] : [summaryLine('b`
- e7e4e151 · 286 · in `run` 145–299 · then side · anchor `if (diff !== null) {`
- d03f2fc1 · 287–298 · in `run` 145–299 · block 12 stmts · anchor `process.stdout.write(` ⟵ after `if (diff !== null) {`
- 2c03ca7a · 306 · in module scope · (: String(error)) · anchor `const message = error instanceof Error ? error.m`

## src/covmap/render.js · 5 gaps

- 0c055785 · 203 · in `spanOf` 195–205 · (: 0) · anchor `const total = file.sourceLines ? file.sourceLine`
- 4a819d00 · 265 · in `addressNote` 261–269 · then side · anchor `if (gap.column !== null && (branchLines.get(gap.`
- a24d2890 · 410 · in `buildIndex` 368–454 · (?? []) · anchor `const items = byFile.get(file) ?? [];`
- ba4c697b · 411 · in `buildIndex` 368–454 · then side · anchor `if (items.length === 0) {`
- 108c3a26 · 412–415 · in `buildIndex` 368–454 · block 4 stmts · anchor `// The file has gaps but none of them was labell`

## src/json-report/cli.js · 7 gaps

- 935b8360 · 282 · in `run` 215–473 · then side · anchor `if (writeBaselinePath !== null && resolve(writeBaselinePath) === resolve(outputPath)) {`
- 7ce347b6 · 283–284 · in `run` 215–473 · block 2 stmts · anchor `throw new Error('--write-baseline must point at`
- 36f6794f · 285 · in `run` 215–473 · then side · anchor `if (jsonPath !== null && resolve(jsonPath) === resolve(reportPath)) {`
- af9708f9 · 286–287 · in `run` 215–473 · block 2 stmts · anchor `throw new Error('--json must differ from the cov`
- 810ccdd5 · 288 · in `run` 215–473 · then side · anchor `if (writeBaselinePath !== null && resolve(writeBaselinePath) === resolve(reportPath)) {`
- 3af9d648 · 289–290 · in `run` 215–473 · block 2 stmts · anchor `throw new Error('--write-baseline must differ fr` ⟵ after `if (writeBaselinePath !== null && resolve(writeB`
- fe2b830f · 480 · in module scope · (: String(error)) · anchor `const message = error instanceof Error ? error.m`

## src/json-report/ids.js · 1 gap

- 75d1f92b · 176 · in `shortRole` 137–187 · block 1 stmt · blank line, no code · anchor (177) `/* c8 ignore start -- unreachable tail: every ro`

## src/json-report/render.js · 1 gap

- 8d4bdce5 · 219 · in `renderGapLine` 187–270 · arm never executed · anchor `? ' · blank line, no code'`

## src/json-report/source.js · 1 gap

- 896697d9 · 167 · in `isBlankOnly` 156–172 · then side · anchor `if ((lines[n - 1] ?? '').trim().length > 0) {`

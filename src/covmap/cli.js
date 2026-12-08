#!/usr/bin/env node
// @ts-check

/**
 * `covmap` — the command-line front end for the index.
 *
 * Structurally the twin of `json-report/cli.js`: one `try`, one error prefix, no
 * stack frames, every guard before anything is opened. What differs is what it
 * writes — a map instead of a document — and the flags it therefore does not
 * have.
 */

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { emptyAnnotations, readAnnotations } from '../json-report/annotations.js';
import { diffAgainst, readBaseline } from '../json-report/diff.js';
import {
    buildFileReport,
    labelGaps,
    selectFiles,
    sortFiles,
    sumTotals,
} from '../json-report/files.js';
import { checkFreshness } from '../json-report/freshness.js';
import { readReport } from '../json-report/istanbul.js';
import { readProvenance } from '../json-report/provenance.js';
import { parsePathOption, parseSortOption } from '../json-report/args.js';

import {
    CLI_OPTIONS,
    DEFAULT_ANNOTATIONS,
    DEFAULT_MAX_ANCHOR,
    DEFAULT_OUTPUT,
    DEFAULT_REPORT,
    parseMaxAnchorOption,
} from './args.js';
import { buildIndex } from './render.js';

const COMMAND = 'covmap';

const VERSION = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
).version;

const USAGE = [
    COMMAND + ' — an index of uncovered gaps, without snippets',
    '',
    'Usage:',
    '  ' + COMMAND + ' [coverage/coverage-final.json] [options]',
    '',
    'One line per gap: id, line, owning function, kind and a searchable anchor.',
    'No code is printed, so the size of the document depends on the number of',
    'gaps and not on the length of the sources. Use `covgaps` when the reader',
    'does not already have the code.',
    '',
    'Options:',
    '  -i, --input <path>          Coverage report. Default: ' + DEFAULT_REPORT,
    '  -s, --source <path>         Only this file, or the single file this suffix names',
    '  -o, --output <path>         Index to write. Default: ' + DEFAULT_OUTPUT,
    '      --baseline <path>       Compare with a model written by covgaps --json',
    '      --annotations <path>    Recorded decisions. Default: ' + DEFAULT_ANNOTATIONS,
    '      --sort <mode>           alpha (default), gaps, percent',
    '      --max-anchor <n>        Longest anchor fragment. Default: ' + DEFAULT_MAX_ANCHOR,
    '      --no-anchor             Omit the anchor column',
    '      --no-git                Skip the dirty count',
    '  -f, --force                 Overwrite an existing output file',
    '  -q, --quiet                 Print nothing on success',
    '  -h, --help                  Print this text',
    '  -v, --version               Print the version',
    '',
    'The report may also be given positionally, but not together with --input.',
].join('\n');

/**
 * `parseArgs` config built from the flag table.
 *
 * The `no-` entries are declared rather than derived: `parseArgs` does not
 * invent them, and relying on `allowNegative` would make the flag work on some
 * Node versions and not others.
 * @returns {Record<string, { type: 'string' | 'boolean', short?: string }>}
 */
function parserOptions() {
    /** @type {Record<string, { type: 'string' | 'boolean', short?: string }>} */
    const options = {};

    for (const [name, spec] of Object.entries(CLI_OPTIONS)) {
        const typed = /** @type {{ type: 'string' | 'boolean', short?: string }} */ (spec);
        options[name] =
            typed.short === undefined
                ? { type: typed.type }
                : { type: typed.type, short: typed.short };
    }

    return options;
}

const LABEL_WIDTH = 8;

/**
 * One aligned line of the summary block.
 *
 * `padEnd` pads only *up to* the width, so a longer label comes back unchanged
 * and runs straight into its value. The explicit separator is not style:
 * without it the line reads as `baseline:/abs/path`, which looks like a scheme
 * rather than a field.
 * @param {string} label Already includes the colon.
 * @param {string} value
 * @returns {string}
 */
function summaryLine(label, value) {
    const padded = label.length >= LABEL_WIDTH ? label + ' ' : label.padEnd(LABEL_WIDTH);
    return '  ' + padded + value;
}

/**
 * Refuse to write over a file the user did not ask to replace.
 * @param {string} path
 * @param {boolean} force
 * @returns {void}
 */
function guardExisting(path, force) {
    if (existsSync(path) && !force) {
        throw new Error('Output file already exists: ' + path + '. Pass --force to overwrite it.');
    }
}

/**
 * Refuse an output path whose directory does not exist.
 * @param {string} path
 * @returns {void}
 */
function guardDirectory(path) {
    const directory = dirname(path);
    if (!existsSync(directory) || !statSync(directory).isDirectory()) {
        throw new Error('Output directory does not exist: ' + directory);
    }
}

/**
 * @param {string[]} argv
 * @returns {void}
 */
function run(argv) {
    const parsed = parseArgs({ args: argv, options: parserOptions(), allowPositionals: true });
    const values = parsed.values;
    const positionals = parsed.positionals;

    if (values.help === true) {
        process.stdout.write(USAGE + '\n');
        return;
    }
    if (values.version === true) {
        process.stdout.write(VERSION + '\n');
        return;
    }

    if (positionals.length > 1) {
        throw new Error(
            'Expected at most one positional argument, got ' +
                positionals.length +
                '. Pass the report once.'
        );
    }
    if (positionals.length === 1 && values.input !== undefined) {
        throw new Error('Pass either a positional report path or --input, not both.');
    }

    const reportArg = positionals.length === 1 ? positionals[0] : values.input;
    const reportPath =
        reportArg === undefined ? DEFAULT_REPORT : parsePathOption(String(reportArg), '--input');

    if (!existsSync(reportPath)) {
        throw new Error(
            'Coverage report not found: ' + reportPath + '. Generate one with --reporter=json.'
        );
    }
    if (!statSync(reportPath).isFile()) {
        throw new Error('Coverage report is not a regular file: ' + reportPath);
    }

    const outputPath =
        values.output === undefined
            ? DEFAULT_OUTPUT
            : parsePathOption(String(values.output), '--output');
    const baselinePath =
        values.baseline === undefined
            ? null
            : parsePathOption(String(values.baseline), '--baseline');

    // --- guards, all of them before anything is read or written ---------
    if (resolve(outputPath) === resolve(reportPath)) {
        throw new Error('--output must differ from the coverage report path.');
    }

    guardExisting(outputPath, values.force === true);
    guardDirectory(outputPath);

    // --- options that only affect rendering -----------------------------
    const sortMode =
        values.sort === undefined
            ? /** @type {const} */ ('alpha')
            : parseSortOption(String(values.sort));
    const maxAnchor =
        values['max-anchor'] === undefined
            ? DEFAULT_MAX_ANCHOR
            : parseMaxAnchorOption(String(values['max-anchor']));

    // Read from both spellings. `--no-anchor` lands in `values['no-anchor']`
    // because that key is declared, and `anchor: false` is what a future
    // `allowNegative` would produce; honouring both cannot be broken by a Node
    // upgrade in either direction.
    const withAnchor = values['no-anchor'] === true ? false : values.anchor !== false;
    const git = values['no-git'] === true ? false : values.git !== false;
    const quiet = values.quiet === true;

    // --- read -----------------------------------------------------------
    const report = readReport(reportPath);

    const annotationsPath =
        values.annotations === undefined
            ? DEFAULT_ANNOTATIONS
            : parsePathOption(String(values.annotations), '--annotations');

    const annotations = existsSync(annotationsPath)
        ? readAnnotations(annotationsPath)
        : emptyAnnotations();

    const sourceFilter = values.source === undefined ? undefined : String(values.source);

    const selectedPaths = selectFiles(report, sourceFilter);
    const files = sortFiles(
        selectedPaths.map(path => buildFileReport(path, report[path], false)),
        sortMode
    );

    const totals = sumTotals(files);
    const { labeled, unused, summary } = labelGaps(files, annotations);

    const baseline = baselinePath === null ? null : readBaseline(baselinePath);
    const diff = baseline === null ? null : diffAgainst(labeled, files, baseline);

    // `false` for the timestamp: the index carries no `Generated` line, and
    // asking git for one fact and not the other keeps the run cheap without
    // losing `dirty`, which is the half that matters here.
    const provenance = readProvenance(git, false);
    const freshness = checkFreshness(reportPath, files);

    // --- build ----------------------------------------------------------
    const index = buildIndex({
        files,
        labeled,
        totals,
        provenance,
        freshness,
        diff,
        summary,
        unused,
        anchor: withAnchor,
        maxAnchor,
    });

    // --- write ----------------------------------------------------------
    writeFileSync(outputPath, index, 'utf8');

    if (quiet) {
        return;
    }

    process.stdout.write(
        [
            COMMAND + ': wrote index',
            summaryLine('input:', resolve(reportPath)),
            summaryLine('output:', resolve(outputPath)),
            // One number, not `N of N`. `files` is `selectedPaths.map(...)`
            // through `sortFiles`, which reorders and never drops — so the
            // second half was the first half every time. `covgaps` prints the
            // pair because `--source` narrows a larger scope there; here the
            // narrowing has already happened before `selectedPaths` exists.
            summaryLine('scope:', files.length + ' file(s)'),
            // No `block(s)` / `branch(es)` breakdown here on purpose. The
            // document's own header carries the counts, and a second wording for
            // the same numbers is how one report ends up with two vocabularies.
            summaryLine('gaps:', String(labeled.length)),
            ...(baselinePath === null ? [] : [summaryLine('baseline:', resolve(baselinePath))]),
        ].join('\n') + '\n'
    );

    if (diff !== null) {
        process.stdout.write(
            summaryLine(
                'since:',
                diff.closed.length +
                    ' closed · ' +
                    diff.new.length +
                    ' new · ' +
                    diff.open +
                    ' open'
            ) + '\n'
        );
    }
}

try {
    run(process.argv.slice(2));
} catch (error) {
    // c8 ignore next -- run() throws Error objects; String() is the guard for a
    // dependency throwing something else, which no test can provoke.
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(COMMAND + ': error: ' + message + '\n');
    process.exitCode = 1;
}
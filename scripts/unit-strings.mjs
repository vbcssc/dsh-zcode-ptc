#!/usr/bin/env node
/**
 * unit-strings.mjs — keep `text/persona-ptc.md`'s quoting advice true.
 *
 * The persona tells the model to write multi-line text in a template literal and to
 * avoid double quotes for it. That advice rests on parser facts, not on preference, so
 * it is asserted here rather than trusted: every expectation below is one the persona
 * states, and a Node upgrade that changes type-stripping behaviour should fail this
 * file instead of quietly turning the prompt into a lie.
 *
 * The parse harness mirrors the runtime exactly — `stripTypeScriptTypes` over the
 * program body wrapped in `async function __dsh_program__() { ... }`, the same wrapper
 * `ptc-runtime-node` applies before executing (`src/index.ts`, STRIP_PREFIX/SUFFIX).
 * A program that does not survive this call never reaches a tool.
 */

import { stripTypeScriptTypes } from 'node:module'

/** The wrapper `ptc-runtime-node` puts around every program body. */
const PREFIX = 'async function __dsh_program__() {\n'
const SUFFIX = '\n}'

let passed = 0
const failures = []

/**
 * Assert whether one program body survives type stripping.
 * @param {string} label case name, phrased as the rule it pins
 * @param {string} body the program body to parse
 * @param {boolean} wantParses whether the body is expected to be valid
 */
function check(label, body, wantParses) {
  let parsed = true
  let detail = 'parses'
  try {
    stripTypeScriptTypes(PREFIX + body + SUFFIX)
  } catch (error) {
    parsed = false
    detail = `throws: ${error.message}`
  }
  if (parsed === wantParses) {
    passed += 1
    process.stdout.write(`PASS ${label}  [${detail}]\n`)
  } else {
    const line = `FAIL ${label}  [${detail}]`
    failures.push(line)
    process.stdout.write(`${line}\n`)
  }
}

/* ── what the persona says a template literal tolerates ───────────────────── */

check('template literal carries newlines, **, %, /, and quotes',
  'const s = `line one\nFLASH **29716 B / 48 KB = 60.46%** "quoted" \'single\'`;', true)

check('a backtick inside a template literal ends it, so it needs escaping',
  'const s = `使用 `read` 工具`;', false)

check('${ is an interpolation, not literal text',
  'const HOME = "/x";\nconst s = `path ${HOME}/notes`;', true)

/* ── the alternative the persona recommends when those two appear ─────────── */

check('array join keeps a backtick literal',
  'const s = ["使用 `read` 工具", "second line"].join("\\n");', true)

check('array join keeps ${ literal',
  'const s = ["Expanded path: ${HOME}/notes", "second line"].join("\\n");', true)

/* ── the failure the persona quotes ───────────────────────────────────────── */

check('Markdown spanning lines inside double quotes fails to parse',
  'const s = "line one\nFLASH **29716 B** 220/220";', false)

check('bare ** prose fails to parse',
  '**29716 B / 48 KB**', false)

check('bare 220/220 fails to parse',
  '宿主对拍 220/220。', false)

/* ── the hand-escaped form parses, which is why the warning is about risk ─── */

check('hand-escaped single-line string parses (fragile, not invalid)',
  'const s = "line one\\nFLASH 29716 B / 48 KB = 60.46%";', true)

process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`)
if (failures.length > 0) process.exitCode = 1

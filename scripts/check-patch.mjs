#!/usr/bin/env node
/**
 * check-patch.mjs — static checks on the generated patch, runnable on any machine.
 *
 * This bundle had no gate of its own. `dsh-zcode-ptc-team` compares its own output,
 * but nothing compared this file with what `make-preset` produces — and on 2026-11-09 a
 * hand edit that swapped the `zcode-ptc` row for `@deepseek-ai/dsh-tool-executor-ptc`
 * had survived unnoticed for exactly that reason.
 *
 * Checked, in order of how badly each one fails:
 *
 *   1. the PTC presentation row mounts this package, not a harness tool executor;
 *   2. every row this bundle appends appears exactly once;
 *   3. the preset is re-stamped with the identity this bundle declares, so two presets do not
 *      share one `id` and make one of them unselectable;
 *   4. the header names the source preset this file was derived from, with its sha256;
 *   5. regenerating reproduces the file byte for byte.
 */

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  PRESET,
  PRESET_PATH,
  composePersona,
  ptcRows,
  render,
} from './make-preset.mjs'
import { standardPlugins, standardSource } from '../../dsh-zcode/scripts/make-preset.mjs'

/** This bundle's directory, for the manifest and the modules the rows name. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const patch = readFileSync(PRESET_PATH, 'utf8')
const checks = []

/**
 * Record one check.
 * @param label what was asserted
 * @param ok whether it held
 */
function check(label, ok) {
  checks.push(ok)
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${label}\n`)
}

// --- the PTC row ------------------------------------------------------------

// The preset is PTC because it mounts this bundle's registry row, which owns a
// PtcToolRegistry root for the preset scope (0.3 selects the presentation through a
// root registry rather than a per-scope executor provider). The base bundle declares
// the shared PTC row `disabled: true`, so no upstream executor row is mounted here.
check('the legacy executor row is not mounted',
  !patch.includes('@deepseek-ai/dsh-tool-executor-ptc'))
check('the catalog row owns the PTC registry and is not gated off',
  patch.includes("          - id: zcode-ptc-catalog\n            name: 'dsh-zcode-ptc/catalog'\n")
  && !/^ {10}- id: zcode-ptc-catalog\n {12}name: [^\n]*\n {12}disabled: true$/m.test(patch))
// `src/ptc.js` is a no-op since the registry row owns the presentation; mounting
// it would suggest the preset still declares a presentation of its own.
check('the no-op plugin row is not mounted', !patch.includes("name: 'dsh-zcode-ptc'"))

// --- appended rows ----------------------------------------------------------

// Each line is asserted on its own rather than only by regenerating first: a failure
// here names the row that moved, which the byte comparison below cannot.
for (const line of ptcRows()) {
  const count = patch.split('\n').filter(l => l === line).length
  check(`appended row line appears exactly once: ${line.trim()}`, count === 1)
}

// --- identity ---------------------------------------------------------------

// Team prompt text belongs to `dsh-agent-team-tools`, which serves the presets it
// lists. A row mounting this package's old `./team` export would put a second
// roster rule beside the tools that enforce it.
// The catalog pointer: the executor's one-line "every tool is reachable" sits at section
// order 800 and the catalog it points at renders at 5000, with the ~28 per-tool prose
// sections in between. A measured real prompt put them 18.5k characters apart, and the
// model sometimes concluded run_code was the only tool. The row that closes that gap
// must be mounted, resolvable, and built from the same registry the catalog renders.
check('the tool-catalog pointer row is mounted by this preset',
  patch.split('\n').filter(line => line === '          - id: zcode-ptc-catalog').length === 1
  && patch.includes("            name: 'dsh-zcode-ptc/catalog'\n"))
check('the catalog subpath resolves to the module that reads the registry',
  manifest.exports['./catalog'] === './src/catalog.js'
  && readFileSync(join(ROOT, 'src', 'catalog.js'), 'utf8').includes('registry.bindings('))
check('the persona opens with the catalog head, ahead of zcode\'s prose',
  composePersona().startsWith('# 在一切之前')
  && composePersona().indexOf('# 在一切之前')
    < composePersona().indexOf('# 编辑文件'))
check('the head names the catalog section by its opening line',
  composePersona().includes('## Writing code for run_code')
  && composePersona().includes('那个结论是错的'))
// The catalog heading is rendered by the harness, not by this bundle:
// `tool-executor-ptc/src/ts-types.ts` hardcodes `## Writing code for run_code`. A
// translation pass that renamed the reference would point the reader at a heading that
// does not exist, so the English spelling is pinned here in both files.
check('every reference to the catalog heading keeps its English spelling',
  readFileSync(join(ROOT, 'text', 'persona-ptc.md'), 'utf8').includes('## Writing code for run_code')
    && readFileSync(join(ROOT, 'text', 'persona-ptc-head.md'), 'utf8').includes('## Writing code for run_code'))

// The time budget is the only rule that survives an output-discarding failure: a program
// that outlives its deadline loses everything it printed. Losing the section would leave
// the model budgeting by sleeping, which is the exact behaviour it forbids.
const budgetSection = composePersona().match(/## 时间预算\n([\s\S]*?)(?=\n## )/)?.[1] ?? ''
// PTC leaves the model one call surface, so an asking rule that names the tool but never
// shows the call form reads as advice to write a question in prose — which only reaches
// the user if the turn ends there, and cannot block for an answer.
const askSection = composePersona().match(/^# 向用户提问$\n([\s\S]*?)(?=^# )/m)?.[1] ?? ''
check('the PTC persona routes ask_user_question through run_code',
  /`ask_user_question`/.test(askSection)
    && /`run_code`/.test(askSection)
    && /tools\.ask_user_question/.test(askSection)
    && /阻塞到用户回答/.test(askSection),
  askSection === '' ? 'ask section absent' : `ask section ${askSection.length} chars`)
check('the persona states the run_code time budget and what a deadline failure costs',
  /timeoutMs/.test(budgetSection)
    && /绝不要睡过截止时间/.test(budgetSection)
    && /execution deadline reached/.test(budgetSection)
    && /已被丢弃/.test(budgetSection),
  budgetSection === '' ? 'time-budget section absent' : `budget section ${budgetSection.length} chars`)

check('no Team prompt row is mounted from this package', !patch.includes("name: 'dsh-zcode-ptc/team'"))

check(`the preset row is ${PRESET.rowId}`, patch.includes(`    - id: ${PRESET.rowId}\n`))
check(`the preset id is ${PRESET.id}`, patch.includes(`        id: ${PRESET.id}\n`))
check('the preset name is the one this bundle declares', patch.includes(`        name: '${PRESET.name}'\n`))
check('the preset description is the one this bundle declares',
  patch.includes(`        description: '${PRESET.description}'\n`))

// --- derived-from header ----------------------------------------------------

// The header is the only record of which upstream preset this file came from. A
// preset regenerated against an older checkout silently drops tools the installation
// mounts, so the sha256 is asserted against the source this host actually resolves.
const { repo, file } = standardSource()
const sourceText = readFileSync(file, 'utf8')
check('the header names the source preset and its repository',
  patch.includes(`derived from : ${basename(file)} @ ${repo} (`))
check('the header carries the sha256 of that source',
  patch.includes(`source sha256: ${createHash('sha256').update(sourceText).digest('hex')}`))

// --- generator --------------------------------------------------------------

check('regenerating reproduces the file byte for byte',
  render({
    plugins: standardPlugins(sourceText),
    persona: composePersona(),
    sourceText,
    sourceFile: file,
    repo,
  }) === patch)

const failed = checks.filter(ok => !ok).length
process.stdout.write(`\n${checks.length - failed} passed, ${failed} failed\n`)
assert.equal(failed, 0, `${failed} check(s) failed`)

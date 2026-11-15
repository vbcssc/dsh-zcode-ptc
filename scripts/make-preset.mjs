#!/usr/bin/env node
/**
 * make-preset.mjs — the ONLY writer of `dsh-zcode-ptc/cordis.patch.yml`.
 *
 * This bundle is `dsh-zcode-mode` with one change: the preset presents its tools
 * through PTC mode. Everything else — the persona text, the shell-gate inversion,
 * the disabled tool rows, the named subagents, and every `zcode-*` behaviour row —
 * comes from zcode by REUSING its generator instead of copying its output.
 *
 * Reuse is what keeps the two bundles from drifting: zcode's patch is itself
 * derived from the shipped standard preset, so a hand-copied child list goes stale
 * the moment upstream moves, and a forked transform goes stale the moment zcode
 * changes one. zcode's own assertions therefore still run and still have to pass —
 * the persona substitution confined to the `prefix:` line, the shell gates confined
 * to the `disabled:` lines, the loader-tag count, and the top-level row ids.
 *
 * Only two things are owned here: the preset identity and one appended row.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  PRESET as ZCODE_PRESET,
  ROOT as ZCODE_ROOT,
  render as renderZcode,
  standardPlugins,
  standardSource,
} from '../../dsh-zcode/scripts/make-preset.mjs'
import { delegationRows as zcodeDelegationRows, topRows as zcodeTopRows } from '../../dsh-zcode/scripts/layers.mjs'
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const PRESET_PATH = join(ROOT, 'cordis.patch.yml')
/** The persona is zcode's, read in place: one copy, one file to edit. */
export const PERSONA_FILE = join(ZCODE_ROOT, 'text', 'persona.md')
/** This bundle's PTC section, appended to zcode's persona at generation time. */
export const PTC_PERSONA_FILE = join(ROOT, 'text', 'persona-ptc.md')

/** The block prepended to the persona: what the catalog is and where it starts. */
export const PTC_HEAD_FILE = join(ROOT, 'text', 'persona-ptc-head.md')

/**
 * Compose the persona this preset ships: the catalog head, zcode's text, then the PTC
 * section.
 *
 * The PTC half is appended rather than merged into zcode's file so editing zcode's
 * persona stays a single-file operation and this bundle owns only what it changes.
 * It is appended rather than prepended because the section explains how to call a
 * tool, and the identity and its rules should be read first.
 * @returns the complete persona text.
 */
export function composePersona() {
  const head = readFileSync(PTC_HEAD_FILE, 'utf8').replace(/\s+$/, '')
  const base = readFileSync(PERSONA_FILE, 'utf8').replace(/\s+$/, '')
  const ptc = readFileSync(PTC_PERSONA_FILE, 'utf8').replace(/\s+$/, '')
  if (head.trim().length === 0) throw new Error('text/persona-ptc-head.md is empty')
  if (ptc.trim().length === 0) throw new Error('text/persona-ptc.md is empty')
  // The head goes first, ahead of zcode's persona: the prompt opens with what the tool
  // list is and where its catalog starts, before 20k characters of how-to prose that
  // otherwise reads as "run_code is all there is".
  return `${head}\n\n${base}\n\n${ptc}`
}

/** Preset identity this bundle contributes. */
export const PRESET = {
  rowId: 'preset-zcode-ptc',
  id: 'zcode-ptc',
  order: ZCODE_PRESET.order,
  name: 'ZCode PTC 模式',
  description: 'ZCode 形状 + PTC 呈现：模型只直接调用 run_code，其余工具在程序内以 await tools.<name>() 触达；工具参数走 JSON，不经 shell 转义。',
}

/**
 * The rows this bundle adds after zcode's own.
 *
 * `tool-executor-ptc` is what makes this preset PTC. DSH 0.2.2 replaced
 * `tools.presentAs(mode)` with a per-scope executor provider: the presentation is
 * selected by mounting the harness executor row in this preset's own child list,
 * while `@deepseek-ai/dsh-bundle-base` declares the same row `disabled: true` for
 * every scope that does not. Appended after the tool rows so everything it
 * presents is registered first.
 *
 * `zcode-ptc-lead` follows it: the lead decides whether to render by asking
 * whether `run_code` is visible in the calling scope, so the presentation must
 * already be in place when it is mounted.
 *
 * `zcode-ptc-catalog` follows both: it renders the tool count and the first names
 * immediately after the executor's own one-line pointer, so the sentence and the
 * catalog it refers to are adjacent instead of tens of thousands of characters apart.
 *
 * No Team prompt text is appended here. `dsh-agent-team-tools` owns the formation and
 * briefing sections, and a second copy in this preset would be one more place for the
 * roster rule to drift from the tools that enforce it.
 * @returns the appended indent-10 rows.
 */
export function ptcRows() {
  return [
    '          - id: tool-executor-ptc',
    "            name: '@deepseek-ai/dsh-tool-executor-ptc'",
    '          - id: zcode-ptc-lead',
    "            name: 'dsh-zcode-ptc/lead'",
    '          - id: zcode-ptc-catalog',
    "            name: 'dsh-zcode-ptc/catalog'",
  ]
}

/**
 * Re-stamp zcode's rendered patch with this bundle's preset identity.
 *
 * The identity block is matched line by line rather than by offset so a zcode
 * layout change surfaces as a failed match instead of a silently unrenamed
 * preset — two presets sharing one `id` would make one of them unselectable.
 * @param text - zcode's rendered patch, already carrying the appended PTC row.
 * @returns the same patch under this bundle's identity.
 */
export function renamePreset(text) {
  const substitutions = [
    [`    - id: ${ZCODE_PRESET.rowId}\n`, `    - id: ${PRESET.rowId}\n`],
    [`        id: ${ZCODE_PRESET.id}\n`, `        id: ${PRESET.id}\n`],
    [`        name: '${ZCODE_PRESET.name}'\n`, `        name: '${PRESET.name}'\n`],
    [`        description: '${ZCODE_PRESET.description}'\n`, `        description: '${PRESET.description}'\n`],
  ]
  let out = text
  for (const [from, to] of substitutions) {
    if (!out.includes(from)) throw new Error(`preset identity line not found in zcode render output: ${JSON.stringify(from)}`)
    out = out.replace(from, to)
  }
  return out
}

/**
 * Render the bundle patch: zcode's transform, this bundle's identity and row.
 * @param args - the derived child list and the persona that replaces `prefix:`.
 * @returns the complete patch file text.
 */
export function render(args) {
  return renamePreset(renderZcode({
    ...args,
    delegationRows: zcodeDelegationRows(),
    topRows: [...zcodeTopRows(), ...ptcRows()],
  }))
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isMain) {
  const persona = composePersona()
  const { repo, file } = standardSource()
  const sourceText = readFileSync(file, 'utf8')
  const args = {
    plugins: standardPlugins(sourceText),
    persona,
    sourceText,
    sourceFile: file,
    repo,
  }
  const out = render(args)
  writeFileSync(PRESET_PATH, out)
  if (render(args) !== out) process.stdout.write('WARNING: generator is not byte-idempotent\n')
  process.stdout.write(`wrote cordis.patch.yml (${out.length} chars) from ${file}\n`)
}

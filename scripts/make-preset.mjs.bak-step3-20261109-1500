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

/**
 * Compose the persona this preset ships: zcode's text, then the PTC section.
 *
 * The PTC half is appended rather than merged into zcode's file so editing zcode's
 * persona stays a single-file operation and this bundle owns only what it changes.
 * It is appended rather than prepended because the section explains how to call a
 * tool, and the identity and its rules should be read first.
 * @returns the complete persona text.
 */
export function composePersona() {
  const base = readFileSync(PERSONA_FILE, 'utf8').replace(/\s+$/, '')
  const ptc = readFileSync(PTC_PERSONA_FILE, 'utf8').replace(/\s+$/, '')
  if (ptc.trim().length === 0) throw new Error('text/persona-ptc.md is empty')
  return `${base}\n\n${ptc}`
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
 * `zcode-ptc` calls `tools.presentAs('ptc')` on the preset's scope, which is the
 * whole point of this bundle. Appended last so every tool row it presents is
 * already registered when the presentation is declared.
 *
 * `zcode-ptc-lead` follows it: the lead decides whether to render by asking
 * whether `run_code` is visible in the calling scope, so the presentation must
 * already be in place when it is mounted.
 *
 * `zcode-ptc-team` states that the Lead builds its own roster. The Team policy
 * text covers coordinating members but never says a fresh roster contains only
 * the Lead and that `spawn_teammate` creates the rest, so a Lead reads an empty
 * `list_agents` as "I am alone" and does every scope itself. It gates on
 * `spawn_teammate` in the same way, so a composition without the Team plugin is
 * never told to call a tool it does not have.
 * @returns the appended indent-10 rows.
 */
export function ptcRows() {
  return [
    '          - id: zcode-ptc',
    "            name: 'dsh-zcode-ptc'",
    '          - id: zcode-ptc-lead',
    "            name: 'dsh-zcode-ptc/lead'",
    '          - id: zcode-ptc-team',
    "            name: 'dsh-zcode-ptc/team'",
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

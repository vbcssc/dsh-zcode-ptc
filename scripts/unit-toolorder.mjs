#!/usr/bin/env node
/**
 * unit-toolorder.mjs — pin down exactly which `toolOrder` values survive PTC.
 *
 * `toolOrder` lives on `@deepseek-ai/dsh-system-prompt` and is therefore
 * PROCESS-GLOBAL, while the tool presentation mode is per SCOPE. The two meet in
 * `orderTools`, which validates every configured name against the provider's
 * `knownNames` — and since 0.2.2 that set comes from the scope's selected
 * executor `describe()`: the native executor advertises every registered name,
 * the PTC executor only `run_code`.
 *
 * The consequence, asserted here rather than described, is that one config cannot
 * be valid for both modes in one process. This script exists so a future change to
 * either side fails against recorded behaviour instead of being rediscovered in a
 * live session as `toolOrder lists unregistered tools ... ; known tools: run_code`.
 */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { Context } from '@deepseek-ai/cordis'
import { PtcRuntime as PtcRuntimeBase } from '@deepseek-ai/dsh-ptc-runtime'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'

import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as PtcExecutor from '@deepseek-ai/dsh-tool-executor-ptc'

const { createScope, scopeOf } = await import(
  pathToFileURL(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-scope')).href
)

const REST = '<unlisted-tools>'
let passed = 0
const failures = []

/**
 * Run one case and record it.
 * @param {string} label case name
 * @param {() => Promise<void>} body assertions
 */
async function test(label, body) {
  try {
    await body()
    passed += 1
    process.stdout.write(`PASS ${label}\n`)
  } catch (error) {
    const line = `FAIL ${label} — ${error.message.split('\n')[0]}`
    failures.push(line)
    process.stdout.write(`${line}\n`)
  }
}

/** A stub runtime: only its `language` matters to presentation. */
function stubRuntime() {
  return class PtcRuntime extends PtcRuntimeBase {
    language = 'typescript'
    isolation = 'process'
    get programFormat() { return 'function-body' }
    get executionInstructions() { return 'stub' }
    get sandboxMode() { return 'workspace-write' }
    async run() { return { output: '', logs: [] } }
  }
}

/**
 * Mount a prompt service with one `toolOrder`, a tools service, and one preset
 * scope that optionally carries the PTC row.
 * @param {object} options - the configured toolOrder and whether to present PTC
 * @returns the root context, the preset scope key, and its disposition
 */
async function harness({ toolOrder, ptc }) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, toolOrder === undefined ? {} : { toolOrder })
  await ctx.plugin(Tools, {})
  await ctx.plugin(stubRuntime(), {})
  await ctx.plugin(NativeExecutor)
  ctx.tools.register({
    name: 'bash',
    description: 'Run a shell command.',
    parameters: {},
    output: { schema: { type: 'object' }, render: () => [] },
    execute: async () => ({ content: [] }),
  })
  let preset
  await ctx.plugin(Object.assign((inner) => {
    preset = createScope(inner, { name: 'preset-under-test' })
  }, { inject: ['tools'] }))
  if (ptc) await preset.ctx.plugin(PtcExecutor)
  return { ctx, key: scopeOf(preset.ctx) }
}

/* ── native mode: native names are accepted, run_code is not ───────────────── */

await test('native: a toolOrder naming registered tools assembles', async () => {
  const { ctx, key } = await harness({ toolOrder: ['bash', REST], ptc: false })
  const assembly = await ctx.systemPrompt.assemble({ scope: key })
  assert.deepEqual(assembly.tools.map(tool => tool.name), ['bash'])
})

await test('native: a toolOrder naming run_code is rejected', async () => {
  const { ctx, key } = await harness({ toolOrder: ['run_code', REST], ptc: false })
  await assert.rejects(
    ctx.systemPrompt.assemble({ scope: key }),
    /toolOrder lists unregistered tool "run_code"/,
  )
})

/* ── ptc mode: the mirror image ────────────────────────────────────────────── */

await test('ptc: a toolOrder naming run_code assembles', async () => {
  const { ctx, key } = await harness({ toolOrder: ['run_code', REST], ptc: true })
  const assembly = await ctx.systemPrompt.assemble({ scope: key })
  assert.deepEqual(assembly.tools.map(tool => tool.name), ['run_code'])
})

await test('ptc: a toolOrder naming a native tool is rejected', async () => {
  const { ctx, key } = await harness({ toolOrder: ['bash', REST], ptc: true })
  await assert.rejects(
    ctx.systemPrompt.assemble({ scope: key }),
    /toolOrder lists unregistered tool "bash"; known tools: run_code/,
  )
})

/* ── the two values valid in BOTH modes ────────────────────────────────────── */

await test('undefined assembles in both modes', async () => {
  for (const ptc of [false, true]) {
    const { ctx, key } = await harness({ toolOrder: undefined, ptc })
    const assembly = await ctx.systemPrompt.assemble({ scope: key })
    assert.ok(assembly.tools.length >= 1)
  }
})

await test('a rest-only toolOrder assembles in both modes', async () => {
  for (const ptc of [false, true]) {
    const { ctx, key } = await harness({ toolOrder: [REST], ptc })
    const assembly = await ctx.systemPrompt.assemble({ scope: key })
    assert.deepEqual(assembly.tools.map(tool => tool.name), ptc ? ['run_code'] : ['bash'])
  }
})

/* ── the failure is per process, not per scope ────────────────────────────── */

await test('one process cannot serve native and ptc scopes with one toolOrder', async () => {
  // Both presets share the single prompt service, so `toolOrder` is resolved once at
  // construction and cannot differ per scope. Whichever mode the config suits, the
  // other mode's assembly throws — which is why the fix belongs at the config layer,
  // not in a preset row.
  for (const [toolOrder, nativeOk, ptcOk] of [
    [['bash', REST], true, false],
    [['run_code', REST], false, true],
  ]) {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt, { toolOrder })
    await ctx.plugin(Tools, {})
    await ctx.plugin(stubRuntime(), {})
    await ctx.plugin(NativeExecutor)
    ctx.tools.register({
      name: 'bash',
      description: 'Run a shell command.',
      parameters: {},
      output: { schema: { type: 'object' }, render: () => [] },
      execute: async () => ({ content: [] }),
    })
    let ptcScope
    await ctx.plugin(Object.assign((inner) => {
      ptcScope = createScope(inner, { name: 'ptc-preset' })
    }, { inject: ['tools'] }))
    await ptcScope.ctx.plugin(PtcExecutor)
    let nativeScope
    await ctx.plugin(Object.assign((inner) => {
      nativeScope = createScope(inner, { name: 'native-preset' })
    }, { inject: ['tools'] }))

    /** Whether one scope assembles without throwing. */
    const settles = async scope => {
      try {
        await ctx.systemPrompt.assemble({ scope })
        return true
      } catch {
        return false
      }
    }
    assert.equal(await settles(scopeOf(nativeScope.ctx)), nativeOk,
      `native with ${JSON.stringify(toolOrder)}`)
    assert.equal(await settles(scopeOf(ptcScope.ctx)), ptcOk,
      `ptc with ${JSON.stringify(toolOrder)}`)
  }
})

process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`)
if (failures.length > 0) process.exitCode = 1

#!/usr/bin/env node
/**
 * unit-ptc.mjs — prove that mounting the PTC executor in a preset's own row list
 * makes that scope present `run_code` alone, and leaves every other scope native.
 *
 * DSH 0.2.2 replaced `tools.presentAs(mode)` with a per-scope executor provider
 * (commit 455686626d, "separate scoped executors from tool registration"). A
 * composition now picks its presentation by mounting an executor plugin whose
 * `apply` is `ctx.tools.setExecutor(...)`; `setExecutor` keys the record by the
 * MOUNTING context's scope, so a row mounted inside a preset is a preset-scoped
 * selection and `selectExecutor` walks the scope chain to the nearest one.
 *
 * Four runtime facts only a real service settles, and which this file therefore
 * asserts instead of the patch text:
 *
 *   1. the reserved transport is NOT registered — `tools.view()` shows the same
 *      native tools in every scope, because `run_code` lives on the executor and
 *      is deliberately kept out of the registry and its restrictions;
 *   2. what the model sees is `assemble()`, which asks the SELECTED executor for
 *      its schemas — so the collapse must be asserted on the assembly and not on
 *      `view()`, which is the raw registration projection;
 *   3. a second preset in the same process keeps the deployment default;
 *   4. unloading the row leaves that scope's selection unavailable until it is
 *      replaced, and two executors in one scope is an error rather than last-wins.
 *
 * No dsh boot, no DSH_HOME, no native binding. Note the scoped `dsh-scope` import:
 * the service carries its own copy, and asking the repo-root one for a scope key
 * silently returns `undefined` — which would register into the global layer and
 * make the second-preset case pass for the wrong reason.
 */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { PtcRuntime as PtcRuntimeBase } from '@deepseek-ai/dsh-ptc-runtime'
import Tools from '@deepseek-ai/dsh-tools'
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as PtcExecutor from '@deepseek-ai/dsh-tool-executor-ptc'

import { apply as ptcRow } from '../src/ptc.js'

/** Resolve a package specifier from this project. */
function requireResolve(specifier) {
  return createRequire(import.meta.url).resolve(specifier)
}

/** Resolve a package the way `dsh-tools` itself would. */
const fromTools = createRequire(requireResolve('@deepseek-ai/dsh-tools'))
const { createScope, scopeOf } = await import(
  pathToFileURL(fromTools.resolve('@deepseek-ai/dsh-scope')).href
)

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
    const line = `FAIL ${label} — ${error.message}`
    failures.push(line)
    process.stdout.write(`${line}\n`)
  }
}

/**
 * A stub runtime whose only job is to answer the seam's questions.
 *
 * The service key is fixed by the base class (`super(ctx, 'ptcRuntime')`), not
 * derived from this class's name, so any name works — `PtcRuntime` is kept only
 * because it reads well. It extends the shipped base rather than duck-typing so a
 * change to the seam's abstract surface fails here instead of at boot.
 * @param {string} language SDK renderer to select; must be one the executor knows
 * @returns a plugin class registering `ctx.ptcRuntime`
 */
function stubRuntime(language = 'typescript') {
  return class PtcRuntime extends PtcRuntimeBase {
    language = language
    isolation = 'process'
    get executionInstructions() { return 'stub' }
    async run() { return { output: '', logs: [] } }
  }
}

/**
 * Mount a tools service plus one preset scope, with the deployment default at the
 * root and optionally an executor row inside the preset.
 * @param {object} options - which row (if any) the preset carries, and whether a runtime exists
 * @returns the root context, the preset scope key, and the preset handle
 */
async function harness({ row = 'none', runtime = true } = {}) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools, {})
  ctx.tools.register({
    name: 'bash',
    description: 'Run a shell command.',
    parameters: {},
    output: { schema: { type: 'object' }, render: () => [] },
    execute: async () => ({ content: [] }),
  })
  if (runtime) await ctx.plugin(stubRuntime(), {})
  await ctx.plugin(NativeExecutor)
  let preset
  await ctx.plugin(Object.assign((inner) => {
    preset = createScope(inner, { name: 'preset-under-test' })
  }, { inject: ['tools'] }))
  if (row === 'ptc') await preset.ctx.plugin(PtcExecutor)
  if (row === 'self') await preset.ctx.plugin(Object.assign(ptcRow, { inject: ['tools'] }))
  return { ctx, key: scopeOf(preset.ctx), preset }
}

/**
 * The tool names one scope's model would be offered, i.e. what assembly feeds it.
 * @param {object} ctx - the root context
 * @param {object|undefined} scope - the viewing scope key
 * @returns the offered tool names
 */
async function offeredNames(ctx, scope) {
  const assembly = await ctx.systemPrompt.assemble({ scope })
  return (assembly.tools ?? []).map(schema => schema.name)
}

/**
 * The tool names registered into one scope's registry — no executor involved.
 * @param {object} ctx - the root context
 * @param {object|undefined} scope - the viewing scope key
 * @returns the registered tool names
 */
function registeredNames(ctx, scope) {
  return ctx.tools.view(scope).visible.keys().toArray()
}

const UNAVAILABLE = /selected tool executor is unavailable/

await test('a composition that mounts no executor cannot assemble at all', async () => {
  // This is the 0.2.2 replacement for the old "presentAs on an unscoped context
  // throws": the failure is no longer at declaration time but at assembly, which
  // is why every composition has to mount an executor.
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools, {})
  await assert.rejects(() => ctx.systemPrompt.assemble({ scope: undefined }), UNAVAILABLE)
})

await test('the deployment-root native executor is what a plain scope assembles', async () => {
  const { ctx, key } = await harness({ row: 'none' })
  const names = await offeredNames(ctx, key)
  assert.ok(names.includes('bash'), `bash should be offered, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), 'run_code must not be offered natively')
})

await test('this package\'s own row still selects nothing — the executor row does', async () => {
  // `src/ptc.js` is the package's stable extension point and stays a no-op: the
  // presentation is chosen by the patch's executor row, not by this plugin. If it
  // ever started selecting, this case fails and the doc comment is a lie.
  const { ctx, key } = await harness({ row: 'self' })
  const names = await offeredNames(ctx, key)
  assert.ok(names.includes('bash'), `bash should stay offered, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), 'run_code must not appear from this row')
})

await test('mounting the PTC executor in a preset collapses that preset to run_code', async () => {
  const { ctx, key, preset } = await harness({ row: 'ptc' })
  const names = await offeredNames(ctx, key)
  assert.deepEqual(names, ['run_code'])
  // The transport is executor-owned on purpose, so the registry must NOT have it:
  // that keeps it outside every restriction a registered tool would inherit.
  const registered = registeredNames(ctx, key)
  assert.ok(!registered.includes('run_code'), `run_code must stay unregistered, got ${registered.join(',')}`)
  assert.ok(registered.includes('bash'), `bash stays registered for the program, got ${registered.join(',')}`)
  const assembly = await ctx.systemPrompt.assemble({ scope: key })
  const sections = (assembly.sections ?? []).map(section => section.name)
  assert.ok(sections.includes('tools:ptc-only'), `PTC-only instruction missing, got ${sections.join(',')}`)
  assert.ok(sections.includes('tools:sdk'), `SDK section missing, got ${sections.join(',')}`)
  assert.ok(preset !== undefined && key !== undefined, 'the row must land in the preset scope')
})

await test('a second preset in the same process keeps the native default', async () => {
  const { ctx } = await harness({ row: 'ptc' })
  let other
  await ctx.plugin(Object.assign((inner) => {
    other = createScope(inner, { name: 'other-preset' })
  }, { inject: ['tools'] }))
  const names = await offeredNames(ctx, scopeOf(other.ctx))
  assert.ok(names.includes('bash'), `other preset should stay native, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), 'run_code must not leak into another preset')
})

await test('unloading the row leaves that scope unavailable until it is replaced', async () => {
  const { ctx, key, preset } = await harness({ row: 'none' })
  const fork = await preset.ctx.plugin(PtcExecutor)
  assert.deepEqual(await offeredNames(ctx, key), ['run_code'])
  await fork.dispose()
  // Documented cost of the provider model: the record stays, its executor is gone.
  await assert.rejects(() => ctx.systemPrompt.assemble({ scope: key }), UNAVAILABLE)
  // The deployment default is untouched, so retiring a preset row cannot break
  // the rest of the process.
  const names = await offeredNames(ctx, undefined)
  assert.ok(names.includes('bash'), `the root default must survive, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), `the root default must stay native, got ${names.join(',')}`)
})

await test('two executors in one scope is an error, not last-wins', async () => {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools, {})
  ctx.tools.setExecutor({ sections: [] })
  assert.throws(() => ctx.tools.setExecutor({ sections: [] }), /Only one tool executor/)
})

await test('without a ptcRuntime the PTC row stays dormant and the scope keeps native', async () => {
  // The executor injects `ptcRuntime`, so a deployment that mounts the row before
  // (or without) a runtime must keep working natively rather than half-applying:
  // the SDK renderer choice cannot be made without the runtime's language.
  const { ctx, key } = await harness({ row: 'ptc', runtime: false })
  const names = await offeredNames(ctx, key)
  assert.ok(names.includes('bash'), `the scope should stay native, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), `run_code must stay dormant, got ${names.join(',')}`)
})

process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`)
if (failures.length > 0) process.exitCode = 1

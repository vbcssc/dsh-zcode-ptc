#!/usr/bin/env node
/**
 * unit-ptc.mjs — prove that mounting the PTC root registry in a preset's own row list
 * makes that scope present `run_code` alone, and leaves every other scope native.
 *
 * In 0.3 a scope selects its presentation by selecting a root registry through
 * `ctx.tools.setRoot()`: the native root exposes every registered tool, while a PTC root
 * exposes only its `run_code` entry and binds the rest inside programs. The base bundle
 * leaves the shared PTC row disabled, so a preset opts in by mounting the row itself.
 *
 * The cases assert the runtime facts only a real service settles:
 *
 *   1. the deployment-root native registry is what a plain scope assembles;
 *   2. mounting the PTC row inside a preset collapses that preset to `run_code`, while
 *      the reserved transport stays out of the registration table;
 *   3. a second preset in the same process keeps the deployment default;
 *   4. unloading the row leaves that scope unavailable until it is replaced;
 *   5. two roots in one scope is an error rather than last-wins;
 *   6. without a `ptcRuntime` the row stays dormant and the scope keeps native.
 */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { PtcRuntime as PtcRuntimeBase } from '@deepseek-ai/dsh-ptc-runtime'
import * as PtcRegistry from '@deepseek-ai/dsh-tool-registry-ptc'

import { apply as ptcRow } from '../src/ptc.js'

/** Resolve a package specifier from this project. */
function requireResolve(specifier) {
  return createRequire(import.meta.url).resolve(specifier)
}

/** Resolve the `dsh-scope` instance the tools service itself uses. */
const fromTools = createRequire(requireResolve('@deepseek-ai/dsh-tools'))
const { createScope, scopeOf } = await import(
  pathToFileURL(fromTools.resolve('@deepseek-ai/dsh-scope')).href
)

let passed = 0
const failures = []

/** Run one case and record it. */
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

/** A stub runtime whose only job is to answer the seam's questions. */
function stubRuntime(language = 'typescript') {
  return class PtcRuntime extends PtcRuntimeBase {
    language = language
    isolation = 'process'
    get programFormat() { return 'function-body' }
    get executionInstructions() { return 'stub' }
    get sandboxMode() { return 'workspace-write' }
    async run() { return { output: '', logs: [] } }
  }
}

/** Mount services and one preset scope, optionally carrying a PTC row. */
async function harness({ row = 'none', runtime = true } = {}) {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  ctx.get('tools').register({
    name: 'bash',
    description: 'Run a shell command.',
    parameters: {},
    output: { schema: { type: 'object' }, render: () => [] },
    execute: async () => ({}),
  })
  if (runtime) await ctx.plugin(stubRuntime(), {})
  let preset
  await ctx.plugin(Object.assign((inner) => {
    preset = createScope(inner, { name: 'preset-under-test' })
  }, { inject: ['tools'] }))
  if (row === 'ptc') await preset.ctx.plugin(PtcRegistry)
  if (row === 'self') await preset.ctx.plugin(Object.assign(ptcRow, { inject: [] }))
  return { ctx, key: scopeOf(preset.ctx), preset }
}

/** The tool names one scope's model would be offered. */
async function offeredNames(ctx, scope) {
  const assembly = await ctx.get('systemPrompt').assemble({ scope })
  return (assembly.tools ?? []).map(schema => schema.name)
}

await test('the deployment-root native registry is what a plain scope assembles', async () => {
  const { ctx, key } = await harness({ row: 'none' })
  const names = await offeredNames(ctx, key)
  assert.ok(names.includes('bash'), `bash should be offered, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), 'run_code must not be offered natively')
})

await test('this package\'s own row still selects nothing — the registry row does', async () => {
  const { ctx, key } = await harness({ row: 'self' })
  const names = await offeredNames(ctx, key)
  assert.ok(names.includes('bash'), `bash should stay offered, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), 'run_code must not appear from this row')
})

await test('mounting the PTC registry in a preset collapses that preset to run_code', async () => {
  const { ctx, key, preset } = await harness({ row: 'ptc' })
  const names = await offeredNames(ctx, key)
  assert.deepEqual(names, ['run_code'])
  // The transport is root-owned on purpose, so the registration table must not accept
  // the reserved name; that keeps it outside every restriction a registered tool inherits.
  assert.throws(() => ctx.get('tools').register({
    name: 'run_code',
    description: 'shadow',
    parameters: {},
    output: { schema: { type: 'object' }, render: () => [] },
    execute: async () => ({}),
  }), /run_code/, 'the reserved transport name must stay unregistered')
  const assembly = await ctx.get('systemPrompt').assemble({ scope: key })
  const sections = (assembly.sections ?? []).map(section => section.name)
  if (preset === undefined || key === undefined) throw new Error('preset scope missing')
  assert.ok(sections.includes('tools:ptc-only') || sections.includes('tools:sdk'),
    `PTC prompt sections missing, got ${sections.join(',')}`)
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
  const fork = await preset.ctx.plugin(PtcRegistry)
  assert.deepEqual(await offeredNames(ctx, key), ['run_code'])
  await fork.dispose()
  // Documented cost of the root model: the selection stays recorded, its root is gone.
  await assert.rejects(() => ctx.get('systemPrompt').assemble({ scope: key }), /root|unavailable/i)
  const names = await offeredNames(ctx, undefined)
  assert.ok(names.includes('bash'), `the root default must survive, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), `the root default must stay native, got ${names.join(',')}`)
})

await test('two root registries in one scope is an error, not last-wins', async () => {
  const { preset } = await harness({ row: 'none' })
  const fiber = await preset.ctx.plugin(PtcRegistry)
  await assert.rejects(async () => { await preset.ctx.plugin(PtcRegistry) }, /root/i)
  await fiber.dispose()
})

await test('without a ptcRuntime the PTC row stays dormant and the scope keeps native', async () => {
  const { ctx, key } = await harness({ row: 'ptc', runtime: false })
  const names = await offeredNames(ctx, key)
  assert.ok(names.includes('bash'), `the scope should stay native, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), `run_code must stay dormant, got ${names.join(',')}`)
})

process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`)
if (failures.length > 0) process.exitCode = 1

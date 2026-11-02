#!/usr/bin/env node
/**
 * unit-ptc.mjs — prove `presentAs('ptc')` reaches a real tools service from a
 * preset-scoped row, and stays inside that scope.
 *
 * `make-preset.mjs` proves the patch text. That is necessary and not sufficient:
 * the whole design rests on runtime facts only a real service settles —
 *
 *   1. a row mounted under a preset's `createScope` key has a scoped context, so
 *      `tools.presentAs()` is accepted there (it throws on an unscoped context);
 *   2. the mode is visible to agents joined to THAT scope;
 *   3. a second preset in the same process keeps the deployment default;
 *   4. disposing the row restores the default, so a retired preset leaves no
 *      standing mode behind.
 *
 * No dsh boot, no DSH_HOME, no native binding. Note the scoped `dsh-scope` import:
 * the service carries its own copy, and asking the repo-root one for a scope key
 * silently returns `undefined` — which would register into the global layer and
 * make cases 3 and 4 pass for the wrong reason.
 */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { PtcRuntime as PtcRuntimeBase } from '@deepseek-ai/dsh-ptc-runtime'
import Tools from '@deepseek-ai/dsh-tools'

import { apply } from '../src/ptc.js'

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
 * The service name comes from the class name, so it must be `PtcRuntime` — any
 * other name registers under a different key and `tools` keeps reporting "requires
 * a PTC runtime". It extends the shipped base class rather than duck-typing so a
 * change to the seam's abstract surface fails here instead of at boot.
 */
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

/**
 * Mount a tools service plus one preset scope that optionally carries this row.
 * @param {object} options - whether to attach this plugin and whether to mount a runtime
 * @returns the root context, the preset scope key, and the preset scope handle
 */
async function harness({ attach, runtime }) {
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
  let preset
  await ctx.plugin(Object.assign((inner) => {
    preset = createScope(inner, { name: 'preset-under-test' })
  }, { inject: ['tools'] }))
  if (attach) await preset.ctx.plugin(Object.assign(apply, { inject: ['tools'] }))
  return { ctx, key: scopeOf(preset.ctx), preset }
}

/**
 * The tool names one scope's model would see.
 * @param {object} ctx - the root context
 * @param {object|undefined} scope - the viewing scope key
 * @returns the visible tool names
 */
function visibleNames(ctx, scope) {
  return ctx.tools.view(scope).visible.keys().toArray()
}

await test('with no row, the scope keeps the native tool list', async () => {
  const { ctx, key } = await harness({ attach: false, runtime: true })
  const names = visibleNames(ctx, key)
  assert.ok(names.includes('bash'), `bash should be visible, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), 'run_code must not appear in native mode')
})

await test('the row adds run_code to the scope, keeping the program-callable tools', async () => {
  const { ctx, key } = await harness({ attach: true, runtime: true })
  const names = visibleNames(ctx, key)
  // `view` appends the transport; the other tools stay in the SDK declaration the
  // model calls from inside the program. The direct-call collapse lives in
  // `resolve`, which the next case covers.
  assert.ok(names.includes('run_code'), `run_code should be visible, got ${names.join(',')}`)
  assert.ok(names.includes('bash'), `bash stays reachable from the program, got ${names.join(',')}`)
})

await test('a second preset keeps the native list', async () => {
  const { ctx } = await harness({ attach: true, runtime: true })
  let other
  await ctx.plugin(Object.assign((inner) => {
    other = createScope(inner, { name: 'other-preset' })
  }, { inject: ['tools'] }))
  const names = visibleNames(ctx, scopeOf(other.ctx))
  assert.ok(names.includes('bash'), `other preset should stay native, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), 'run_code must not leak into another preset')
})

await test('disposing the preset restores the default', async () => {
  const { ctx, key, preset } = await harness({ attach: true, runtime: true })
  assert.ok(visibleNames(ctx, key).includes('run_code'), 'run_code should be visible while mounted')
  await preset.dispose()
  const names = visibleNames(ctx, undefined)
  assert.ok(!names.includes('run_code'), `default should be native again, got ${names.join(',')}`)
  assert.ok(names.includes('bash'), `bash should remain, got ${names.join(',')}`)
})

await test('the row without a mounted runtime still registers and leaves native mode readable', async () => {
  // Assembly is what requires a runtime; declaring the mode must not. A deployment
  // that mounts the runtime later must not be broken by this row loading first.
  const { ctx, key } = await harness({ attach: true, runtime: false })
  assert.ok(visibleNames(ctx, key).includes('run_code'), 'the transport must still be declared')
})

await test('presentAs on an unscoped context throws, which is why this is a row', async () => {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools, {})
  assert.throws(() => ctx.tools.presentAs('ptc'), /requires a scoped context/)
})

await test('under PTC the assembled prompt offers run_code alone', async () => {
  // The collapse that matters is `wireSchemas`, which is what assembly feeds the
  // model: it filters the visible set down to the transport. `tools.schemas()` is
  // the raw projection and deliberately keeps every visible tool, so asserting on
  // it would test the wrong function.
  const { ctx, key } = await harness({ attach: true, runtime: true })
  const assembly = await ctx.systemPrompt.assemble({ scope: key })
  const names = (assembly.tools ?? []).map(schema => schema.name)
  assert.deepEqual(names, ['run_code'])
})

await test('a native scope still gets the full tool list', async () => {
  const { ctx, key } = await harness({ attach: false, runtime: true })
  const assembly = await ctx.systemPrompt.assemble({ scope: key })
  const names = (assembly.tools ?? []).map(schema => schema.name)
  assert.ok(names.includes('bash'), `bash should be offered, got ${names.join(',')}`)
  assert.ok(!names.includes('run_code'), 'run_code must not be offered natively')
})

process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`)
if (failures.length > 0) process.exitCode = 1

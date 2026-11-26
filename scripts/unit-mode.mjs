#!/usr/bin/env node
/**
 * unit-mode.mjs - prove this bundle's own PTC mode offers read/write/edit directly.
 *
 * Upstream `@deepseek-ai/dsh-tool-executor-ptc` hard-codes its presentation to
 * `run_code` alone, in `describe()` and in its pipeline `reject`. `src/mode.js`
 * composes that executor with `NativeToolExecutor` instead of forking it, so the
 * facts worth pinning are the ones a fork could silently break:
 *
 *   1. only `DIRECT_TOOLS` joins `run_code` in the model's schema set - the rest
 *      of the registry stays program-only;
 *   2. the call-surface section replaces the upstream sentence rather than
 *      contradicting it, and the SDK section still renders every program tool;
 *   3. the SDK section drops the direct tools, so a parameter schema appears once;
 *   4. a batch is partitioned and merged back into the model's emitted order;
 *   5. another preset in the same process keeps the native default.
 *
 * No dsh boot, no DSH_HOME, no native binding - same fake-context harness as
 * unit-ptc.mjs, including its scoped `dsh-scope` import (the service carries its
 * own copy, and the repo-root one returns `undefined` for a scope key).
 */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { PtcRuntime as PtcRuntimeBase } from '@deepseek-ai/dsh-ptc-runtime'
import Tools from '@deepseek-ai/dsh-tools'
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native'

import * as Mode from '../src/mode.js'
import { DIRECT_TOOLS, mergeBatches, partitionCalls } from '../src/mode.js'

const fromTools = createRequire(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-tools'))
const { createScope, scopeOf } = await import(pathToFileURL(fromTools.resolve('@deepseek-ai/dsh-scope')).href)

let passed = 0
const failures = []

async function test(label, body) {
  try {
    await body()
    passed += 1
    process.stdout.write('PASS ' + label + '\n')
  } catch (error) {
    const line = 'FAIL ' + label + ' - ' + error.message
    failures.push(line)
    process.stdout.write(line + '\n')
  }
}

/** A stub runtime: the mode only asks it for `language` and `programFormat`. */
function stubRuntime(language = 'typescript') {
  return class PtcRuntime extends PtcRuntimeBase {
    language = language
    isolation = 'process'
    get executionInstructions() { return 'stub' }
    async run() { return { output: '', logs: [] } }
  }
}

/** Mount tools plus one preset scope, optionally carrying the mode row. */
async function harness({ row = 'mode', runtime = true } = {}) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools, {})
  for (const name of ['bash', 'grep', 'read', 'write', 'edit']) {
    ctx.tools.register({
      name,
      description: 'The ' + name + ' capability.',
      parameters: {},
      output: { schema: { type: 'object' }, render: () => [] },
      execute: async () => ({ content: [] }),
    })
  }
  if (runtime) await ctx.plugin(stubRuntime(), {})
  await ctx.plugin(NativeExecutor)
  let preset
  await ctx.plugin(Object.assign((inner) => {
    preset = createScope(inner, { name: 'mode-under-test' })
  }, { inject: ['tools'] }))
  if (row === 'mode') await preset.ctx.plugin(Mode)
  return { ctx, key: scopeOf(preset.ctx), preset }
}

async function assemble(ctx, scope) {
  return ctx.systemPrompt.assemble({ scope })
}

await test('the mode offers exactly the direct tools plus run_code', async () => {
  const { ctx, key } = await harness()
  const names = (await assemble(ctx, key)).tools.map(schema => schema.name)
  assert.deepEqual(
    [...names].sort(),
    [...DIRECT_TOOLS, 'run_code'].sort(),
    'offered: ' + names.join(','),
  )
})

await test('program-only tools stay out of the schema set but stay registered', async () => {
  const { ctx, key } = await harness()
  const names = (await assemble(ctx, key)).tools.map(schema => schema.name)
  assert.ok(!names.includes('bash'), 'bash must not be offered directly')
  assert.ok(!names.includes('grep'), 'grep must not be offered directly')
  const registered = ctx.tools.view(key).visible.keys().toArray()
  assert.ok(registered.includes('bash'), 'bash must remain registered for programs')
})

await test('the call-surface section replaces the upstream PTC-only sentence', async () => {
  const { ctx, key } = await harness()
  const sections = (await assemble(ctx, key)).sections
  const names = sections.map(section => section.name)
  assert.ok(names.includes(Mode.CALL_SURFACE_SECTION), 'sections: ' + names.join(','))
  assert.ok(!names.includes('tools:ptc-only'), 'upstream sentence must not survive')
  const rule = sections.find(section => section.name === Mode.CALL_SURFACE_SECTION).text
  for (const name of DIRECT_TOOLS) {
    assert.ok(rule.includes('`' + name + '`'), 'rule must name ' + name + ': ' + rule)
  }
})

await test('the SDK section keeps program tools and drops the direct ones', async () => {
  const { ctx, key } = await harness()
  const sdk = (await assemble(ctx, key)).sections.find(section => section.name === 'tools:sdk').text
  assert.ok(sdk.includes('bash'), 'bash binding must be declared')
  for (const name of DIRECT_TOOLS) {
    assert.ok(!sdk.includes('\n  ' + name + ': '), 'direct tool ' + name + ' must not be a binding')
  }
})

await test('a batch is split by name and merged back into emitted order', async () => {
  const calls = [
    { type: 'tool-call', id: 'a', name: 'read', arguments: '{}' },
    { type: 'tool-call', id: 'b', name: 'run_code', arguments: '{}' },
    { type: 'tool-call', id: 'c', name: 'write', arguments: '{}' },
  ]
  const { direct, program } = partitionCalls(calls)
  assert.deepEqual(direct.map(call => call.id), ['a', 'c'])
  assert.deepEqual(program.map(call => call.id), ['b'])
  const merged = mergeBatches(
    calls,
    { results: [{ callId: 'c', result: { content: [] } }, { callId: 'a', result: { content: [] } }], additionalContexts: [], concluded: false },
    { results: [{ callId: 'b', result: { content: [] } }], additionalContexts: [], concluded: true },
  )
  assert.deepEqual(merged.results.map(entry => entry.callId), ['a', 'b', 'c'])
  assert.equal(merged.concluded, true)
})

await test('an unsettled call is reported instead of silently dropped', async () => {
  const calls = [{ type: 'tool-call', id: 'a', name: 'read', arguments: '{}' }]
  assert.throws(() => mergeBatches(calls, undefined, undefined), /no executor settled read/)
})

await test('another preset in the same process keeps the native default', async () => {
  const { ctx } = await harness()
  let other
  await ctx.plugin(Object.assign((inner) => {
    other = createScope(inner, { name: 'other-preset' })
  }, { inject: ['tools'] }))
  const names = (await assemble(ctx, scopeOf(other.ctx))).tools.map(schema => schema.name)
  assert.ok(names.includes('bash'), 'other preset stays native: ' + names.join(','))
  assert.ok(!names.includes('run_code'), 'run_code must not leak')
})

await test('without a ptcRuntime the row stays dormant', async () => {
  const { ctx, key } = await harness({ runtime: false })
  const names = (await assemble(ctx, key)).tools.map(schema => schema.name)
  assert.ok(names.includes('bash'), 'scope stays native: ' + names.join(','))
  assert.ok(!names.includes('run_code'), 'no half-applied mode')
})

await test('one mixed batch runs both executors and settles every call', async () => {
  class E2eRuntime extends PtcRuntimeBase {
    language = 'typescript'
    isolation = 'process'
    get executionInstructions() { return 'stub' }
    resolve(request) { return { ...request, cwd: 'D:/tmp', timeoutMs: null } }
    async run() { return { logs: ['program ran'], value: 'ok' } }
  }
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools, {})
  ctx.tools.register({
    name: 'read',
    description: 'The read capability.',
    parameters: {},
    output: { schema: { type: 'object' }, render: () => [{ type: 'text', text: 'read ok' }] },
    execute: async () => ({ content: [] }),
  })
  await ctx.plugin(E2eRuntime, {})
  const mode = new Mode.HybridPtcExecutor(ctx)
  const calls = [
    { type: 'tool-call', id: 'direct-1', name: 'read', arguments: '{}' },
    { type: 'tool-call', id: 'program-1', name: 'run_code', arguments: JSON.stringify({ code: 'return 1', description: 'Stub program' }) },
  ]
  const batch = await mode.execute({ calls, signal: new AbortController().signal })
  assert.deepEqual(batch.results.map(entry => entry.callId), ['direct-1', 'program-1'])
  const program = batch.results[1].result
  const text = (program.content ?? []).map(block => block.text ?? '').join(' ')
  assert.ok(text.includes('program ran'), 'program logs must surface: ' + text)
  assert.ok(text.includes('ok'), 'program value must surface: ' + text)
  const direct = batch.results[0].result
  assert.ok(!direct.isError, 'the direct call must settle without error')
})

process.stdout.write('\n' + passed + ' passed, ' + failures.length + ' failed\n')
if (failures.length > 0) process.exitCode = 1
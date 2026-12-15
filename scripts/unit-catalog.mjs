#!/usr/bin/env node
/**
 * unit-catalog.mjs — the pointer that sits between "tools exist" and the tool catalog.
 *
 * The failure this row answers is measured: the executor says every tool is reachable
 * from the program in one line at section order 800, the catalog renders at 5000, and the
 * ~28 per-tool prose sections sit between them. In a real 127k prompt the pointer and its
 * target were 18.5k characters apart, and the model sometimes concluded `run_code` was
 * the only tool and rebuilt `read`/`grep` out of shell.
 *
 * So the cases here are about position and truthfulness: the section must land directly
 * after the executor's line and ahead of the per-tool prose, and its count must be the
 * count the catalog itself will render — both come from the same `tools.definitions()`
 * call, and a stub stands in for the registry here.
 */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { PtcRuntime as PtcRuntimeBase } from '@deepseek-ai/dsh-ptc-runtime'

import * as Catalog from '../src/catalog.js'

/** Resolve a package specifier from this project. */
function requireResolve(specifier) {
  return createRequire(import.meta.url).resolve(specifier)
}

/** Resolve the `dsh-scope` instance the tools service itself uses. */
const fromTools = createRequire(requireResolve('@deepseek-ai/dsh-tools'))
const { createScope, scopeOf } = await import(
  pathToFileURL(fromTools.resolve('@deepseek-ai/dsh-scope')).href
)

/** A stub PTC runtime: the registry only asks for its language and program format. */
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

let passed = 0
const failures = []

/**
 * Run one case and record it.
 * @param {string} label case name
 * @param {() => (void | Promise<void>)} body assertions
 */
async function test(label, body) {
  try {
    await body()
    passed += 1
    process.stdout.write('PASS ' + label + '\n')
  } catch (error) {
    const line = 'FAIL ' + label + ' — ' + error.message.split('\n')[0]
    failures.push(line)
    process.stdout.write(line + '\n')
  }
}

/** A declaration list, the shape `tools.definitions()` returns. */
const NAMES = ['bash', 'read', 'write', 'edit', 'glob', 'grep', 'todo_write']

await test('the pointer names the count and the first tools', () => {
  const text = Catalog.catalogText(NAMES)
  assert.match(text, /declares 7 tools/)
  assert.match(text, /bash, read, write, edit, glob, grep, todo_write/)
  assert.doesNotMatch(text, /and \\d+ more/, 'a list this short needs no remainder count')
  assert.ok(text.includes('`await tools.<name>(args)`'), 'the call form must be in the pointer')
})

await test('a long list trails off into a remainder count', () => {
  const names = Array.from({ length: 61 }, (_, index) => `tool-${index}`)
  const text = Catalog.catalogText(names)
  assert.match(text, /declares 61 tools/)
  assert.match(text, /and 49 more/)
  assert.match(text, /tool-11/)
  assert.doesNotMatch(text, /tool-12,/, 'past the sample the names must stop')
})

await test('an empty declaration list is reported instead of promised away', () => {
  const text = Catalog.catalogText([])
  assert.match(text, /declares no tools/)
  assert.match(text, /report that the deployment mounted none/)
})

/** Mount the PTC catalog row inside a preset scope with the named tools registered. */
async function harness(names) {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(stubRuntime(), {})
  const tools = ctx.get('tools')
  for (const name of names) {
    tools.register({
      name,
      description: 'The ' + name + ' capability.',
      parameters: {},
      output: { schema: { type: 'object' }, render: () => [] },
      execute: async () => ({}),
    })
  }
  let preset
  await ctx.plugin(Object.assign((inner) => {
    preset = createScope(inner, { name: 'catalog-under-test' })
  }, { inject: ['tools'] }))
  // A per-tool prose section after the catalog, to prove the pointer stays ahead of it.
  await preset.ctx.plugin(Object.assign((inner) => {
    inner.effect(() => inner.systemPrompt.section({
      name: 'tool:bash',
      order: inner.systemPrompt.getSectionOrder('TOOL_BASH'),
      interpolate: false,
      text: 'bash prose',
    }))
  }, { inject: ['systemPrompt'] }))
  await preset.ctx.plugin(Catalog)
  return { ctx, prompt: ctx.get('systemPrompt'), key: scopeOf(preset.ctx) }
}

await test('the section lands right after the executor pointer and before the prose', async () => {
  const { prompt, key } = await harness(NAMES)
  const assembly = await prompt.assemble({ scope: key })
  const sections = assembly.sections
  const at = sections.findIndex((section) => section.name === Catalog.SECTION)
  assert.notEqual(at, -1, 'the pointer section must be registered')
  const catalog = sections[at]
  assert.equal(catalog.order, prompt.getSectionOrder('PTC_ONLY') + 10, 'it must follow the ptc-only slot')
  assert.ok(sections[at + 1]?.name === 'tool:bash', 'and stay ahead of the per-tool prose')
  assert.match(catalog.text, /declares 7 tools/)
  for (const name of NAMES) assert.ok(catalog.text.includes(name), 'pointer omits ' + name)
})

await test('the order is derived from the harness table, not from what was registered', async () => {
  const { prompt, key } = await harness([])
  const assembly = await prompt.assemble({ scope: key })
  const catalog = assembly.sections.find((section) => section.name === Catalog.SECTION)
  assert.equal(catalog?.order, prompt.getSectionOrder('PTC_ONLY') + 10)
  assert.match(catalog.text, /declares no tools/)
})

process.stdout.write('\n' + passed + ' passed, ' + failures.length + ' failed\n')
if (failures.length > 0) process.exitCode = 1

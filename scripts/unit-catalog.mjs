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

import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'

import * as Catalog from '../src/catalog.js'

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

await test('the section lands right after the executor pointer and before the prose', async () => {
  const ctx = new Context()
  ctx.provide('tools', { definitions: () => NAMES.map((name) => ({ name })) })
  await ctx.plugin(SystemPrompt, {})
  const prompt = ctx.get('systemPrompt')
  // The executor's own line and the first per-tool prose section, at the real orders.
  prompt.section({ name: 'tools:ptc-only', order: 800, interpolate: false, text: 'run_code is the only tool you can call directly.' })
  prompt.section({ name: 'tool:bash', order: 1000, interpolate: false, text: 'bash prose' })
  await ctx.plugin(Catalog, {})
  const assembly = await prompt.assemble({})
  const names = assembly.sections.map((section) => section.name)
  const at = names.indexOf(Catalog.SECTION)
  assert.notEqual(at, -1, 'the pointer section must be registered')
  assert.equal(names[at - 1], 'tools:ptc-only', 'it must follow the sentence it answers')
  assert.equal(names[at + 1], 'tool:bash', 'and stay ahead of the per-tool prose')
  assert.match(assembly.sections[at].text, /declares 7 tools/)
})

await test('the order is derived from the harness table, not from what was registered', async () => {
  const ctx = new Context()
  ctx.provide('tools', { definitions: () => [] })
  await ctx.plugin(SystemPrompt, {})
  const prompt = ctx.get('systemPrompt')
  // Registered out of order, and neither at 800/1000: the pointer must still come from
  // the harness constants, so a renumbered section table moves the row with it.
  prompt.section({ name: 'tools:ptc-only', order: prompt.getSectionOrder('PTC_ONLY'), interpolate: false, text: 'pointer' })
  prompt.section({ name: 'tool:bash', order: prompt.getSectionOrder('TOOL_BASH'), interpolate: false, text: 'bash prose' })
  await ctx.plugin(Catalog, {})
  const assembly = await prompt.assemble({})
  const names = assembly.sections.map((section) => section.name)
  assert.equal(names.indexOf(Catalog.SECTION), names.indexOf('tools:ptc-only') + 1)
  assert.ok(names.indexOf(Catalog.SECTION) < names.indexOf('tool:bash'))
})

process.stdout.write('\n' + passed + ' passed, ' + failures.length + ' failed\n')
if (failures.length > 0) process.exitCode = 1

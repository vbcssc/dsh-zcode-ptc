#!/usr/bin/env node
/**
 * unit-lead.mjs — prove the calling-convention lead lands BEFORE the persona.
 *
 * The persona names `read`, `write`, and `edit` directly 31 times, and it sits at
 * `DEPLOYMENT_PERSONA_PREFIX` (0) while the shipped `tools:ptc-only` sits at 800.
 * Appending the rule to the end of the persona — which `text/persona-ptc.md` does —
 * therefore leaves it AFTER the text it is meant to govern. This asserts the
 * position, not just the presence: a section that renders in the right words at the
 * wrong offset reproduces exactly the failure it exists to prevent.
 *
 * Also asserts the two scope rules that make the section safe to ship:
 *   - a native scope gets nothing, so a mixed deployment is unaffected;
 *   - disposing the row removes the text, so a retired preset leaves no residue.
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
import { SECTION_NAME, SECTION_TEXT, apply as applyLead } from '../src/lead.js'

/** Resolve a package specifier from this project. */
function requireResolve(specifier) {
  return createRequire(import.meta.url).resolve(specifier)
}

/** Resolve a package the way `dsh-tools` itself would. */
const fromTools = createRequire(requireResolve('@deepseek-ai/dsh-tools'))
const { createScope, scopeOf } = await import(
  pathToFileURL(fromTools.resolve('@deepseek-ai/dsh-scope')).href
)

const PERSONA = 'You are a coding agent working on software engineering tasks in this harness.'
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
 * Mount a prompt with a persona, a tools service, and a preset scope carrying both
 * this bundle's rows.
 * @param {object} options - whether to attach the PTC presentation
 * @returns the root context and the preset scope key
 */
async function harness({ ptc }) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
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
  // The persona the real preset ships, mounted the way `@deepseek-ai/dsh-persona`
  // does: a section at DEPLOYMENT_PERSONA_PREFIX on the same scoped context. The
  // row declares its own injections — `preset.ctx` itself carries none, so reading
  // `systemPrompt` off it directly would throw "without inject".
  await preset.ctx.plugin(Object.assign((inner) => {
    inner.effect(() => inner.systemPrompt.section({
      name: 'deployment:persona-prefix',
      order: inner.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
      text: PERSONA,
    }))
  }, { inject: ['systemPrompt'] }))
  if (ptc) await preset.ctx.plugin(PtcExecutor)
  const lead = await preset.ctx.plugin(Object.assign(applyLead, { inject: ['systemPrompt', 'tools'] }))
  return { ctx, key: scopeOf(preset.ctx), lead }
}

/** Rendered, non-empty section names in prompt order. */
function order(assembly) {
  return assembly.sections.filter(section => section.text !== '').map(section => section.name)
}

await test('lead renders before the persona under ptc', async () => {
  const { ctx, key } = await harness({ ptc: true })
  const assembly = await ctx.systemPrompt.assemble({ scope: key })
  const names = order(assembly)
  const lead = names.indexOf(SECTION_NAME)
  const persona = names.indexOf('deployment:persona-prefix')
  assert.notEqual(lead, -1, `${SECTION_NAME} did not render; got ${names.join(', ')}`)
  assert.notEqual(persona, -1, 'persona did not render')
  assert.ok(lead < persona, `lead must precede the persona; got ${names.join(' > ')}`)
})

await test('lead also precedes the shipped ptc-only rule, so one frame covers both', async () => {
  const { ctx, key } = await harness({ ptc: true })
  const names = order(await ctx.systemPrompt.assemble({ scope: key }))
  assert.ok(names.indexOf(SECTION_NAME) < names.indexOf('tools:ptc-only'),
    `lead must precede tools:ptc-only; got ${names.join(' > ')}`)
})

await test('lead renders the full text under ptc', async () => {
  const { ctx, key } = await harness({ ptc: true })
  const assembly = await ctx.systemPrompt.assemble({ scope: key })
  const section = assembly.sections.find(entry => entry.name === SECTION_NAME)
  assert.equal(section?.text, SECTION_TEXT)
})

await test('lead renders empty for a native scope', async () => {
  // The persona is present and the tools are native: same process, no PTC row.
  const { ctx, key } = await harness({ ptc: false })
  const assembly = await ctx.systemPrompt.assemble({ scope: key })
  const section = assembly.sections.find(entry => entry.name === SECTION_NAME)
  assert.ok(section === undefined || section.text === '',
    `native scope must not receive the lead; got ${JSON.stringify(section?.text)}`)
})

await test('lead interpolates nothing, so braces in tool names survive', async () => {
  const { ctx, key } = await harness({ ptc: true })
  const section = (await ctx.systemPrompt.assemble({ scope: key }))
    .sections.find(entry => entry.name === SECTION_NAME)
  assert.ok(!section.text.includes('{{'), 'lead text must not contain a variable reference')
})

await test('disposing the row removes the lead', async () => {
  const { ctx, key, lead } = await harness({ ptc: true })
  const before = order(await ctx.systemPrompt.assemble({ scope: key }))
  assert.ok(before.includes(SECTION_NAME), 'lead should render before disposal')
  await lead.dispose()
  const after = order(await ctx.systemPrompt.assemble({ scope: key }))
  assert.ok(!after.includes(SECTION_NAME), `lead must not survive disposal; got ${after.join(', ')}`)
})

process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`)
if (failures.length > 0) process.exitCode = 1

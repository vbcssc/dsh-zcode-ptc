#!/usr/bin/env node
/**
 * unit-team.mjs — prove the team-formation section lands before the persona and
 * only where the Team runtime is mounted.
 *
 * The failure this section exists to prevent is positional as much as textual: a
 * Lead reads `list_agents` returning one member, concludes it is alone, and plans
 * the whole task solo. A roster note that arrives after the persona arrives after
 * that plan has already been formed, so it reads as a caveat rather than as an
 * instruction. This asserts the position, not just the presence.
 *
 * The gate gets its own cases. The section must disappear in a composition that
 * mounts no Team plugin, because telling a model to call a tool it does not have
 * is the same class of defect as the empty-roster reading this section fixes.
 */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { Context } from '@deepseek-ai/cordis'
import { PtcRuntime as PtcRuntimeBase } from '@deepseek-ai/dsh-ptc-runtime'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'

import { apply } from '../src/ptc.js'
import { SECTION_NAME as LEAD_SECTION, apply as applyLead } from '../src/lead.js'
import { SECTION_NAME, SECTION_TEXT, apply as applyTeam } from '../src/team.js'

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
 * Mount a prompt with a persona, a tools service, and a preset scope carrying this
 * bundle's three rows.
 * @param {object} options - whether to attach the PTC presentation and the Team runtime
 * @returns the root context, the preset scope key, and the team row's fiber
 */
async function harness({ ptc, team }) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools, {})
  await ctx.plugin(stubRuntime(), {})
  // The team domain package provides this service and the tool row mounts beside
  // it; the section gates on the service because a tool-visibility gate cannot be
  // true under PTC, where the visible view collapses to `run_code`.
  if (team) ctx.provide('agentTeams', {})
  let preset
  await ctx.plugin(Object.assign((inner) => {
    preset = createScope(inner, { name: 'preset-under-test' })
  }, { inject: ['tools'] }))
  // The persona the real preset ships, mounted the way `@deepseek-ai/dsh-persona`
  // does: a section at DEPLOYMENT_PERSONA_PREFIX on the same scoped context.
  await preset.ctx.plugin(Object.assign((inner) => {
    inner.effect(() => inner.systemPrompt.section({
      name: 'deployment:persona-prefix',
      order: inner.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
      text: PERSONA,
    }))
  }, { inject: ['systemPrompt'] }))
  if (ptc) await preset.ctx.plugin(Object.assign(apply, { inject: ['tools'] }))
  await preset.ctx.plugin(Object.assign(applyLead, { inject: ['systemPrompt', 'tools'] }))
  const row = await preset.ctx.plugin(Object.assign(applyTeam, { inject: ['systemPrompt'] }))
  return { ctx, key: scopeOf(preset.ctx), row }
}

/** Rendered, non-empty section names in prompt order. */
function order(assembly) {
  return assembly.sections.filter(section => section.text !== '').map(section => section.name)
}

await test('team formation renders before the persona', async () => {
  const { ctx, key } = await harness({ ptc: true, team: true })
  const names = order(await ctx.systemPrompt.assemble({ scope: key }))
  const team = names.indexOf(SECTION_NAME)
  const persona = names.indexOf('deployment:persona-prefix')
  assert.notEqual(team, -1, `${SECTION_NAME} did not render; got ${names.join(', ')}`)
  assert.notEqual(persona, -1, 'persona did not render')
  assert.ok(team < persona, `team formation must precede the persona; got ${names.join(' > ')}`)
})

await test('team formation follows the calling-convention lead', async () => {
  const { ctx, key } = await harness({ ptc: true, team: true })
  const names = order(await ctx.systemPrompt.assemble({ scope: key }))
  assert.ok(names.indexOf(LEAD_SECTION) < names.indexOf(SECTION_NAME),
    `lead must precede team formation; got ${names.join(' > ')}`)
})

await test('team formation renders the full text', async () => {
  const { ctx, key } = await harness({ ptc: true, team: true })
  const section = (await ctx.systemPrompt.assemble({ scope: key }))
    .sections.find(entry => entry.name === SECTION_NAME)
  assert.equal(section?.text, SECTION_TEXT)
})

await test('team formation is withheld when the Team runtime is not mounted', async () => {
  // Same process, same PTC presentation, no agentTeams service: not actionable.
  const { ctx, key } = await harness({ ptc: true, team: false })
  const section = (await ctx.systemPrompt.assemble({ scope: key }))
    .sections.find(entry => entry.name === SECTION_NAME)
  assert.ok(section === undefined || section.text === '',
    `composition without the Team runtime must not receive the roster note; got ${JSON.stringify(section?.text)}`)
})

await test('team formation interpolates nothing, so braces in the text survive', async () => {
  const { ctx, key } = await harness({ ptc: true, team: true })
  const section = (await ctx.systemPrompt.assemble({ scope: key }))
    .sections.find(entry => entry.name === SECTION_NAME)
  assert.ok(!section.text.includes('{{'), 'section text must not contain a variable reference')
})

await test('disposing the row removes the team formation section', async () => {
  const { ctx, key, row } = await harness({ ptc: true, team: true })
  assert.ok(order(await ctx.systemPrompt.assemble({ scope: key })).includes(SECTION_NAME),
    'section should render before disposal')
  await row.dispose()
  const after = order(await ctx.systemPrompt.assemble({ scope: key }))
  assert.ok(!after.includes(SECTION_NAME), `section must not survive disposal; got ${after.join(', ')}`)
})

process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`)
if (failures.length > 0) process.exitCode = 1

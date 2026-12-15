/**
 * `zcode-ptc/mode` — this bundle's own hybrid PTC mode instead of the upstream root.
 *
 * In 0.3 a scope selects its presentation through a root `ToolRegistry` installed by
 * `ctx.tools.setRoot()`. The shipped PTC registry offers only `run_code` directly and
 * binds every other tool inside programs; this row wraps that registry so `DIRECT_TOOLS`
 * stay directly callable with their native schemas while every other tool (including
 * `run_code`) comes from the PTC registry. The SDK section is re-rendered without the
 * direct tools so a tool's parameter schema appears once, not twice.
 *
 * @module
 */

import { projectToolSchema, RUN_CODE_NAME } from '@deepseek-ai/dsh-tools'
import { PtcToolRegistry, renderToolsSdk } from '@deepseek-ai/dsh-tool-registry-ptc'

/** Tools the model may call without writing a program. */
export const DIRECT_TOOLS = ['read', 'write', 'edit']

const DIRECT = new Set(DIRECT_TOOLS)

/** The same names, quoted for prompt text. */
const DIRECT_LIST = DIRECT_TOOLS.map(tool => '`' + tool + '`').join(', ')

/** The call-surface rule; replaces upstream's "only run_code" sentence. */
export const CALL_SURFACE_SECTION = 'zcode-ptc-call-surface'

/**
 * Whether this name is answered by the direct entries instead of a program.
 * @param name - the model-emitted tool name
 * @returns true for a direct-mode tool
 */
export function isDirectTool(name) {
  return DIRECT.has(name)
}

/**
 * Partition one raw batch, preserving each call's position for the merge.
 * @param calls - the model's calls, in emitted order
 * @returns the two groups in original order
 */
export function partitionCalls(calls) {
  const direct = []
  const program = []
  for (const call of calls) (isDirectTool(call.name) ? direct : program).push(call)
  return { direct, program }
}

/**
 * Merge two executors' settled groups back into the input order.
 * @param calls - the original batch order
 * @param direct - the native group's result, or undefined when it had no calls
 * @param program - the PTC group's result, or undefined when it had no calls
 * @returns one batch result with every call settled exactly once
 */
export function mergeBatches(calls, direct, program) {
  const settled = new Map()
  for (const batch of [direct, program]) {
    for (const entry of batch?.results ?? []) settled.set(entry.callId, entry)
  }
  const missing = calls.filter(call => !settled.has(call.id)).map(call => call.name)
  if (missing.length > 0) {
    throw new Error(`zcode-ptc/mode: no executor settled ${missing.join(', ')}`)
  }
  return {
    results: calls.map(call => settled.get(call.id)),
    additionalContexts: [...(program?.additionalContexts ?? []), ...(direct?.additionalContexts ?? [])],
    concluded: (direct?.concluded ?? false) || (program?.concluded ?? false),
  }
}

/**
 * A root registry that keeps `DIRECT_TOOLS` directly callable and routes every other
 * tool through a wrapped `PtcToolRegistry` program entry.
 */
export class HybridPtcRegistry {
  /**
   * @param ctx - the mounting scope's context
   * @param config - forwarded PTC program limits
   */
  constructor(ctx, config = {}) {
    this.ctx = ctx
    this.runtime = ctx.get('ptcRuntime')
    if (this.runtime === undefined) {
      throw new Error('zcode-ptc/mode: a PTC mode needs a ctx.ptcRuntime implementation (e.g. @deepseek-ai/dsh-ptc-runtime-node)')
    }
    this.ptc = new PtcToolRegistry(ctx, { name: RUN_CODE_NAME, config, host: 'bound' })
    this.source = undefined
  }

  /** Program bindings registered directly on this root. */
  register(tool) {
    return this.ptc.register(tool)
  }

  /** Bind a live source registry; the registrations view is also kept for direct tools. */
  include(registry) {
    this.source = registry
    return this.ptc.include(registry)
  }

  /** Direct definitions the scope sees, in registration order. */
  directDefinitions(scope) {
    return (this.source?.getAll(scope) ?? []).filter(tool => isDirectTool(tool.name))
  }

  /** One direct definition the scope sees. */
  get(name, scope, toolStep) {
    if (isDirectTool(name)) {
      const direct = this.source?.get(name, scope)
      if (direct === undefined) return undefined
      if (toolStep !== undefined && !toolStep.declares(direct)) return undefined
      return direct
    }
    return this.ptc.get(name, scope, toolStep)
  }

  /** Direct entries plus the wrapped PTC `run_code` entry. */
  getAll(scope) {
    return [...this.directDefinitions(scope), ...this.ptc.getAll(scope)]
  }
}

/** Cordis plugin name. */
export const name = 'zcode-ptc-hybrid-mode'

/** Registry, prompt, and runtime services this mode reads. */
export const inject = ['tools', 'systemPrompt', 'ptcRuntime']

/**
 * Select this mode in the mounting scope.
 * @param ctx - context owning the selection and its lifetime
 * @param config - forwarded PTC program limits
 */
export function apply(ctx, config) {
  const registry = new HybridPtcRegistry(ctx, config)
  ctx.tools.setRoot(registry)
  ctx.systemPrompt.section({
    name: CALL_SURFACE_SECTION,
    order: ctx.systemPrompt.getSectionOrder('PTC_ONLY'),
    interpolate: false,
    text: `${DIRECT_LIST} are also callable directly. `
      + 'Every other tool is reached from inside a `run_code` program as `await tools.<name>(args)`, '
      + 'and a direct call to one of them fails.',
  })
  ctx.systemPrompt.section({
    name: 'tools:sdk',
    order: ctx.systemPrompt.getSectionOrder('TOOLS_SDK'),
    interpolate: false,
    text: ({ scope, toolStep }) => renderToolsSdk(
      registry.ptc.bindings(scope, toolStep)
        .filter(tool => !isDirectTool(tool.name))
        .map(tool => ({ ...projectToolSchema(tool, false), output: tool.output.schema })),
      registry.runtime.programFormat,
    ),
  })
}

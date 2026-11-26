/**
 * `zcode-ptc/mode` — this bundle's own PTC mode instead of upstream's.
 *
 * DSH 0.2.2 selects a presentation by mounting a tool executor per scope, and
 * `@deepseek-ai/dsh-tool-executor-ptc` hard-codes that presentation to "only
 * `run_code` is callable directly". Both halves of that are visible in its
 * `describe()` (returns one schema) and its pipeline `reject` (any other
 * root call becomes `UNKNOWN_TOOL`), so no configuration reaches them.
 *
 * This row reuses the upstream executor for everything that is genuinely PTC —
 * program transport, generated SDK, nested dispatch, sandbox escalation,
 * dispatch logging, image context — and only changes the two things a mode
 * owns: which schemas the model is offered, and how a root batch is partitioned.
 * `DIRECT_TOOLS` keeps its native schema in front of the model and its calls go
 * to `NativeToolExecutor`; every other name (including `run_code` itself) goes
 * to the PTC executor. The SDK section is re-rendered without the direct tools so
 * a tool's parameter schema appears once, not twice.
 *
 * Cost of not being upstream: the upstream `sections` array cannot be reused
 * verbatim (its `tools:ptc-only` sentence would contradict the mode), and
 * `createRunCodeTool` is not exported from the package entry, so a mode that
 * wants a different TRANSPORT (tool name, argument set, result rendering) has
 * to write the `defineTool` call itself. This row deliberately does not: it
 * keeps `run_code` because the Web client special-cases that name for code
 * rendering.
 *
 * @module
 */

import { projectToolSchema } from '@deepseek-ai/dsh-tools'
import { NativeToolExecutor } from '@deepseek-ai/dsh-tool-executor-native'
import { PtcExecutor, renderToolsSdk, renderToolsSdkPy } from '@deepseek-ai/dsh-tool-executor-ptc'

/** Tools the model may call without writing a program. */
export const DIRECT_TOOLS = ['read', 'write', 'edit']

const DIRECT = new Set(DIRECT_TOOLS)

/** The same names, quoted for prompt text. */
const DIRECT_LIST = DIRECT_TOOLS.map(tool => '`' + tool + '`').join(', ')

const SDK_RENDERERS = {
  typescript: renderToolsSdk,
  python: renderToolsSdkPy,
}

/** The call-surface rule; replaces upstream's "only run_code" sentence. */
export const CALL_SURFACE_SECTION = 'zcode-ptc-call-surface'

/**
 * Whether this name is answered by the native executor instead of a program.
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

/** A PTC mode that keeps a few capabilities callable directly. */
export class HybridPtcExecutor {
  /**
   * @param ctx - the mounting scope's context
   * @param config - forwarded PTC program limits
   * @param maxParallel - root-call concurrency, sampled per batch
   */
  constructor(ctx, config = {}, maxParallel = () => 10) {
    this.ptc = new PtcExecutor(ctx, config, maxParallel)
    this.native = new NativeToolExecutor(ctx, maxParallel)

    const runtime = ctx.get('ptcRuntime')
    if (runtime === undefined) {
      throw new Error('zcode-ptc/mode: a PTC mode needs a ctx.ptcRuntime implementation (e.g. @deepseek-ai/dsh-ptc-runtime-node)')
    }
    const render = SDK_RENDERERS[runtime.language]
    if (render === undefined) {
      throw new Error(`zcode-ptc/mode: no SDK renderer for runtime language ${JSON.stringify(runtime.language)}`)
    }

    this.sections = [
      {
        name: CALL_SURFACE_SECTION,
        order: ctx.systemPrompt.getSectionOrder('PTC_ONLY'),
        interpolate: false,
        text: `${DIRECT_LIST} are also callable directly. `
          + 'Every other tool is reached from inside a `run_code` program as `await tools.<name>(args)`, '
          + 'and a direct call to one of them fails.',
      },
      {
        name: 'tools:sdk',
        order: ctx.systemPrompt.getSectionOrder('TOOLS_SDK'),
        interpolate: false,
        text: tools => render(
          tools
            .filter(tool => !isDirectTool(tool.name))
            .map(tool => ({ ...projectToolSchema(tool, false), output: tool.output.schema })),
          runtime.programFormat,
        ),
      },
    ]
  }

  /**
   * Offer the direct tools natively and `run_code` for everything else.
   * @param tools - the scope's visible definitions after restrictions
   * @returns the model-facing schema set
   */
  describe(tools) {
    const direct = tools.filter(tool => isDirectTool(tool.name))
    return {
      schemas: [...direct.map(tool => projectToolSchema(tool, false)), ...this.ptc.describe(tools).schemas],
      knownNames: [...direct.map(tool => tool.name), 'run_code'],
    }
  }

  /**
   * Dispatch each call to the executor that owns it.
   *
   * The two groups run concurrently: they settle disjoint call ids, and each
   * executor already preserves submission order inside its own group. Results are
   * merged back into the model's emitted order.
   * @param input - the raw batch, cancellation, and logging step
   * @returns one settled result per input call
   */
  async execute(input) {
    const { direct, program } = partitionCalls(input.calls)
    const [directResult, programResult] = await Promise.all([
      direct.length === 0 ? undefined : this.native.execute({ ...input, calls: direct }),
      program.length === 0 ? undefined : this.ptc.execute({ ...input, calls: program }),
    ])
    return mergeBatches(input.calls, directResult, programResult)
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
  ctx.tools.setExecutor(new HybridPtcExecutor(ctx, config))
}

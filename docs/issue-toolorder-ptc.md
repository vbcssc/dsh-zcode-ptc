# A process-global `toolOrder` cannot coexist with a per-scope PTC presentation

**Component:** `@deepseek-ai/dsh-system-prompt` + `@deepseek-ai/dsh-tools`
**Version:** 0.2.1-rc.3 (`1f81c047fc`)
**Platform:** Windows 10, `node v24.13.1`

## Summary

`toolOrder` is process-global, but the tool presentation mode is per scope. When a
deployment configures `toolOrder` with native tool names — as the
`dsh-codegraph-mcp` plugin does — any agent under a `tools.presentAs('ptc')` scope
fails to assemble a prompt:

```
toolOrder lists unregistered tools "mcp__codegraph__codegraph_explore", "bash",
"read", "grep", "glob", "edit", "write"; known tools: run_code
```

The failure is on the PTC scope, but the offending value is valid for every native
scope in the same process. Neither side can be fixed alone, and the config format
offers no way to express "only meaningful under native presentation".

## Why it happens

`orderTools` validates every configured name against the provider's `knownNames`
(`packages/core/system-prompt/src/index.ts:226-240`):

```ts
const unknown = toolOrder.filter(name => name !== TOOL_ORDER_REST && !knownNames.has(name))
if (unknown.length > 0) {
  throw new Error(`toolOrder lists unregistered tool${…} …; known tools: …`)
}
```

`knownNames` comes from `wireSchemas`, which reports the whole registry under
native and **only** the transport under PTC
(`packages/core/tools/src/index.ts:1021-1037`):

```ts
if (mode === 'native') {
  const schemas = [...view.visible.values()].map(definition => this.schemaOf(definition, false))
  return { schemas, knownNames: [...view.knownNames] }
}
…
return {
  schemas: schemas.filter(schema => schema.name === RUN_CODE_NAME),
  knownNames: [RUN_CODE_NAME],
}
```

That collapse is deliberate — the JSDoc above it says "Restrictions do not make
known tools invalid, but a mode collapse does"
(`packages/core/tools/src/index.ts:1017`), and `tools.presentAs('ptc')` is
documented as a per-scope declaration. The asymmetry is that the *validator* for a
per-scope value is a process-global one.

`toolOrder` is resolved once in the prompt service's constructor and stored
`private readonly` (`packages/core/system-prompt/src/index.ts:443-447`), with no
scope parameter anywhere in its use:

```ts
private readonly toolOrder: string[] | undefined
…
this.toolOrder = validateToolOrder(config.toolOrder)
…
tools: orderTools(collected, this.toolOrder, knownNames),
```

`PromptLayer` already carries per-scope state (the same file adds
`runtimeContextSuppressors`, `variables`, and section registrations per scope), so
the scope-awareness exists for other fields; `toolOrder` is the field that lacks it.

## Reproduction

No live model needed. Mount one prompt service, one tools service, and two scopes —
one native, one carrying the PTC row:

```js
const ctx = new Context()
await ctx.plugin(SystemPrompt, { toolOrder: ['bash', '<unlisted-tools>'] })
await ctx.plugin(Tools, {})
ctx.tools.register({ name: 'bash', … })

// preset A: no presentation change
// preset B: registers ctx.tools.presentAs('ptc') on its own scope

await ctx.systemPrompt.assemble({ scope: nativeScope })  // ok
await ctx.systemPrompt.assemble({ scope: ptcScope })     // throws: known tools: run_code
```

Swapping the configured order to `['run_code', '<unlisted-tools>']` mirrors the
failure: the PTC scope assembles and the native one throws
`toolOrder lists unregistered tool "run_code"`.

Observed matrix (each row is one `toolOrder`, both scopes in one process):

| `toolOrder` | native scope | PTC scope |
|---|---|---|
| `undefined` | ok | ok |
| `['<unlisted-tools>']` | ok | ok |
| `['bash', '<unlisted-tools>']` | ok | **throws** |
| `['run_code', '<unlisted-tools>']` | **throws** | ok |

Only the two mode-agnostic values work for a process that hosts both modes.

## Real-world trigger

`dsh-codegraph-mcp` ships a patch that sets `toolOrder` to favour its own MCP tool
(`~/.dsh/plugins/dsh-codegraph-mcp/cordis.patch.yml`):

```js
return ok
  ? ['mcp__codegraph__codegraph_explore', 'bash', 'read', 'grep', 'glob', 'edit', 'write', rest]
  : undefined
```

Installing that plugin therefore makes **every** PTC preset in the profile
unusable — including the shipped "PTC 模式", not just third-party ones. The
plugin's own comment shows it already anticipated one failure mode ("toolOrder
naming an unregistered tool makes every prompt assembly throw, so fall back to
undefined when the probe fails") but not this one, because the names *are*
registered — just not under PTC.

Note the plugin cannot guard against this itself: `toolOrder` is evaluated in the
`system-prompt` plugin's context, which has no `tools` injection and therefore no
way to ask which mode the calling scope will use (and the mode differs per scope
anyway).

## Current workaround

Emit only the rest entry, sacrificing codegraph's ordering (presentation-only):

```js
return ok ? [rest] : undefined
```

This is a silent loss of a designed feature, and it is unreachable for users who
cannot edit the plugin's patch file — an installed bundle's patch is re-applied on
every boot and overrides the profile layer.

## Suggested directions

Any one of these would make the combination expressible:

1. **Scope-aware `toolOrder`.** Read it from `chainLayers(scope)` like the other
   per-scope fields, so a preset can declare "no ordering" or its own order.
   This matches how `presentAs` already works and needs no config change.
2. **Validate against the pre-collapse registry.** `wireSchemas` already computes
   `view.knownNames` before filtering; passing those names to the validator would
   accept native names under PTC while still rejecting genuinely unknown tools.
   Ordering would then apply to whatever survives the collapse.
3. **Skip `toolOrder` validation when the mode collapses the tool set**, treating
   ordering as inapplicable rather than erroneous. Simplest, but loses a diagnostic
   the plugin author relied on.

Option 2 looks like the smallest change that keeps every existing guarantee: an
unknown name still fails, and the "known tools" list in the message would then
reflect the registry rather than the presented set.

## Impact

Anyone combining a `toolOrder` that names native tools with any PTC preset gets a
hard failure on every turn, with an error that names the tool config rather than
the real conflict. Because the message says "unregistered", the natural reading is
that the tool list is broken, not that a valid-per-scope value was checked against
a process-global validator.

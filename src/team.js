/**
 * zcode-ptc-team — say that the Lead builds its own roster.
 *
 * The Team policy text (`@deepseek-ai/dsh-experimental-tool-agent-team`) describes
 * coordination only: shared filesystem, advisory write scopes, task dependencies,
 * `wait_agent` semantics. Its one mention of `spawn_teammate` is a genitive aside
 * about where a target name comes from, and the identity context says to call
 * `list_agents` to "find your teammates" — which presupposes teammates that a
 * fresh session does not have. A Lead that follows that text literally reads an
 * empty roster as "no teammates are available", and does the whole task alone.
 *
 * The creation tool itself is declared, and its own description does say "Create
 * one named, durable teammate", but under PTC that description exists only inside
 * the SDK declaration block, tens of kilobytes down a prompt whose prose sections
 * never mention it. So the fact is present and unread.
 *
 * This section adds only the missing half — team formation. Everything about
 * coordinating an existing team stays in the policy section it belongs to; a
 * second copy of those rules would be a second thing to keep true.
 *
 * @module dsh-zcode-ptc/src/team
 */

export const name = 'zcode-ptc-team'

/** Section name; unique within the preset's layer. */
export const SECTION_NAME = 'zcode-ptc:team'

/**
 * Placement: after the calling-convention lead (-500) and before the persona (0).
 * The roster rule frames how the rest of the prompt is read — a Lead that has
 * already planned the work alone reads a later roster note as a caveat, not as an
 * instruction — so it has to arrive ahead of the persona for the same reason the
 * lead does.
 */
export const SECTION_ORDER = -400

/**
 * The formation text.
 *
 * Deliberately names the tool once and sends the reader to the SDK section for
 * fields and return values, per the lead section's own rule: the declaration is
 * the interface, and a restatement here would be a second copy to keep true.
 */
export const SECTION_TEXT = `Team formation: the roster starts with only you ("lead"). \`list_agents\` returning one member is the normal starting state, not evidence that you have to do every scope yourself. When the work divides into scopes that can be done independently, create your own members with \`spawn_teammate({ name, description, prompt, context })\` — read its fields and return value in the SDK section rather than guessing a tool name. Pass a lower-kebab-case \`name\`, a one-line \`description\`, and a \`prompt\` that states the task completely, because a fresh teammate begins with no history from this conversation. Prefer \`context: "fresh"\`; use \`"fork"\` only when the teammate needs your completed turns. Then steer members with \`send_message\` and \`wait_agent\`, and take a different scope yourself while they run.`

/**
 * Register the formation section for the mounting context's scope.
 *
 * Renders only where the Team runtime is mounted, so a composition without it is
 * never told to call a tool it does not have.
 *
 * The gate reads the `agentTeams` service rather than asking
 * `tools.get('spawn_teammate', scope)`. `tools.get` resolves against the scope's
 * *visible* view, and PTC collapses that view to `run_code` alone — the same
 * collapse that makes the lead section gate on `run_code`. A tool-visibility gate
 * would therefore always be false in the mode this bundle exists to provide. The
 * service is the runtime fact behind the tool: `agent-team-profile` mounts the
 * domain service and the tool row together.
 * @param ctx - the plugin context; its scope decides which presets are affected.
 */
export function apply(ctx) {
  ctx.inject(['systemPrompt'], (scope) => {
    scope.effect(() => scope.systemPrompt.section({
      name: SECTION_NAME,
      order: SECTION_ORDER,
      interpolate: false,
      text: () => scope.get('agentTeams') === undefined ? '' : SECTION_TEXT,
    }), 'zcode-ptc-team: state that the Lead builds its own roster')
  })
}

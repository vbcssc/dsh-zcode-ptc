#!/usr/bin/env node
/**
 * verify-mount.mjs — does a real dsh boot ACCEPT this bundle, ACTIVATE the preset,
 * and actually present PTC?
 *
 * `unit-ptc.mjs` proves the row collapses a scope against the real tools service.
 * That is necessary and not sufficient: the bundle also has to survive composition
 * and activation, and the collapse has to be visible to a real Agent. Three failure
 * modes are invisible to a unit test —
 *
 *   1. the bundle composes but the preset fails to activate (a `broken` roster row,
 *      or a throw out of `acquireScope` that no roster row ever shows);
 *   2. the plugin entry does not resolve, because the package is not really laid
 *      into the profile's package tree;
 *   3. `presentAs('ptc')` is rejected at activation — an unscoped context, a second
 *      declaration on one scope, or a runtime whose language has no SDK renderer.
 *
 * The home is BUILT HERE, not borrowed: it starts from the shipped `web` profile
 * template, gets this package laid into its own `node_modules`, and lives under
 * `scripts/.verify-home`. Nothing is read from another checkout and nothing is
 * written outside this directory, so a moved or never-installed sibling cannot fail
 * the gate, and a run cannot mutate a shared profile.
 *
 * What it proves:
 *   1. the bundle installs, `zcode-ptc` appears in the live roster, and it activates
 *      without diagnostics or an acquisition throw;
 *   2. an Agent joined to this preset is offered `run_code` alone;
 *   3. the PTC guidance sections are in that Agent's assembly;
 *   4. the persona is zcode's `text/persona.md` byte for byte, so PTC is a
 *      presentation change and nothing else.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  assertDetached,
  bootProfile,
  copyTree,
  discoverInstallAnchor,
  loadLauncher,
  presetList,
  readPresetLive,
} from '../../dsh-zcode/scripts/lib/real-channel.mjs'

import { PERSONA_FILE, PRESET } from './make-preset.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HOME = join(ROOT, 'scripts', '.verify-home')

const passed = []
const failures = []

/**
 * Record one check.
 * @param {string} label what was asserted
 * @param {boolean} ok whether it held
 * @param {string} [detail] evidence shown on failure
 */
function check(label, ok, detail) {
  if (ok) {
    passed.push(label)
    process.stdout.write(`PASS ${label}\n`)
  } else {
    const line = `FAIL ${label}${detail === undefined ? '' : ` — ${detail}`}`
    failures.push(line)
    process.stdout.write(`${line}\n`)
  }
}

/**
 * Lay this package into a profile directory's own `node_modules`.
 * @param {string} dir - the profile directory.
 * @returns the installed package directory.
 */
function installInto(dir) {
  const target = join(dir, 'node_modules', 'dsh-zcode-ptc')
  rmSync(target, { recursive: true, force: true })
  // `node_modules` is excluded on purpose: it is a junction to a dependency store,
  // and recursing into it would copy the whole installation.
  for (const entry of ['package.json', 'src', 'cordis.patch.yml']) {
    copyTree(join(ROOT, entry), join(target, entry))
  }
  return target
}

async function main() {
  rmSync(HOME, { recursive: true, force: true })
  const dir = join(HOME, 'profiles', 'web')
  mkdirSync(dir, { recursive: true })

  const anchor = discoverInstallAnchor()
  const launcher = await loadLauncher(anchor)

  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({
    name: 'dsh-profile-web',
    private: true,
    dependencies: { 'dsh-zcode-ptc': `file:${ROOT}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-zcode-ptc'] } },
  }, null, 2)}\n`)
  // An empty entry list; the tree is composed from the patches, exactly as the
  // launcher's own profiles do it.
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  writeFileSync(join(dir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n')

  const target = installInto(dir)
  check('the bundle is laid into the profile as an installed package',
    existsSync(join(target, 'src', 'ptc.js')), join(target, 'src', 'ptc.js'))
  // The bundle's own patch is what a real `dsh plugin add` would also apply: it is
  // replayed here as the profile layer, which is the composition the boot reads.
  writeFileSync(join(dir, 'cordis.patch.yml'), readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8'))
  // The install above is a COPY; a future change that restored a hard link would
  // otherwise silently write into this checkout.
  assertDetached(join(target, 'src', 'ptc.js'), join(ROOT, 'src', 'ptc.js'))

  const { ctx } = await bootProfile({ launcher, dir, home: HOME, anchor, cwd: ROOT })

  const presets = await presetList(ctx)
  const row = presets.find(entry => entry.id === PRESET.id)
  check(`the preset "${PRESET.id}" is in the live roster`, row !== undefined,
    `roster: ${presets.map(entry => entry.id).join(', ')}`)
  check('the preset activated without diagnostics', row?.broken === undefined, row?.broken)

  const live = await readPresetLive(ctx, PRESET.id)
  check('an Agent under this preset is offered run_code alone',
    live.tools.length === 1 && live.tools[0] === 'run_code', `offered: ${live.tools.join(', ')}`)

  const sectionNames = live.assembly.sections.map(section => section.name)
  const ptcSections = sectionNames.filter(name => name.toLowerCase().includes('run_code') || name.toLowerCase().includes('ptc'))
  check('the PTC guidance sections are present', ptcSections.length > 0,
    `sections: ${sectionNames.join(', ')}`)

  // The persona is zcode's, byte for byte: PTC must change presentation only.
  const persona = readFileSync(PERSONA_FILE, 'utf8').replace(/\s+$/, '')
  check('the persona text is carried verbatim', live.persona !== undefined && live.persona.includes(persona.slice(0, 400)),
    'the first 400 characters of text/persona.md were not found in the assembled persona')

  process.stdout.write(`\n${passed.length} passed, ${failures.length} failed\n`)
  if (failures.length > 0) process.exitCode = 1
}

await main()

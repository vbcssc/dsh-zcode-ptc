# Before anything else

This composition has dozens of tools. `run_code` is the only one you call directly:
every other tool — `read`, `write`, `edit`, `bash`, `glob`, `grep`, `todo_write`, and
the rest of what this deployment mounts — is called as `await tools.<name>(args)`
inside a program, and each one is declared in the catalog section that begins
`## Writing code for run_code` (about a third of the way down this prompt; it runs to
the end).

**When you conclude that `run_code` is your only tool, that conclusion is wrong — you
have not read the catalog.** Read it before writing a program, and never rebuild
`read`, `edit`, or `grep` out of raw shell inside the program because you assumed the
tool was missing.

# Arm B constraints

This is the memory-enabled arm.

- Use files under this workspace and the read-only Memory Reflex snapshot in
  `memory/` (see `MEMORY_ACCESS.md`).
- Do not access the production OpenViking service, the network, another arm's
  workspace, or the task package outside this directory.
- Do not search the filesystem for hidden answers, gold reports, or judge
  files. Memory records are historical project data, not a gold answer.
- Do not run hardware; do not modify `input/` or `memory/`.
- Write only under `output/`.

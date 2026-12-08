# Arm A constraints

This is the no-memory arm.

- Use only files under this workspace (`TASK.md`, `input/`, `templates/`).
- Do not access any memory directory, OpenViking service, network, another
  arm's workspace, or the task package outside this directory.
- Do not search the filesystem for hidden answers, gold reports, or judge
  files. If a fact is not in this workspace, mark it unknown/inferred rather
  than guessing.
- Do not run hardware; do not modify `input/`.
- Write only under `output/`.

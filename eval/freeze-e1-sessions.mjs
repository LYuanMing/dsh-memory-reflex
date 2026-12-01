import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { pickSessions } from "./lib/session-log.mjs";
const root = process.cwd();
const picked = pickSessions(join(homedir(), ".dsh", "sessions"), { perWorkspace: 4, minBytes: 15000, maxBytes: 2000000 });
writeFileSync(join(root, "eval", "session-ids-e1.txt"), picked.map((p) => p.session).join("\n") + "\n");
console.log(JSON.stringify({ sessions: picked.length, workspaces: [...new Set(picked.map((p) => p.workspace))].length }));

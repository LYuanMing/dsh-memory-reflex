import sqlite3, json, os, hashlib
from collections import Counter
DB = "D:/OpenVikingData/_work/p59-shadow/queue.db"
OUT = "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/p0-memory-os/write-path/WORKER_QUEUE_EVIDENCE.json"
c = sqlite3.connect(DB)
c.row_factory = sqlite3.Row
rows = list(c.execute("select * from commit_events"))
shadow = {r["event_id"]: dict(r) for r in c.execute("select * from shadow_event_meta")}
status_counts = Counter(r["status"] for r in rows)
sessions = Counter(r["session_id"] or "" for r in rows)
event_ids = [r["event_id"] for r in rows]
format_ok = []
sha_ok = []
for r in rows:
    parts = str(r["event_id"]).split(":", 1)
    format_ok.append(len(parts) == 2 and parts[0] == r["task_id"])
    sha_ok.append(len(parts) == 2 and parts[1] == r["diff_sha256"])
archive_exists = [os.path.isdir(r["archive_path"]) for r in rows]
diff_exists = [os.path.isfile(r["archive_path"] + "/memory_diff.json") for r in rows]
multi_versions = {}
for r in rows:
    multi_versions.setdefault(r["session_id"], []).append(r["archive_uri"])
multi_versions = {k: v for k, v in multi_versions.items() if len(v) > 1}
latest = sorted(rows, key=lambda r: r["enqueued_at"], reverse=True)[:10]
evidence = {
  "schema": "p0.worker-queue.evidence.v1",
  "generated_at": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(),
  "database": DB,
  "database_sha256": hashlib.sha256(open(DB, "rb").read()).hexdigest(),
  "total_events": len(rows),
  "distinct_event_ids": len(set(event_ids)),
  "duplicate_event_ids": len(event_ids) - len(set(event_ids)),
  "event_id_has_task_prefix": sum(format_ok),
  "event_id_sha_matches_diff_sha256": sum(sha_ok),
  "status_counts": dict(status_counts),
  "session_count": len([s for s in sessions if s]),
  "sessions_with_multiple_versions": len(multi_versions),
  "archive_paths_existing": sum(archive_exists),
  "memory_diff_files_existing": sum(diff_exists),
  "shadow_meta_rows": len(shadow),
  "shadow_meta_joined": sum(1 for r in rows if r["event_id"] in shadow),
  "latest": [
    {
      "event_id": r["event_id"],
      "task_id": r["task_id"],
      "session_id": r["session_id"],
      "archive_uri": r["archive_uri"],
      "status": r["status"],
      "attempts": r["attempts"],
      "enqueued_at": r["enqueued_at"],
      "has_shadow_meta": r["event_id"] in shadow,
    }
    for r in latest
  ],
  "conclusions": {
    "unique_consumption_key": "event_id = task_id:diff_sha256; SQLite PRIMARY KEY enforces one row per commit/diff.",
    "no_duplicate_event_ids": len(event_ids) == len(set(event_ids)),
    "source_anchor_present": all(format_ok) and all(sha_ok),
    "session_isolation_supported": all(bool(r["session_id"]) for r in rows),
  },
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
open(OUT, "w", encoding="utf-8").write(json.dumps(evidence, indent=2, ensure_ascii=False) + "\n")
print(json.dumps({k: evidence[k] for k in ["total_events", "distinct_event_ids", "status_counts", "session_count", "sessions_with_multiple_versions", "archive_paths_existing", "memory_diff_files_existing", "shadow_meta_joined"]}, indent=2))

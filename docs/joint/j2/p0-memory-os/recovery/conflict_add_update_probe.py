import asyncio, json, logging, sys
from pathlib import Path
sys.path.insert(0, r"D:/OpenVikingData")
from openviking.session.memory.dataclass import ResolvedOperation, ResolvedOperations, MemoryFile
from openviking.session.memory.streaming_memory_updater import MemoryUpdateRequest, StreamingMemoryUpdater

URI = "viking://user/admin/memories/topics/probe/conflict.md"
add = ResolvedOperation(
    old_memory_file_content=None,
    memory_fields={"content": "- F900 add-only independent fact"},
    memory_type="topics",
    uris=[URI],
)
update = ResolvedOperation(
    old_memory_file_content=MemoryFile(uri=URI, content="- F001 existing fact", memory_type="topics"),
    memory_fields={"content": "- F001 existing fact\n- F901 updated fact"},
    memory_type="topics",
    uris=[URI],
)
def ops(op):
    return ResolvedOperations(upsert_operations=[op], delete_file_contents=[], errors=[])
req_add = MemoryUpdateRequest(operations=ops(add), messages=[], ctx=None, metadata={"session_id": "s1"})
req_upd = MemoryUpdateRequest(operations=ops(update), messages=[], ctx=None, metadata={"session_id": "s1"})

records = []
class H(logging.Handler):
    def emit(self, record):
        records.append(record.getMessage())
h = H(); logging.getLogger().addHandler(h); logging.getLogger().setLevel(logging.WARNING)

updater = StreamingMemoryUpdater()
merged = asyncio.run(updater._merge_requests([req_add, req_upd]))
fields = [getattr(op, "memory_fields", {}) for op in merged.upsert_operations]
blob = json.dumps(fields, ensure_ascii=False)
result = {
    "uri": URI,
    "input_add_ops": 1,
    "input_update_ops": 1,
    "merged_upsert_count": len(merged.upsert_operations),
    "add_only_fact_present": "F900" in blob,
    "updated_fact_present": "F901" in blob,
    "warning_messages": records,
    "merged_fields": fields,
    "verdict": "add_only_fact_lost" if "F900" not in blob else "preserved",
}
Path(r"D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/p0-memory-os/recovery/CONFLICT_ADD_UPDATE_PROBE.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(result, ensure_ascii=False, indent=2))

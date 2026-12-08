import asyncio, json, logging, sys
from pathlib import Path
sys.path.insert(0, r"D:/OpenVikingData")
from openviking.session.memory.dataclass import ResolvedOperation, ResolvedOperations, MemoryFile
from openviking.session.memory.streaming_memory_updater import MemoryUpdateRequest, StreamingMemoryUpdater

URI = "viking://user/admin/memories/topics/probe/conflict.md"
def add_op(fact):
    return ResolvedOperation(old_memory_file_content=None, memory_fields={"content": fact}, memory_type="topics", uris=[URI])
def upd_op(fact):
    return ResolvedOperation(old_memory_file_content=MemoryFile(uri=URI, content="- F001 old", memory_type="topics"), memory_fields={"content": fact}, memory_type="topics", uris=[URI])
def del_file():
    return MemoryFile(uri=URI, content="- F001 old", memory_type="topics")
def wrap(upserts=None, deletes=None):
    return ResolvedOperations(upsert_operations=upserts or [], delete_file_contents=deletes or [], errors=[])
def req(ops):
    return MemoryUpdateRequest(operations=ops, messages=[], ctx=None, metadata={"session_id": "s1"})

records = []
class H(logging.Handler):
    def emit(self, record):
        records.append(str(record.getMessage()))
logger = logging.getLogger("openviking.session.memory.streaming_memory_updater")
logger.addHandler(H()); logger.setLevel(logging.WARNING)
updater = StreamingMemoryUpdater()

cases = {}
for name, requests in {
    "add_update": [req(wrap([add_op("- F900 add-only")])), req(wrap([upd_op("- F001 old\n- F901 update")]))],
    "update_delete": [req(wrap([upd_op("- F001 old\n- F902 update")])), req(wrap(deletes=[del_file()]))],
    "add_delete": [req(wrap([add_op("- F903 add")])), req(wrap(deletes=[del_file()]))],
    "add_update_delete": [req(wrap([add_op("- F904 add")])), req(wrap([upd_op("- F001 old\n- F905 update")])), req(wrap(deletes=[del_file()]))],
}.items():
    before = len(records)
    merged = asyncio.run(updater._merge_requests(requests))
    fields = [getattr(op, "memory_fields", {}) for op in merged.upsert_operations]
    blob = json.dumps(fields, ensure_ascii=False)
    cases[name] = {
        "merged_upsert_count": len(merged.upsert_operations),
        "merged_delete_count": len(merged.delete_file_contents),
        "facts_in_result": {k: (k in blob) for k in ["F900", "F901", "F902", "F903", "F904", "F905"]},
        "warnings": records[before:],
    }
out = {
    "uri": URI,
    "cases": cases,
    "verdict": {
        "add_update": "add-only facts silently lost; update content kept",
        "update_delete": "delete dropped; existing/updated knowledge kept, delete intent lost",
        "add_delete": "delete dropped; add kept",
        "add_update_delete": "update kept; add-only facts and delete intent lost",
    },
}
Path(r"D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/p0-memory-os/recovery/CONFLICT_MATRIX_PROBE.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(out, ensure_ascii=False, indent=2))

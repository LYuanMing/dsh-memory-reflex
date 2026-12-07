# -*- coding: utf-8 -*-
"""Incremental Registry -> publication sync for the unified memory stack.

Topic Markdown is authoritative.  Each run reuses FactRegistryV2 part files,
rebuilds only changed topics, and publishes a new immutable generation only
when the index digest actually changed.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Dict, Optional, Sequence

from memory_ops import common
from memory_ops import registry_publish
from memory_ops.fact_registry_v2 import FactRegistryV2

SCHEMA_VERSION = "p60-registry-sync-v1"
DEFAULT_LOCK_STALE_SECONDS = 600.0
LOCK_NAME = ".registry-sync.lock"


class SyncLockError(RuntimeError):
    """Raised when another publisher holds the publication lock."""


def _lock_path(root: Path) -> Path:
    return Path(root) / LOCK_NAME


def _read_lock(path: Path) -> Dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def acquire_lock(root: Path, stale_seconds: float = DEFAULT_LOCK_STALE_SECONDS) -> Path:
    """Take the single-publisher lock; stale locks are reclaimed once."""
    root = Path(root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    path = _lock_path(root)
    payload = json.dumps({"pid": os.getpid(), "created_at": common.iso(common.now_utc())},
                         ensure_ascii=False)
    for attempt in range(2):
        try:
            fd = os.open(str(path), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
            try:
                os.write(fd, payload.encode("utf-8"))
            finally:
                os.close(fd)
            return path
        except FileExistsError:
            try:
                age = time.time() - path.stat().st_mtime
            except OSError:
                age = 0.0
            if attempt == 0 and age >= stale_seconds:
                try:
                    path.unlink()
                except OSError:
                    pass
                continue
            holder = _read_lock(path)
            raise SyncLockError(
                f"publication lock is held by pid {holder.get('pid', '?')} at {path}")
    raise SyncLockError(f"could not acquire publication lock at {path}")


def release_lock(path: Path) -> None:
    try:
        Path(path).unlink()
    except OSError:
        pass


def _current_registry(publication_root: Path) -> Optional[Dict[str, Any]]:
    try:
        _resolved, pointer = registry_publish.resolve_current(Path(publication_root))
    except registry_publish.PublicationError:
        return None
    registry = pointer.get("registry")
    return registry if isinstance(registry, dict) else None


def sync_once(
    source_root: Path,
    index_dir: Path,
    publication_root: Path,
    *,
    dry_run: bool = False,
    publisher: str = "memory_ops.registry_sync",
    stale_lock_seconds: float = DEFAULT_LOCK_STALE_SECONDS,
    user_space: str = "admin",
    allowed_roots: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """Rebuild changed topics and publish only when the index digest changed."""
    source_root = Path(source_root).resolve()
    index_dir = Path(index_dir).resolve()
    publication_root = Path(publication_root).resolve()
    if not (source_root / "topics").is_dir():
        raise FileNotFoundError(f"memories root has no topics/: {source_root}")

    lock = acquire_lock(publication_root, stale_lock_seconds)
    try:
        roots = ([str(x) for x in allowed_roots] if allowed_roots
                 else [str(source_root.parent)])
        registry = FactRegistryV2(index_dir, source_root=source_root,
                                  user_space=user_space,
                                  allowed_roots=roots)
        build = registry.build(rebuild="incremental")
        current = _current_registry(publication_root)
        digest = str(build.get("index_digest") or "")
        unchanged = bool(current and current.get("index_digest") == digest)
        if unchanged:
            return {
                "ok": True,
                "schema_version": SCHEMA_VERSION,
                "action": "unchanged",
                "build": build,
                "publication": {"current": current.get("generation"),
                                "index_digest": digest},
            }
        if dry_run:
            return {
                "ok": True,
                "schema_version": SCHEMA_VERSION,
                "action": "dry-run",
                "build": build,
                "publication": {"current": (current or {}).get("generation"),
                                "would_publish": True,
                                "index_digest": digest},
            }
        published = registry_publish.publish(index_dir, publication_root,
                                             publisher=publisher)
        return {
            "ok": True,
            "schema_version": SCHEMA_VERSION,
            "action": "published",
            "build": build,
            "publication": {
                "generation": published.get("generation"),
                "previous": published.get("previous"),
                "published": bool(published.get("published")),
                "index_digest": digest,
            },
        }
    finally:
        release_lock(lock)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="incrementally rebuild and publish the unified Fact Registry")
    parser.add_argument("--source", required=True, help="memories root containing topics/")
    parser.add_argument("--index", required=True, help="working Registry V2 index directory")
    parser.add_argument("--root", required=True, help="publication root (generations/, CURRENT.json)")
    parser.add_argument("--dry-run", action="store_true", help="build but do not publish")
    parser.add_argument("--watch", action="store_true", help="keep polling instead of one run")
    parser.add_argument("--interval", type=float, default=5.0, help="watch poll seconds")
    parser.add_argument("--json", action="store_true", help="compact machine-readable output")
    parser.add_argument("--user-space", default="admin",
                        help="OpenViking user space for derived topic URIs")
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    source = Path(args.source)
    index = Path(args.index)
    root = Path(args.root)
    interval = max(0.2, float(args.interval))
    while True:
        try:
            result = sync_once(source, index, root, dry_run=bool(args.dry_run),
                               user_space=args.user_space)
        except Exception as exc:
            print(json.dumps({"ok": False, "error": type(exc).__name__,
                              "message": str(exc)}, ensure_ascii=False))
            if not args.watch:
                return 1
            time.sleep(interval)
            continue
        if args.json:
            print(json.dumps(result, ensure_ascii=False))
        else:
            build = result.get("build") or {}
            pub = result.get("publication") or {}
            print(f"[registry-sync] {result['action']} "
                  f"topics={build.get('topics')} facts={build.get('facts')} "
                  f"added={build.get('added')} changed={build.get('changed')} "
                  f"removed={build.get('removed')} "
                  f"generation={pub.get('generation')}")
        if not args.watch:
            return 0
        time.sleep(interval)


if __name__ == "__main__":
    raise SystemExit(main())

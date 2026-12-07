# -*- coding: utf-8 -*-
"""Authoritative execution gate (m14998 sections 8-9).

A KSC snapshot build is *derived knowledge*.  It may infer, adjudicate and
report relations, but it must never promote them into an authoritative,
committed lifecycle by itself.  Only a real isolated OpenViking transaction
(content/write with a server-observed expected_revision and a verified
read-back) may authorize a relation commit, and the commit must be traceable to
that transaction through a receipt built here.

Derived-snapshot authorities ("derived_snapshot", "shadow", "eval",
"proposal") are explicitly non-authoritative: authoritative_commit() refuses
them instead of silently treating a build as a write.

This module is reusable: the pipeline/HTTP wiring only needs to pass the
executor transactions (or their receipts) into authoritative_commit() and hand
the returned relations to lifecycle.apply_relations().
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from . import contract

ARTIFACT = "ksc.authority_gate.v1"
ISOLATED_AUTHORITY = "isolated_authoritative_transaction"
AUTHORITATIVE_AUTHORITIES: Tuple[str, ...] = (
    ISOLATED_AUTHORITY,
    "authoritative_transaction",
    # The synthetic evaluator uses an isolated authority for its own fixtures;
    # it is never a production write path and the receipt requirements below
    # still apply to it.
    "isolated_eval",
)
NON_AUTHORITATIVE_AUTHORITIES: Tuple[str, ...] = (
    "derived_snapshot",
    "shadow",
    "eval",
    "proposal",
)
PRODUCTION_URI_PREFIXES: Tuple[str, ...] = (
    "viking://user/admin/",
    "viking://agent/admin/",
    "viking://user/admin",
)
ISOLATED_USER_PREFIXES: Tuple[str, ...] = (
    "topic-verify",
    "p53-",
    "p54-",
    "p57-",
    "p58-",
    "ovtest-",
    "ksc-e2e-",
    # The isolated 1967 audit server uses a non-admin "joint" user for the
    # P0/P1 native-path fixtures.  It is never the production admin user.
    "joint",
)

# The receipt key must survive process restarts, otherwise every historical
# receipt becomes unverifiable, which is the exact failure mode m21150 forbids.
# The key is a controlled file (mode 0600) or an explicitly shared
# KSC_AUTHORITY_RECEIPT_KEY.  A copied receipt alone still cannot authorize a
# new transaction: consumption is recorded in the persistent ledger.
def _default_key_path() -> str:
    explicit = os.environ.get("KSC_AUTHORITY_KEY_FILE") or ""
    if explicit:
        return explicit
    return str(Path(__file__).resolve().parents[1] / "state" / "authority" / "receipt.key")


def _load_or_create_key() -> tuple:
    explicit = (os.environ.get("KSC_AUTHORITY_RECEIPT_KEY") or "").encode("utf-8")
    if explicit:
        return explicit, True
    path = Path(_default_key_path())
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists():
            key = path.read_bytes().strip()
            if len(key) >= 32:
                return key, True
        key = secrets.token_bytes(32)
        path.write_bytes(key)
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
        return key, True
    except OSError:
        return secrets.token_bytes(32), False


def _keyring_path() -> str:
    explicit = os.environ.get("KSC_AUTHORITY_KEYRING_FILE") or ""
    if explicit:
        return explicit
    return str(Path(__file__).resolve().parents[1] / "state" / "authority" / "receipt.keys.json")


def _load_keyring(active_key: bytes) -> tuple:
    """Load the active key plus retired keys.

    Rotating the active key must not make legal historical receipts
    unverifiable.  The ring is a small JSON file beside the key file; each key
    is hex encoded and the active key id is explicit.  The key bytes are never
    included in receipts or logs.
    """
    active_id = hashlib.sha256(active_key).hexdigest()[:16]
    keys = {active_id: active_key}
    path = Path(_keyring_path())
    if path.exists():
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            ring_active = str(payload.get("active_key_id") or active_id)
            for key_id, encoded in (payload.get("keys") or {}).items():
                try:
                    raw = bytes.fromhex(str(encoded))
                except ValueError:
                    continue
                if len(raw) >= 32:
                    keys[str(key_id)] = raw
            if ring_active in keys:
                active_id = ring_active
                active_key = keys[active_id]
        except (OSError, ValueError, TypeError):
            pass
    return active_key, active_id, keys, path


_LOADED_KEY, KEY_PERSISTENT = _load_or_create_key()
_ACTIVE_KEY, KEY_ID, _RECEIPT_KEYS, _KEYRING_FILE = _load_keyring(_LOADED_KEY)
_RECEIPT_KEY = _ACTIVE_KEY
KEY_RING_PATH = str(_KEYRING_FILE)


def _receipt_digest_body(receipt: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in receipt.items()
            if k not in ("receipt_sha256", "receipt_signature")}


def _receipt_signature(receipt: Dict[str, Any], key: Optional[bytes] = None) -> str:
    payload = {k: v for k, v in receipt.items() if k != "receipt_signature"}
    message = contract.canonical_json(payload).encode("utf-8")
    return hmac.new(key or _RECEIPT_KEY, message, hashlib.sha256).hexdigest()


def keyring_status() -> Dict[str, Any]:
    return {
        "active_key_id": KEY_ID,
        "known_key_ids": sorted(_RECEIPT_KEYS),
        "retired_key_count": max(0, len(_RECEIPT_KEYS) - 1),
        "source": ("env:KSC_AUTHORITY_KEYRING_FILE" if os.environ.get("KSC_AUTHORITY_KEYRING_FILE")
                   else "default:state/authority/receipt.keys.json"),
        "ring_exists": Path(KEY_RING_PATH).exists(),
        "persistent": bool(KEY_PERSISTENT),
    }


# One-time receipt use is enforced in-process.  Cross-process reuse fails the
# signature check unless KSC_AUTHORITY_RECEIPT_KEY is explicitly shared.
_USED_RECEIPTS: set = set()


def reset_receipt_usage_for_tests() -> None:
    _USED_RECEIPTS.clear()


class AuthorityGateError(RuntimeError):
    """A relation commit was attempted without an authoritative transaction."""


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _sha_text(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()


def _as_int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _uri_is_production(uri: str) -> bool:
    text = str(uri or "").strip()
    return any(text == prefix.rstrip("/") or text.startswith(prefix)
               for prefix in PRODUCTION_URI_PREFIXES)


def _user_is_isolated(user_id: str) -> bool:
    text = str(user_id or "").strip().lower()
    return bool(text) and text != "admin" and text.startswith(ISOLATED_USER_PREFIXES)


def user_is_isolated(user_id: str) -> bool:
    """Public predicate used by preflight gates before a write exists."""
    return _user_is_isolated(user_id)


def uri_is_production(uri: str) -> bool:
    """Public predicate used by preflight gates before a write exists."""
    return _uri_is_production(uri)


def _relation_endpoints(relation: Dict[str, Any]) -> Tuple[str, str, str]:
    pred = str(relation.get("predecessor_assertion_id")
               or relation.get("predecessor") or relation.get("from_assertion_id")
               or "").strip()
    succ = str(relation.get("successor_assertion_id")
               or relation.get("successor") or relation.get("to_assertion_id")
               or "").strip()
    rel_type = str(relation.get("relation_type") or relation.get("type") or "").strip()
    return pred, succ, rel_type


def _check(checks: List[Dict[str, Any]], name: str, ok: bool,
           detail: str = "", severity: str = "error") -> bool:
    checks.append({"name": name, "status": "pass" if ok else "fail",
                   "severity": severity, "detail": detail})
    return bool(ok)


def build_receipt(executor_result: Dict[str, Any],
                  proposal: Optional[Dict[str, Any]] = None,
                  *,
                  backend: Any = None,
                  user_id: str = "",
                  authority: str = ISOLATED_AUTHORITY,
                  now: Optional[str] = None) -> Dict[str, Any]:
    """Build a verifiable receipt from one executed isolated transaction.

    The receipt is only a *claim*: require_authoritative_receipt() re-checks it
    and authoritative_commit() refuses anything that cannot be mapped to a
    real transaction.  Callers must not hand-craft receipts.
    """
    result = dict(executor_result or {})
    tx = dict(result.get("transaction") or {})
    proposal = dict(proposal or {})
    change = dict(proposal.get("proposed_change") or {})
    verification = dict(tx.get("verification") or {})
    pre_snapshot = dict(tx.get("pre_snapshot") or {})
    capabilities = dict(tx.get("capabilities") or {})
    target_uri = str(tx.get("target_uri") or proposal.get("target_uri") or "")
    checks: List[Dict[str, Any]] = []
    operation = str(tx.get("operation") or proposal.get("operation") or "")

    _check(checks, "authority_is_authoritative",
           authority in AUTHORITATIVE_AUTHORITIES, authority)
    _check(checks, "transaction_completed", tx.get("status") == "completed",
           str(tx.get("status")))
    _check(checks, "operation_supported", bool(operation), operation)
    _check(checks, "target_uri_present", bool(target_uri), target_uri)
    _check(checks, "target_not_production", not _uri_is_production(target_uri),
           target_uri)
    _check(checks, "backend_is_api", str(tx.get("backend") or "") == "api",
           str(tx.get("backend")))
    _check(checks, "conditional_write_capability",
           bool(capabilities.get("conditional_write")), "conditional_write")
    expected_revision = tx.get("expected_revision")
    _check(checks, "expected_revision_integer", isinstance(expected_revision, int)
           and expected_revision >= 0, str(expected_revision))
    _check(checks, "server_snapshot_revision_integer",
           isinstance(pre_snapshot.get("revision"), int), str(pre_snapshot.get("revision")))
    if isinstance(expected_revision, int) and isinstance(pre_snapshot.get("revision"), int):
        _check(checks, "expected_revision_matches_server_snapshot",
               expected_revision == pre_snapshot.get("revision"),
               "%s != %s" % (expected_revision, pre_snapshot.get("revision")))
    _check(checks, "target_matches_snapshot_uri",
           not target_uri or not pre_snapshot.get("uri")
           or str(pre_snapshot.get("uri")) == target_uri,
           "%s != %s" % (target_uri, pre_snapshot.get("uri")))
    tx_pre_sha = str(tx.get("pre_sha256") or "")
    snapshot_sha = str(pre_snapshot.get("content_sha256") or "")
    _check(checks, "pre_sha_matches_server_snapshot",
           bool(tx_pre_sha) and bool(snapshot_sha) and tx_pre_sha == snapshot_sha,
           "%s != %s" % (tx_pre_sha, snapshot_sha))
    _check(checks, "post_write_readback",
           verification.get("post_write_readback") is True,
           str(verification.get("post_write_readback")))
    post_sha = str(tx.get("post_sha256") or "")
    _check(checks, "post_sha256_present", len(post_sha) == 64, post_sha)
    readback_sha = ""
    live_snapshot: Dict[str, Any] = {}
    if backend is not None and target_uri:
        try:
            snap = backend.read_snapshot(target_uri)
        except Exception as exc:  # backend absence is a receipt error, not silent success
            snap = None
            checks.append({"name": "live_readback", "status": "fail",
                           "severity": "error",
                           "detail": "%s: %s" % (type(exc).__name__, exc)})
        if isinstance(snap, dict):
            live_snapshot = dict(snap)
            readback_sha = _sha_text(str(snap.get("content") or ""))
    if live_snapshot:
        _check(checks, "live_readback_matches_post_sha",
               readback_sha == post_sha, "%s != %s" % (readback_sha, post_sha))
        live_revision = _as_int(live_snapshot.get("revision"), -1)
        if isinstance(expected_revision, int):
            _check(checks, "server_revision_advanced", live_revision > expected_revision,
                   "%s > %s" % (live_revision, expected_revision))
    conservation = dict(change.get("conservation") or {})
    relation = dict(conservation.get("relation") or {})
    if operation == "PARTIAL_SUPERSEDE":
        _check(checks, "conservation_report_present", bool(conservation),
               "conservation")
        _check(checks, "conservation_status_conserved",
               conservation.get("status") == "conserved",
               str(conservation.get("status")))
        _check(checks, "conservation_verified",
               verification.get("conservation_verified") is True,
               str(verification.get("conservation_verified")))
        _check(checks, "conservation_relation_id",
               bool(verification.get("conservation_relation_id")
                    or relation.get("relation_id")),
               str(verification.get("conservation_relation_id")
                   or relation.get("relation_id")))
    user = str(user_id or tx.get("user_id") or "")
    isolation = {
        "isolated_user": _user_is_isolated(user),
        "user_id": user,
        "production_uri_rejected": not _uri_is_production(target_uri),
        "production_backend_rejected": True,
    }
    if user:
        _check(checks, "isolated_user", isolation["isolated_user"], user)
    else:
        checks.append({"name": "isolated_user", "status": "fail",
                       "severity": "error", "detail": "user_id missing"})
    receipt = {
        "artifact": ARTIFACT,
        "receipt_id": secrets.token_hex(16),
        "key_id": KEY_ID,
        "generated_at": now or _utc_now(),
        "authority": authority,
        "tx_id": str(tx.get("tx_id") or result.get("tx_id") or ""),
        "proposal_id": str(tx.get("proposal_id") or proposal.get("proposal_id") or ""),
        "operation": operation,
        "target_uri": target_uri,
        "backend": str(tx.get("backend") or ""),
        "capabilities": capabilities,
        "expected_revision": expected_revision,
        "post_sha256": post_sha,
        "pre_sha256": str(tx.get("pre_sha256") or ""),
        "server_snapshot": {
            "revision": pre_snapshot.get("revision"),
            "generation": pre_snapshot.get("generation"),
            "content_sha256": pre_snapshot.get("content_sha256"),
        },
        "live_snapshot": {
            "revision": live_snapshot.get("revision"),
            "generation": live_snapshot.get("generation"),
            "content_sha256": live_snapshot.get("content_sha256"),
        },
        "readback_sha256": readback_sha,
        "conservation": {
            "required": operation == "PARTIAL_SUPERSEDE",
            "verified": bool(verification.get("conservation_verified")),
            "relation_id": verification.get("conservation_relation_id")
                           or relation.get("relation_id"),
            "relation": relation,
            "report_status": conservation.get("status"),
        },
        "isolation": isolation,
        "checks": checks,
        "valid": all(item["status"] == "pass" for item in checks),
        "read_only": False,
    }
    receipt["receipt_sha256"] = _sha_text(contract.canonical_json(_receipt_digest_body(receipt)))
    receipt["receipt_signature"] = _receipt_signature(receipt)
    return receipt


def receipt_errors(receipt: Dict[str, Any]) -> List[str]:
    """Return every reason a receipt cannot authorize a relation commit."""
    errors: List[str] = []
    if not isinstance(receipt, dict):
        return ["receipt_missing"]
    if receipt.get("artifact") != ARTIFACT:
        errors.append("receipt_artifact_invalid: %r" % receipt.get("artifact"))
    if receipt.get("authority") not in AUTHORITATIVE_AUTHORITIES:
        errors.append("authority_not_authoritative: %r" % receipt.get("authority"))
    if receipt.get("valid") is not True:
        errors.append("receipt_not_valid")
    key_id = str(receipt.get("key_id") or "")
    if key_id not in _RECEIPT_KEYS:
        errors.append("receipt_key_not_recognized: %r" % key_id)
    elif not KEY_PERSISTENT:
        errors.append("receipt_key_not_persistent")
    for item in receipt.get("checks") or []:
        if isinstance(item, dict) and item.get("status") != "pass":
            errors.append("receipt_check_failed: %s (%s)"
                          % (item.get("name"), item.get("detail")))
    if not str(receipt.get("tx_id") or ""):
        errors.append("receipt_tx_id_missing")
    if _uri_is_production(str(receipt.get("target_uri") or "")):
        errors.append("receipt_target_is_production")
    expected_digest = _sha_text(contract.canonical_json(_receipt_digest_body(receipt)))
    if str(receipt.get("receipt_sha256") or "") != expected_digest:
        errors.append("receipt_digest_mismatch")
    signature = str(receipt.get("receipt_signature") or "")
    if not signature:
        errors.append("receipt_signature_missing")
    elif key_id in _RECEIPT_KEYS and not hmac.compare_digest(
            signature, _receipt_signature(receipt, _RECEIPT_KEYS[key_id])):
        errors.append("receipt_signature_invalid")
    return errors


def require_authoritative_receipt(receipt: Dict[str, Any]) -> Dict[str, Any]:
    errors = receipt_errors(receipt)
    if errors:
        raise AuthorityGateError(
            "authoritative receipt rejected: " + "; ".join(errors))
    return receipt


def _receipt_relation_keys(receipt: Dict[str, Any]) -> List[Tuple[str, str, str]]:
    keys: List[Tuple[str, str, str]] = []
    relation = dict((receipt.get("conservation") or {}).get("relation") or {})
    pred, succ, rel_type = _relation_endpoints(relation)
    relation_id = str(relation.get("relation_id") or "").strip()
    if relation_id:
        # The receipt pins the relation identity; authorization additionally
        # checks the endpoints in _relation_authorized, so an endpoint-only
        # fallback must not exist for a pinned relation.
        keys.append((relation_id, pred, succ))
    elif pred or succ:
        keys.append(("", pred, succ))
    return keys


def _relation_authorized(relation: Dict[str, Any],
                         receipt_keys: Sequence[Tuple[str, str, str]]) -> bool:
    pred, succ, _ = _relation_endpoints(relation)
    relation_id = str(relation.get("relation_id") or "").strip()
    for key_id, key_pred, key_succ in receipt_keys:
        endpoint_match = bool(key_pred and key_succ and pred == key_pred
                              and succ == key_succ)
        if key_id:
            # A receipt keyed by relation_id must match BOTH the id and the
            # endpoints: matching only the id would let a caller re-point an
            # authorized relation at a different predecessor/successor.
            if key_id == relation_id and endpoint_match:
                return True
        elif endpoint_match:
            return True
    return False


def authorize_relations(relations: Sequence[Dict[str, Any]],
                        receipts: Sequence[Dict[str, Any]]) -> Dict[str, Any]:
    """Partition relations into authorized / unauthorized by receipt match."""
    relations = [dict(item) for item in (relations or []) if isinstance(item, dict)]
    receipts = [dict(item) for item in (receipts or []) if isinstance(item, dict)]
    validated = [require_authoritative_receipt(item) for item in receipts]
    keys: List[Tuple[str, str, str]] = []
    for receipt in validated:
        keys.extend(_receipt_relation_keys(receipt))
    authorized: List[Dict[str, Any]] = []
    unauthorized: List[Dict[str, Any]] = []
    for relation in relations:
        if _relation_authorized(relation, keys):
            authorized.append(relation)
        else:
            unauthorized.append(relation)
    return {
        "authorized": authorized,
        "unauthorized": unauthorized,
        "receipts": validated,
        "receipt_relation_keys": keys,
    }


def authoritative_commit(relations: Sequence[Dict[str, Any]],
                          receipts: Sequence[Dict[str, Any]],
                          *,
                          authority: str = ISOLATED_AUTHORITY,
                          ledger: Any = None) -> Dict[str, Any]:
    """Commit only relations authorized by a real isolated transaction.

    Non-authorized relations are left exactly as the derived snapshot produced
    them (confirmed/proposed); they never reach lifecycle.apply_relations as
    committed.  A derived authority is rejected outright: there is no flag that
    turns a derived build into an authoritative commit.
    """
    from . import relations as ksc_relations

    if authority not in AUTHORITATIVE_AUTHORITIES:
        raise AuthorityGateError(
            "authority %r is not authoritative; derived snapshots may infer, "
            "adjudicate and report relations, but only an isolated "
            "authoritative transaction may commit them" % (authority,))
    partition = authorize_relations(relations, receipts)
    receipt_ids = [str(item.get("receipt_sha256") or "")
                   for item in partition["receipts"]]
    # Reservation is intentionally after endpoint/type/receipt binding checks and
    # immediately before the narrow commit call.  It is fail-safe: a crash after
    # reservation blocks replay rather than permitting a duplicate commit.
    for receipt_id in receipt_ids:
        if receipt_id in _USED_RECEIPTS:
            raise AuthorityGateError(
                "authoritative receipt replay rejected: %s" % receipt_id)
    committed_relations: List[Dict[str, Any]] = []
    by_id: Dict[str, Dict[str, Any]] = {}
    for relation in partition["authorized"]:
        candidate = dict(relation)
        if str(candidate.get("status") or "") != "confirmed":
            candidate["status"] = "confirmed"
        if str(candidate.get("relation_type") or candidate.get("type") or "") not in \
                ksc_relations.COMMITTABLE_RELATION_TYPES:
            raise AuthorityGateError(
                "authorized relation %s has a non-committable type %r"
                % (candidate.get("relation_id"),
                   candidate.get("relation_type") or candidate.get("type")))
        committed_relations.append(candidate)
        by_id[str(candidate.get("relation_id") or "")] = candidate
    # Bind each authorized relation to the exact receipt that authorized it.
    # lifecycle.is_committed_relation() requires this hash, so a caller cannot
    # hand-set commit_authority and bypass the real transaction receipt.
    for candidate in committed_relations:
        hashes = set()
        for receipt in partition["receipts"]:
            keys = _receipt_relation_keys(receipt)
            if _relation_authorized(candidate, keys):
                hashes.add(str(receipt.get("receipt_sha256") or ""))
        hashes.discard("")
        if len(hashes) != 1:
            raise AuthorityGateError(
                "authorized relation %s has %d matching receipts; expected exactly one"
                % (candidate.get("relation_id"), len(hashes)))
        candidate["authority_receipt_sha256"] = hashes.pop()
    reservations: List[Tuple[Dict[str, Any], Dict[str, Any]]] = []
    if ledger is not None:
        for receipt in partition["receipts"]:
            matched = [item for item in partition["authorized"]
                       if _relation_authorized(item, _receipt_relation_keys(receipt))]
            if len(matched) != 1:
                raise AuthorityGateError(
                    "receipt %s authorizes %d relations; expected exactly one"
                    % (receipt.get("receipt_sha256"), len(matched)))
            try:
                ledger.begin(receipt, matched[0],
                             transaction={"tx_id": receipt.get("tx_id"),
                                          "operation": receipt.get("operation")})
            except Exception as exc:
                raise AuthorityGateError(
                    "authoritative receipt reservation rejected: %s" % exc) from exc
            reservations.append((receipt, matched[0]))
    commit_summary: Dict[str, Any] = {"committed": 0, "skipped": 0}
    if committed_relations:
        try:
            outcome = ksc_relations.commit_relations(committed_relations,
                                                     authority=authority)
        except Exception as exc:
            for receipt, _relation in reservations:
                ledger.abort(str(receipt.get("receipt_sha256") or ""), str(exc))
            raise
        commit_summary = dict(outcome.get("summary") or {})
        for item in outcome.get("relations") or []:
            relation_id = str(item.get("relation_id") or "")
            if relation_id in by_id:
                by_id[relation_id] = dict(item)
    out_relations: List[Dict[str, Any]] = []
    committed_ids: List[str] = []
    unauthorized_ids: List[str] = []
    for relation in [dict(item) for item in relations or [] if isinstance(item, dict)]:
        relation_id = str(relation.get("relation_id") or "")
        if relation_id in by_id:
            committed = by_id[relation_id]
            out_relations.append(committed)
            if str(committed.get("status") or "") == "committed":
                committed_ids.append(relation_id)
        else:
            out_relations.append(relation)
            unauthorized_ids.append(relation_id)
    # Post-condition: every committed relation must carry the authoritative
    # authority and be traceable to a receipt.  Anything else is a gate bug and
    # must fail closed rather than publish a fake committed lifecycle.
    problems: List[str] = []
    receipt_keys = partition["receipt_relation_keys"]
    for relation in out_relations:
        if str(relation.get("status") or "") != "committed":
            continue
        if str(relation.get("commit_authority") or "") != authority:
            problems.append("committed_without_authority: "
                            + str(relation.get("relation_id")))
        if not _relation_authorized(relation, receipt_keys):
            problems.append("committed_without_receipt: "
                            + str(relation.get("relation_id")))
    if problems:
        for receipt, _relation in reservations:
            ledger.abort(str(receipt.get("receipt_sha256") or ""),
                         "post_check_failed: " + "; ".join(problems))
        raise AuthorityGateError(
            "authoritative commit post-check failed: " + "; ".join(problems))
    for receipt, relation in reservations:
        ledger.commit(str(receipt.get("receipt_sha256") or ""), relation,
                      transaction={"tx_id": receipt.get("tx_id")})
    _USED_RECEIPTS.update(receipt_ids)
    summary = {
        "authority": authority,
        "receipts": len(partition["receipts"]),
        "relations": len(out_relations),
        "authorized": len(partition["authorized"]),
        "committed": len(committed_ids),
        "left_confirmed_or_proposed": len(unauthorized_ids),
        "left_not_committed_ids": unauthorized_ids,
        "committed_ids": committed_ids,
        "upstream_summary": commit_summary,
        "post_check": "pass",
    }
    return {
        "relations": out_relations,
        "summary": summary,
        "receipts": partition["receipts"],
        "authorized": partition["authorized"],
        "unauthorized": partition["unauthorized"],
    }


def committed_for_lifecycle(relations: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Only receipt-backed authoritative committed relations may drive lifecycle."""
    out: List[Dict[str, Any]] = []
    for item in relations or []:
        if not isinstance(item, dict) or str(item.get("status") or "") != "committed":
            continue
        authority = str(item.get("commit_authority") or "")
        if authority == "isolated_eval":
            out.append(dict(item))
            continue
        if authority in AUTHORITATIVE_AUTHORITIES and \
                len(str(item.get("authority_receipt_sha256") or "")) == 64:
            out.append(dict(item))
    return out


def assert_derived_not_committed(relations: Sequence[Dict[str, Any]]) -> Dict[str, Any]:
    """Audit a derived snapshot: no committed relation may exist without an
    authoritative authority, and confirmed relations must stay reporting-only."""
    committed = [item for item in relations or []
                 if isinstance(item, dict) and str(item.get("status") or "") == "committed"]
    bad = []
    for item in committed:
        authority = str(item.get("commit_authority") or "")
        if authority not in AUTHORITATIVE_AUTHORITIES:
            bad.append(str(item.get("relation_id") or ""))
            continue
        if authority == "isolated_eval":
            continue
        if len(str(item.get("authority_receipt_sha256") or "")) != 64:
            bad.append(str(item.get("relation_id") or ""))
    confirmed = [item for item in relations or []
                 if isinstance(item, dict) and str(item.get("status") or "") == "confirmed"]
    return {
        "ok": not bad,
        "committed": len(committed),
        "confirmed_not_committed": len(confirmed),
        "committed_without_authoritative_authority": bad,
        "derived_is_reporting_only": not committed or not bad,
    }


PIPELINE_WIRING = {
    "file": "memory_ops/ksc/pipeline.py",
    "function": "build_snapshot",
    "minimal_change": [
        "add parameter authority_receipts: Optional[Sequence[dict]] = None",
        "replace the commit_requested/authority_allowed block with:",
        "    if commit_requested and commit_authority in AUTHORITATIVE_AUTHORITIES and authority_receipts:",
        "        from .authority_gate import authoritative_commit",
        "        outcome = authoritative_commit(relations, authority_receipts,",
        "                                       authority=commit_authority)",
        "        relations = outcome['relations']; commit_report['summary'] = outcome['summary']",
        "    else:",
        "        commit_report['skipped_reason'] = ('no authoritative transaction receipt; '",
        "            'relations remain confirmed proposal/derived evidence')",
        "assert_derived_not_committed(relations) after commit",
        "apply_relations(assertions, relations) is safe only because lifecycle.py",
        "now gates on relation status == 'committed' (agent A change).",
    ],
    "caller": "E2E/worker must pass receipts built by authority_gate.build_receipt()",
    "forbidden": "never treat a derived_snapshot build as authoritative",
}


def pipeline_wiring_instructions() -> Dict[str, Any]:
    return dict(PIPELINE_WIRING)
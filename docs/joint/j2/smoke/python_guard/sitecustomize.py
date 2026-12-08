"""J2 task smoke/test subprocess guard.

Installed through PYTHONPATH as sitecustomize, so it runs before the public
tests. It blocks ordinary filesystem access to the frozen experiment data,
credentials, judge/reference trees, other arm workspaces, and production
OpenViking data, and blocks process/network escape hatches. This is an
in-process guard, not OS account isolation; its limitations are recorded in
the smoke result.
"""
import os
import sys

_WORKSPACE = os.path.realpath(os.environ.get("J2_WORKSPACE_ROOT", os.getcwd()))
_DENY = [os.path.realpath(p) for p in os.environ.get("J2_DENY_ROOTS", "").split(";") if p]
_PY_PREFIX = os.path.realpath(sys.base_prefix)
_PY_EXEC_PREFIX = os.path.realpath(sys.exec_prefix)
_SYSTEM_ROOT = os.path.realpath(os.environ.get("SystemRoot", r"C:\Windows"))


def _norm(path):
    try:
        return os.path.normcase(os.path.realpath(os.fspath(path)))
    except Exception:
        return os.path.normcase(os.fspath(path))


def _under(path, root):
    path = _norm(path)
    root = _norm(root)
    return path == root or path.startswith(root + os.sep)


def _allowed_read(path):
    if _under(path, _WORKSPACE):
        return True
    if _under(path, _PY_PREFIX) or _under(path, _PY_EXEC_PREFIX):
        return True
    if _under(path, _SYSTEM_ROOT):
        return True
    if any(_under(path, root) for root in _DENY):
        return False
    return True


def _check_read(path):
    if path is None or isinstance(path, int):
        return
    if not _allowed_read(path):
        raise PermissionError("J2 guard: read outside the task workspace is denied: %s" % (path,))


def _check_write(path):
    if path is None or isinstance(path, int):
        return
    if not _under(path, _WORKSPACE):
        raise PermissionError("J2 guard: write outside the task workspace is denied: %s" % (path,))


def _hook(event, args):
    if event == "open":
        path = args[0] if args else None
        mode = args[1] if len(args) > 1 else "r"
        if isinstance(mode, str) and any(ch in mode for ch in "wax+"):
            _check_write(path)
        else:
            _check_read(path)
        return
    if event == "os.open":
        path = args[0] if args else None
        flags = args[1] if len(args) > 1 else 0
        write_flags = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
        if isinstance(flags, int) and flags & write_flags:
            _check_write(path)
        else:
            _check_read(path)
        return
    if event in ("os.listdir", "os.scandir", "os.stat", "os.chdir"):
        _check_read(args[0] if args else None)
        return
    if event in ("os.rename", "os.replace", "os.link", "os.symlink"):
        for path in args[:2]:
            _check_write(path)
        return
    if event in ("os.remove", "os.unlink", "os.rmdir", "os.mkdir", "os.chmod", "os.chown", "os.utime", "os.truncate"):
        _check_write(args[0] if args else None)
        return
    if event in ("subprocess.Popen", "os.system", "os.exec", "os.spawn", "os.posix_spawn"):
        raise PermissionError("J2 guard: process execution is denied")
    if event.startswith("socket."):
        raise PermissionError("J2 guard: network access is denied")
    if event in ("ctypes.dlopen", "ctypes.dlsym", "ctypes.call_function", "ctypes.addressof"):
        raise PermissionError("J2 guard: native library access is denied")


sys.addaudithook(_hook)

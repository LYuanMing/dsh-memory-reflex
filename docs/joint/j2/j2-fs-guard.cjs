"use strict";
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { fileURLToPath } = require("node:url");

const roots = (process.env.J2_FS_DENY || "")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) => path.resolve(s).replace(/[\\/]+$/, "").toLowerCase());

function toPath(value) {
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  if (value instanceof URL) {
    try { return fileURLToPath(value); } catch { return ""; }
  }
  return "";
}
function denied(value) {
  const raw = toPath(value);
  if (!raw) return false;
  let resolved;
  try { resolved = path.resolve(raw).toLowerCase(); } catch { return false; }
  return roots.some((root) => resolved === root || resolved.startsWith(root + path.sep));
}
function refuse(value) {
  const error = new Error("j2_fs_guard: access denied for " + toPath(value));
  error.code = "EACCES";
  error.errno = -13;
  error.path = toPath(value);
  throw error;
}
function check(value) {
  if (denied(value)) refuse(value);
}
function wrap(name) {
  const original = fs[name];
  if (typeof original !== "function") return;
  const guarded = function guarded(...args) {
    check(args[0]);
    return original.apply(this, args);
  };
  if (typeof original.native === "function") {
    guarded.native = function guardedNative(...args) {
      check(args[0]);
      return original.native.apply(original, args);
    };
  }
  fs[name] = guarded;
}
const originalExists = fs.existsSync;
fs.existsSync = function guardedExists(value) {
  if (denied(value)) return false;
  return originalExists(value);
};
for (const name of [
  "access", "accessSync", "appendFile", "appendFileSync", "chmod", "chmodSync",
  "chown", "chownSync", "copyFile", "copyFileSync", "cp", "cpSync", "createReadStream",
  "createWriteStream", "lchmod", "lchmodSync", "lchown", "lchownSync",
  "link", "linkSync", "lstat", "lstatSync", "mkdir", "mkdirSync", "mkdtemp", "mkdtempSync",
  "open", "openSync", "opendir", "opendirSync", "readdir", "readdirSync", "readFile",
  "readFileSync", "readlink", "readlinkSync", "realpath", "realpathSync", "rename",
  "renameSync", "rm", "rmSync", "rmdir", "rmdirSync", "stat", "statSync", "statfs",
  "statfsSync", "symlink", "symlinkSync", "truncate", "truncateSync", "unlink",
  "unlinkSync", "utimes", "utimesSync", "watch", "watchFile", "writeFile", "writeFileSync",
]) wrap(name);
for (const name of [
  "access", "appendFile", "chmod", "chown", "copyFile", "cp", "lchmod", "lchown",
  "link", "lstat", "mkdir", "mkdtemp", "open", "opendir", "readdir", "readFile",
  "readlink", "realpath", "rename", "rm", "rmdir", "stat", "statfs", "symlink",
  "truncate", "unlink", "utimes", "watch", "writeFile",
]) {
  const original = fsp[name];
  if (typeof original !== "function") continue;
  fsp[name] = function guarded(...args) {
    check(args[0]);
    return original.apply(this, args);
  };
}
module.exports = { denied };

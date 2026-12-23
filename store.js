/**
 * Tiny JSON file store under the data directory (git-ignored).
 *
 * DATA_DIR lets a host with a persistent disk point the app at it (e.g. a
 * Render disk mount). On a read-only or ephemeral filesystem writes fail or
 * vanish silently and the app keeps working from memory.
 */

const fs = require("fs");
const path = require("path");

const DIR = process.env.DATA_DIR || path.join(__dirname, "data");

const unread = new Set(); // files that exist but whose last read failed

function readJson(name, fallback = null) {
  const file = path.join(DIR, name);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    // there, but unreadable right now: do not let the next save replace it
    if (e.code !== "ENOENT") unread.add(name);
    return fallback;
  }
  unread.delete(name);
  try {
    return JSON.parse(text);
  } catch {
    // keep a damaged file for rescue instead of letting the next save replace it
    try {
      fs.renameSync(file, file + ".damaged");
    } catch {
      /* nothing more to do */
    }
    return fallback;
  }
}

/** Atomic write (temp file + rename) so a crash never leaves a torn file. */
function writeJson(name, data) {
  if (unread.has(name)) return false;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, name);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

module.exports = { DIR, readJson, writeJson };

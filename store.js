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

function readJson(name, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8"));
  } catch {
    return fallback;
  }
}

/** Atomic write (temp file + rename) so a crash never leaves a torn file. */
function writeJson(name, data) {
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

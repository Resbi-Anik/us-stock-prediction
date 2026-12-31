/** store.js in memory: what is written is read back as JSON, like a file. */
module.exports = function files() {
  const kept = new Map();
  return { readJson: (f) => (kept.has(f) ? JSON.parse(kept.get(f)) : null), writeJson: (f, v) => void kept.set(f, JSON.stringify(v)), kept };
};

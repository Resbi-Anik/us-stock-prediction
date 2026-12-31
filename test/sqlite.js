const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");

/** D1's HTTPS API in front of a real SQLite database: the statements are truly run, with text parameters as there. */
module.exports = function sqlite() {
  const db = new DatabaseSync(":memory:");
  const fetchImpl = async (url, { body }) => {
    const { sql, params } = JSON.parse(body);
    assert.ok((params || []).every((p) => typeof p === "string"));
    try {
      const results = db.prepare(sql).all(...(params || []));
      return { ok: true, status: 200, json: async () => ({ success: true, result: [{ results }] }) };
    } catch (e) {
      return { ok: false, status: 400, json: async () => ({ success: false, errors: [{ message: e.message }] }) };
    }
  };
  return { db, options: { accountId: "a", databaseId: "d", token: "t", fetchImpl } };
};

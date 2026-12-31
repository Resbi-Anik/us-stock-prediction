/**
 * A table in the accounts' Cloudflare D1 database, made on first use — no
 * dependencies. Gives back a function that sends one statement and answers
 * with its rows. `what` names the database in error messages; `options` are
 * those of d1Client in auth.js.
 */

const { d1Client } = require("./auth.js");

function d1Table(ddl, what, options) {
  const run = d1Client({ what, ...options });
  let table = null;
  return async (sql, params) => {
    await (table ||= run(ddl).catch((e) => {
      table = null; // ask again next time
      throw e;
    }));
    return run(sql, params);
  };
}

/** The accounts' database from the app's settings, or null: things are then kept in the data directory. */
function d1FromEnv(env = process.env) {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_D1_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN: token } = env;
  return accountId && databaseId && token ? { accountId, databaseId, token } : null;
}

module.exports = { d1Table, d1FromEnv };

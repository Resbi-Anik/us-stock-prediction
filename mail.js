/**
 * Sending email, through Brevo's web API — no dependencies. (The live host's
 * free plan closes the ports of ordinary mail servers.)
 *
 * On only with both settings: BREVO_API_KEY, and MAIL_FROM, an address Brevo
 * has confirmed as the sender. Without them everything that needs email is
 * left out of the page. Messages are plain text: there is no picture in them
 * that could report who opened one. Addresses are never written to the log.
 */

const URL_ = "https://api.brevo.com/v3/smtp/email";
const NAME = "Stock Radar";

/**
 * On an error, `refused` says the service answered no, so nothing was sent;
 * without it that is not known. `letter` says it refused this one message, not
 * all of them: sending it again is of no use, and others may go through.
 */
function createMail({ key, from, fetchImpl = fetch, now = Date.now } = {}) {
  const on = !!(key && from);
  const state = { sentAt: null, error: null };
  async function send({ to, subject, text }) {
    if (!on) throw Object.assign(new Error("email is not set up"), { refused: true });
    let res;
    try {
      res = await fetchImpl(URL_, {
        method: "POST",
        headers: { "api-key": key, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ sender: { name: NAME, email: from }, to: [{ email: to }], subject, textContent: text }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      state.error = "no answer";
      throw new Error("email: no answer");
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      // its code only: the message can name the address
      state.error = `HTTP ${res.status}${/^[\w ]{1,40}$/.test(body?.code || "") ? ` ${body.code}` : ""}`;
      throw Object.assign(new Error(`email: ${state.error}`), { refused: res.status < 500, letter: /^(invalid|missing)_parameter$/.test(body?.code || "") });
    }
    state.sentAt = new Date(now()).toISOString();
    state.error = null;
  }
  return { on, send, status: () => ({ on, ...state }) };
}

const fromEnv = (env = process.env) => createMail({ key: env.BREVO_API_KEY, from: env.MAIL_FROM });

module.exports = { createMail, fromEnv };

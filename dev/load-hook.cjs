/**
 * Loaded into the server by load-test.mjs, before anything else: full price
 * histories come from the saved answers, what Yahoo refuses to Render is
 * refused here too, and the memory in use is reported ten times a second.
 */
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");

const real = https.get;
const saved = (url) => {
  const m = /\/v8\/finance\/chart\/([^?]+)\?range=10y/.exec(url);
  const file = m && path.join(process.env.LOAD_TEST_ANSWERS, m[1] + ".json");
  return file && fs.existsSync(file) ? file : null;
};
function answer(status, body, done) {
  const req = new EventEmitter();
  req.destroy = () => {};
  setTimeout(() => {
    const res = Readable.from([body]);
    res.statusCode = status;
    res.headers = {};
    res.on("end", () => req.emit("close"));
    done(res);
  }, 20);
  return req;
}
https.get = (url, options, done) => {
  const file = saved(String(url));
  if (file) return answer(200, fs.readFileSync(file), done);
  if (/quoteSummary|getcrumb/.test(String(url))) return answer(401, Buffer.from("{}"), done);
  return real(url, options, done);
};

setInterval(() => {
  const m = process.memoryUsage();
  process.send?.({ rss: m.rss, heap: m.heapUsed });
}, 100).unref();

/**
 * The days that matter to what is held, as a calendar file: any calendar app
 * opens it and does the reminding, so the app needs no email address or
 * permission for it. No imports: the tests load this file by itself.
 */

const compact = (day) => day.replaceAll("-", "");
const dayAfter = (day) => new Date(Date.parse(day + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);
const text = (s) => s.replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
/** Lines longer than the format allows go on in the next one, after a space. */
const fold = (line) => line.replace(/(.{70})(?=.)/g, "$1\r\n ");

/**
 *   events  [{ day, title, note }], a whole day each
 *   now     when the file is made
 */
export function calendarFile(events, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Stock Radar//Look days//EN"];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      // the same event keeps its name, so opening a newer file updates it instead of adding another
      `UID:${compact(e.day)}-${e.kind}@stock-radar`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(e.day)}`,
      `DTEND;VALUE=DATE:${compact(dayAfter(e.day))}`,
      `SUMMARY:${text(e.title)}`,
      `DESCRIPTION:${text(e.note)}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${text(e.title)}`,
      "TRIGGER:PT9H", // nine in the morning of that day
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/**
 * The look days and the results dates of what is held.
 *   rows     from plan (holdings.js)
 *   results  [{ symbol, day, estimated }]
 */
export function eventsOf(rows, results) {
  const byDay = (list) => {
    const days = new Map();
    for (const x of list) days.set(x.day, [...(days.get(x.day) || []), x]);
    return [...days].sort((a, b) => a[0].localeCompare(b[0]));
  };
  const looks = byDay(rows.filter((r) => r.reviewDay && r.act !== "sell").map((r) => ({ symbol: r.symbol, day: r.reviewDay })));
  return [
    ...looks.map(([day, list]) => ({
      day,
      kind: "look",
      title: `Stock Radar: look at ${list.map((x) => x.symbol).join(", ")}`,
      note: "A month of trading days is up. Open Stock Radar to see which still rank high enough to be kept by the tested routine.",
    })),
    ...byDay(results).map(([day, list]) => ({
      day,
      kind: "results",
      title: `Results: ${list.map((x) => x.symbol + (x.estimated ? " (expected)" : "")).join(", ")}`,
      note: "Company results. The price can jump either way; the ranking does not foresee it.",
    })),
  ].sort((a, b) => a.day.localeCompare(b.day));
}

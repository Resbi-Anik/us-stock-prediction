/** Notifications on this browser (push.js on the server, public/sw.js here). */
import { ask } from "./own.js";
import { saved } from "./saved.js";

const MINE = "notifyFor"; // whose notifications were turned on in this browser: the server's mark of them

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
/** An iPhone or iPad allows them only for an app opened from the home screen. */
const needsHomeScreen = () => !supported() && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const bytesOf = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const textOf = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const fingerprint = async (endpoint) => textOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)));

const current = async () => (await (await navigator.serviceWorker.getRegistration("/sw.js"))?.pushManager.getSubscription()) || null;

async function stateOf({ key, me, devices, sent }) {
  if (!supported()) return { possible: false, homeScreen: needsHomeScreen(), on: false, others: devices.length };
  const mine = await current();
  const on = !!mine && Notification.permission === "granted" && devices.includes(await fingerprint(mine.endpoint));
  if (on) saved.set(MINE, me);
  return { possible: true, blocked: Notification.permission === "denied", on, others: devices.length - (on ? 1 : 0), key, sent };
}

/** { possible, homeScreen, blocked, on, others: how many other devices have them } */
export const getPush = async () => stateOf(await ask("/api/push"));

export async function turnOnPush() {
  // asked first: a browser shows its question only in answer to a press
  const allowed = await Notification.requestPermission();
  if (allowed !== "granted") throw new Error(allowed === "denied" ? "Your browser blocks notifications from this site. Allow them in its settings, then try again." : "Notifications were not allowed.");
  return subscribe(await ask("/api/push"));
}

async function subscribe({ key }) {
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  let mine = await pushManager.getSubscription();
  if (mine?.options.applicationServerKey && textOf(mine.options.applicationServerKey) !== key) {
    await mine.unsubscribe(); // made for an older key of the app: nothing would arrive
    mine = null;
  }
  try {
    mine ||= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(key) });
  } catch {
    throw new Error("This browser could not reach its notification service. Some browsers, and private windows, do not allow it.");
  }
  return stateOf(await ask("/api/push", { add: mine.toJSON() }));
}

export async function turnOffPush() {
  saved.set(MINE, "");
  const mine = await current();
  let left;
  try {
    left = await ask("/api/push", mine ? { remove: mine.endpoint } : undefined);
  } finally {
    // also when the server does not answer: nothing arrives here any more, and it forgets the address when it finds that out
    await mine?.unsubscribe();
  }
  return stateOf(left);
}

/**
 * When the app is opened: turned on here by this very person, but no longer at
 * work (the browser dropped its address, or a new password ended every
 * session), they are turned on again. A failure is left for the next time.
 */
export async function keepPush() {
  if (!supported() || Notification.permission !== "granted" || !saved.get(MINE)) return;
  const now = await ask("/api/push");
  if (now.me === saved.get(MINE) && !(await stateOf(now)).on) await subscribe(now);
}

export const testPush = async () => stateOf(await ask("/api/push", { test: true }));

/** Before signing out: what is about this person must not go on arriving here. */
export async function forgetDevice() {
  if (supported() && (await current())) await turnOffPush();
}

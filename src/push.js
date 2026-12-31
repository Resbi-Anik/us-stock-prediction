/** Notifications on this browser (push.js on the server, public/sw.js here). */
import { ask } from "./own.js";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
/** An iPhone or iPad allows them only for an app opened from the home screen. */
const needsHomeScreen = () => !supported() && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const bytesOf = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const textOf = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const fingerprint = async (endpoint) => textOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)));

const current = async () => (await (await navigator.serviceWorker.getRegistration("/sw.js"))?.pushManager.getSubscription()) || null;

async function stateOf({ key, devices, sent }) {
  if (!supported()) return { possible: false, homeScreen: needsHomeScreen(), on: false, others: devices.length };
  const mine = await current();
  const on = !!mine && Notification.permission === "granted" && devices.includes(await fingerprint(mine.endpoint));
  return { possible: true, blocked: Notification.permission === "denied", on, others: devices.length - (on ? 1 : 0), key, sent };
}

/** { possible, homeScreen, blocked, on, others: how many other devices have them } */
export const getPush = async () => stateOf(await ask("/api/push"));

export async function turnOnPush() {
  // asked first: a browser shows its question only in answer to a press
  const allowed = await Notification.requestPermission();
  if (allowed !== "granted") throw new Error(allowed === "denied" ? "Your browser blocks notifications from this site. Allow them in its settings, then try again." : "Notifications were not allowed.");
  const { key } = await ask("/api/push");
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
  const mine = await current();
  const left = mine ? await ask("/api/push", { remove: mine.endpoint }) : await ask("/api/push");
  await mine?.unsubscribe();
  return stateOf(left);
}

export const testPush = async () => stateOf(await ask("/api/push", { test: true }));

/** Before signing out: what is about this person must not go on arriving here. */
export async function forgetDevice() {
  if (supported() && (await current())) await turnOffPush();
}

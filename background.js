import { readHotkeys } from "./bridge/two-plus.mjs";

const OWNER_KEY = "twoPlusOwner";
let changes = Promise.resolve();

async function owner() {
  return (await chrome.storage.session.get(OWNER_KEY))[OWNER_KEY];
}

function changeOwner(operation) {
  const result = changes.then(operation);
  changes = result.catch(() => {});
  return result;
}

async function handle(message, sender) {
  const tabId = sender.tab.id;
  const url = new URL(message.url).href;
  const senderUrl = new URL(sender.url);
  const searchUrl = new URL(url);
  if (senderUrl.origin !== searchUrl.origin ||
      !/^\/trade2?\/search\/.+/.test(searchUrl.pathname)) return {};

  if (message.type === "twoPlusPoll") {
    const current = await owner();
    if (current?.id !== message.id || current.tabId !== tabId) return { revoked: true };
    const { twoPlusToken } = await chrome.storage.local.get("twoPlusToken");
    if (!twoPlusToken) return { connection: "no-token" };

    try {
      const payload = await readHotkeys(twoPlusToken, message.position, AbortSignal.timeout(2000));
      const latest = await owner();
      if (latest?.id !== message.id) return { revoked: true };
      return { connection: "connected", payload };
    } catch (error) {
      return { connection: error.status === 401 ? "bad-token" : "unavailable" };
    }
  }

  return changeOwner(async () => {
    const current = await owner();
    if (message.type === "twoPlusStart" || message.type === "twoPlusResume") {
      if (message.type === "twoPlusResume" &&
          !(current?.resume && current.tabId === tabId && current.url === url)) return {};
      const next = { id: crypto.randomUUID(), tabId, url, resume: false };
      await chrome.storage.session.set({ [OWNER_KEY]: next });
      if (current && current.tabId !== tabId) {
        chrome.tabs.sendMessage(current.tabId, { type: "twoPlusRevoked", id: current.id })
          .catch(() => {});
      }
      return { id: next.id };
    }

    if (current?.id !== message.id || current.tabId !== tabId || current.url !== url) {
      return { revoked: true };
    }

    if (message.type === "twoPlusRefresh") {
      await chrome.storage.session.set({ [OWNER_KEY]: { ...current, resume: true } });
    }
    if (message.type === "twoPlusStop") await chrome.storage.session.remove(OWNER_KEY);
    return { ok: true };
  });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.tab?.id == null || sender.frameId !== 0 ||
      !message?.type?.startsWith("twoPlus")) return false;
  handle(message, sender).then(respond, () => respond({ connection: "unavailable" }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  changeOwner(async () => {
    if ((await owner())?.tabId === tabId) await chrome.storage.session.remove(OWNER_KEY);
  }).catch(() => {});
});

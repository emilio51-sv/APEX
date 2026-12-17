/**
 * Chat dell'assistente, salvate solo su questo telefono, in una chiave a parte di localStorage
 * (come il codice personale: fuori dal documento dei dati e dai backup).
 *
 * Una chat: { id, title, updatedAt, items }. Un item è la domanda { role: "user", text }
 * o la risposta { role: "assistant", reply, saved? } come arriva dal server.
 */
export const CHATS_KEY = "apex2_assistente_chat_v1";
export const MAX_CHATS = 30;
export const MAX_ITEMS = 60;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const validItem = (it) => isObj(it) && ((it.role === "user" && typeof it.text === "string") || (it.role === "assistant" && isObj(it.reply)));

export function readChats(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage.getItem(CHATS_KEY) || "[]");
    if (!Array.isArray(list)) return [];
    return list
      .filter((c) => isObj(c) && typeof c.id === "string" && Array.isArray(c.items))
      .map((c) => ({ id: c.id, title: String(c.title || "Chat"), updatedAt: Number(c.updatedAt) || 0, items: c.items.filter(validItem) }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (e) { return []; }
}

/** Salva le chat più recenti; se lo spazio non basta toglie le più vecchie e riprova. */
export function writeChats(chats, storage = globalThis.localStorage) {
  let list = [...chats].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CHATS)
    .map((c) => ({ ...c, items: c.items.slice(-MAX_ITEMS) }));
  while (true) {
    try {
      if (list.length) storage.setItem(CHATS_KEY, JSON.stringify(list));
      else storage.removeItem(CHATS_KEY);
      return true;
    } catch (e) {
      if (list.length <= 1) return false;
      list = list.slice(0, -1);
    }
  }
}

/** Titolo della chat dalla prima domanda, corto e su una riga. */
export function chatTitle(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  return t.length > 48 ? `${t.slice(0, 47).trimEnd()}…` : t || "Chat";
}

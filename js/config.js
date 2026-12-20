/**
 * Configurazione del promemoria serale (vedi worker/LEGGIMI.md).
 * Finché questi valori sono vuoti, il promemoria in Menu risulta "da configurare".
 */
export const PUSH_SERVER_URL = "";
export const VAPID_PUBLIC_KEY = "";

/** Server banca per il controllo delle spese da Trade Republic (vedi worker-banca/LEGGIMI.md). Vuoto = da configurare. */
export const BANCA_SERVER_URL = "https://apex-banca.apex-ya07of.workers.dev";

/**
 * Server dell'assistente AI: tiene la chiave Anthropic come secret e inoltra le richieste (vedi worker-ai/LEGGIMI.md).
 * Vuoto = da configurare: l'assistente non si può attivare (non esiste un ripiego con la chiave nel browser).
 */
export const AI_SERVER_URL = "";

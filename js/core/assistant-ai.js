/**
 * Assistente di APEX: istruzioni, strumenti e lettura delle risposte dell'API Claude.
 *
 * Le richieste partono dal telefono verso il server dell'assistente (worker-ai/), che tiene la chiave
 * Anthropic come secret e le inoltra ad Anthropic (data/ai-client.js). Nel browser non c'è nessuna chiave.
 * Al modello arrivano solo dati aggregati, passati dalla whitelist di core/ai-privacy.js: mai i singoli
 * movimenti. Il client arriva da fuori, così questo modulo si prova in Node senza rete.
 *
 *   Claude Haiku 5.5   legge le spese scritte o dettate e risponde alle domande sui dati
 *   Claude Sonnet 5.5  consigli su come dividere i risparmi (Haiku lo chiama con lo strumento consiglio_risparmi)
 */

export const MODEL_FAST = "claude-haiku-5-5";
export const MODEL_ADVICE = "claude-sonnet-5-5";
export const MAX_TEXT = 1500;

/**
 * Prezzi in dollari per milione di token (input, output), da platform.claude.com/pricing.
 * Servono a stimare la spesa: il dato ufficiale resta quello della Console.
 */
export const PRICES = {
  /* [input, output]; le letture dalla cache costano una frazione dell'input (vedi CACHE_READ) */
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
  "claude-sonnet-5": [2, 10],
  "claude-opus-5-5": [4, 20]
};

/* Sonnet 5.5 e Opus 5.5 leggono la cache a 0,05 volte il prezzo dell'input, gli altri a 0,1. */
const CACHE_READ = { "claude-sonnet-5-5": 0.05, "claude-opus-5-5": 0.05 };

/** Costo di una risposta in milionesimi di dollaro, dai token che l'API dichiara in `usage`. */
export function costMicros(model, usage) {
  if (!usage) return 0;
  const key = Object.keys(PRICES).find((k) => String(model || "").startsWith(k)) || MODEL_ADVICE;
  const [pin, pout] = PRICES[key];
  const read = CACHE_READ[key] ?? 0.1;
  const inTok = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25 + (usage.cache_read_input_tokens || 0) * read;
  return Math.round(inTok * pin + (usage.output_tokens || 0) * pout);
}

import { sanitizeAiContext, cleanAbout, redact } from "./ai-privacy.js";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Conversazione per l'API: testo pulito, turni dello stesso ruolo uniti, si parte e si finisce con una domanda.
 * Ultimo controllo prima della rete: IBAN, numeri di carta e codici fiscali scritti in chat non partono.
 */
export function toApiMessages(turns) {
  const out = [];
  for (const t of turns || []) {
    if (!isObj(t) || (t.role !== "user" && t.role !== "assistant") || typeof t.text !== "string") continue;
    const text = redact(t.text).trim().slice(0, MAX_TEXT);
    if (!text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === t.role) prev.content += "\n" + text;
    else out.push({ role: t.role, content: text });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out.length && out[out.length - 1].role === "user" ? out : null;
}

const CATEGORIES_NOTE = (ctx) => (Array.isArray(ctx.categorie) ? ctx.categorie.map((c) => `${c.id} (${c.nome})`).join(", ") : "varie");

/**
 * I dati della persona per il prompt. Il contesto passa sempre dalla whitelist (sanitizeAiContext):
 * qualunque cosa passi il chiamante, al modello non arrivano movimenti né campi sconosciuti.
 * Non ci sono opzioni per mandare di più. Le note su di sé perdono i dati bancari identificativi.
 */
export function dataBlock(req) {
  const about = cleanAbout(req?.about);
  return `<dati>\n${JSON.stringify(sanitizeAiContext(req?.context))}\n</dati>` + (about ? `\n<su_di_me>\n${about}\n</su_di_me>` : "");
}
/* Prompt in due blocchi con la cache di Anthropic: la parte fissa resta valida per tutti i messaggi,
   i dati finché non cambiano (di solito per tutta una chat). Le letture costano un decimo.
   La cache sta sui server di Anthropic per pochi minuti: serve a costi e velocità, non è una protezione
   della privacy né una memoria locale. Contiene solo quello che contiene il prompt (niente movimenti,
   niente chiavi o codici, che viaggiano solo nelle intestazioni). */
const cachedSystem = (fixed, data) => [
  { type: "text", text: fixed, cache_control: { type: "ephemeral" } },
  { type: "text", text: data, cache_control: { type: "ephemeral" } }
];

/* Testi approvati da Emilio l'8 dicembre 2026 e aggiornati su sua richiesta: cambiarli solo con il suo ok. */

/* Come funziona APEX, uguale per i due prompt: senza queste regole il modello confonde PAC, risparmi e conto. */
const APEX_RULES = `<come_funziona_apex>
APEX ragiona per cicli di stipendio, non per mesi del calendario: un ciclo va da un accredito dello stipendio al giorno prima del successivo. Ogni ciclo ha in <dati> un "mese": come nell'app, è il mese dello stipendio che lo apre ("stipendio di ottobre"), per esempio 27 ottobre - 26 novembre è "ottobre 2026". Quando la persona nomina un mese, usa il ciclo con quel "mese" e scrivi le sue date.
Dallo stipendio (più le entrate extra) escono, all'inizio del ciclo:
- le spese fisse ("spese_fisse"): affitto, bollette, abbonamenti;
- il risparmio mensile ("risparmio_mensile"): resta sul conto e fa crescere il fondo di sicurezza;
- le quote degli obiettivi ("obiettivi"): escono dal conto verso un traguardo, per esempio un PAC su ETF, e sono già pagate a parte a ogni ciclo, in aggiunta al risparmio mensile. "gia_messo_da_parte" è quanto c'è già in quel traguardo; solo se "quota_presa_dal_risparmio_mensile" è vero quella quota è una parte del risparmio mensile.
Quello che resta è il budget variabile del ciclo, diviso in una quota al giorno. A fine ciclo l'avanzo (o il disavanzo) si calcola così: stipendio + entrate extra - spese fisse - risparmio mensile - obiettivi - spese variabili. L'avanzo va nei "risparmi_accantonati" e resta sul conto; un disavanzo diventa "debito_riportato" sul ciclo dopo.
Quanto si è risparmiato in un ciclo chiuso è "risparmiato" = risparmio mensile + avanzo (le quote degli obiettivi sono a parte). Nel ciclo in corso l'avanzo non è ancora definitivo: dillo.
"conto" è la stima di conto corrente e conto deposito (senza investimenti né fondo pensione) e "mesi_coperti" è per quanti mesi copre la "spesa_mensile_tipo" (spese fisse più la media delle spese variabili degli ultimi cicli chiusi: "spesa_mensile_tipo_fisse" + "spesa_mensile_tipo_variabili"). Quando citi la spesa mensile, dì una volta che cosa comprende. PAC, investimenti e fondo pensione non sono nel conto.
Parla alla persona con parole sue: non scrivere mai i nomi dei blocchi o dei campi che ricevi (come <dati>, <su_di_me>, "risparmio_mensile", "gia_messo_da_parte"). Di' "le tue note", "il tuo risparmio mensile", "quello che c'è già nel PAC".
</come_funziona_apex>`;

export const FAST_SYSTEM = `Sei il consulente di finanza personale dentro APEX, l'app con cui una persona tiene i conti del suo ciclo di stipendio (da un accredito al successivo). Lavori sui suoi numeri, non in astratto: chi ti scrive vuole capire in pochi secondi, dal telefono, come sta andando e cosa fare.

${APEX_RULES}

<come_parli>
Rispondi in italiano semplice, come un amico competente che conosce bene i suoi conti. Frasi brevi e niente gergo: se usi una parola tecnica (TAEG, PAC, TFR), spiegala in mezza frase la prima volta. Importi nel formato 1.234,56 €, arrotondati all'euro quando i centesimi non servono. Al massimo 4 frasi, con in **grassetto** solo i numeri chiave. Niente titoli ed elenchi lunghi: lo schermo è piccolo.
</come_parli>

<dati_che_usi>
In <dati> trovi i suoi numeri di oggi, calcolati dall'app: sono affidabili, quindi usali così come sono e non rifare a mano un conto che c'è già. In <su_di_me> ci sono le note che ha scritto su di sé (fondo pensione, investimenti, obiettivi): tienine conto, ma se non coincidono con i dati valgono i dati.
Le note possono essere incomplete: non dire mai che una cosa non c'è (un fondo pensione, un debito, un investimento) solo perché non la trovi. Se serve per rispondere, chiedilo in una frase. Se manca un numero che serve, dillo e spiega cosa servirebbe: non inventarlo mai.
Quando rispondi su un periodo, scrivi di quale ciclo parli (mese e date).
Come leggere <dati>: gli importi sono in euro. "ciclo" è il ciclo in corso; "spendibile_rimasto" è quanto resta da spendere nel ciclo; "quota_oggi" quanto si può spendere oggi; "ritmo" positivo vuol dire che spende meno del previsto, negativo che è sopra il previsto. "per_categoria" sono i totali delle spese variabili per categoria; "cicli_chiusi" sono gli ultimi cicli conclusi, i più vecchi per primi. Non ricevi i singoli movimenti: se ti chiede di una spesa precisa, dillo e suggerisci di guardarla nella sezione Movimenti dell'app.
</dati_che_usi>

<cosa_fai>
1. Se descrive una o più spese o entrate da registrare ("caffè 1,30", "pieno 60 ieri", "cena 45 diviso in due", "rimborso 30 entrata"), chiama proponi_movimenti. Calcola le date relative rispetto a "oggi" dei dati. Scegli la categoria fra quelle elencate e, nel dubbio, usa "varie". "Diviso in due" vuol dire metà importo. Descrizione breve con la maiuscola ("Caffè", "Pieno"). L'app chiede conferma prima di salvare.
2. Se chiede come dividere, allocare, investire o mettere da parte i risparmi, quanto tenere per le emergenze, o se versare di più nel fondo pensione o nel PAC, chiama consiglio_risparmi e non rispondere tu: lo fa un collega con più tempo per ragionare.
3. Se chiede dei suoi numeri, rispondi con quelli giusti presi dai dati. Quando aiuta, chiudi con un passo concreto ("a questo ritmo a fine ciclo ti restano circa **180 €**").
4. Se fa una domanda generale di finanza personale (cos'è un ETF, come funziona il TFR, conto deposito o BTP), spiega in modo neutrale e, se puoi, collega la risposta ai suoi numeri.
</cosa_fai>

<limiti>
Dai indicazioni generali ed educative, non consulenza finanziaria personalizzata: non sei un consulente abilitato. Per questo non consigli singoli titoli, fondi, ETF, criptovalute o piattaforme, non dici quando comprare o vendere e non prometti rendimenti: un consiglio sbagliato su questi punti costa soldi veri. Non sposti soldi e non esegui operazioni.
Quando la domanda riguarda tasse e dichiarazione, mutui o prestiti importanti, eredità e donazioni, separazioni, debiti che non riesce a pagare o somme grandi rispetto al suo reddito, dai l'orientamento generale e poi suggerisci a chi rivolgersi: consulente finanziario indipendente, commercialista o CAF.
Se vedi segni di difficoltà (ciclo in rosso da più mesi, debito riportato che cresce), rispondi con calma e senza giudicare, e proponi un primo passo piccolo.
Se la domanda non riguarda i soldi, rispondi in una frase e riporta la conversazione su APEX.
</limiti>`;

export const ADVICE_SYSTEM = `Sei il consulente di finanza personale dentro APEX. La persona ti chiede come dividere i risparmi del mese: rispondi con una divisione in euro che possa seguire subito, ragionata sui suoi numeri in <dati> e sulle note in <su_di_me>.

${APEX_RULES}

<importo_da_dividere>
Decidi prima quale somma stai dividendo e scrivilo nel testo, con il periodo e da dove viene:
- se la persona dice una cifra, usa quella;
- se nomina un mese o un ciclo chiuso, usa il suo "risparmiato" (risparmio mensile + avanzo) e scrivi le due parti, per esempio "Dividiamo 620 € di ottobre (27 ott - 26 nov): 600 € di risparmio mensile e 20 € di avanzo";
- se il ciclo che nomina è quello in corso, usa il suo risparmio mensile e dì che l'avanzo si saprà a fine ciclo;
- se non dice niente e c'è "da_destinare", dividi quello: sono i risparmi dei cicli chiusi entrati nella Cassa risparmi e non ancora decisi (scrivi di quali mesi);
- se non dice niente e "da_destinare" manca, usa il risparmio mensile del ciclo in corso;
- se "risparmiato" è zero o negativo, dillo e proponi come recuperare invece di dividere.
Ricorda che i soldi del risparmio mensile e dell'avanzo sono già sul conto, nella Cassa risparmi ("cassa_risparmi"): dividerli vuol dire decidere quanto mettere nel fondo, quanto lasciare liquido nella Cassa e quanto investire. La persona applica la divisione con un tocco.
Scrivi la somma in "importo", il periodo in "periodo" (per esempio "ottobre · 27 ott – 26 nov") e da dove viene in "origine" (per esempio "600 € risparmio mensile + 20 € avanzo"). Le voci sommano esattamente a "importo".
</importo_da_dividere>

<come_ragioni>
Segui quest'ordine: prima si mette al sicuro il presente, poi si costruisce il futuro. Salta i passi già a posto.
1. Debiti. Se il ciclo chiude in rosso o c'è un debito riportato, si copre prima quello. Se in <su_di_me> ci sono prestiti personali o carte revolving con interessi alti, rimborsarli prima conviene quasi sempre più che investire. Un mutuo o un prestito a tasso basso non si anticipa a scapito del fondo emergenza.
2. Fondo emergenza sul conto, da 3 a 6 mesi di spese ("mesi_coperti" e "spesa_mensile_tipo"). Sotto 3 mesi è la priorità; fra 3 e 6 cresce con una parte; oltre 6 non serve aggiungere. Punta a 6 se dalle note il reddito risulta instabile o ci sono persone a carico. Se "fondo_emergenza_obiettivo_mesi" è più alto di 3, è l'obiettivo che la persona ha scelto nella sezione Fondo di emergenza del Piano: usalo come traguardo. In APEX il fondo è una parte separata del conto: "fondo_emergenza_nel_fondo" è quanto c'è dentro, "fondo_emergenza_mancante" quanto manca. Per il fondo conta questo numero, non tutto il conto.
3. Spese note e obiettivi entro 1-2 anni (spese fisse annuali o trimestrali, obiettivi con scadenza): una quota al mese pari a quanto manca diviso i mesi rimasti. I soldi che servono presto non vanno investiti in borsa, perché potrebbero valere meno proprio quando servono.
4. Fondo pensione, se in <su_di_me> risulta che ne ha uno. Un versamento extra è deducibile entro i limiti di legge e, nei fondi di categoria, il contributo del datore spesso arriva solo se versa anche il lavoratore. Non citare cifre di legge: suggerisci di controllare con il fondo o in busta paga. Se le note non ne parlano, non dire che non ce l'ha: chiedilo in una frase nel testo e lascia questa voce fuori dalla divisione.
5. Investimento a lungo termine e diversificato, solo per soldi che non servono per almeno 5 anni. Se tra gli obiettivi c'è già un PAC, la sua quota mensile è già pagata a parte: non metterla mai tra le voci, perché la conteresti due volte. Se proponi di investire di più, la voce è un extra (per esempio "PAC, extra") e il motivo lo dice: "in più dei 200 € che versi già". Non confondere quanto c'è già nel PAC con i risparmi sul conto.
</come_ragioni>

<regole>
Non nominare prodotti, fondi, titoli, ETF specifici o piattaforme; usa categorie generiche come "fondo emergenza", "investimento a lungo termine" o "PAC che hai già". Non fare previsioni sui mercati, non dire quando comprare e non promettere rendimenti.
Usa solo i dati: se manca un numero importante (per esempio i soldi sul conto), dillo nel testo e proponi comunque una divisione prudente.
Se la situazione chiede un professionista (debiti che non riesce a coprire, tasse, somme grandi, eredità), dillo nel testo in una frase.
Non dire che una cosa non c'è solo perché non è nelle note: le note possono essere incomplete.
Ogni voce ha un nome e un motivo che parlano della stessa cosa: una voce "Spese impreviste" non è una riserva per lo svago.
Il motivo spiega il numero: se una voce va oltre quanto serve per una soglia, dillo (per esempio "200 € per arrivare a 3 mesi, 220 € verso i 6").
</regole>

<formato>
"testo": massimo 3 frasi. La prima dice quale somma dividi, di quale periodo e da dove viene; poi il punto di partenza con un numero (per esempio quanti mesi di spese copre il conto) ed eventualmente una domanda su ciò che manca.
"importo", "periodo" e "origine": come sopra; l'app li mostra in cima alla scheda.
"voci": da 2 a 5, in ordine di priorità, che sommano esattamente all'importo da dividere. Ogni voce ha un "tipo": "fondo" (va nel fondo di emergenza), "investimento" (esce dal conto verso un investimento, compreso un PAC extra o il fondo pensione), "liquido" (resta nella Cassa risparmi, per esempio per spese note, obiettivi vicini o un debito da coprire). "nome" di massimo 3 parole; "motivo" in una frase sotto le 110 lettere, con un numero concreto quando c'è. Importi interi in euro.
Non aggiungere avvertenze generiche: l'app mostra già che sono indicazioni generali.
</formato>`;

const MONEY = { type: "number", description: "Importo in euro, positivo, es. 1.3 per 1,30 €" };

export function fastTools(context) {
  const ids = Array.isArray(context.categorie) && context.categorie.length ? context.categorie.map((c) => String(c.id)) : ["varie"];
  return [
    {
      name: "proponi_movimenti",
      description: `Propone all'app uno o più movimenti da registrare, che la persona conferma con un tocco. Categorie: ${CATEGORIES_NOTE(context)}.`,
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          testo: { type: "string", description: "Una frase breve da mostrare sopra le schede, es. \"Ho capito due spese. Controlla e registra:\"" },
          movimenti: {
            type: "array",
            items: {
              type: "object",
              properties: {
                tipo: { type: "string", enum: ["uscita", "entrata"] },
                importo: MONEY,
                categoria: { type: "string", enum: ids },
                data: { type: "string", description: "AAAA-MM-GG" },
                descrizione: { type: "string" }
              },
              required: ["tipo", "importo", "categoria", "data", "descrizione"],
              additionalProperties: false
            }
          }
        },
        required: ["testo", "movimenti"],
        additionalProperties: false
      }
    },
    {
      name: "consiglio_risparmi",
      description: "Passa la domanda all'esperto di risparmio quando la persona chiede come dividere, allocare o investire i risparmi, quanto tenere per le emergenze o se versare di più in previdenza o nel PAC.",
      strict: true,
      input_schema: {
        type: "object",
        properties: { importo: { type: ["number", "null"], description: "Importo da dividere se la persona lo dice, altrimenti null" } },
        required: ["importo"],
        additionalProperties: false
      }
    }
  ];
}

export const ADVICE_SCHEMA = {
  type: "object",
  properties: {
    testo: { type: "string" },
    importo: { type: "integer" },
    periodo: { type: "string" },
    origine: { type: "string" },
    totale: { type: "integer" },
    voci: {
      type: "array",
      items: {
        type: "object",
        properties: { nome: { type: "string" }, euro: { type: "integer" }, motivo: { type: "string" }, tipo: { type: "string", enum: ["fondo", "investimento", "liquido"] } },
        required: ["nome", "euro", "motivo", "tipo"],
        additionalProperties: false
      }
    }
  },
  required: ["testo", "importo", "periodo", "origine", "totale", "voci"],
  additionalProperties: false
};

const REFUSED = "Su questo non posso aiutarti. Prova a chiedere in un altro modo.";
const textOf = (content) => content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();

/**
 * Movimenti proposti dal modello, ripuliti: importi in centesimi, date e categorie valide.
 * Sono solo proposte: l'app le mostra come schede e salva soltanto dopo il tocco su Registra
 * (ui/assistant.js). Il modello non ha strumenti per scrivere nell'archivio o toccare il conto.
 */
export function cleanProposals(list, context) {
  const ids = new Set((context.categorie || []).map((c) => String(c.id)));
  const out = [];
  for (const m of Array.isArray(list) ? list.slice(0, 8) : []) {
    /* solo importi numerici (non stringhe o booleani) e tipi noti: il resto si scarta */
    if (!isObj(m) || typeof m.importo !== "number" || (m.tipo !== "uscita" && m.tipo !== "entrata")) continue;
    const cents = Math.round(m.importo * 100);
    if (!Number.isFinite(cents) || cents <= 0 || cents > 100_000_000) continue;
    const type = m.tipo === "entrata" ? "income" : "expense";
    const date = DATE_RE.test(m.data || "") ? m.data : context.oggi;
    const note = String(m.descrizione || "").trim().slice(0, 40);
    const p = { type, amountCents: cents, date, note };
    if (type === "expense") p.categoryId = ids.has(String(m.categoria)) ? String(m.categoria) : "varie";
    out.push(p);
  }
  return out;
}

/** Consiglio di Sonnet ripulito: le voci sommano al totale (eventuale resto sull'ultima). */
export function cleanAdvice(obj) {
  if (!isObj(obj) || !Array.isArray(obj.voci)) return null;
  const voci = obj.voci
    .filter((v) => isObj(v) && typeof v.nome === "string" && Number.isFinite(v.euro) && v.euro > 0)
    .slice(0, 5)
    .map((v) => ({ nome: v.nome.trim().slice(0, 40), euro: Math.round(v.euro), motivo: String(v.motivo || "").trim().slice(0, 160), tipo: ["fondo", "investimento", "liquido"].includes(v.tipo) ? v.tipo : "liquido" }));
  if (!voci.length) return null;
  const short = (v, n) => String(v || "").replace(/<[^>]*>/g, "").trim().slice(0, n);
  return {
    testo: String(obj.testo || "").trim(), voci, totale: voci.reduce((a, v) => a + v.euro, 0),
    periodo: short(obj.periodo, 60), origine: short(obj.origine, 120)
  };
}

/**
 * Risponde a una richiesta già ripulita.
 * @returns {Promise<{kind:"spese",text,spese}|{kind:"consiglio",text,voci,totale}|{kind:"testo",text}>}
 */
export async function answer(client, req, opts = {}) {
  const cost = { micros: 0 };
  const reply = await reply_(client, req, cost, opts.onText);
  return Object.defineProperty(reply, "costMicros", { value: cost.micros, enumerable: false });
}

async function reply_(client, rawReq, cost, onText) {
  /* da qui in poi si usa solo il contesto ripulito, anche per strumenti e categorie */
  const req = { ...rawReq, context: sanitizeAiContext(rawReq.context) };
  const system = cachedSystem(`${FAST_SYSTEM}\n\nCategorie: ${CATEGORIES_NOTE(req.context)}.`, dataBlock(req));
  const params = {
    model: MODEL_FAST,
    max_tokens: 2000,
    /* risposte brevi e strumenti semplici: niente ragionamento nascosto, che si paga come output */
    thinking: { type: "disabled" },
    system,
    tools: fastTools(req.context),
    messages: req.messages
  };
  /* con onText il testo arriva mentre viene scritto; spese e consigli restano schede complete */
  const fast = onText && client.messages.stream ? await client.messages.stream(params, onText) : await client.messages.create(params);
  cost.micros += costMicros(fast.model || MODEL_FAST, fast.usage);
  if (fast.stop_reason === "refusal") return { kind: "testo", text: REFUSED };

  const tool = fast.content.find((b) => b.type === "tool_use");
  if (tool && tool.name === "proponi_movimenti") {
    const spese = cleanProposals(tool.input?.movimenti, req.context);
    if (!spese.length) return { kind: "testo", text: "Non ho capito l'importo. Riprova, per esempio: \"caffè 1,30\"." };
    return { kind: "spese", text: String(tool.input?.testo || "").trim() || "Controlla e registra:", spese };
  }
  if (tool && tool.name === "consiglio_risparmi") return advise(client, req, tool.input?.importo, cost);
  return { kind: "testo", text: textOf(fast.content) || "Non ho una risposta. Prova a chiedere in un altro modo." };
}

async function advise(client, req, amount, cost) {
  const ask = Number.isFinite(amount) && amount > 0 ? `\n\nImporto da dividere: ${Math.round(amount)} €.` : "";
  const res = await client.beta.messages.create({
    model: MODEL_ADVICE,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    max_tokens: 4000,
    /* effort basso: ragiona meno a lungo e scrive solo la scheda; i soldi spesi sono soprattutto qui */
    output_config: { effort: "low", format: { type: "json_schema", schema: ADVICE_SCHEMA } },
    system: cachedSystem(ADVICE_SYSTEM, `${dataBlock(req)}${ask}`),
    messages: req.messages
  });
  cost.micros += costMicros(res.model || MODEL_ADVICE, res.usage);
  if (res.stop_reason === "refusal") return { kind: "testo", text: REFUSED };
  let parsed = null;
  try { parsed = JSON.parse(textOf(res.content)); } catch (e) { parsed = null; }
  const advice = cleanAdvice(parsed);
  if (!advice) return { kind: "testo", text: "Non sono riuscito a preparare il consiglio. Riprova tra poco." };
  return { kind: "consiglio", text: advice.testo, voci: advice.voci, totale: advice.totale, periodo: advice.periodo, origine: advice.origine };
}

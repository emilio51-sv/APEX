/** Foto profilo: può arrivare da un backup, quindi non deve mai diventare HTML. */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../js/data/store.js";
import { richData, NOW, memoryStorage } from "./fixtures.js";

const ATTR = 'x" onerror="void 0';
const withPhoto = (profilePhoto) => { const d = richData(); d.settings.profilePhoto = profilePhoto; return JSON.stringify(d); };

describe("foto profilo", () => {
  test("import: restano solo le immagini incorporate", () => {
    const run = (photo) => Store.prepareImport(withPhoto(photo), NOW).data.settings.profilePhoto;
    for (const ok of ["data:image/jpeg;base64,/9j/4AAQ+w==", "data:image/png;base64,AAAA", "data:image/webp;base64,AAAA"]) assert.equal(run(ok), ok);
    for (const bad of [ATTR, `data:image/png;base64,AAAA${ATTR}`, "data:image/png;base64,AAAA\n", "data:text/html;base64,AAAA", "javascript:void 0", "", 5, {}, ["data:image/png;base64,AAAA"]]) assert.equal(run(bad), null, JSON.stringify(bad));
  });

  test("anche un valore già salvato viene ripulito all'avvio", () => {
    const s = new Store({ storage: memoryStorage({ apex2_master_v1: withPhoto(ATTR) }), now: () => NOW });
    assert.equal(s.data.settings.profilePhoto, null);
  });

  test("a schermo è solo l'indirizzo di un <img>, mai HTML", async (t) => {
    const saved = { document: globalThis.document, window: globalThis.window };
    t.after(() => Object.assign(globalThis, saved));
    const fakeEl = () => ({
      children: [], attrs: {}, textContent: "",
      setAttribute(k, v) { this.attrs[k] = v; },
      replaceChildren(...c) { this.children = c; },
      set innerHTML(v) { assert.fail("innerHTML non va usato per la foto"); }
    });
    const els = { "#btn-avatar": fakeEl(), "#menu-avatar": fakeEl(), "#header-avatar": fakeEl() };
    globalThis.document = { querySelector: (s) => els[s] ?? null, createElement: (tag) => ({ tag }) };
    globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
    const { ctx } = await import("../js/ui/context.js");
    const { renderProfilePhoto } = await import("../js/ui/menu.js");

    ctx.store = { data: { settings: { profilePhoto: ATTR } } };
    renderProfilePhoto();
    for (const id of ["#menu-avatar", "#header-avatar"]) assert.deepEqual(els[id].children, [{ tag: "img", src: ATTR, alt: "" }]);

    /* senza foto resta vuoto: la sagoma la disegna il CSS */
    ctx.store.data.settings.profilePhoto = null;
    renderProfilePhoto();
    assert.equal(els["#menu-avatar"].textContent, "");
    assert.equal(els["#header-avatar"].textContent, "");
  });
});

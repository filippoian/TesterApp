// Le azioni di un compito, usate sia dai percorsi sia dalle prove dell'utente cattivo.
import type { Locator, Page } from 'playwright';
import type { Compito, Passo } from '../tipi.ts';
import { trova, type Genere } from './trova.ts';

export function leggiPasso(p: Passo): { descrizione: string; nome: string; genere: Genere } {
  const coda = p.facoltativo ? ' (solo se serve)' : '';
  if (p.tocca !== undefined) return { descrizione: `tocca «${p.tocca}»${coda}`, nome: p.tocca, genere: 'tocco' };
  if (p.scrivi) return { descrizione: `scrivi in «${p.scrivi.campo}»${coda}`, nome: p.scrivi.campo, genere: 'campo' };
  if (p.scegli) return { descrizione: `scegli «${p.scegli.opzione}» in «${p.scegli.campo}»${coda}`, nome: p.scegli.campo, genere: 'campo' };
  return { descrizione: `attendi «${p.attendi}»${coda}`, nome: p.attendi!, genere: 'testo' };
}

/** Seleziona nel menu a tendina la voce il cui testo contiene quello cercato. */
export async function scegli(elemento: Locator, campo: string, opzione: string) {
  const valore = await elemento.evaluate((el, cercata) =>
    [...((el as HTMLSelectElement).options ?? [])].find((v) => v.text.includes(cercata))?.value, opzione);
  if (valore === undefined) throw new Error(`Nel menu «${campo}» non c'è «${opzione}».`);
  await elemento.selectOption(valore);
}

/**
 * Dopo un'azione: quanto passa prima che si possa fare il passo successivo (elemento visibile, fermo e
 * non coperto). Se il successivo è facoltativo, vale il primo che si può fare.
 */
export async function aspettaProssimo(pagina: Page, passi: Passo[], conUnico: (t: string) => string, massimoMs = 10_000) {
  const inizio = Date.now();
  const obbligatorio = passi.findIndex((p) => !p.facoltativo);
  const possibili = passi.slice(0, obbligatorio < 0 ? passi.length : obbligatorio + 1).map(leggiPasso);
  while (Date.now() - inizio < massimoMs) {
    for (const p of possibili) {
      const trovato = await trova(pagina, conUnico(p.nome), p.genere, 0);
      if (!trovato) continue;
      if (p.genere === 'testo' || (await utilizzabile(trovato.elemento))) return Date.now() - inizio;
    }
    await pagina.waitForTimeout(50);
  }
  return Date.now() - inizio;
}

/**
 * Fermo, attivo e non nascosto da un'animazione di cambio schermata. Non deve scorrere la pagina:
 * altrimenti gli scorrimenti necessari non si conterebbero più.
 */
function utilizzabile(elemento: Locator) {
  return elemento.evaluate(async (el) => {
    const prima = el.getBoundingClientRect();
    await new Promise((fatto) => requestAnimationFrame(() => requestAnimationFrame(fatto)));
    const dopo = el.getBoundingClientRect();
    if (Math.abs(prima.x - dopo.x) + Math.abs(prima.y - dopo.y) > 0.5 || (el as HTMLButtonElement).disabled) return false;
    // Durante una transizione tra schermate il tocco finisce sulla radice della pagina
    return document.elementFromPoint(dopo.x + dopo.width / 2, dopo.y + dopo.height / 2) !== document.documentElement;
  }, undefined, { timeout: 500 }).catch(() => false);
}

export async function aspettaSuccesso(pagina: Page, compito: Compito, conUnico: (t: string) => string, massimoMs = 15_000) {
  const { testo, percorso } = compito.riuscito_se;
  if (testo) return !!(await trova(pagina, conUnico(testo), 'testo', massimoMs));
  return pagina.waitForURL((u) => new RegExp(percorso!).test(u.pathname), { timeout: Math.max(1, massimoMs) }).then(() => true, () => false);
}

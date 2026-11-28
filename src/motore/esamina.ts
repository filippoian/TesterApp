// Fotografa una schermata ed esegue su di essa tutti i controlli.
import { join } from 'node:path';
import type { Page } from 'playwright';
import { controllaAccessibilita } from '../controlli/accessibilita.ts';
import type { Raccolta } from '../controlli/raccolta.ts';
import { controllaSchermata } from '../controlli/schermata.ts';
import type { Bersaglio } from '../tipi.ts';

export async function fotografa(pagina: Page, cartella: string, nome: string) {
  const file = `foto/${nome.replace(/[^a-z0-9-]+/gi, '_').slice(0, 90)}.jpg`;
  await pagina.screenshot({ path: join(cartella, file), type: 'jpeg', quality: 65, scale: 'css', animations: 'disabled' });
  return file;
}

export async function esamina(pagina: Page, raccolta: Raccolta, schermata: string, dispositivo: string, foto?: string) {
  let comandi = 0;
  try {
    const esito = await controllaSchermata(pagina);
    comandi = esito.comandi;
    raccolta.aggiungiStile(esito.stile);
    for (const t of [...esito.trovate, ...(await controllaAccessibilita(pagina))]) raccolta.aggiungi(t, schermata, dispositivo, foto);
  } catch (e) {
    console.warn(`  controlli non eseguiti su ${schermata}: ${(e as Error).message.split('\n')[0]}`);
  }
  return comandi;
}

/** "/rapporti/5f0c…" e "/rapporti/9a1b…" sono la stessa schermata. */
export const modello = (percorso: string) =>
  percorso.split(/[?#]/)[0]!.split('/').map((p) => (/^([0-9a-f]{8}-[0-9a-f-]{27}|\d+)$/i.test(p) ? ':id' : p)).join('/') || '/';

/** Il nome dato nella configurazione ("Bacheca"), altrimenti il percorso. */
export function nomeSchermata(b: Bersaglio, percorso: string, utente: string) {
  const uguali = b.schermate.filter((s) => modello(s.percorso) === modello(percorso));
  // Dopo l'accesso l'utente non è più "nessuno": vale il nome della schermata se è uno solo
  const nomi = [...new Set(uguali.filter((s) => s.utente !== 'nessuno').map((s) => s.nome))];
  return uguali.find((s) => s.utente === utente)?.nome ?? (nomi.length === 1 ? nomi[0]! : modello(percorso));
}

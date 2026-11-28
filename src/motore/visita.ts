// Visita ogni schermata (quelle elencate e quelle raggiungibili dai collegamenti) e la controlla.
import type { Browser } from 'playwright';
import { controllaAccessibilita } from '../controlli/accessibilita.ts';
import { ascoltaErrori } from '../controlli/errori.ts';
import type { Bersaglio, NomeDispositivo, Schermata, SchermataVisitata } from '../tipi.ts';
import { aspettaFerma } from './attesa.ts';
import { nuovoContesto } from './browser.ts';
import { esamina, fotografa, modello, nomeSchermata } from './esamina.ts';
import type { OpzioniGiro } from './percorsi.ts';

export async function visitaSchermate(
  browser: Browser, b: Bersaglio, dispositivo: NomeDispositivo, o: OpzioniGiro, temaScuro: boolean,
): Promise<SchermataVisitata[]> {
  const visitate: SchermataVisitata[] = [];
  let daScoprire = b.maxScoperte ?? 15;
  for (const utente of [...new Set(b.schermate.map((s) => s.utente))]) {
    const contesto = await nuovoContesto(browser, b, dispositivo, { utente, bloccate: o.bloccate });
    const pagina = await contesto.newPage();
    let corrente = '';
    ascoltaErrori(pagina, b.ignora ?? [], (t) => {
      if (utente === 'nessuno' && t.regola.startsWith('http-401')) return;
      o.raccolta.aggiungi(t, corrente, dispositivo);
    });
    const coda: (Schermata & { scoperta?: boolean })[] = b.schermate.filter((s) => s.utente === utente);
    const note = new Set(coda.map((s) => modello(s.percorso)));

    for (let i = 0; i < coda.length; i++) {
      const s = coda[i]!;
      const percorso = modello(s.percorso);
      corrente = nomeSchermata(b, s.percorso, utente);
      const voce: SchermataVisitata = { nome: corrente, percorso, utente, dispositivo, scoperta: !!s.scoperta, prontaMs: 0, comandi: 0, nota: s.limite };
      visitate.push(voce);
      try {
        await pagina.emulateMedia({ colorScheme: 'light' });
        const inizio = Date.now();
        await pagina.goto(s.percorso, { waitUntil: 'commit' });
        const arrivo = Date.now() - inizio;
        voce.prontaMs = arrivo + (await aspettaFerma(pagina));
        const finale = modello(new URL(pagina.url()).pathname);
        if (finale !== percorso) {
          voce.nota = `porta a ${finale}`;
          corrente = nomeSchermata(b, finale, utente);
        }
        voce.foto = await fotografa(pagina, o.cartella, `schermata-${dispositivo}-${utente}-${i}-${percorso}`);
        voce.comandi = await esamina(pagina, o.raccolta, corrente, dispositivo, voce.foto);
        if (voce.prontaMs > 2000 && !s.limite) {
          o.raccolta.aggiungi({
            regola: 'apertura-lenta', area: 'velocità', gravita: voce.prontaMs > 4000 ? 'media' : 'bassa',
            titolo: 'La schermata impiega molto ad aprirsi', esempi: [`${(voce.prontaMs / 1000).toFixed(1)} s`],
          }, corrente, dispositivo, voce.foto);
        }

        // Collegamenti interni non ancora visti: una schermata per ogni tipo
        const collegamenti = await pagina.evaluate(() =>
          [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!).filter((h) => /^\/(?!\/|api\/)/.test(h)));
        for (const href of collegamenti) {
          if (daScoprire <= 0 || note.has(modello(href))) continue;
          note.add(modello(href));
          daScoprire--;
          coda.push({ nome: modello(href), percorso: href, utente, scoperta: true });
        }

        if (temaScuro) {
          await pagina.emulateMedia({ colorScheme: 'dark' });
          await pagina.waitForTimeout(350);
          const foto = await fotografa(pagina, o.cartella, `scuro-${dispositivo}-${utente}-${i}-${percorso}`);
          for (const t of await controllaAccessibilita(pagina, ['color-contrast'])) {
            o.raccolta.aggiungi(t, `${corrente} (tema scuro)`, dispositivo, foto);
          }
        }
      } catch (e) {
        voce.nota = `errore: ${(e as Error).message.split('\n')[0]}`;
      }
    }
    await contesto.close();
  }
  return visitate;
}

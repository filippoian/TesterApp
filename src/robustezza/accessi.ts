// L'utente malintenzionato: legge dati senza accesso o con l'accesso di un altro, e tira a indovinare la password.
import { request, type Browser } from 'playwright';
import { nuovoContesto } from '../motore/browser.ts';
import { modello } from '../motore/esamina.ts';
import type { Bersaglio } from '../tipi.ts';
import type { Scoperte } from './schermate.ts';
import type { EsitoProva, Problema } from './tipi.ts';

const SENZA_IMPORTANZA = /salute|health|version|config/i;
/** Risposta con dentro qualcosa: non un semplice "ok" o un elenco vuoto. */
const conDati = (tipo: string, corpo: string) => tipo.includes('json') && corpo.length > 60;

export async function proveAccessi(browser: Browser, b: Bersaglio, scoperte: Scoperte, bloccate: Set<string>): Promise<EsitoProva[]> {
  const esiti: EsitoProva[] = [];
  const nuovo = (dove: string, titolo: string, passi: string[], problemi: Problema[], nota?: string, nonValutata = false) => esiti.push({
    categoria: 'accessi', dove, titolo, dispositivo: 'android', passi, nota,
    esito: problemi.length ? 'problema' : nonValutata ? 'non valutata' : 'superata',
    problemi: problemi.map((p) => ({ ...p, conferme: 'richiesta diretta al server' })),
  });
  const leggi = async (r: import('playwright').APIRequestContext, percorso: string) => {
    const risposta = await r.get(new URL(percorso, b.url).href, { maxRedirects: 0, timeout: 10_000 });
    return { stato: risposta.status(), tipo: risposta.headers()['content-type'] ?? '', corpo: await risposta.text() };
  };

  const collegati = new Map<string, Awaited<ReturnType<typeof nuovoContesto>>>();
  const anonimo = await request.newContext();
  try {
    const utenti = [...scoperte.letture.keys()].filter((u) => u !== 'nessuno');
    for (const u of utenti) collegati.set(u, await nuovoContesto(browser, b, 'android', { utente: u, bloccate }));

    // 1. Senza aver fatto l'accesso
    const aperte: Problema[] = [];
    const viste = new Set<string>();
    for (const u of utenti) {
      for (const percorso of scoperte.letture.get(u)!) {
        if (viste.has(percorso) || SENZA_IMPORTANZA.test(percorso)) continue;
        viste.add(percorso);
        const senza = await leggi(anonimo, percorso);
        if (senza.stato !== 200 || !conDati(senza.tipo, senza.corpo)) continue;
        const con = await leggi(collegati.get(u)!.request, percorso);
        const uguali = con.corpo === senza.corpo;
        aperte.push({
          regola: `senza-accesso-${modello(percorso)}`, area: 'robustezza', gravita: uguali ? 'alta' : 'media',
          titolo: 'Dati leggibili senza fare l\'accesso', dettaglio: `GET ${modello(percorso)} risponde con dati${uguali ? ` identici a quelli di «${u}»` : ''}`,
          proposta: 'Controllare che siano dati pubblici; altrimenti rifiutare la richiesta se non c\'è una sessione valida.',
        });
      }
    }
    if (viste.size) {
      nuovo('server', `Leggere i dati senza accesso (${viste.size} richieste provate)`,
        ['Senza accesso, chiedi al server gli stessi indirizzi usati dalle schermate'], aperte);
    }

    // 2. Con l'accesso di un altro utente
    for (const chi of utenti) {
      for (const di of utenti) {
        if (chi === di) continue;
        const problemi: Problema[] = [];
        const soloSuoi = [...scoperte.letture.get(di)!].filter((p) => !scoperte.letture.get(chi)!.has(p) && !SENZA_IMPORTANZA.test(p));
        for (const percorso of soloSuoi) {
          const suo = await leggi(collegati.get(di)!.request, percorso);
          if (suo.stato !== 200 || !conDati(suo.tipo, suo.corpo)) continue;
          const altro = await leggi(collegati.get(chi)!.request, percorso);
          if (altro.stato !== 200 || altro.corpo !== suo.corpo) continue;
          problemi.push({
            regola: `dati-altrui-${chi}-${modello(percorso)}`, area: 'robustezza', gravita: 'media',
            titolo: `«${chi}» può leggere dati che la sua app non mostra (li usa «${di}»)`,
            dettaglio: `GET ${modello(percorso)}`, proposta: 'Controllare che sia voluto; altrimenti il server deve verificare il ruolo prima di rispondere.',
          });
        }
        if (soloSuoi.length) {
          nuovo('server', `«${chi}» chiede i dati delle schermate di «${di}» (${soloSuoi.length} richieste)`,
            [`Entra come «${chi}»`, `Chiedi al server gli indirizzi usati solo da «${di}»`], problemi);
        }
      }
    }

    // 3. Password a tentativi (per ultimo: può bloccare l'utente per un po')
    const primo = Object.values(b.utenti)[0];
    if (b.accesso && primo) {
      const stati: number[] = [];
      const tempi: number[] = [];
      const url = new URL(b.accesso.percorso, b.url).href;
      for (let i = 0; i < 25 && !stati.includes(429) && !stati.includes(423); i++) {
        const inizio = Date.now();
        const r = await anonimo.post(url, { data: { email: primo.email, password: `tentativo-sbagliato-${i}` }, headers: { origin: new URL(b.url).origin } });
        stati.push(r.status());
        tempi.push(Date.now() - inizio);
      }
      const media = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;
      const frenato = stati.some((s) => s === 429 || s === 423) || media(tempi.slice(-5)) > media(tempi.slice(0, 5)) * 3 + 500;
      const accettato = stati.some((s) => s < 400);
      const problemi: Problema[] = accettato ? [{
        regola: 'accesso-con-password-sbagliata', area: 'robustezza', gravita: 'alta', titolo: 'L\'accesso riesce con una password sbagliata',
        dettaglio: `il server risponde ${stati.find((s) => s < 400)}`, proposta: 'Rifiutare ogni password errata.',
      }] : frenato ? [] : [{
        regola: 'password-a-tentativi', area: 'robustezza', gravita: 'media', titolo: 'Si possono provare password all\'infinito',
        dettaglio: `${stati.length} tentativi sbagliati di fila, tutti accettati senza rallentare`,
        proposta: 'Dopo alcuni errori bloccare per qualche minuto o rallentare le risposte.',
      }];
      nuovo('accesso', 'Indovinare la password con tentativi ripetuti', ['Invia password sbagliate una dopo l\'altra'], problemi,
        frenato ? `dopo ${stati.length} tentativi il server frena (risposta ${stati.at(-1)}): bene` : undefined);
    }
  } finally {
    await anonimo.dispose();
    for (const c of collegati.values()) await c.close();
  }
  return esiti;
}

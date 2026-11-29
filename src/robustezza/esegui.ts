// Lancia tutte le prove dell'utente cattivo, ripete quelle fallite per conferma e conserva i video utili.
import { createHash } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import type { Raccolta } from '../controlli/raccolta.ts';
import { apriBrowser, DISPOSITIVI, nuovoContesto } from '../motore/browser.ts';
import { fotografa } from '../motore/esamina.ts';
import type { Bersaglio, Compito, NomeDispositivo } from '../tipi.ts';
import { proveAccessi } from './accessi.ts';
import { giroNormale, scenariDelCompito, type Scenario } from './compiti.ts';
import { apriDiario } from './diario.ts';
import type { Vista } from './pagina.ts';
import { esplora, scenariDettaglio, scenariSchermata, type Scoperte } from './schermate.ts';
import { apriSessione, NonValutabile, type Sessione } from './sessione.ts';
import { CATEGORIE, type Categoria, type EsitoProva, type Problema, type Robustezza } from './tipi.ts';

export interface OpzioniRobustezza {
  cartella: string;
  dispositivi: NomeDispositivo[];
  categorie: Categoria[];
  bloccate: Set<string>;
  raccolta: Raccolta;
  parallele: number;
  visibile: boolean;
  /** Dopo questo momento non si cominciano altre prove. */
  scadenza?: number;
  log: (m: string) => void;
}

interface Lavoro {
  dove: string;
  utente: string;
  compito?: Compito;
  scenario: Scenario;
}

const DURATA_MASSIMA = 100_000;

export async function collaudaRobustezza(b: Bersaglio, compiti: Compito[], o: OpzioniRobustezza): Promise<Robustezza> {
  const esito: Robustezza = { prove: [], errori: [] };
  const scoperte: Scoperte = { letture: new Map(), dettagli: new Map() };
  const vuole = (...c: Categoria[]) => c.some((x) => o.categorie.includes(x));
  const diario = apriDiario(o.cartella);
  const scaduto = () => o.scadenza !== undefined && Date.now() > o.scadenza && (esito.daFinire = true);
  const chiaveDi = (l: Lavoro, dispositivo: string) => [dispositivo, l.scenario.categoria, l.dove, l.scenario.titolo].join('|');
  // Ogni prova finita entra nel risultato e nelle segnalazioni, anche se viene da un giro interrotto
  const registra = (voce: EsitoProva) => {
    esito.prove.push(voce);
    for (const p of voce.problemi) {
      o.raccolta.aggiungi({
        regola: p.regola, area: p.area, gravita: p.gravita, titolo: p.titolo, proposta: p.proposta,
        esempi: [voce.categoria === 'accessi' ? p.dettaglio : `${voce.dove} · ${voce.titolo}: ${p.dettaglio}`],
        riproduzione: { passi: voce.passi, video: voce.video, foto: voce.foto, conferme: p.conferme },
      }, voce.dove, voce.dispositivo, voce.foto);
    }
  };
  diario.voci.forEach(registra);
  if (diario.voci.length) o.log(`Riprendo: ${diario.voci.length} prove già fatte`);

  async function accessi() {
    o.log('  Prove dell\'utente malintenzionato');
    const browser = await apriBrowser('android', o.visibile);
    try {
      for (const voce of await proveAccessi(browser, b, scoperte, o.bloccate)) {
        const chiave = ['android', 'accessi', voce.dove, voce.titolo].join('|');
        if (diario.fatto(chiave)) continue;
        registra(voce);
        diario.segna(chiave, voce);
        console.log(`    ${voce.problemi.length ? '✗' : '✓'} ${voce.titolo}${voce.problemi.map((p) => `\n        ${p.gravita}: ${p.titolo}`).join('')}`);
      }
    } catch (e) {
      esito.errori.push(`Prove di accesso: ${breve(e)}`);
    } finally {
      await browser.close();
    }
  }

  for (const [indice, dispositivo] of o.dispositivi.entries()) {
    const browser = await apriBrowser(dispositivo, o.visibile);
    try {
      o.log(`Utente cattivo su ${DISPOSITIVI[dispositivo].etichetta}`);
      const base = { b, browser, dispositivo, bloccate: o.bloccate };

      // Compiti: prima un giro normale per imparare come funziona, poi le cattiverie
      if (vuole('doppi', 'dati', 'rete', 'indietro', 'ricarica')) {
        for (const compito of compiti) {
          const finito = `finito|${dispositivo}|${compito.id}|${o.categorie.join(',')}`;
          if (diario.fatto(finito) || scaduto()) continue;
          let lavori: Lavoro[];
          try {
            await azzeraTentativi(browser, b, compito, o.bloccate);
            const s = await apriSessione({ ...base, utente: compito.utente, compito });
            const imparato = await giroNormale(s).finally(() => s.chiudi());
            if (!imparato.salva) o.log(`  «${compito.nome}» non invia dati al server: provati solo i doppi tocchi`);
            else if (compito.verifica && imparato.salvati === undefined) {
              esito.errori.push(`«${compito.nome}»: in ${compito.verifica.percorso} non compare il dato salvato; i doppioni si contano solo dalle richieste.`);
            }
            lavori = scenariDelCompito(compito, imparato)
              .filter((x) => o.categorie.includes(x.categoria) && (!x.unaVolta || indice === 0))
              .map((scenario) => ({ dove: compito.nome, utente: compito.utente, compito, scenario }));
          } catch (e) {
            esito.errori.push(`«${compito.nome}» (${dispositivo}): ${breve(e)}`);
            continue;
          }
          lavori = lavori.filter((l) => !diario.fatto(chiaveDi(l, dispositivo)));
          o.log(`  ${compito.nome}: ${lavori.length} prove`);
          // Chi non ha ancora fatto l'accesso condivide il limite di tentativi: una prova alla volta
          await insieme(lavori, compito.utente === 'nessuno' ? 1 : o.parallele, async (l) => {
            if (scaduto()) return;
            await azzeraTentativi(browser, b, compito, o.bloccate);
            await prova(l);
          });
          await azzeraTentativi(browser, b, compito, o.bloccate);
          if (lavori.every((l) => diario.fatto(chiaveDi(l, dispositivo)))) diario.segna(finito);
        }
      }

      const finite = `finito|schermate|${o.categorie.join(',')}`;
      if (indice === 0 && vuole('schermate', 'accessi') && !diario.fatto(finite) && !scaduto()) {
        o.log('  Apro ogni schermata per impararne il contenuto');
        const normali = new Map<number, Vista>();
        await insieme([...b.schermate.entries()], o.parallele, async ([i, schermata]) => {
          try {
            const s = await apriSessione({ ...base, utente: schermata.utente });
            normali.set(i, await esplora(s, schermata, scoperte).finally(() => s.chiudi()));
          } catch (e) {
            esito.errori.push(`Schermata ${schermata.nome}: ${breve(e)}`);
          }
        });
        if (vuole('schermate')) {
          // Se due utenti hanno una schermata con lo stesso nome, si dice di chi è
          const nome = (n: string, utente: string) => (b.schermate.filter((s) => s.nome === n).length > 1 ? `${n} (${utente})` : n);
          let lavori: Lavoro[] = b.schermate.flatMap((schermata, i) => (normali.has(i)
            ? scenariSchermata(schermata, () => normali.get(i)!)
              .map((scenario) => ({ dove: nome(schermata.nome, schermata.utente), utente: schermata.utente, scenario }))
            : []));
          lavori.push(...scenariDettaglio(b, scoperte));
          lavori = lavori.filter((l) => !diario.fatto(chiaveDi(l, dispositivo)));
          o.log(`  Schermate: ${lavori.length} prove`);
          await insieme(lavori, o.parallele, async (l) => { if (!scaduto()) await prova(l); });
        }
        // Le prove di accesso usano ciò che si è appena imparato: si fanno subito
        if (vuole('accessi') && !scaduto()) await accessi();
        if (!esito.daFinire) diario.segna(finite);
      }

      async function prova(l: Lavoro) {
        const n = createHash('sha1').update(chiaveDi(l, dispositivo)).digest('hex').slice(0, 10);
        const primo = await tentativo(l, n, 1);
        let secondo: Awaited<ReturnType<typeof tentativo>> | undefined;
        if (primo.problemi.length) secondo = await tentativo(l, n, 2);
        const tutti = new Map<string, Problema & { conferme: string }>();
        for (const p of [...primo.problemi, ...(secondo?.problemi ?? [])]) {
          const volte = [primo, secondo].filter((t) => t?.problemi.some((x) => x.regola === p.regola)).length;
          if (!tutti.has(p.regola)) tutti.set(p.regola, { ...p, conferme: `visto ${volte} ${volte === 1 ? 'volta' : 'volte'} su 2` });
        }
        const buono = primo.problemi.length || !secondo ? primo : secondo;
        const voce: EsitoProva = {
          categoria: l.scenario.categoria, dove: l.dove, titolo: l.scenario.titolo, dispositivo,
          esito: tutti.size ? 'problema' : primo.impossibile ? 'non valutata' : 'superata',
          nota: primo.impossibile ?? (primo.note.join('; ') || undefined),
          problemi: [...tutti.values()], passi: buono.passi, video: buono.video, foto: buono.foto,
        };
        // Un video solo per prova: quello del secondo tentativo non serve se c'è il primo
        if (secondo?.video && secondo.video !== voce.video) await rm(join(o.cartella, secondo.video), { force: true });
        registra(voce);
        diario.segna(chiaveDi(l, dispositivo), voce);
        const segno = voce.esito === 'superata' ? '✓' : voce.esito === 'problema' ? '✗' : '–';
        console.log(`    ${segno} ${l.dove} · ${l.scenario.titolo}${voce.problemi.map((p) => `\n        ${p.gravita}: ${p.titolo} (${p.conferme})`).join('')}${primo.impossibile ? `\n        non valutata: ${primo.impossibile}` : ''}`);
      }

      async function tentativo(l: Lavoro, n: string, volta: number) {
        const cartellaVideo = join(o.cartella, 'video', `tmp-${n}-${volta}`);
        let s: Sessione | undefined;
        let impossibile: string | undefined;
        let foto: string | undefined;
        let video: string | undefined;
        try {
          s = await apriSessione({ ...base, utente: l.utente, compito: l.compito, video: cartellaVideo });
          let scaduta: NodeJS.Timeout | undefined;
          await Promise.race([
            l.scenario.prova(s),
            new Promise((_, no) => { scaduta = setTimeout(() => no(new NonValutabile('la prova dura troppo')), DURATA_MASSIMA); }),
          ]).finally(() => clearTimeout(scaduta));
        } catch (e) {
          impossibile = breve(e);
        }
        if (s) {
          for (const testo of s.eccezioni) {
            s.problema({
              regola: `eccezione-${testo.slice(0, 80)}`, area: 'robustezza', gravita: 'alta', titolo: 'Errore del codice durante una prova',
              dettaglio: testo, proposta: 'Gestire il caso che ha provocato l\'errore.',
            });
          }
          for (const testo of s.erroriServer) {
            s.problema({
              regola: `server-500-${testo}`, area: 'robustezza', gravita: 'alta', titolo: 'Il server va in errore',
              dettaglio: testo, proposta: 'Controllare i dati ricevuti e rispondere con un errore chiaro (400) invece di rompersi.',
            });
          }
          if (s.problemi.length) {
            if (s.momento) {
              foto = `foto/prova-${n}-${volta}.jpg`;
              await writeFile(join(o.cartella, foto), s.momento);
            } else foto = await fotografa(s.pagina, o.cartella, `prova-${n}-${volta}`).catch(() => undefined);
          }
          const registrazione = s.pagina.video();
          await s.chiudi().catch(() => {});
          if (s.problemi.length && registrazione) {
            video = `video/prova-${n}-${volta}.webm`;
            await registrazione.path().then((p) => rename(p, join(o.cartella, video!))).catch(() => { video = undefined; });
          }
        }
        await rm(cartellaVideo, { recursive: true, force: true });
        return { problemi: s?.problemi ?? [], passi: s?.passi ?? [], note: s?.note ?? [], impossibile, foto, video };
      }
    } finally {
      await browser.close();
    }
  }

  const ordine = Object.keys(CATEGORIE);
  esito.prove.sort((a, b) => ordine.indexOf(a.categoria) - ordine.indexOf(b.categoria) || a.dove.localeCompare(b.dove));
  return esito;
}

const breve = (e: unknown) => (e as Error).message.split('\n')[0]!.slice(0, 300);

/** Le prove con password sbagliate bloccano l'utente: un accesso giusto riporta il conto a zero. */
async function azzeraTentativi(browser: Browser, b: Bersaglio, compito: Compito, bloccate: Set<string>) {
  if (compito.utente !== 'nessuno' || !b.accesso) return;
  for (const utente of Object.keys(b.utenti)) {
    await (await nuovoContesto(browser, b, 'android', { utente, bloccate }).catch(() => undefined))?.close();
  }
}

async function insieme<T>(lavori: T[], quanti: number, fai: (l: T) => Promise<void>) {
  const coda = [...lavori];
  await Promise.all(Array.from({ length: quanti }, async () => {
    for (let l = coda.shift(); l !== undefined; l = coda.shift()) await fai(l);
  }));
}

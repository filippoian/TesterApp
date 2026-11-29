// Cosa mostra ogni schermata quando i dati non arrivano, arrivano tardi o non esistono.
import { modello, nomeSchermata } from '../motore/esamina.ts';
import type { Schermata } from '../tipi.ts';
import { erroreDiCaricamento, nuove, tecnico, type Vista } from './pagina.ts';
import type { Scenario } from './compiti.ts';
import { NonValutabile, type Sessione } from './sessione.ts';

/** Ciò che si impara aprendo normalmente ogni schermata. */
export interface Scoperte {
  /** Richieste di lettura fatte da ciascun utente. */
  letture: Map<string, Set<string>>;
  /** Indirizzi di schermate di dettaglio (contengono un codice). */
  dettagli: Map<string, { percorso: string; utente: string }>;
}

const CODICE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const INESISTENTE = '00000000-0000-4000-8000-000000000000';
const NIENTE = /\bnessun|non ci sono|non c['’]è (ancora )?(niente|nulla)|ancora (niente|nulla|vuot)|è vuot/i;
const CARICA = /caric|attend|un attimo|sto /i;

export async function esplora(s: Sessione, schermata: Schermata, scoperte: Scoperte): Promise<Vista> {
  const letture = scoperte.letture.get(schermata.utente) ?? new Set<string>();
  scoperte.letture.set(schermata.utente, letture);
  s.pagina.on('request', (r) => {
    if (r.method() === 'GET' && ['fetch', 'xhr'].includes(r.resourceType()) && r.url().startsWith(new URL(s.o.b.url).origin)) {
      letture.add(new URL(r.url()).pathname + new URL(r.url()).search);
    }
  });
  await s.apri(schermata.percorso);
  const collegamenti = await s.pagina.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!));
  for (const href of collegamenti) {
    if (!/^\/(?!\/|api\/)/.test(href) || !href.match(CODICE)) continue;
    const tipo = modello(href);
    if (!scoperte.dettagli.has(tipo)) scoperte.dettagli.set(tipo, { percorso: href, utente: schermata.utente });
  }
  return s.vista();
}

/** Quanta parte di ciò che si vedeva normalmente adesso manca. */
function mancante(normale: Vista, ora: Vista) {
  const presenti = new Set(ora.righe);
  const mancanti = normale.righe.filter((r) => !presenti.has(r)).length;
  return mancanti >= 3 && mancanti / normale.righe.length > 0.2;
}

async function apriSabotata(s: Sessione, percorso: string, tipo: 'errore' | 'offline' | 'lento') {
  const controllo = s.o.b.accesso?.controllo;
  s.guasto = {
    quale: tipo === 'lento' ? { tipo, ms: 8000 } : { tipo },
    // La richiesta "chi è collegato?" si lascia passare: si provano i dati della schermata
    vale: (r) => new URL(r.url()).pathname !== controllo,
  };
  if (tipo === 'offline') {
    await s.contesto.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }));
  }
  s.annota(`Entra come «${s.o.utente}»`);
  s.annota(`⚡ ${{ errore: 'Il server risponde con errore 502 a ogni richiesta di dati', offline: 'Niente rete: i dati non arrivano', lento: 'I dati arrivano dopo 8 secondi' }[tipo]}`);
  s.annota(`Apri ${percorso}`);
  await s.pagina.goto(percorso);
}

export function scenariSchermata(schermata: Schermata, normale: () => Vista): Scenario[] {
  const guasta = (tipo: 'errore' | 'offline'): Scenario => ({
    categoria: 'schermate', unaVolta: true, titolo: tipo === 'errore' ? 'Il server è guasto all\'apertura' : 'Si apre senza rete',
    prova: async (s) => {
      await apriSabotata(s, schermata.percorso, tipo);
      // Le app spesso riprovano alcune volte prima di dire che non va: si aspetta fino a 14 secondi
      let vista = await s.vista();
      for (let i = 0; i < 14; i++) {
        await s.pagina.waitForTimeout(1000);
        vista = await s.vista();
        if (i >= 2 && erroreDiCaricamento(normale(), vista)) break;
      }
      const spiegazione = erroreDiCaricamento(normale(), vista);
      const quando = tipo === 'errore' ? 'con il server guasto' : 'senza rete';
      const alLogin = s.o.utente !== 'nessuno' && await s.pagina.locator('input[type="password"]').filter({ visible: true }).count() > 0;
      if (alLogin && !/impostaz|accesso|password/i.test(schermata.nome)) {
        s.problema({
          regola: 'guasto-chiede-accesso', area: 'robustezza', gravita: 'media', titolo: 'Quando i dati non arrivano l\'app chiede di nuovo l\'accesso',
          dettaglio: quando, proposta: 'Chiedere l\'accesso solo se il server dice che è scaduto, non quando è irraggiungibile.',
        });
        return;
      }
      if (vista.righe.join('').length < 10) {
        s.problema({
          regola: 'schermata-bianca-guasto', area: 'robustezza', gravita: 'alta', titolo: 'Se i dati non arrivano la schermata resta bianca',
          dettaglio: quando, proposta: 'Mostrare un messaggio e un pulsante «Riprova».',
        });
        return;
      }
      if (spiegazione) {
        if (tecnico(spiegazione)) {
          s.problema({
            regola: 'messaggio-tecnico', area: 'usabilità', gravita: 'media', titolo: 'Messaggio di errore incomprensibile per chi usa l\'app',
            dettaglio: `«${spiegazione}» (${quando})`, proposta: 'Tradurre l\'errore in una frase in italiano che dica cosa è successo e cosa fare.',
          });
        }
        if (tipo === 'errore' && !vista.righe.some((r) => /riprova|ricarica|aggiorna/i.test(r))) {
          s.problema({
            regola: 'errore-senza-riprova', area: 'usabilità', gravita: 'bassa', titolo: 'Il messaggio di errore non offre di riprovare',
            dettaglio: `«${spiegazione}»`, proposta: 'Aggiungere il pulsante «Riprova».',
          });
        }
        s.note.push(`messaggio mostrato: «${spiegazione}»`);
        return;
      }
      if (!mancante(normale(), vista)) {
        s.note.push('la schermata mostra comunque il suo contenuto');
        return;
      }
      const vuoto = nuove(normale(), vista, []).find((r) => NIENTE.test(r));
      if (vuoto) {
        s.problema({
          regola: 'falso-vuoto', area: 'usabilità', gravita: 'media', titolo: 'Dice che non c\'è niente, invece di dire che non è riuscita a caricare',
          dettaglio: `«${vuoto.slice(0, 120)}» (${quando})`, proposta: 'Distinguere «non ci sono dati» da «non riesco a caricarli», con «Riprova».',
        });
      } else if (vista.attesa > normale().attesa || vista.animazioni > normale().animazioni) {
        s.problema({
          regola: 'caricamento-infinito', area: 'usabilità', gravita: 'media', titolo: 'Se i dati non arrivano il caricamento non finisce mai',
          dettaglio: `${quando}: dopo 15 secondi gira ancora, senza spiegazioni`, proposta: 'Dopo qualche secondo dire che non si riesce a caricare e offrire «Riprova».',
        });
      } else {
        s.problema({
          regola: 'mancanza-muta', area: 'usabilità', gravita: 'media', titolo: 'Se i dati non arrivano mancano pezzi di schermata, senza spiegazioni',
          dettaglio: quando, proposta: 'Al posto dei dati mancanti mostrare «Non riesco a caricare» con «Riprova».',
        });
      }
    },
  });
  return [guasta('errore'), guasta('offline'), {
    categoria: 'schermate', unaVolta: true, titolo: 'I dati arrivano dopo 8 secondi',
    prova: async (s) => {
      await apriSabotata(s, schermata.percorso, 'lento');
      await s.pagina.waitForTimeout(3000);
      const vista = await s.vista();
      if (!mancante(normale(), vista)) throw new NonValutabile('la schermata non aspetta i dati del server');
      const vuoto = nuove(normale(), vista, []).find((r) => NIENTE.test(r));
      if (vuoto) {
        s.problema({
          regola: 'vuoto-mentre-carica', area: 'usabilità', gravita: 'media', titolo: 'Mentre carica dice che non c\'è niente',
          dettaglio: `«${vuoto.slice(0, 120)}» dopo 3 secondi, con i dati ancora in arrivo`, proposta: 'Mostrare un segnaposto di caricamento finché i dati non sono arrivati.',
        });
      } else if (vista.attesa <= normale().attesa && vista.animazioni <= normale().animazioni && !vista.righe.some((r) => CARICA.test(r))) {
        s.problema({
          regola: 'attesa-senza-segnale', area: 'usabilità', gravita: 'media', titolo: 'Con la rete lenta la schermata non mostra che sta caricando',
          dettaglio: 'dopo 3 secondi mancano i dati e nulla indica che stanno arrivando', proposta: 'Mostrare segnaposto o una rotellina.',
        });
      }
    },
  }];
}

export function scenariDettaglio(b: Parameters<typeof nomeSchermata>[0], scoperte: Scoperte): { dove: string; utente: string; scenario: Scenario }[] {
  return [...scoperte.dettagli.values()].map(({ percorso, utente }) => {
    const inesistente = percorso.replace(CODICE, INESISTENTE);
    return {
      dove: nomeSchermata(b, percorso, utente), utente,
      scenario: {
        categoria: 'schermate' as const, unaVolta: true, titolo: 'Si apre un elemento che non esiste (indirizzo vecchio o sbagliato)',
        prova: async (s: Sessione) => {
          await s.apri(inesistente);
          await s.pagina.waitForTimeout(6000);
          await s.ferma();
          const vista = await s.vista();
          const spiegato = vista.righe.some((r) => /non (è stat[oa] )?trovat|non esiste|non c['’]è|non disponibile|eliminat|errore|riprova|non .{0,20}riuscit/i.test(r));
          const spostato = modello(new URL(s.pagina.url()).pathname) !== modello(inesistente);
          if (!spiegato && !spostato) {
            s.problema({
              regola: 'elemento-inesistente', area: 'usabilità', gravita: 'media', titolo: 'Un elemento che non esiste lascia la schermata senza spiegazioni',
              dettaglio: modello(inesistente), proposta: 'Mostrare «Non trovato» con un pulsante per tornare all\'elenco.',
            });
          }
        },
      },
    };
  });
}

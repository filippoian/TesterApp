// Ascolta la pagina mentre viene usata: errori del codice e richieste fallite.
import type { Page } from 'playwright';
import { indirizzoLocale } from '../sicurezza.ts';
import type { Trovata } from '../tipi.ts';

export function ascoltaErrori(pagina: Page, ignora: string[], trovata: (t: Trovata) => void) {
  const daIgnorare = (testo: string) => ignora.some((i) => testo.includes(i));
  const indirizzo = (url: string) => new URL(url).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id');

  pagina.on('pageerror', (e) => {
    if (daIgnorare(e.message)) return;
    trovata({
      regola: `eccezione-${e.message.slice(0, 80)}`, area: 'funzionalità', gravita: 'alta',
      titolo: 'Errore del codice durante l\'uso', esempi: [e.message.slice(0, 300)],
    });
  });
  pagina.on('console', (m) => {
    const testo = m.text();
    // Le richieste fallite si segnalano a parte, con il loro indirizzo
    if (m.type() !== 'error' || daIgnorare(testo) || /Failed to load resource|blocked by|ERR_BLOCKED|access control checks/i.test(testo)) return;
    trovata({
      regola: `console-${testo.slice(0, 80)}`, area: 'funzionalità', gravita: 'bassa',
      titolo: 'Messaggio di errore nella console', esempi: [testo.slice(0, 300)],
    });
  });
  pagina.on('response', (r) => {
    const stato = r.status();
    if (stato < 400 || daIgnorare(r.url()) || !indirizzoLocale(r.url())) return;
    const dove = `${r.request().method()} ${indirizzo(r.url())}`;
    trovata({
      regola: `http-${stato}-${dove}`, area: stato >= 500 ? 'robustezza' : 'funzionalità', gravita: stato >= 500 ? 'alta' : 'media',
      titolo: `Il server risponde con errore ${stato}`, esempi: [dove],
    });
  });
}

// Regola numero uno: il Collaudatore lavora solo su app avviate su questo computer.
// Non esiste un'opzione per disattivarla: così non si può collaudare un sito vero per errore.

const LOCALI = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export const hostLocale = (host: string) => LOCALI.has(host.toLowerCase());

export function indirizzoLocale(indirizzo: string): boolean {
  let url: URL;
  try {
    url = new URL(indirizzo);
  } catch {
    return false;
  }
  if (url.protocol === 'data:' || url.protocol === 'blob:' || url.protocol === 'about:') return true;
  return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && hostLocale(url.hostname);
}

export function assicuraLocale(indirizzo: string) {
  if (!indirizzoLocale(indirizzo)) {
    throw new Error(`Rifiutato: "${indirizzo}" non è su questo computer. Il Collaudatore prova solo app locali con dati finti.`);
  }
}

import type { Page } from 'playwright';

/**
 * Aspetta che la pagina si fermi: nessuna richiesta in corso e nessuna modifica per un breve periodo.
 * Restituisce dopo quanti millisecondi è avvenuta l'ultima modifica.
 */
export async function aspettaFerma(pagina: Page, quieteMs = 600, massimoMs = 8000): Promise<number> {
  const inizio = Date.now();
  let inCorso = 0;
  let ultima = Date.now();
  const su = () => { inCorso++; ultima = Date.now(); };
  const giu = () => { inCorso = Math.max(0, inCorso - 1); ultima = Date.now(); };
  pagina.on('request', su);
  pagina.on('requestfinished', giu);
  pagina.on('requestfailed', giu);
  let impronta = '';
  try {
    while (Date.now() - inizio < massimoMs) {
      await pagina.waitForTimeout(100);
      const adesso = await pagina
        // Elementi e testo, non gli stili: un'animazione continua non deve sembrare un caricamento
        .evaluate(() => `${document.getElementsByTagName('*').length}:${document.body?.innerText.length}`)
        .catch(() => 'in cambiamento');
      if (adesso !== impronta) { impronta = adesso; ultima = Date.now(); }
      if (inCorso === 0 && Date.now() - ultima >= quieteMs) break;
    }
  } finally {
    pagina.off('request', su);
    pagina.off('requestfinished', giu);
    pagina.off('requestfailed', giu);
  }
  return Math.max(0, ultima - inizio);
}

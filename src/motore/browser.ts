// Browser "da telefono", chiusi verso l'esterno.
import { chromium, devices, webkit, type Browser, type BrowserContext } from 'playwright';
import { indirizzoLocale } from '../sicurezza.ts';
import type { Bersaglio, NomeDispositivo } from '../tipi.ts';

export const DISPOSITIVI: Record<NomeDispositivo, { etichetta: string; profilo: string }> = {
  iphone: { etichetta: 'iPhone (WebKit)', profilo: 'iPhone 15' },
  android: { etichetta: 'Android (Chromium)', profilo: 'Pixel 7' },
};

export function apriBrowser(dispositivo: NomeDispositivo, visibile: boolean): Promise<Browser> {
  if (dispositivo === 'iphone') return webkit.launch({ headless: !visibile });
  return chromium.launch({
    headless: !visibile,
    args: [
      // Microfono e fotocamera finti, così le schermate che li chiedono si possono provare
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      // Il browser non risolve nessun nome diverso da questo computer
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    ],
  });
}

export async function nuovoContesto(
  browser: Browser, b: Bersaglio, dispositivo: NomeDispositivo,
  opzioni: { utente: string; video?: string; bloccate: Set<string> },
): Promise<BrowserContext> {
  const profilo = devices[DISPOSITIVI[dispositivo].profilo]!;
  const finestra = b.finestre?.[dispositivo] ?? profilo.viewport;
  const contesto = await browser.newContext({
    ...profilo,
    viewport: finestra,
    baseURL: b.url,
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    colorScheme: 'light',
    // I service worker nasconderebbero le richieste ai blocchi di sicurezza e renderebbero i giri diversi tra loro
    serviceWorkers: 'block',
    ...(opzioni.video ? { recordVideo: { dir: opzioni.video, size: finestra } } : {}),
  });
  contesto.setDefaultTimeout(10_000);
  await contesto.route('**/*', (rotta) => {
    const url = rotta.request().url();
    if (indirizzoLocale(url)) return rotta.continue();
    opzioni.bloccate.add(new URL(url).host);
    return rotta.abort('blockedbyclient');
  });
  await contesto.routeWebSocket((url) => !indirizzoLocale(url.href), (ws) => {
    opzioni.bloccate.add(new URL(ws.url()).host);
    void ws.close();
  });
  if (b.comeAppInstallata) {
    await contesto.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => true });
      const originale = window.matchMedia.bind(window);
      window.matchMedia = (q: string) => originale(q.includes('display-mode: standalone') ? 'all' : q);
    });
  }
  if (opzioni.utente !== 'nessuno') await accedi(contesto, b, opzioni.utente);
  return contesto;
}

async function accedi(contesto: BrowserContext, b: Bersaglio, nome: string) {
  if (!b.accesso) throw new Error('Il bersaglio non dice come accedere (voce "accesso").');
  const url = new URL(b.accesso.percorso, b.url).href;
  const risposta = await contesto.request.post(url, { data: b.utenti[nome], headers: { origin: new URL(b.url).origin } });
  if (!risposta.ok()) throw new Error(`Accesso dell'utente "${nome}" rifiutato (${risposta.status()}).`);
}

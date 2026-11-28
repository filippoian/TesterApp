// Il "telefono medio": Chromium con il processore rallentato e, per la prima apertura, rete mobile.
import type { Browser, CDPSession, Page } from 'playwright';
import { nuovoContesto } from '../motore/browser.ts';
import type { Bersaglio } from '../tipi.ts';
import { installaSonda, type Sonda } from './sonda.ts';

export const RALLENTAMENTO = 4;
export const RETE = { descrizione: '4G medio (9 Mbit/s, 150 ms di ritardo)', latenzaMs: 150, giu: 9e6 / 8, su: 1.5e6 / 8 };

export interface Telefono {
  pagina: Page;
  cdp: CDPSession;
  chiudi(): Promise<void>;
  /** Esegue una funzione sulla sonda installata nella pagina. */
  sonda<T>(f: (s: Sonda) => T | Promise<T>): Promise<T>;
}

export async function apriTelefono(
  browser: Browser, b: Bersaglio,
  o: { utente: string; bloccate: Set<string>; rallentamento?: number; reteMobile?: boolean; menoMovimento?: boolean },
): Promise<Telefono> {
  const contesto = await nuovoContesto(browser, b, 'android', { utente: o.utente, bloccate: o.bloccate });
  await contesto.addInitScript(installaSonda);
  const pagina = await contesto.newPage();
  if (o.menoMovimento) await pagina.emulateMedia({ reducedMotion: 'reduce' });
  const cdp = await contesto.newCDPSession(pagina);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: o.rallentamento ?? RALLENTAMENTO });
  if (o.reteMobile) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: RETE.latenzaMs, downloadThroughput: RETE.giu, uploadThroughput: RETE.su,
    });
  }
  return {
    pagina, cdp,
    chiudi: () => contesto.close(),
    sonda: <T>(f: (s: Sonda) => T | Promise<T>) =>
      pagina.evaluate(`(${f.toString()})(window.__sonda)`) as Promise<T>,
  };
}

export async function metriche(cdp: CDPSession) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map((m) => [m.name, m.value])) as Record<string, number>;
}

/** Richieste fatte dalla pagina, con durata e dimensione trasferita. */
export function ascoltaRichieste(pagina: Page) {
  const richieste: { url: string; metodo: string; tipo: string; ms: number; byte: number }[] = [];
  const partenze = new Map<unknown, number>();
  const attesa: Promise<void>[] = [];
  const aperte = new Set<unknown>();
  pagina.on('request', (r) => { partenze.set(r, Date.now()); aperte.add(r); });
  pagina.on('requestfailed', (r) => void aperte.delete(r));
  pagina.on('requestfinished', (r) => {
    aperte.delete(r);
    const ms = Date.now() - (partenze.get(r) ?? Date.now());
    attesa.push(r.sizes().then(
      (s) => void richieste.push({ url: r.url(), metodo: r.method(), tipo: r.resourceType(), ms, byte: s.responseBodySize + s.responseHeadersSize }),
      () => {},
    ));
  });
  return {
    /** Richieste in attesa; quelle aperte da molto (collegamenti sempre accesi) non si aspettano. */
    inCorso: () => [...aperte].filter((r) => Date.now() - partenze.get(r)! < 5000).length,
    async elenco() { await Promise.all(attesa); return richieste; },
  };
}

/** Aspetta che la rete e la pagina siano ferme, senza interrogare la pagina mentre lavora. */
export async function aspettaQuiete(t: Telefono, rete: ReturnType<typeof ascoltaRichieste>, quieteMs = 600, massimoMs = 15_000) {
  const fine = Date.now() + massimoMs;
  do {
    // Un cambio di pagina completo interrompe l'attesa: si ricomincia sulla pagina nuova
    await t.pagina.evaluate(([q, m]) => (window as unknown as { __sonda: Sonda }).__sonda.quieta(q!, m!),
      [quieteMs, Math.max(500, fine - Date.now())]).catch(() => t.pagina.waitForTimeout(200));
  } while (rete.inCorso() > 0 && Date.now() < fine);
}

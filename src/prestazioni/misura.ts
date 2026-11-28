// Fase prestazioni: prima apertura, schermate ferme e in scorrimento, tocchi dei compiti, memoria.
import { rm, readFile, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { Browser } from 'playwright';
import { apriBrowser } from '../motore/browser.ts';
import { modello } from '../motore/esamina.ts';
import { eseguiCompito, type Misuratore } from '../motore/percorsi.ts';
import { LAVORO_DA_FERMO, SOGLIE } from '../controlli/prestazioni.ts';
import { creaRaccolta } from '../controlli/raccolta.ts';
import { indirizzoLocale } from '../sicurezza.ts';
import type { Bersaglio, Compito, Schermata } from '../tipi.ts';
import { apriTelefono, ascoltaRichieste, aspettaQuiete, metriche, RALLENTAMENTO, RETE, type Telefono } from './browser.ts';
import { analizzaProfilo, nominaAnimazioni } from './colpevoli.ts';
import { creaMappe, type Mappe } from './mappe.ts';
import type { Finestra } from './sonda.ts';
import type { Animazione, Apertura, Colpevole, Memoria, MisuraSchermata, Peso, Prestazioni, Tocco } from './tipi.ts';

const SECONDI_FERMA = 6;
const GIRI_MEMORIA = 6;
const MOVIMENTO = /transform|translate|scale|rotate|^(left|top|right|bottom|width|height)$|margin/i;
const CATEGORIE_TRACCIA = [
  'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
  'disabled-by-default-v8.cpu_profiler', 'blink.user_timing', 'loading', 'v8.execute',
];

export interface OpzioniMisura {
  cartella: string;
  bloccate: Set<string>;
  ripetizioni: number;
  /** Carico del computer prima di avviare l'app. */
  carico: number;
  log: (m: string) => void;
}

interface Ambito extends OpzioniMisura {
  browser: Browser;
  b: Bersaglio;
  mappe: Mappe;
  esito: Prestazioni;
}

const mediana = (valori: number[]) => {
  if (!valori.length) return 0;
  const v = [...valori].sort((a, b) => a - b);
  const meta = Math.floor(v.length / 2);
  return v.length % 2 ? v[meta]! : (v[meta - 1]! + v[meta]!) / 2;
};
const med = <T>(lista: T[], f: (x: T) => number) => Math.round(mediana(lista.map(f)));
const kb = (byte: number) => Math.round(byte / 1024);
/** Il salto peggiore tra le prove e in quante si è visto. */
function salti(prove: { spostamento: number; elementiSpostati: string[] }[]) {
  const peggiore = prove.reduce((a, b) => (b.spostamento > a.spostamento ? b : a));
  const volte = prove.filter((p) => p.spostamento > SOGLIE.spostamento[0]).length;
  return { spostamento: peggiore.spostamento, elementiSpostati: peggiore.elementiSpostati, salti: `${volte} prove su ${prove.length}` };
}

const percorsoDi = (url: string) => {
  const u = new URL(url);
  return u.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id') + u.search;
};

async function prova(a: Ambito, cosa: string, f: () => Promise<void>) {
  try {
    await f();
  } catch (e) {
    a.esito.errori.push(`${cosa}: ${(e as Error).message.split('\n')[0]}`);
    a.log(`  non misurato: ${cosa}`);
  }
}

export async function misuraPrestazioni(b: Bersaglio, compiti: Compito[], o: OpzioniMisura): Promise<Prestazioni> {
  const esito: Prestazioni = {
    rallentamento: RALLENTAMENTO, ripetizioni: o.ripetizioni, rete: RETE.descrizione,
    ...(o.carico / cpus().length > 0.6 ? { avviso: `Il computer era già occupato (carico ${o.carico.toFixed(1)} su ${cpus().length} processori): i tempi possono risultare più alti del normale.` } : {}),
    aperture: [], tocchi: [], movimentoNonRidotto: [], schermate: [], memoria: [], tracce: [], errori: [],
  };
  const browser = await apriBrowser('android', false);
  const a: Ambito = { ...o, browser, b, mappe: creaMappe(), esito };
  try {
    o.log('Prima apertura e peso dell\'app');
    await misuraAperture(a);
    o.log('Tocchi dei compiti');
    for (const c of compiti) await prova(a, `compito ${c.nome}`, () => misuraCompito(a, c));
    o.log('Schermate ferme e in scorrimento');
    for (const s of b.schermate) {
      const inizio = Date.now();
      await prova(a, `schermata ${s.nome} (${s.utente})`, () => misuraSchermata(a, s));
      o.log(`  ${s.nome} (${s.utente}): ${Math.round((Date.now() - inizio) / 1000)} s`);
    }
    o.log('Memoria navigando a lungo');
    for (const utente of new Set(b.schermate.map((s) => s.utente))) {
      await prova(a, `memoria ${utente}`, () => misuraMemoria(a, utente));
    }
  } finally {
    await browser.close();
  }
  return esito;
}

async function misuraAperture(a: Ambito) {
  const prime = [...new Set(a.b.schermate.map((s) => s.utente))].map((u) => a.b.schermate.find((s) => s.utente === u)!);
  for (const s of prime) {
    await prova(a, `prima apertura di ${s.nome}`, async () => {
      const giri: Apertura[] = [];
      for (let i = 0; i < a.ripetizioni; i++) {
        const t = await apriTelefono(a.browser, a.b, { utente: s.utente, bloccate: a.bloccate, reteMobile: true });
        const rete = ascoltaRichieste(t.pagina);
        await t.pagina.goto(s.percorso, { waitUntil: 'commit' });
        await t.pagina.waitForLoadState('load', { timeout: 30_000 });
        await aspettaQuiete(t, rete, 1000, 30_000);
        const m = await t.sonda((x) => x.apertura());
        const richieste = await rete.elenco();
        giri.push({
          schermata: s.nome, utente: s.utente, primoContenutoMs: m.primoContenutoMs, contenutoPrincipaleMs: m.contenutoPrincipaleMs,
          kb: kb(richieste.reduce((n, r) => n + r.byte, 0)), richieste: richieste.length,
        });
        await t.chiudi();
      }
      a.esito.aperture.push({
        ...giri[0]!, primoContenutoMs: med(giri, (g) => g.primoContenutoMs),
        contenutoPrincipaleMs: med(giri, (g) => g.contenutoPrincipaleMs), kb: med(giri, (g) => g.kb),
      });
    });
  }
  const principale = prime.find((s) => s.utente !== 'nessuno') ?? prime[0];
  if (principale) await prova(a, 'peso dell\'app', async () => { a.esito.peso = await misuraPeso(a, principale); });
}

/** Cosa si scarica alla prima apertura e quanta parte del codice scaricato serve davvero. */
async function misuraPeso(a: Ambito, s: Schermata): Promise<Peso> {
  const t = await apriTelefono(a.browser, a.b, { utente: s.utente, bloccate: a.bloccate, rallentamento: 1 });
  const rete = ascoltaRichieste(t.pagina);
  await t.pagina.coverage.startJSCoverage({ resetOnNavigation: false });
  await t.pagina.goto(s.percorso);
  await aspettaQuiete(t, rete, 1000);
  const coperture = await t.pagina.coverage.stopJSCoverage();
  const richieste = await rete.elenco();
  await t.chiudi();

  const parti = new Map<string, { totale: number; usato: number }>();
  let conMappe = false;
  for (const c of coperture) {
    if (!c.source || !indirizzoLocale(c.url)) continue;
    // Gli intervalli interni correggono quelli esterni: si applicano dal più grande al più piccolo
    const usato = new Uint8Array(c.source.length);
    const intervalli = c.functions.flatMap((f) => f.ranges).sort((x, y) => x.startOffset - y.startOffset || y.endOffset - x.endOffset);
    for (const r of intervalli) usato.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset);
    const conta = (nome: string, inizio: number, fine: number) => {
      const voce = parti.get(nome) ?? { totale: 0, usato: 0 };
      for (let i = inizio; i < fine; i++) voce.usato += usato[i] ?? 0;
      voce.totale += fine - inizio;
      parti.set(nome, voce);
    };
    const mappato = await a.mappe.tratti(c.url, (inizio, fine, origine) =>
      conta(origine.libreria ? `libreria ${origine.libreria}` : origine.file, inizio, fine));
    // Senza source map si può contare solo il file intero
    if (!mappato) conta(new URL(c.url).pathname.slice(1) || 'codice dentro la pagina', 0, c.source.length);
    conMappe ||= mappato;
  }
  const totale = [...parti.values()].reduce((n, v) => n + v.totale, 0);
  const usato = [...parti.values()].reduce((n, v) => n + v.usato, 0);

  const TIPI: Record<string, string> = {
    script: 'Codice', stylesheet: 'Stile', font: 'Caratteri', image: 'Immagini', fetch: 'Dati', xhr: 'Dati', document: 'Pagina',
  };
  const perTipo = new Map<string, number>();
  for (const r of richieste) perTipo.set(TIPI[r.tipo] ?? 'Altro', (perTipo.get(TIPI[r.tipo] ?? 'Altro') ?? 0) + r.byte);
  return {
    schermata: s.nome, conMappe,
    kbRete: kb(richieste.reduce((n, r) => n + r.byte, 0)),
    perTipo: [...perTipo].sort((x, y) => y[1] - x[1]).map(([tipo, byte]) => ({ tipo, kb: kb(byte) })),
    kbCodice: kb(totale),
    codiceNonUsatoPct: totale ? Math.round((100 * (totale - usato)) / totale) : 0,
    parti: [...parti].sort((x, y) => y[1].totale - x[1].totale).filter(([, v]) => v.totale >= 512)
      .map(([nome, v]) => ({ nome, kb: kb(v.totale), nonUsatoPct: Math.round((100 * (v.totale - v.usato)) / v.totale) })),
  };
}

type Misurata = Finestra & { passo: string; schermata: string; colpevoli?: Colpevole[]; nominate?: Animazione[] };

/** Un'esecuzione del compito misurando ogni azione. */
async function giroCompito(a: Ambito, c: Compito, tipo: 'traccia' | 'misura' | 'ridotto') {
  let t: Telefono | undefined;
  let rete: ReturnType<typeof ascoltaRichieste>;
  const azioni: Misurata[] = [];
  const traccia = join(a.cartella, 'tracce', `${c.id}.json`);
  let tracciando = false;

  const misure: Misuratore = {
    async apri(utente) {
      t = await apriTelefono(a.browser, a.b, { utente, bloccate: a.bloccate, menoMovimento: tipo === 'ridotto' });
      rete = ascoltaRichieste(t.pagina);
      return t.pagina;
    },
    arrivo: () => aspettaQuiete(t!, rete, 800),
    async azione(passo, schermata, agisci, seguito) {
      const telefono = t!;
      if (tipo === 'traccia') {
        if (!tracciando) {
          await a.browser.startTracing(telefono.pagina, { path: traccia, categories: CATEGORIE_TRACCIA });
          tracciando = true;
        }
        await telefono.cdp.send('Profiler.enable');
        await telefono.cdp.send('Profiler.setSamplingInterval', { interval: 500 });
        await telefono.cdp.send('Profiler.start');
      }
      await telefono.sonda((s) => s.inizia());
      await agisci();
      await aspettaQuiete(telefono, rete);
      let finestra = await telefono.sonda((s) => s.leggi());
      // Se per continuare bisogna ancora aspettare, l'app sta ancora lavorando: si allunga la misura
      const inizio = Date.now();
      await seguito();
      if (Date.now() - inizio > 400) {
        await aspettaQuiete(telefono, rete);
        finestra = await telefono.sonda((s) => s.leggi());
      }
      await telefono.sonda((s) => s.ferma());
      const misurata: Misurata = { ...finestra, passo, schermata };
      if (tipo === 'traccia') {
        const { profile } = await telefono.cdp.send('Profiler.stop');
        misurata.colpevoli = await analizzaProfilo(profile, a.mappe);
      }
      if (tipo !== 'misura') misurata.nominate = await nominaAnimazioni(telefono.cdp, a.mappe, finestra.animazioni);
      azioni.push(misurata);
    },
  };

  try {
    const esito = await eseguiCompito(a.browser, a.b, c, 'android', { cartella: a.cartella, bloccate: a.bloccate, raccolta: creaRaccolta(), misure });
    if (!esito.riuscito) a.esito.errori.push(`compito ${c.nome} (${tipo}): ${esito.errore}`);
  } finally {
    if (tracciando) {
      await a.browser.stopTracing();
      // Compressa occupa un decimo; gli strumenti di sviluppo di Chrome la aprono così com'è
      await writeFile(`${traccia}.gz`, await promisify(gzip)(await readFile(traccia)));
      await rm(traccia);
      a.esito.tracce.push({ compito: c.nome, file: `tracce/${c.id}.json.gz` });
    }
    await t?.chiudi();
  }
  return azioni;
}

async function misuraCompito(a: Ambito, c: Compito) {
  // Il primo giro registra tracce e colpevoli (pesa sui tempi); i successivi misurano e basta
  const traccia = await giroCompito(a, c, 'traccia');
  const giri: Misurata[][] = [];
  for (let i = 0; i < a.ripetizioni; i++) giri.push(await giroCompito(a, c, 'misura'));

  const chiave = (m: Misurata) => `${m.passo}|${m.schermata}`;
  for (const m of traccia) {
    const uguali = giri.flatMap((g) => g.filter((x) => chiave(x) === chiave(m)));
    const base = uguali.length ? uguali : [m];
    const risposte = base.flatMap((x) => (x.rispostaMs === null ? [] : [x.rispostaMs]));
    const tocco: Tocco = {
      compito: c.nome, passo: m.passo, schermata: m.schermata,
      rispostaMs: risposte.length > base.length / 2 ? Math.round(mediana(risposte)) : null,
      prontaMs: med(base, (x) => x.prontaMs), bloccoMs: med(base, (x) => x.bloccoMs),
      inRitardoPct: med(base, (x) => x.inRitardoPct), peggioreMs: med(base, (x) => x.peggioreMs),
      ...salti(base),
      colpevoli: m.colpevoli ?? [], animazioni: m.nominate ?? [],
    };
    a.esito.tocchi.push(tocco);
  }

  for (const m of await giroCompito(a, c, 'ridotto')) {
    for (const x of m.nominate ?? []) {
      if ((x.durataMs >= 150 || x.infinita) && x.proprieta.some((p) => MOVIMENTO.test(p))) {
        a.esito.movimentoNonRidotto.push({ ...x, schermata: m.schermata });
      }
    }
  }
}

async function misuraSchermata(a: Ambito, s: Schermata) {
  const giri: MisuraSchermata[] = [];
  for (let i = 0; i < a.ripetizioni; i++) {
    const t = await apriTelefono(a.browser, a.b, { utente: s.utente, bloccate: a.bloccate });
    const rete = ascoltaRichieste(t.pagina);
    try {
      await t.pagina.goto(s.percorso, { waitUntil: 'commit' });
      await t.pagina.waitForLoadState('load');
      await aspettaQuiete(t, rete, 800);
      const finale = modello(new URL(t.pagina.url()).pathname);
      // Una schermata che porta altrove si misura già sotto il suo vero indirizzo
      if (finale !== modello(s.percorso)) return;
      const apertura = await t.sonda((x) => x.apertura());
      const richieste = await rete.elenco();
      const dati = richieste.filter((r) => r.tipo === 'fetch' || r.tipo === 'xhr');
      const conteggio = new Map<string, number>();
      for (const r of dati) if (r.metodo === 'GET') conteggio.set(r.url, (conteggio.get(r.url) ?? 0) + 1);
      const pagina = await t.pagina.evaluate(() => ({
        nodi: document.getElementsByTagName('*').length,
        immagini: [...document.images]
          .filter((el) => el.clientWidth > 0 && el.naturalWidth > el.clientWidth * devicePixelRatio * 1.5 && el.naturalWidth > 400)
          .map((el) => `${el.currentSrc.split('/').pop()}: ${el.naturalWidth}px di larghezza, mostrata a ${el.clientWidth}`),
        scorrevole: [document.scrollingElement!, ...document.querySelectorAll('*')].some((el) =>
          el.scrollHeight - el.clientHeight > 150 && (el === document.scrollingElement || /auto|scroll/.test(getComputedStyle(el).overflowY))),
        sfocature: [...document.querySelectorAll('*')].filter((el) => {
          const stile = getComputedStyle(el);
          return stile.backdropFilter !== 'none' && stile.visibility === 'visible' && el.getBoundingClientRect().width > 100;
        }).slice(0, 4).map((el) => `<${el.tagName.toLowerCase()}> ${(el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30)}`),
      }));

      let ferma = {
        lavoroDaFermoPct: 0, colpevoliDaFermo: [] as Colpevole[], richiesteDaFermo: [] as string[], animazioniDaFermo: [] as Animazione[],
      };
      // La misura da ferma dura a lungo: basta farla una volta
      if (i === 0) {
        await t.pagina.waitForTimeout(1500);
        const prima = await metriche(t.cdp);
        const gia = (await rete.elenco()).length;
        await t.pagina.waitForTimeout(SECONDI_FERMA * 1000);
        const dopo = await metriche(t.cdp);
        const nuove = (await rete.elenco()).slice(gia);
        const accese = await t.sonda((x) => x.animazioniContinue(1500));
        const lavoroDaFermoPct = Math.round((100 * (dopo.TaskDuration! - prima.TaskDuration!)) / (dopo.Timestamp! - prima.Timestamp!));
        let colpevoliDaFermo: Colpevole[] = [];
        if (lavoroDaFermoPct >= LAVORO_DA_FERMO) {
          await t.cdp.send('Profiler.enable');
          await t.cdp.send('Profiler.start');
          await t.pagina.waitForTimeout(3000);
          colpevoliDaFermo = await analizzaProfilo((await t.cdp.send('Profiler.stop')).profile, a.mappe);
        }
        ferma = {
          lavoroDaFermoPct, colpevoliDaFermo,
          richiesteDaFermo: nuove.map((r) => `${r.metodo} ${percorsoDi(r.url)}`),
          animazioniDaFermo: await nominaAnimazioni(t.cdp, a.mappe, accese),
        };
      }

      let scorrimento: MisuraSchermata['scorrimento'];
      if (pagina.scorrevole) {
        const { width, height } = t.pagina.viewportSize()!;
        await t.sonda((x) => x.inizia());
        await t.cdp.send('Input.synthesizeScrollGesture', {
          x: Math.round(width / 2), y: Math.round(height * 0.65), yDistance: -1600, speed: 1600, gestureSourceType: 'touch',
        });
        const f = await t.sonda((x) => x.leggi(true));
        await t.sonda((x) => x.ferma());
        scorrimento = { inRitardoPct: f.inRitardoPct, peggioreMs: f.peggioreMs, sfocature: pagina.sfocature };
      }

      giri.push({
        nome: s.nome, percorso: s.percorso, utente: s.utente, limite: s.limite,
        contenutoPrincipaleMs: apertura.contenutoPrincipaleMs, bloccoMs: apertura.bloccoMs,
        spostamento: apertura.spostamento, elementiSpostati: apertura.elementiSpostati, salti: '',
        nodi: pagina.nodi, richiesteApi: dati.length,
        doppie: [...conteggio].filter(([, n]) => n > 1).map(([url, n]) => `${percorsoDi(url)} (${n} volte)`),
        lente: dati.filter((r) => r.ms > 700).map((r) => `${percorsoDi(r.url)}: ${r.ms} ms`),
        grosse: dati.filter((r) => r.byte > 100 * 1024).map((r) => `${percorsoDi(r.url)}: ${kb(r.byte)} KB`),
        immaginiEccessive: pagina.immagini, ...ferma, scorrimento,
      });
    } finally {
      await t.chiudi();
    }
  }
  const primo = giri[0]!;
  const conScorrimento = giri.flatMap((g) => (g.scorrimento ? [g.scorrimento] : []));
  a.esito.schermate.push({
    ...primo,
    contenutoPrincipaleMs: med(giri, (g) => g.contenutoPrincipaleMs), bloccoMs: med(giri, (g) => g.bloccoMs),
    ...salti(giri),
    scorrimento: conScorrimento.length ? {
      ...conScorrimento[0]!, inRitardoPct: med(conScorrimento, (x) => x.inRitardoPct), peggioreMs: med(conScorrimento, (x) => x.peggioreMs),
    } : undefined,
  });
}

/** Gira più volte tra le schermate toccando i collegamenti: memoria ed elementi non devono crescere sempre. */
async function misuraMemoria(a: Ambito, utente: string) {
  const schermate = a.b.schermate.filter((s) => s.utente === utente);
  if (schermate.length < 3) return;
  const t = await apriTelefono(a.browser, a.b, { utente, bloccate: a.bloccate, rallentamento: 1 });
  const rete = ascoltaRichieste(t.pagina);
  try {
    await t.pagina.goto(schermate[0]!.percorso);
    await aspettaQuiete(t, rete);
    const visitate = new Set<string>();
    const fotografia = async () => {
      await t.cdp.send('HeapProfiler.collectGarbage');
      await t.cdp.send('HeapProfiler.collectGarbage');
      return metriche(t.cdp);
    };
    let prima: Awaited<ReturnType<typeof metriche>> | undefined;
    for (let giro = 0; giro < GIRI_MEMORIA; giro++) {
      for (const s of [...schermate.slice(1), schermate[0]!]) {
        const collegamento = t.pagina.locator(`a[href="${s.percorso}"]`).filter({ visible: true }).first();
        if (!(await collegamento.count())) continue;
        await collegamento.tap({ timeout: 3000 }).then(() => visitate.add(s.percorso), () => {});
        await aspettaQuiete(t, rete, 300, 5000);
      }
      // Il primo giro riempie le cache: non conta
      if (giro === 0) prima = await fotografia();
    }
    const dopo = await fotografia();
    if (visitate.size < 2 || !prima) return;
    const mb = (v: number) => Math.round((v / 1024 / 1024) * 10) / 10;
    const voce: Memoria = {
      utente, giri: GIRI_MEMORIA - 1, schermate: visitate.size,
      mbInizio: mb(prima.JSHeapUsedSize!), mbFine: mb(dopo.JSHeapUsedSize!),
      nodiInizio: prima.Nodes!, nodiFine: dopo.Nodes!,
      ascoltatoriInizio: prima.JSEventListeners!, ascoltatoriFine: dopo.JSEventListeners!,
    };
    a.esito.memoria.push(voce);
  } finally {
    await t.chiudi();
  }
}

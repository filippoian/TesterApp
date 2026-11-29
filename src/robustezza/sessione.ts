// Una prova: un telefono nuovo, un utente che fa il compito, e la possibilità di sabotare ciò che succede.
import type { Browser, BrowserContext, Locator, Page, Request, Route } from 'playwright';
import { aspettaFerma } from '../motore/attesa.ts';
import { nuovoContesto } from '../motore/browser.ts';
import { modello } from '../motore/esamina.ts';
import { aspettaProssimo, leggiPasso, scegli } from '../motore/passi.ts';
import { trova } from '../motore/trova.ts';
import { indirizzoLocale } from '../sicurezza.ts';
import type { Bersaglio, Compito, NomeDispositivo, Passo } from '../tipi.ts';
import { osserva, segniNelVideo, testiVisibili, type Vista } from './pagina.ts';
import type { Problema } from './tipi.ts';

export type Guasto =
  /** La richiesta non parte: niente rete. */
  | { tipo: 'offline' }
  /** Il server riceve ed esegue, ma la risposta si perde. */
  | { tipo: 'persa' }
  /** Il server (o chi sta davanti) risponde con un errore. */
  | { tipo: 'errore' }
  /** Il server esegue subito, la risposta arriva dopo. */
  | { tipo: 'lento'; ms: number }
  /** La richiesta resta in viaggio e non arriva mai al server. */
  | { tipo: 'inviaggio'; ms: number };

export interface Scrittura {
  chiave: string;
  /** Stato risposto dal server; null se non ci è arrivata. */
  stato: number | null;
}

export class NonValutabile extends Error {}

export const chiave = (r: Request) => `${r.method()} ${modello(new URL(r.url()).pathname)}`;
const eScrittura = (r: Request) => ['fetch', 'xhr'].includes(r.resourceType()) && !['GET', 'HEAD', 'OPTIONS'].includes(r.method());
const pausa = (ms: number) => new Promise<void>((fatto) => setTimeout(fatto, ms));
let contatore = 0;

export interface OpzioniSessione {
  b: Bersaglio;
  browser: Browser;
  dispositivo: NomeDispositivo;
  utente: string;
  compito?: Compito;
  bloccate: Set<string>;
  video?: string;
}

export async function apriSessione(o: OpzioniSessione) {
  const contesto = await nuovoContesto(o.browser, o.b, o.dispositivo, { utente: o.utente, bloccate: o.bloccate, video: o.video });
  await contesto.addInitScript(segniNelVideo);
  const pagina = await contesto.newPage();
  const s = new Sessione(o, contesto, pagina);
  await s.prepara();
  void s.sorveglia();
  return s;
}

export class Sessione {
  readonly unico = `c${(contatore++).toString(36)}${Date.now().toString(36).slice(-5)}`;
  /** Ciò che si è fatto, in parole: sono i passi per riprodurre un problema. */
  readonly passi: string[] = [];
  readonly problemi: Problema[] = [];
  readonly scritture: Scrittura[] = [];
  readonly eccezioni: string[] = [];
  readonly erroriServer: string[] = [];
  readonly scritti: string[] = [];
  note: string[] = [];
  /** Passi il cui elemento ha esattamente il nome scritto nel compito: gli somiglianti non valgono. */
  esatti = new Set<number>();
  /** Foto scattata nel momento in cui si giudica la reazione dell'app. */
  momento?: Buffer;
  guasto?: { quale: Guasto; vale: (r: Request) => boolean };
  /** Richieste partite durante il passo in corso (serve a trovare quale passo salva). */
  partite: string[] = [];
  readonly o: OpzioniSessione;
  readonly contesto: BrowserContext;
  readonly pagina: Page;
  private sabotate = new WeakSet<Request>();
  private chiusa = false;
  private successoVisto = false;
  /** Tutto ciò che è comparso dall'ultimo "segna", anche se è durato poco. */
  private comparse?: { righe: Set<string>; avvisi: Set<string>; delBrowser: boolean };

  constructor(o: OpzioniSessione, contesto: BrowserContext, pagina: Page) {
    this.o = o;
    this.contesto = contesto;
    this.pagina = pagina;
  }

  async prepara() {
    const ignora = this.o.b.ignora ?? [];
    const daIgnorare = (t: string) => ignora.some((i) => t.includes(i));
    this.pagina.on('pageerror', (e) => { if (!daIgnorare(e.message)) this.eccezioni.push(e.message.slice(0, 250)); });
    this.pagina.on('request', (r) => { if (eScrittura(r)) this.partite.push(chiave(r)); });
    this.pagina.on('response', (r) => {
      const richiesta = r.request();
      if (this.sabotate.has(richiesta) || !indirizzoLocale(r.url())) return;
      if (eScrittura(richiesta)) this.scritture.push({ chiave: chiave(richiesta), stato: r.status() });
      if (r.status() >= 500 && !daIgnorare(r.url())) this.erroriServer.push(`${chiave(richiesta)} → ${r.status()}`);
    });
    await this.pagina.route('**/*', (rotta) => this.instrada(rotta));
  }

  private async instrada(rotta: Route) {
    const r = rotta.request();
    const g = this.guasto;
    if (!g || !['fetch', 'xhr'].includes(r.resourceType()) || !indirizzoLocale(r.url()) || !g.vale(r)) return rotta.fallback();
    this.sabotate.add(r);
    const voce: Scrittura = { chiave: chiave(r), stato: null };
    if (eScrittura(r)) this.scritture.push(voce);
    const q = g.quale;
    try {
      if (q.tipo === 'offline') await rotta.abort('internetdisconnected');
      else if (q.tipo === 'errore') {
        await rotta.fulfill({ status: 502, contentType: 'text/html', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' });
      } else if (q.tipo === 'inviaggio') {
        await pausa(q.ms);
        await rotta.abort('connectionreset');
      } else {
        const risposta = await rotta.fetch();
        voce.stato = risposta.status();
        if (q.tipo === 'persa') await rotta.abort('connectionreset');
        else { await pausa(q.ms); await rotta.fulfill({ response: risposta }); }
      }
    } catch (e) {
      // La pagina è stata ricaricata o chiusa mentre la richiesta aspettava: è ciò che si voleva provare
      if (!this.chiusa && !/closed|handled|canceled|Target/i.test((e as Error).message)) this.note.push((e as Error).message.split('\n')[0]!);
    }
  }

  /** Quante volte il server ha accettato quella richiesta. */
  accettate(k: string) { return this.scritture.filter((s) => s.chiave === k && s.stato !== null && s.stato < 400).length; }
  /** Quante volte il telefono ha provato a mandarla. */
  tentate(k: string) { return this.scritture.filter((s) => s.chiave === k).length; }
  rifiutate(k: string) { return this.scritture.filter((s) => s.chiave === k && s.stato !== null && s.stato >= 400).map((s) => s.stato!); }

  annota(passo: string) { this.passi.push(passo); }

  problema(p: Problema) {
    if (!this.problemi.some((x) => x.regola === p.regola)) this.problemi.push(p);
  }

  conUnico = (t: string) => t.replaceAll('{unico}', this.unico);

  /** Scritta nel video e riga nei passi per riprodurre. */
  async sabotaggio(testo: string) {
    this.annota(`⚡ ${testo}`);
    await this.pagina.evaluate((t) => (window as unknown as { __cartello?: (t: string) => void }).__cartello?.(t), testo).catch(() => {});
    await this.pagina.waitForTimeout(500);
  }

  ferma(massimoMs = 8000) { return aspettaFerma(this.pagina, 700, massimoMs); }

  /** Guarda la schermata di continuo: i messaggi che spariscono dopo pochi secondi non devono sfuggire. */
  async sorveglia() {
    const riuscita = this.o.compito?.riuscito_se;
    while (!this.chiusa) {
      if (riuscita && !this.successoVisto) {
        this.successoVisto = riuscita.testo
          ? !!(await trova(this.pagina, this.conUnico(riuscita.testo), 'testo', 0).catch(() => null))
          : new RegExp(riuscita.percorso!).test(new URL(this.pagina.url()).pathname);
      }
      if (this.comparse) this.raccogli(await testiVisibili(this.pagina).catch(() => undefined));
      await pausa(350);
    }
  }

  private raccogli(v?: Pick<Vista, 'righe' | 'avvisi' | 'avvisoDelBrowser'>) {
    if (!v || !this.comparse) return;
    v.righe.forEach((r) => this.comparse!.righe.add(r));
    v.avvisi.forEach((r) => this.comparse!.avvisi.add(r));
    this.comparse.delBrowser ||= v.avvisoDelBrowser;
  }

  /** La schermata di adesso; dopo "segna" comprende anche ciò che è comparso nel frattempo. */
  async vista(): Promise<Vista> {
    const v = await osserva(this.pagina);
    this.raccogli(v);
    const c = this.comparse;
    if (!c) return v;
    return { ...v, righe: [...new Set([...v.righe, ...c.righe])], avvisi: [...new Set([...v.avvisi, ...c.avvisi])], avvisoDelBrowser: v.avvisoDelBrowser || c.delBrowser };
  }

  /** Fotografa la situazione prima di un'azione e ricomincia a registrare ciò che compare. */
  async segna(): Promise<Vista> {
    const v = await osserva(this.pagina);
    this.comparse = { righe: new Set(), avvisi: new Set(), delBrowser: false };
    this.successoVisto = false;
    return v;
  }

  async apri(percorso = this.o.compito!.inizio) {
    const chi = this.o.utente === 'nessuno' ? 'Senza aver fatto l\'accesso' : `Entra come «${this.o.utente}»`;
    this.annota(`${chi}, apri ${percorso}`);
    await this.pagina.goto(percorso);
    await this.ferma();
  }

  private async cerca(passo: Passo, ms: number) {
    const { nome, genere } = leggiPasso(passo);
    const esatto = this.esatti.has(this.o.compito!.passi.indexOf(passo));
    return (await trova(this.pagina, this.conUnico(nome), genere, ms, esatto))?.elemento;
  }

  async scatta() {
    this.momento = await this.pagina.screenshot({ type: 'jpeg', quality: 65, scale: 'css', timeout: 5000 }).catch(() => this.momento);
  }

  /** Esegue il passo i del compito. "testo" sostituisce ciò che si scrive. Torna false se un passo facoltativo non serve. */
  async passo(i: number, testo?: string): Promise<boolean> {
    const passi = this.o.compito!.passi;
    const p = passi[i]!;
    const elemento = await this.cerca(p, p.facoltativo ? 2500 : 8000);
    const { descrizione, nome } = leggiPasso(p);
    if (!elemento) {
      if (p.facoltativo) return false;
      throw new NonValutabile(`non trovo «${nome}» al passo ${i + 1}`);
    }
    this.partite = [];
    if (p.tocca !== undefined) {
      await elemento.tap({ timeout: 5000 });
      this.annota(`Tocca «${this.conUnico(p.tocca)}»`);
    } else if (p.scrivi) {
      const scritto = testo ?? this.conUnico(p.scrivi.testo);
      await this.scrivi(elemento, p.scrivi.campo, scritto);
    } else if (p.scegli) {
      await scegli(elemento, p.scegli.campo, p.scegli.opzione);
      this.annota(`In «${p.scegli.campo}» scegli «${p.scegli.opzione}»`);
    } else this.annota(descrizione);
    await aspettaProssimo(this.pagina, passi.slice(i + 1), this.conUnico, 4000);
    await this.ferma();
    return true;
  }

  private async scrivi(elemento: Locator, campo: string, testo: string) {
    await elemento.tap({ timeout: 5000 });
    // "fill" serve per i testi lunghissimi; i campi numerici rifiutano le lettere con un errore
    const riuscito = await elemento.fill(testo, { timeout: 3000 }).then(() => true, () => false);
    if (!riuscito) await elemento.pressSequentially(testo.slice(0, 100)).catch(() => {});
    this.scritti.push(testo);
    const mostrato = testo.length > 80 ? `${testo.slice(0, 60)}… (${testo.length} caratteri)` : testo;
    this.annota(testo === '' ? `Lascia vuoto «${campo}»` : `In «${campo}» scrivi: ${JSON.stringify(mostrato)}`);
  }

  async passiDa(da: number, a: number) {
    for (let i = da; i < a; i++) await this.passo(i);
  }

  /**
   * Dopo una ricarica o un nuovo accesso: rifà i tocchi che portano alla schermata dove si scriveva
   * (se servono ancora), senza riscrivere niente.
   */
  async passiPerTornare() {
    const passi = this.o.compito!.passi;
    const scrittura = passi.findIndex((p) => p.scrivi || p.scegli);
    for (const [i, p] of passi.slice(0, Math.max(0, scrittura)).entries()) {
      if (p.tocca !== undefined && (await this.cerca(p, 1500))) await this.passo(i);
    }
  }

  /** Il pulsante (o altro elemento) del passo i, se c'è, e se è attivo. */
  async pulsante(i: number, ms = 4000) {
    const elemento = await this.cerca(this.o.compito!.passi[i]!, ms);
    if (!elemento) return undefined;
    const spento = await elemento.evaluate((el) => {
      const c = el.closest('button, input, [role="button"], a') as HTMLButtonElement | null;
      return !!c && (c.disabled || c.getAttribute('aria-disabled') === 'true');
    }, undefined, { timeout: 2000 }).catch(() => false);
    return { elemento, spento };
  }

  /** Un tocco "da dito": nello stesso punto, senza aspettare che l'elemento sia pronto. */
  async toccaPunto(elemento: Locator, dopo: number[] = []) {
    await elemento.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    await aspettaFerma(this.pagina, 300, 2000);
    const r = await elemento.boundingBox({ timeout: 3000 });
    if (!r) throw new NonValutabile('l\'elemento da toccare è sparito');
    const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
    await this.pagina.touchscreen.tap(x, y);
    for (const ms of dopo) {
      await this.pagina.waitForTimeout(ms);
      await this.pagina.touchscreen.tap(x, y);
    }
  }

  /** Il compito risulta riuscito (anche solo per un momento), subito o entro il tempo dato. */
  async riuscito(ms: number) {
    const fine = Date.now() + ms;
    while (!this.successoVisto && Date.now() < fine) await pausa(100);
    return this.successoVisto;
  }

  /** Il testo tipico scritto in questa prova, per vedere se è ancora da qualche parte. */
  async conservato(testo: string) {
    return this.pagina.evaluate((t) =>
      [...document.querySelectorAll<HTMLInputElement>('input, textarea')].some((c) => c.value.includes(t)) || (document.body?.innerText ?? '').includes(t), testo);
  }

  /** Apre un secondo telefono e conta quante volte il dato risulta salvato sul server. */
  async contaSalvati(): Promise<number | undefined> {
    const v = this.o.compito?.verifica;
    if (!v) return undefined;
    const altro = await nuovoContesto(this.o.browser, this.o.b, this.o.dispositivo, { utente: this.o.utente, bloccate: this.o.bloccate });
    try {
      const p = await altro.newPage();
      await p.goto(v.percorso);
      await aspettaFerma(p, 900);
      return await p.getByText(this.conUnico(v.testo)).filter({ visible: true }).count();
    } finally {
      await altro.close();
    }
  }

  async chiudi() {
    this.chiusa = true;
    this.guasto = undefined;
    await this.pagina.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await this.contesto.close();
  }
}

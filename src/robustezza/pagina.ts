// Cosa si vede sullo schermo durante una prova, e i segni che rendono leggibili i video.
import type { Page } from 'playwright';

export interface Vista {
  url: string;
  righe: string[];
  /** Testi degli avvisi dichiarati come tali (role="alert" e simili). */
  avvisi: string[];
  /** Il browser mostra il suo messaggio su un campo non valido. */
  avvisoDelBrowser: boolean;
  campiSegnati: number;
  /** Indicatori di attesa visibili. */
  attesa: number;
  animazioni: number;
}

export async function osserva(pagina: Page): Promise<Vista> {
  return pagina.evaluate(() => {
    const visibile = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    const testi = (q: string) => [...document.querySelectorAll<HTMLElement>(q)].filter(visibile).map((el) => el.innerText.trim()).filter(Boolean);
    const attivo = document.activeElement;
    return {
      url: location.pathname + location.search,
      righe: (document.body?.innerText ?? '').split('\n').map((r) => r.trim()).filter(Boolean),
      avvisi: testi('[role="alert"], [aria-live="assertive"]'),
      avvisoDelBrowser: !!attivo && attivo.matches('input:invalid, textarea:invalid, select:invalid'),
      campiSegnati: [...document.querySelectorAll('[aria-invalid="true"]')].filter(visibile).length,
      attesa: [...document.querySelectorAll('[aria-busy="true"], [role="progressbar"], progress, [class*="spin" i], [class*="skeleton" i], [class*="scheletro" i], [class*="loading" i], [class*="shimmer" i], [class*="pulse" i]')].filter(visibile).length,
      animazioni: document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity).length,
    };
  });
}

const PROBLEMA = /errore|riprov|non .{0,25}(riuscit|valid|corrett|accettat|consentit|permess)|scrivi un|(da|tra) \d+ (a|e) \d+|deve |non può|solo numeri|non riesc|impossibile|connession|senza (rete|campo|connessione|internet)|offline|in attesa|non disponibile|non raggiungibile|qualcosa .{0,20}storto|controlla|non valid|obbligator|manca|inserisci|seleziona|scegli|troppi|sbagliat|errat|non corrett|più tardi|non trovat|non esiste|scadut|di nuovo|non è (andat|stat|possibile)|compila|almeno|massimo/i;
const TECNICO = [
  /failed to fetch|load failed|networkerror|network request failed|internal server error|bad gateway|unexpected token|exception|stack trace|\bhttp[ _]?\d{3}\b/i,
  /\b(TypeError|SyntaxError|ReferenceError|undefined|NaN)\b|\[object |^null$/,
  /(^|\s)[a-z]+(_[a-z]+)+($|[\s.:])/,
  /\b(invalid|required|expected|too (small|big|long|short))\b/i,
];

/** Solo i testi: si legge molto spesso, quindi deve pesare poco. */
export function testiVisibili(pagina: Page) {
  return pagina.evaluate(() => ({
    righe: (document.body?.innerText ?? '').split('\n').map((r) => r.trim()).filter(Boolean),
    avvisi: [...document.querySelectorAll<HTMLElement>('[role="alert"], [aria-live="assertive"]')]
      .map((el) => el.innerText.trim()).filter(Boolean),
    avvisoDelBrowser: !!document.activeElement?.matches('input:invalid, textarea:invalid, select:invalid'),
  }));
}

/** Righe comparse rispetto a prima, escluso ciò che ha scritto l'utente. */
export function nuove(prima: Vista, dopo: Vista, scritti: string[]) {
  const vecchie = new Set(prima.righe);
  const miei = scritti.map((s) => s.trim()).filter((s) => s.length > 2);
  return dopo.righe.filter((r) => !vecchie.has(r) && !miei.some((s) => r.includes(s.slice(0, 40))));
}

/** Il messaggio che spiega un problema, se l'app ne ha mostrato uno. */
export function messaggio(prima: Vista, dopo: Vista, scritti: string[]): string | undefined {
  const comparse = nuove(prima, dopo, scritti);
  const spiegazione = comparse.find((r) => PROBLEMA.test(r)) ?? comparse.find((r) => TECNICO.some((t) => t.test(r)));
  if (spiegazione) return spiegazione.slice(0, 200);
  // Un avviso dichiarato dall'app vale qualunque parole usi
  const avviso = dopo.avvisi.find((a) => !prima.avvisi.includes(a));
  if (avviso) return avviso.slice(0, 200);
  if (dopo.avvisoDelBrowser) return 'avviso del browser sul campo';
  return dopo.campiSegnati > prima.campiSegnati ? 'campo segnato come sbagliato' : undefined;
}

const CARICAMENTO_FALLITO = /errore|riprov|non .{0,30}(riuscit|caric)|non riesc|impossibile|connession|offline|senza (rete|campo|connessione|internet)|non disponibil|non raggiungibil|qualcosa .{0,20}storto|più tardi/i;

/** Il messaggio con cui una schermata dice che non è riuscita a caricare. */
export function erroreDiCaricamento(normale: Vista, ora: Vista): string | undefined {
  const comparse = nuove(normale, ora, []);
  return (comparse.find((r) => CARICAMENTO_FALLITO.test(r)) ?? comparse.find(tecnico))?.slice(0, 200);
}

export function tecnico(testo: string) {
  return TECNICO.some((t) => t.test(testo));
}

/** Elementi con dentro il testo cercato che escono dal bordo destro, allargando la pagina o tagliando il testo. */
export function sbordamenti(pagina: Page, cercato: string) {
  return pagina.evaluate((marca) => {
    const larghezza = document.documentElement.clientWidth;
    const dentroScorrevole = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX) && p.getBoundingClientRect().right <= larghezza + 1) return true;
      }
      return false;
    };
    const fuori = [...document.body.querySelectorAll('*')].filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.left >= larghezza || !el.textContent?.includes(marca)) return false;
      // Testo che esce dal proprio riquadro, oppure riquadro più largo dello schermo
      const testo = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      const trabocca = testo && el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX === 'visible' && el.clientWidth > 0;
      return (r.right > larghezza + 2 || (trabocca && r.left + el.scrollWidth > larghezza + 2)) && !dentroScorrevole(el);
    });
    return {
      lato: document.documentElement.scrollWidth > larghezza + 2,
      // I più interni: i riquadri che li contengono sono solo trascinati fuori
      elementi: fuori.filter((el) => !fuori.some((x) => x !== el && el.contains(x))).slice(0, 3)
        .map((el) => `${el.tagName.toLowerCase()} «${(el.textContent ?? '').trim().slice(0, 30)}»`),
    };
  }, cercato);
}

/** Da installare prima di aprire la pagina: un pallino dove si tocca e una scritta che dice cosa si sta facendo. */
export function segniNelVideo() {
  const stile = 'position:fixed;z-index:2147483647;pointer-events:none;';
  addEventListener('pointerdown', (e) => {
    const p = document.createElement('collaudo-tocco');
    p.style.cssText = `${stile}left:${e.clientX - 22}px;top:${e.clientY - 22}px;width:44px;height:44px;border-radius:50%;background:#ff2d5555;border:3px solid #ff2d55;box-sizing:border-box`;
    document.documentElement.append(p);
    setTimeout(() => p.remove(), 500);
  }, true);
  (window as unknown as { __cartello: (t: string) => void }).__cartello = (testo) => {
    document.querySelector('collaudo-cartello')?.remove();
    const c = document.createElement('collaudo-cartello');
    c.setAttribute('data-testo', testo);
    c.style.cssText = `${stile}left:8px;right:8px;top:44%;display:block;text-align:center`;
    // La scritta sta in un'ombra, così non entra nel testo della pagina
    c.attachShadow({ mode: 'open' }).innerHTML = '<span style="display:inline-block;background:#111d;color:#fff;font:600 14px system-ui;padding:7px 12px;border-radius:10px"></span>';
    c.shadowRoot!.querySelector('span')!.textContent = testo;
    document.documentElement.append(c);
    setTimeout(() => c.remove(), 1800);
  };
}

// Controlli eseguiti dentro la pagina: tocco, caratteri, impaginazione, titolo.
import type { Page } from 'playwright';
import type { Gravita, Trovata } from '../tipi.ts';

export interface Stile {
  dimensioni: number[];
  famiglie: string[];
  raggi: number[];
}

export async function controllaSchermata(pagina: Page): Promise<{ trovate: Trovata[]; stile: Stile; comandi: number }> {
  const dati = await pagina.evaluate(() => {
    const SELETTORE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=switch], [role=checkbox], [role=radio], [role=tab]';
    const corto = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 50);
    const visibile = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return false;
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.display === 'none' || s.visibility === 'hidden' || e.hasAttribute('inert') || e.hasAttribute('hidden')) return false;
        if (s.opacity === '0' && !/^(INPUT|SELECT)$/.test(el.tagName)) return false;
      }
      return true;
    };
    const nome = (el: Element) => corto(
      el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('placeholder') ||
      (el as HTMLInputElement).labels?.[0]?.innerText || el.getAttribute('title') || `<${el.tagName.toLowerCase()}>`);

    const piccoli: { nome: string; l: number; a: number }[] = [];
    const comandi = [...document.querySelectorAll(SELETTORE)].filter(visibile);
    for (const el of comandi) {
      // Un collegamento dentro una frase non è un pulsante
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' &&
        (el.parentElement?.textContent?.trim().length ?? 0) > (el.textContent?.trim().length ?? 0) + 10) continue;
      // Per i campi dentro un'etichetta si può toccare tutta l'etichetta
      const area = el.closest('label') ?? el;
      const r = area.getBoundingClientRect();
      if (Math.min(r.width, r.height) < 43.5) piccoli.push({ nome: nome(el), l: Math.round(r.width), a: Math.round(r.height) });
    }

    const testiPiccoli = new Map<string, number>();
    const dimensioni = new Set<number>();
    const famiglie = new Set<string>();
    const nodi = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = nodi.nextNode(); n; n = nodi.nextNode()) {
      const el = n.parentElement;
      const testo = corto(n.textContent ?? '');
      if (!el || !testo || /^(SCRIPT|STYLE|OPTION|NOSCRIPT)$/.test(el.tagName) || !visibile(el)) continue;
      const s = getComputedStyle(el);
      const d = Math.round(parseFloat(s.fontSize) * 10) / 10;
      dimensioni.add(d);
      famiglie.add(s.fontFamily.split(',')[0]!.replace(/["']/g, '').trim());
      if (d < 13) testiPiccoli.set(testo, d);
    }

    const campiPiccoli = [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea')]
      .filter(visibile).filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
      .map((el) => `${nome(el)} (${getComputedStyle(el).fontSize})`);

    const raggi = new Set<number>();
    for (const el of document.querySelectorAll('body *')) {
      const s = getComputedStyle(el);
      const r = parseFloat(s.borderTopLeftRadius);
      // I raggi molto grandi sono cerchi e pillole: non contano come variante di stile
      if (r > 0 && r < 100 && (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.borderTopWidth !== '0px') && visibile(el)) raggi.add(Math.round(r));
    }

    const scorreDiLato = (el: Element) => {
      for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(e).overflowX)) return true;
      }
      return false;
    };
    const fuori: string[] = [];
    const tagliati: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (!visibile(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > innerWidth + 1 && r.left < innerWidth && !scorreDiLato(el) && el.innerText?.trim()) fuori.push(corto(el.innerText));
      const s = getComputedStyle(el);
      const troncato = (s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) ||
        (s.getPropertyValue('-webkit-line-clamp') !== 'none' && s.getPropertyValue('-webkit-line-clamp') !== '' && el.scrollHeight > el.clientHeight + 1);
      if (troncato) tagliati.push(corto(el.innerText));
    }

    return {
      piccoli, comandi: comandi.length, campiPiccoli, fuori, tagliati,
      testiPiccoli: [...testiPiccoli].map(([testo, d]) => ({ testo, d })),
      dimensioni: [...dimensioni], famiglie: [...famiglie], raggi: [...raggi],
      haTitolo: !!document.querySelector('h1, [role=heading][aria-level="1"]'),
    };
  });

  const trovate: Trovata[] = [];
  if (dati.piccoli.length) {
    const minimo = Math.min(...dati.piccoli.map((p) => Math.min(p.l, p.a)));
    const gravita: Gravita = minimo < 24 ? 'media' : 'bassa';
    trovate.push({
      regola: 'tocco-piccolo', area: 'usabilità', gravita,
      titolo: 'Pulsanti o campi più piccoli di 44×44 punti',
      proposta: 'Allargare l\'area toccabile ad almeno 44×44, anche lasciando l\'icona della stessa misura.',
      esempi: dati.piccoli.map((p) => `«${p.nome}» ${p.l}×${p.a}`),
    });
  }
  if (dati.testiPiccoli.length) {
    trovate.push({
      regola: 'testo-piccolo', area: 'caratteri', gravita: dati.testiPiccoli.some((t) => t.d < 11) ? 'media' : 'bassa',
      titolo: 'Testi sotto i 13 punti',
      proposta: 'Portare il testo da leggere ad almeno 13 punti.',
      esempi: dati.testiPiccoli.map((t) => `«${t.testo}» ${t.d}px`),
    });
  }
  if (dati.campiPiccoli.length) {
    trovate.push({
      regola: 'campo-zoom', area: 'caratteri', gravita: 'media',
      titolo: 'Campi con testo sotto i 16 punti: su iPhone la pagina si ingrandisce da sola',
      proposta: 'Usare almeno 16 punti nei campi da compilare.', esempi: dati.campiPiccoli,
    });
  }
  if (dati.fuori.length) {
    trovate.push({
      regola: 'fuori-schermo', area: 'design', gravita: 'media', titolo: 'Contenuto che esce dal lato destro dello schermo',
      proposta: 'Far andare a capo il testo o permettere lo scorrimento di quel blocco.', esempi: dati.fuori,
    });
  }
  if (dati.tagliati.length) {
    trovate.push({
      regola: 'testo-tagliato', area: 'design', gravita: 'bassa', titolo: 'Testi tagliati con i puntini',
      proposta: 'Controllare che l\'informazione tagliata si possa leggere altrove, oppure farla andare a capo.', esempi: dati.tagliati,
    });
  }
  if (!dati.haTitolo) {
    trovate.push({
      regola: 'senza-titolo', area: 'accessibilità', gravita: 'bassa', titolo: 'La schermata non ha un titolo principale',
      proposta: 'Aggiungere un titolo (h1), utile anche a chi usa lo screen reader.',
    });
  }
  return { trovate, comandi: dati.comandi, stile: { dimensioni: dati.dimensioni, famiglie: dati.famiglie, raggi: dati.raggi } };
}

// Strumento di misura inserito nella pagina prima che l'app parta. Deve essere leggero: tutto ciò che fa
// pesa sulle misure stesse. La funzione viene copiata nel browser, quindi non può usare nulla di esterno.

export interface AnimazioneVista {
  elemento: string;
  componenti: number[];
  tipo: 'css' | 'javascript';
  proprieta: string[];
  durataMs: number;
  infinita: boolean;
}

export interface Finestra {
  rispostaMs: number | null;
  prontaMs: number;
  bloccoMs: number;
  inRitardoPct: number;
  peggioreMs: number;
  spostamento: number;
  elementiSpostati: string[];
  animazioni: AnimazioneVista[];
}

export interface Sonda {
  /** Funzioni dei componenti incontrati, per risalire al file che le contiene. */
  funzioni: unknown[];
  inizia(): void;
  /** Si risolve quando la pagina è ferma da quieteMs (le animazioni senza fine non contano). */
  quieta(quieteMs: number, massimoMs: number): Promise<void>;
  /** Con tutto=true considera ogni fotogramma dall'inizio (es. durante uno scorrimento). */
  leggi(tutto?: boolean): Finestra;
  /** Smette di registrare i fotogrammi. */
  ferma(): void;
  apertura(): { primoContenutoMs: number; contenutoPrincipaleMs: number; bloccoMs: number; spostamento: number; elementiSpostati: string[] };
  /** Animazioni senza fine, anche quelle fatte da JavaScript riscrivendo lo stile (osservate per ms). */
  animazioniContinue(ms: number): Promise<AnimazioneVista[]>;
}

export function installaSonda() {
  // Cambi di stile più distanti di così (in media) non sono un'animazione: es. una casella che si allarga mentre si scrive
  const PASSO_MS = 40;
  const funzioni: unknown[] = [];
  const eventi: { inizio: number; durata: number }[] = [];
  const blocchi: { inizio: number; ms: number }[] = [];
  const spostamenti: { inizio: number; valore: number; elementi: string[] }[] = [];
  let primoContenuto = 0;
  let contenutoPrincipale = 0;
  let ultimaModifica = performance.now();
  // Solo le modifiche vere alla pagina (ultimaModifica conta anche le animazioni, per decidere quando è ferma)
  let ultimoCambiamento = 0;

  // Registrazione di un'azione
  let attiva = false;
  let avvio = 0;
  let tocco = 0;
  let fineAnimazioni = 0;
  let fotogrammi: number[] = [];
  let animazioni: AnimazioneVista[] = [];
  const viste = new WeakSet<Animation>();
  const stili = new Map<Element, { volte: number; proprieta: Set<string>; prima: number; ultima: number }>();

  const descrivi = (nodo: Node | null | undefined): string => {
    const el = nodo instanceof Element ? nodo : nodo?.parentElement;
    if (!el) return 'la pagina';
    const nome = el.getAttribute('aria-label') || (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const classi = el.getAttribute('class')?.trim().split(/\s+/).slice(0, 3).join(' ');
    return `<${el.tagName.toLowerCase()}>${nome ? ` «${nome}»` : classi ? ` (${classi})` : ''}`;
  };

  /** Le funzioni dei componenti React che contengono l'elemento, dalla più vicina. */
  const componentiDi = (el: Element) => {
    const chiave = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    let fibra = chiave ? (el as unknown as Record<string, any>)[chiave] : undefined;
    const lista: number[] = [];
    while (fibra && lista.length < 12) {
      let tipo = fibra.type;
      if (tipo && typeof tipo === 'object') tipo = tipo.render ?? tipo.type;
      if (typeof tipo === 'function') {
        let i = funzioni.indexOf(tipo);
        if (i < 0) i = funzioni.push(tipo) - 1;
        lista.push(i);
      }
      fibra = fibra.return;
    }
    return lista;
  };

  const leggiAnimazione = (a: Animation): AnimazioneVista | null => {
    const effetto = a.effect as KeyframeEffect | null;
    const el = effetto?.target;
    if (!effetto || !el) return null;
    const tempi = effetto.getComputedTiming();
    const quadri = effetto.getKeyframes();
    const nomi = new Set(quadri.flatMap((q) => Object.keys(q)).filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)));
    // Contano solo le proprietà che cambiano davvero: alcune animazioni del browser ripetono lo stesso valore
    const proprieta = [...nomi].filter((k) => {
      const valori = quadri.filter((q) => q[k] !== undefined).map((q) => String(q[k]));
      return valori.length < 2 || new Set(valori).size > 1;
    });
    if (!proprieta.length) return null;
    const pseudo = effetto.pseudoElement ?? '';
    const passaggio = pseudo.startsWith('::view-transition');
    return {
      elemento: passaggio ? `transizione tra schermate ${pseudo}` : descrivi(el) + pseudo,
      componenti: passaggio ? [] : componentiDi(el), tipo: 'css',
      proprieta, durataMs: Math.round(Number(tempi.duration) || 0), infinita: tempi.iterations === Infinity,
    };
  };

  const osserva = (type: string, per: (v: any) => void, altro: object = {}) => {
    try {
      new PerformanceObserver((l) => l.getEntries().forEach(per)).observe({ type, buffered: true, ...altro } as PerformanceObserverInit);
    } catch { /* misura non disponibile in questo browser */ }
  };
  osserva('event', (v) => {
    if (v.interactionId || /^(pointer|touch|key|click|input|change)/.test(v.name)) eventi.push({ inizio: v.startTime, durata: v.duration });
  }, { durationThreshold: 16 });
  osserva('long-animation-frame', (v) => blocchi.push({ inizio: v.startTime, ms: v.blockingDuration }));
  osserva('layout-shift', (v) => spostamenti.push({
    inizio: v.startTime, valore: v.value, elementi: (v.sources ?? []).slice(0, 3).map((s: { node?: Node }) => descrivi(s.node)),
  }));
  osserva('paint', (v) => { if (v.name === 'first-contentful-paint') primoContenuto = v.startTime; });
  osserva('largest-contentful-paint', (v) => { contenutoPrincipale = v.startTime; });

  for (const nome of ['pointerdown', 'keydown', 'change']) {
    addEventListener(nome, (e) => { if (attiva && !tocco) tocco = e.timeStamp; }, { capture: true, passive: true });
  }

  // Elementi il cui stile cambia senza sosta da più di un secondo: non impediscono alla pagina di dirsi ferma
  const serie = new WeakMap<Node, { volte: number; ultima: number }>();
  const senzaSosta = (m: MutationRecord, adesso: number) => {
    if (m.attributeName !== 'style') return false;
    const s = serie.get(m.target) ?? { volte: 0, ultima: 0 };
    // Più modifiche nello stesso istante contano una volta sola
    if (adesso - s.ultima > 4) s.volte = adesso - s.ultima < PASSO_MS ? s.volte + 1 : 1;
    s.ultima = adesso;
    serie.set(m.target, s);
    return s.volte > 60;
  };

  /** Un'animazione che prima o poi finisce. Le transizioni riavviate di continuo da JavaScript non contano. */
  const destinataAFinire = (a: Animation) => {
    if (a.effect?.getComputedTiming().iterations === Infinity) return false;
    const el = (a.effect as KeyframeEffect | null)?.target;
    const s = el ? serie.get(el) : undefined;
    return !(s && s.volte > 60 && performance.now() - s.ultima < 200);
  };

  new MutationObserver((modifiche) => {
    const adesso = performance.now();
    // La mappa va aggiornata per ogni modifica, non solo fino alla prima che conta
    if (modifiche.map((m) => senzaSosta(m, adesso)).some((continua) => !continua)) ultimaModifica = ultimoCambiamento = adesso;
    if (!attiva) return;
    for (const m of modifiche) {
      if (m.attributeName !== 'style' || !(m.target instanceof Element)) continue;
      const attuale = m.target.getAttribute('style') ?? '';
      const leggi = (testo: string) => new Map(testo.split(';').map((r) => r.split(':').map((p) => p.trim()) as [string, string]).filter((r) => r[0]));
      const [vecchio, nuovo] = [leggi(m.oldValue ?? ''), leggi(attuale)];
      const voce = stili.get(m.target) ?? { volte: 0, proprieta: new Set<string>(), prima: adesso, ultima: 0 };
      for (const k of new Set([...vecchio.keys(), ...nuovo.keys()])) if (vecchio.get(k) !== nuovo.get(k)) voce.proprieta.add(k);
      if (!voce.volte || adesso - voce.ultima > 4) voce.volte++;
      voce.ultima = adesso;
      stili.set(m.target, voce);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true });

  const fotogramma = (adesso: number) => {
    if (!attiva) return;
    fotogrammi.push(adesso);
    for (const a of document.getAnimations()) {
      if (a.playState !== 'running') continue;
      const finisce = destinataAFinire(a);
      if (finisce) fineAnimazioni = adesso;
      if (viste.has(a) || (!finisce && a.effect?.getComputedTiming().iterations !== Infinity)) continue;
      viste.add(a);
      const dati = leggiAnimazione(a);
      if (dati) animazioni.push(dati);
    }
    requestAnimationFrame(fotogramma);
  };

  const sonda: Sonda = {
    funzioni,
    inizia() {
      avvio = performance.now();
      tocco = 0;
      fineAnimazioni = 0;
      fotogrammi = [];
      animazioni = [];
      stili.clear();
      // Le animazioni già in corso prima dell'azione non sono conseguenza del tocco
      for (const a of document.getAnimations()) if (a.playState === 'running') viste.add(a);
      ultimaModifica = avvio;
      if (!attiva) { attiva = true; requestAnimationFrame(fotogramma); }
    },
    quieta(quieteMs, massimoMs) {
      const partenza = performance.now();
      return new Promise((fatto) => {
        const controlla = () => {
          const adesso = performance.now();
          const inCorso = document.getAnimations().some((a) => a.playState === 'running' && destinataAFinire(a));
          if (inCorso) ultimaModifica = adesso;
          if (adesso - Math.max(ultimaModifica, partenza) >= quieteMs || adesso - partenza >= massimoMs) fatto();
          else setTimeout(controlla, 100);
        };
        setTimeout(controlla, 100);
      });
    },
    leggi(tutto) {
      const da = tutto ? avvio : tocco || avvio;
      // L'ultimo cambiamento visibile: modifiche alla pagina o animazioni (non l'attesa di quiete)
      const mostrati = fotogrammi.filter((t) => t >= da);
      const fine = tutto ? (mostrati.at(-1) ?? da) : Math.max(da, fineAnimazioni, ultimoCambiamento);
      const intervalli = mostrati.slice(1).map((t, i) => ({ t, ms: t - mostrati[i]! })).filter((v) => v.t <= fine + 50);
      const durate = eventi.filter((v) => v.inizio >= da - 5).map((v) => v.durata);
      const mossi = spostamenti.filter((v) => v.inizio >= da);
      const daCodice = [...stili].filter(([, v]) => v.volte >= 8 && v.ultima - v.prima < v.volte * PASSO_MS).map(([el, v]) => ({
        elemento: descrivi(el), componenti: componentiDi(el), tipo: 'javascript' as const,
        proprieta: [...v.proprieta], durataMs: Math.round(v.ultima - v.prima), infinita: false,
      }));
      return {
        rispostaMs: durate.length ? Math.max(...durate) : null,
        prontaMs: Math.round(fine - da),
        bloccoMs: Math.round(blocchi.filter((v) => v.inizio >= da - 5 && v.inizio <= fine + 50).reduce((s, v) => s + v.ms, 0)),
        // In ritardo: più di un fotogramma e mezzo dal precedente (60 al secondo)
        inRitardoPct: intervalli.length ? Math.round((100 * intervalli.filter((v) => v.ms > 25).length) / intervalli.length) : 0,
        peggioreMs: Math.round(Math.max(0, ...intervalli.map((v) => v.ms))),
        spostamento: mossi.reduce((s, v) => s + v.valore, 0),
        elementiSpostati: [...new Set(mossi.flatMap((v) => v.elementi))].slice(0, 4),
        animazioni: [...animazioni, ...daCodice],
      };
    },
    ferma() { attiva = false; },
    apertura() {
      return {
        primoContenutoMs: Math.round(primoContenuto),
        contenutoPrincipaleMs: Math.round(contenutoPrincipale || primoContenuto),
        bloccoMs: Math.round(blocchi.reduce((s, v) => s + v.ms, 0)),
        spostamento: spostamenti.reduce((s, v) => s + v.valore, 0),
        elementiSpostati: [...new Set(spostamenti.flatMap((v) => v.elementi))].slice(0, 4),
      };
    },
    animazioniContinue(ms) {
      return new Promise((fatto) => {
        const css = document.getAnimations()
          .filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity)
          .map(leggiAnimazione).filter((a) => a !== null);
        const cambi = new Map<Element, { volte: number; ultima: number; proprieta: Set<string> }>();
        const osservatore = new MutationObserver((modifiche) => {
          for (const m of modifiche) {
            const el = m.target as Element;
            const voce = cambi.get(el) ?? { volte: 0, ultima: 0, proprieta: new Set<string>() };
            const leggi = (testo: string) => new Map(testo.split(';').map((r) => r.split(':').map((p) => p.trim()) as [string, string]).filter((r) => r[0]));
            const [vecchio, nuovo] = [leggi(m.oldValue ?? ''), leggi(el.getAttribute('style') ?? '')];
            for (const k of new Set([...vecchio.keys(), ...nuovo.keys()])) if (vecchio.get(k) !== nuovo.get(k)) voce.proprieta.add(k);
            const adesso = performance.now();
            if (adesso - voce.ultima > 4) voce.volte++;
            voce.ultima = adesso;
            cambi.set(el, voce);
          }
        });
        osservatore.observe(document, { subtree: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true });
        setTimeout(() => {
          osservatore.disconnect();
          const daCodice = [...cambi].filter(([, v]) => v.volte >= ms / PASSO_MS).map(([el, v]) => ({
            elemento: descrivi(el), componenti: componentiDi(el), tipo: 'javascript' as const,
            proprieta: [...v.proprieta], durataMs: 0, infinita: true,
          }));
          fatto([...css, ...daCodice]);
        }, ms);
      });
    },
  };

  (window as unknown as { __sonda: Sonda }).__sonda = sonda;
}

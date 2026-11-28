// Chi consuma il tempo: dal campionamento del processore ai file dell'app.
import type { CDPSession } from 'playwright';
import type { Mappe, Origine } from './mappe.ts';
import type { Animazione, Colpevole } from './tipi.ts';
import type { AnimazioneVista } from './sonda.ts';

interface Nodo {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number };
  children?: number[];
}
export interface Profilo {
  nodes: Nodo[];
  samples?: number[];
  timeDeltas?: number[];
}

const MINIMO_MS = 5;

/**
 * Attribuisce ogni campione alla funzione dell'app più vicina nella pila delle chiamate; se non ce n'è
 * nessuna, alla libreria in cui si trovava. Il lavoro senza codice (impaginazione, disegno) va al browser.
 */
export async function analizzaProfilo(profilo: Profilo, mappe: Mappe): Promise<Colpevole[]> {
  const nodi = new Map(profilo.nodes.map((n) => [n.id, n]));
  const padri = new Map<number, number>();
  for (const n of profilo.nodes) for (const f of n.children ?? []) padri.set(f, n.id);

  const tempi = new Map<number, number>();
  for (const [i, id] of (profilo.samples ?? []).entries()) tempi.set(id, (tempi.get(id) ?? 0) + (profilo.timeDeltas?.[i] ?? 0) / 1000);

  const totali = new Map<string, { ms: number; tipo: Colpevole['tipo']; funzioni: Map<string, number> }>();
  const somma = (chiave: string, tipo: Colpevole['tipo'], ms: number, funzione?: string) => {
    const voce = totali.get(chiave) ?? { ms: 0, tipo, funzioni: new Map<string, number>() };
    voce.ms += ms;
    if (funzione) voce.funzioni.set(funzione, (voce.funzioni.get(funzione) ?? 0) + ms);
    totali.set(chiave, voce);
  };

  for (const [id, ms] of tempi) {
    const foglia = nodi.get(id)!;
    const nome = foglia.callFrame.functionName;
    if (nome === '(idle)' || nome === '(root)') continue;
    if (nome === '(program)') { somma('impaginazione e disegno del browser', 'browser', ms); continue; }
    if (nome === '(garbage collector)') { somma('pulizia della memoria', 'browser', ms); continue; }
    let libreria: Origine | undefined;
    let trovata = false;
    for (let n: Nodo | undefined = foglia; n; n = nodi.get(padri.get(n.id) ?? -1)) {
      const { url, lineNumber, columnNumber } = n.callFrame;
      // Senza indirizzo: funzioni del browser o dello strumento di prova
      if (!url) continue;
      const o = await mappe.origine(url, lineNumber, columnNumber);
      if (!o) continue;
      if (o.libreria) { libreria ??= o; continue; }
      somma(o.file, 'app', ms, o.nome ?? (n.callFrame.functionName || `riga ${o.riga}`));
      trovata = true;
      break;
    }
    if (!trovata && libreria) somma(`libreria ${libreria.libreria}`, 'libreria', ms);
  }

  return [...totali]
    .filter(([, v]) => v.ms >= MINIMO_MS)
    .sort((a, b) => b[1].ms - a[1].ms)
    .slice(0, 5)
    .map(([chiave, v]) => {
      const funzione = [...v.funzioni].sort((a, b) => b[1] - a[1])[0]?.[0];
      return { nome: funzione ? `${chiave} · ${funzione}` : chiave, ms: Math.round(v.ms), tipo: v.tipo };
    });
}

/** Per ogni animazione, il primo componente (dal più vicino) scritto nell'app e non preso da una libreria. */
export async function nominaAnimazioni(cdp: CDPSession, mappe: Mappe, animazioni: AnimazioneVista[]): Promise<Animazione[]> {
  if (!animazioni.length) return [];
  // Il debugger rallenta la pagina: si accende solo qui, dopo le misure
  const indirizzi = new Map<string, string>();
  const nuovo = (s: { scriptId: string; url: string }) => void indirizzi.set(s.scriptId, s.url);
  cdp.on('Debugger.scriptParsed', nuovo);
  await cdp.send('Debugger.enable');
  const note = new Map<number, string | null>();
  const componente = async (i: number) => {
    if (!note.has(i)) {
      let nome: string | null = null;
      try {
        const { result } = await cdp.send('Runtime.evaluate', { expression: `window.__sonda.funzioni[${i}]` });
        if (result.objectId) {
          const { internalProperties } = await cdp.send('Runtime.getProperties', { objectId: result.objectId });
          const dove = internalProperties?.find((p) => p.name === '[[FunctionLocation]]')?.value?.value as
            { scriptId: string; lineNumber: number; columnNumber: number } | undefined;
          const url = dove && indirizzi.get(dove.scriptId);
          const o = url ? await mappe.origine(url, dove.lineNumber, dove.columnNumber) : null;
          if (o && !o.libreria) nome = `${o.file}${o.nome ? ` · ${o.nome}` : ''}`;
        }
      } catch { /* la pagina è cambiata: l'animazione resta senza nome del componente */ }
      note.set(i, nome);
    }
    return note.get(i)!;
  };

  const risultato: Animazione[] = [];
  for (const { componenti, ...a } of animazioni) {
    let nome: string | null = null;
    for (const i of componenti) if ((nome = await componente(i))) break;
    risultato.push({ ...a, ...(nome ? { componente: nome } : {}) });
  }
  cdp.off('Debugger.scriptParsed', nuovo);
  await cdp.send('Debugger.disable');
  return risultato;
}

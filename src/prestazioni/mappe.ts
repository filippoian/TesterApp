// Risale dal codice compresso che gira nel browser ai file scritti dal programmatore (source map).
import { eachMapping, originalPositionFor, sourceContentFor, TraceMap } from '@jridgewell/trace-mapping';
import { indirizzoLocale } from '../sicurezza.ts';

export interface Origine {
  file: string;
  /** Valorizzato se il codice viene da una libreria installata. */
  libreria?: string;
}

interface Codice {
  testo: string;
  mappa: TraceMap | null;
}

export function pulisci(percorso: string): Origine {
  const moduli = percorso.lastIndexOf('node_modules/');
  if (moduli >= 0) {
    const [primo, secondo] = percorso.slice(moduli + 'node_modules/'.length).split('/');
    return { file: percorso, libreria: primo!.startsWith('@') ? `${primo}/${secondo}` : primo! };
  }
  // Moduli virtuali creati dagli strumenti di costruzione
  if (percorso.includes('\0') || percorso.startsWith('virtual:')) return { file: percorso, libreria: 'strumenti di costruzione' };
  return { file: percorso.replace(/^(\.\.?\/|\/)+/, '').replace(/^src\//, '') };
}

export function creaMappe() {
  const letti = new Map<string, Promise<Codice | null>>();

  const leggi = async (url: string) => {
    if (!indirizzoLocale(url)) return null;
    // Senza seguire rimandi, che potrebbero portare fuori da questo computer
    const risposta = await fetch(url, { redirect: 'error' }).catch(() => null);
    return risposta?.ok ? risposta.text() : null;
  };

  function carica(url: string) {
    let voce = letti.get(url);
    if (!voce) {
      voce = (async () => {
        const testo = await leggi(url);
        if (testo === null) return null;
        const riferimento = /\/\/[#@] sourceMappingURL=(\S+)\s*$/.exec(testo.slice(-500))?.[1];
        const json = riferimento && !riferimento.startsWith('data:') ? await leggi(new URL(riferimento, url).href) : null;
        try {
          return { testo, mappa: json ? new TraceMap(json) : null };
        } catch {
          return { testo, mappa: null };
        }
      })();
      letti.set(url, voce);
    }
    return voce;
  }

  /** Riga e colonna partono da zero, come le dà il browser. */
  async function origine(url: string, riga: number, colonna: number): Promise<(Origine & { riga: number; nome?: string }) | null> {
    const codice = await carica(url);
    if (!codice) return null;
    if (!codice.mappa) return { file: new URL(url).pathname.slice(1) || 'index.html', riga: riga + 1 };
    const p = originalPositionFor(codice.mappa, { line: riga + 1, column: Math.max(0, colonna) });
    if (!p.source) return null;
    // Il nome dichiarato sulla riga (es. "function FoglioBasso") è più utile di quello compresso
    const righe = sourceContentFor(codice.mappa, p.source)?.split('\n') ?? [];
    const nome = [0, 1, 2].map((i) => /(?:function\*?|const|class)\s+([A-Za-z_$][\w$]*)/.exec(righe[p.line - 1 - i] ?? '')?.[1]).find(Boolean);
    return { ...pulisci(p.source), riga: p.line, nome: nome ?? p.name ?? undefined };
  }

  /** Per ogni tratto del file compresso, da quale file originale proviene; falso se manca la source map. */
  async function tratti(url: string, per: (inizio: number, fine: number, origine: Origine) => void) {
    const codice = await carica(url);
    if (!codice?.mappa) return false;
    const inizioRighe = [0];
    for (let i = codice.testo.indexOf('\n'); i >= 0; i = codice.testo.indexOf('\n', i + 1)) inizioRighe.push(i + 1);
    let prima: { inizio: number; riga: number; fonte: string | null } | null = null;
    const chiudi = (fine: number) => {
      if (prima?.fonte) per(prima.inizio, fine, pulisci(prima.fonte));
    };
    eachMapping(codice.mappa, (m) => {
      const inizio = inizioRighe[m.generatedLine - 1]! + m.generatedColumn;
      chiudi(prima && prima.riga !== m.generatedLine ? inizioRighe[prima.riga]! : inizio);
      prima = { inizio, riga: m.generatedLine, fonte: m.source };
    });
    chiudi(codice.testo.length);
    return true;
  }

  return { carica, origine, tratti };
}

export type Mappe = ReturnType<typeof creaMappe>;

// Raccoglie le segnalazioni di un giro, unendo quelle uguali trovate su più dispositivi.
import { createHash } from 'node:crypto';
import type { Segnalazione, Trovata } from '../tipi.ts';
import type { Stile } from './schermata.ts';

const ORDINE = { alta: 0, media: 1, bassa: 2 };

export function creaRaccolta() {
  const tutte = new Map<string, Segnalazione>();
  const stile = { dimensioni: new Set<number>(), famiglie: new Set<string>(), raggi: new Set<number>() };

  const unisci = <T>(lista: T[], valore: T) => {
    if (!lista.includes(valore)) lista.push(valore);
  };

  // Una segnalazione per regola: dove e con quali elementi si ripete sta negli esempi
  function aggiungi(t: Trovata, schermata: string, dispositivo: string, foto?: string) {
    const { regola, esempi = [], riproduzione, ...resto } = t;
    const id = createHash('sha1').update(regola).digest('hex').slice(0, 10);
    const s = tutte.get(id) ?? { ...resto, id, schermate: [], dispositivi: [], esempi: [], foto };
    unisci(s.schermate, schermata);
    unisci(s.dispositivi, dispositivo);
    for (const testo of esempi) {
      let esempio = s.esempi.find((x) => x.testo === testo);
      if (!esempio) s.esempi.push((esempio = { testo, schermate: [], foto }));
      unisci(esempio.schermate, schermata);
      esempio.riproduzione ??= riproduzione;
    }
    if (ORDINE[t.gravita] < ORDINE[s.gravita]) s.gravita = t.gravita;
    s.foto ??= foto;
    tutte.set(id, s);
  }

  return {
    aggiungi,
    aggiungiStile(s: Stile) {
      s.dimensioni.forEach((v) => stile.dimensioni.add(v));
      s.famiglie.forEach((v) => stile.famiglie.add(v));
      s.raggi.forEach((v) => stile.raggi.add(v));
    },
    /** Aggiunge i giudizi sulla coerenza di tutta l'app e restituisce l'elenco ordinato per gravità. */
    concludi(): Segnalazione[] {
      const numeri = (v: Set<number>) => [...v].sort((a, b) => a - b).join(', ');
      const coerenza = (regola: string, area: 'design' | 'caratteri', titolo: string, esempio: string, proposta: string) =>
        aggiungi({ regola, area, gravita: 'bassa', titolo, esempi: [esempio], proposta }, 'tutta l\'app', 'tutti');
      if (stile.dimensioni.size > 8) {
        coerenza('troppe-dimensioni', 'caratteri', `${stile.dimensioni.size} dimensioni di testo diverse`,
          `${numeri(stile.dimensioni)} px`, 'Ridurre a una scala di 5–7 dimensioni usate ovunque.');
      }
      if (stile.famiglie.size > 2) {
        coerenza('troppi-caratteri', 'caratteri', `${stile.famiglie.size} tipi di carattere diversi`,
          [...stile.famiglie].join(', '), 'Usare al massimo due famiglie di caratteri.');
      }
      if (stile.raggi.size > 6) {
        coerenza('troppi-raggi', 'design', `${stile.raggi.size} arrotondamenti diversi per riquadri e pulsanti`,
          `${numeri(stile.raggi)} px`, 'Scegliere 3–4 arrotondamenti e riusarli.');
      }
      for (const s of tutte.values()) s.esempi.sort((a, b) => b.schermate.length - a.schermate.length);
      return [...tutte.values()].sort((a, b) => ORDINE[a.gravita] - ORDINE[b.gravita] || b.schermate.length - a.schermate.length || a.area.localeCompare(b.area));
    },
  };
}

export type Raccolta = ReturnType<typeof creaRaccolta>;

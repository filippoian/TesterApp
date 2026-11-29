// Ogni prova finita si scrive subito su file: se il giro si interrompe si riprende da dove era arrivato.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EsitoProva } from './tipi.ts';

type Riga = { fatto: string; voce?: EsitoProva };

export function apriDiario(cartella: string) {
  const file = join(cartella, 'prove.jsonl');
  const righe: Riga[] = !existsSync(file) ? [] : readFileSync(file, 'utf8').split('\n').flatMap((r) => {
    // L'ultima riga può essere rimasta a metà
    try { return r ? [JSON.parse(r) as Riga] : []; } catch { return []; }
  });
  const fatte = new Set(righe.map((r) => r.fatto));
  return {
    voci: righe.flatMap((r) => (r.voce ? [r.voce] : [])),
    fatto: (chiave: string) => fatte.has(chiave),
    segna(chiave: string, voce?: EsitoProva) {
      fatte.add(chiave);
      appendFileSync(file, `${JSON.stringify({ fatto: chiave, voce })}\n`);
    },
  };
}

// Legge la configurazione di un'app da collaudare (bersagli/<nome>/) e la controlla.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { assicuraLocale } from './sicurezza.ts';
import type { AmbienteAvviato, Bersaglio, Compito, Passo } from './tipi.ts';

export const RADICE = join(import.meta.dirname, '..');
const AZIONI = ['tocca', 'scrivi', 'scegli', 'attendi'] as const;

export interface ContestoAmbiente {
  /** Cartella del bersaglio, con la configurazione. */
  cartella: string;
  /** Cartella di lavoro privata (copie del codice, registri, file caricati), mai nella repo. */
  lavoro: string;
  log: (messaggio: string) => void;
}

export function elencoBersagli() {
  return readdirSync(join(RADICE, 'bersagli'), { withFileTypes: true })
    .filter((v) => v.isDirectory() && existsSync(join(RADICE, 'bersagli', v.name, 'bersaglio.yaml')))
    .map((v) => v.name);
}

export function caricaBersaglio(nome: string): Bersaglio {
  if (!elencoBersagli().includes(nome)) {
    throw new Error(`Bersaglio "${nome}" non trovato. Disponibili: ${elencoBersagli().join(', ')}`);
  }
  const cartella = join(RADICE, 'bersagli', nome);
  const base = parse(readFileSync(join(cartella, 'bersaglio.yaml'), 'utf8')) as Omit<Bersaglio, 'nome' | 'compiti'>;
  const { compiti } = parse(readFileSync(join(cartella, 'compiti.yaml'), 'utf8')) as { compiti: Compito[] };
  const b: Bersaglio = { ...base, nome, compiti };
  assicuraLocale(b.url);
  for (const c of b.compiti) {
    controllaUtente(b, c.utente, `compito "${c.id}"`);
    c.passi = c.passi.map((p) => compilaPasso(b, c, p));
    if (!c.riuscito_se?.testo && !c.riuscito_se?.percorso) throw new Error(`Compito "${c.id}": manca "riuscito_se".`);
    if (c.verifica && !(c.verifica.percorso && c.verifica.testo?.includes('{unico}'))) {
      throw new Error(`Compito "${c.id}": "verifica" vuole un percorso e un testo che contenga {unico}.`);
    }
  }
  for (const s of b.schermate) controllaUtente(b, s.utente, `schermata "${s.nome}"`);
  return b;
}

function controllaUtente(b: Bersaglio, utente: string, dove: string) {
  if (utente !== 'nessuno' && !b.utenti[utente]) throw new Error(`Nel ${dove} l'utente "${utente}" non esiste.`);
}

/** Controlla il passo e sostituisce i segnaposto come {dipendente.email}. */
function compilaPasso(b: Bersaglio, c: Compito, passo: Passo): Passo {
  const azioni = AZIONI.filter((a) => passo[a] !== undefined);
  if (azioni.length !== 1) throw new Error(`Compito "${c.id}": ogni passo deve avere una sola azione tra ${AZIONI.join(', ')}.`);
  if (!passo.scrivi) return passo;
  const testo = String(passo.scrivi.testo).replace(/\{(\w+)\.(email|password)\}/g, (tutto, utente: string, campo: 'email' | 'password') =>
    b.utenti[utente]?.[campo] ?? tutto);
  return { ...passo, scrivi: { ...passo.scrivi, testo } };
}

export async function avviaAmbiente(nome: string, log: (m: string) => void): Promise<AmbienteAvviato> {
  const cartella = join(RADICE, 'bersagli', nome);
  const modulo = (await import(pathToFileURL(join(cartella, 'ambiente.ts')).href)) as {
    default: (c: ContestoAmbiente) => Promise<AmbienteAvviato>;
  };
  return modulo.default({ cartella, lavoro: join(RADICE, '.bersagli', nome), log });
}

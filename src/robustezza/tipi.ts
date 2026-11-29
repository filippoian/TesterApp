// Forme dei dati delle prove dell'"utente cattivo".
import type { Area, Gravita } from '../tipi.ts';

export const CATEGORIE = {
  doppi: 'Doppi tocchi',
  dati: 'Dati assurdi e campi vuoti',
  rete: 'Rete che cade, server guasto, accesso scaduto',
  indietro: 'Indietro nel momento sbagliato',
  ricarica: 'Ricarica durante l\'uso',
  schermate: 'Schermate quando i dati non arrivano',
  accessi: 'Utente malintenzionato',
} as const;

export type Categoria = keyof typeof CATEGORIE;

export interface Problema {
  /** Nome breve e fisso: problemi con la stessa regola diventano un'unica segnalazione. */
  regola: string;
  area: Area;
  gravita: Gravita;
  titolo: string;
  /** Cosa si è visto in questa prova. */
  dettaglio: string;
  proposta: string;
}

export interface EsitoProva {
  categoria: Categoria;
  /** Compito o schermata provata. */
  dove: string;
  titolo: string;
  dispositivo: string;
  esito: 'superata' | 'problema' | 'non valutata';
  /** Perché non si è potuto giudicare, o cosa ha fatto bene l'app. */
  nota?: string;
  problemi: (Problema & { conferme: string })[];
  passi: string[];
  video?: string;
  foto?: string;
}

export interface Robustezza {
  prove: EsitoProva[];
  errori: string[];
  /** Il tempo a disposizione è finito prima delle prove: si può riprendere. */
  daFinire?: boolean;
}

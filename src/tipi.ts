// Forme dei dati condivise: configurazione di un'app da collaudare e risultati.
import type { Prestazioni } from './prestazioni/tipi.ts';
import type { Robustezza } from './robustezza/tipi.ts';

export interface Utente {
  email: string;
  password: string;
}

export interface Passo {
  tocca?: string;
  scrivi?: { campo: string; testo: string };
  scegli?: { campo: string; opzione: string };
  attendi?: string;
  /** Il passo si esegue solo se l'elemento compare (es. un avviso presente su un solo sistema). */
  facoltativo?: boolean;
}

export interface Compito {
  id: string;
  nome: string;
  /** Nome di un utente del bersaglio, oppure "nessuno" per partire senza accesso. */
  utente: string;
  inizio: string;
  passi: Passo[];
  riuscito_se: { testo?: string; percorso?: string };
  /** Dove controllare, dopo le prove dell'utente cattivo, quante volte il dato è stato salvato. */
  verifica?: { percorso: string; testo: string };
}

export interface Schermata {
  nome: string;
  percorso: string;
  utente: string;
  /** Perché qui l'ambiente di prova non è completo (es. mappe spente): i tempi non si giudicano. */
  limite?: string;
}

export interface Bersaglio {
  nome: string;
  titolo: string;
  url: string;
  dispositivi: NomeDispositivo[];
  /** Simula l'app aperta dall'icona sulla Home (a schermo intero). */
  comeAppInstallata?: boolean;
  /** Dimensioni dello schermo utile, per dispositivo (se diverse da quelle del profilo). */
  finestre?: Partial<Record<NomeDispositivo, { width: number; height: number }>>;
  utenti: Record<string, Utente>;
  /**
   * Richiesta POST (JSON con email e password) che apre la sessione. "controllo" è la richiesta con cui
   * l'app chiede chi è collegato: nelle prove sulle schermate la si lascia funzionare.
   */
  accesso?: { percorso: string; controllo?: string };
  schermate: Schermata[];
  /** Quante schermate scoperte seguendo i collegamenti si visitano in più. */
  maxScoperte?: number;
  /** Errori dovuti all'ambiente di prova, da non segnalare (parti di testo o di indirizzo). */
  ignora?: string[];
  compiti: Compito[];
}

export type NomeDispositivo = 'iphone' | 'android';

/** Ciò che l'ambiente di un bersaglio restituisce quando l'app è pronta. */
export interface AmbienteAvviato {
  versione: string;
  ferma: () => Promise<void>;
}

export type Area =
  | 'funzionalità' | 'robustezza' | 'usabilità' | 'design' | 'caratteri' | 'accessibilità' | 'velocità';

export type Gravita = 'alta' | 'media' | 'bassa';

export interface Segnalazione {
  /** Stabile tra un giro e l'altro: serve al confronto prima/dopo. */
  id: string;
  area: Area;
  gravita: Gravita;
  titolo: string;
  proposta?: string;
  schermate: string[];
  dispositivi: string[];
  esempi: Esempio[];
  foto?: string;
}

export interface Esempio {
  testo: string;
  schermate: string[];
  /** La prima schermata in cui si è visto. */
  foto?: string;
  /** Per i problemi trovati dall'utente cattivo. */
  riproduzione?: Riproduzione;
}

export interface Riproduzione {
  passi: string[];
  video?: string;
  foto?: string;
  /** "visto 2 volte su 2". */
  conferme: string;
}

/** Segnalazione appena trovata da un controllo, prima di unire i doppioni. */
export type Trovata = Omit<Segnalazione, 'id' | 'dispositivi' | 'schermate' | 'foto' | 'esempi'> & {
  /** Nome breve e fisso della regola violata. */
  regola: string;
  esempi?: string[];
  riproduzione?: Riproduzione;
};

export interface PassoEseguito {
  descrizione: string;
  saltato: boolean;
  /** Attesa dell'app dopo il passo precedente, prima di poter agire. */
  attesaMs: number;
  scorrimenti: number;
  schermata: string;
  foto?: string;
}

export interface EsitoCompito {
  id: string;
  nome: string;
  dispositivo: NomeDispositivo;
  riuscito: boolean;
  errore?: string;
  tocchi: number;
  caratteri: number;
  scorrimenti: number;
  schermate: string[];
  attesaMs: number;
  /** Stima del tempo di una persona, non del robot. */
  stimaSecondi: number;
  passi: PassoEseguito[];
  video?: string;
}

export interface SchermataVisitata {
  nome: string;
  percorso: string;
  utente: string;
  dispositivo: NomeDispositivo;
  scoperta: boolean;
  prontaMs: number;
  comandi: number;
  foto?: string;
  /** Reindirizzamento, limite dell'ambiente di prova o errore. */
  nota?: string;
}

export interface Risultato {
  bersaglio: string;
  titolo: string;
  versione: string;
  quando: string;
  durataSecondi: number;
  compiti: EsitoCompito[];
  schermate: SchermataVisitata[];
  segnalazioni: Segnalazione[];
  richiesteBloccate: string[];
  prestazioni?: Prestazioni;
  robustezza?: Robustezza;
}

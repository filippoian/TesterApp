// Forme dei dati delle misure di prestazioni.

export interface Animazione {
  /** Elemento che si muove, com'è visibile sullo schermo. */
  elemento: string;
  /** File del componente che lo contiene, se riconoscibile. */
  componente?: string;
  tipo: 'css' | 'javascript';
  proprieta: string[];
  durataMs: number;
  infinita: boolean;
}

export interface Colpevole {
  /** "componenti/Foglio.tsx · Foglio", "libreria react-dom", "impaginazione e disegno". */
  nome: string;
  ms: number;
  tipo: 'app' | 'libreria' | 'browser';
}

export interface Tocco {
  compito: string;
  passo: string;
  schermata: string;
  /** Dal tocco al primo fotogramma che lo mostra; null se sotto la soglia misurabile (16 ms). */
  rispostaMs: number | null;
  /** Dal tocco all'ultimo cambiamento sullo schermo. */
  prontaMs: number;
  /** Tempo in cui il telefono non avrebbe potuto rispondere a un altro tocco. */
  bloccoMs: number;
  /** Percentuale di fotogrammi arrivati in ritardo durante i cambiamenti. */
  inRitardoPct: number;
  peggioreMs: number;
  /** Il salto più grande tra le prove, con quante volte è capitato oltre la soglia. */
  spostamento: number;
  elementiSpostati: string[];
  salti: string;
  colpevoli: Colpevole[];
  animazioni: Animazione[];
}

export interface Apertura {
  schermata: string;
  utente: string;
  primoContenutoMs: number;
  contenutoPrincipaleMs: number;
  kb: number;
  richieste: number;
}

export interface MisuraSchermata {
  nome: string;
  percorso: string;
  utente: string;
  limite?: string;
  contenutoPrincipaleMs: number;
  bloccoMs: number;
  spostamento: number;
  elementiSpostati: string[];
  salti: string;
  nodi: number;
  richiesteApi: number;
  doppie: string[];
  lente: string[];
  grosse: string[];
  immaginiEccessive: string[];
  /** Quota di tempo in cui il telefono lavora con la schermata ferma. */
  lavoroDaFermoPct: number;
  colpevoliDaFermo: Colpevole[];
  richiesteDaFermo: string[];
  animazioniDaFermo: Animazione[];
  scorrimento?: { inRitardoPct: number; peggioreMs: number; sfocature: string[] };
}

export interface Peso {
  schermata: string;
  kbRete: number;
  perTipo: { tipo: string; kb: number }[];
  kbCodice: number;
  codiceNonUsatoPct: number;
  /** Librerie e file del codice, non compressi, dal più grande. */
  parti: { nome: string; kb: number; nonUsatoPct: number }[];
  conMappe: boolean;
}

export interface Memoria {
  utente: string;
  giri: number;
  schermate: number;
  mbInizio: number;
  mbFine: number;
  nodiInizio: number;
  nodiFine: number;
  ascoltatoriInizio: number;
  ascoltatoriFine: number;
}

export interface Prestazioni {
  rallentamento: number;
  ripetizioni: number;
  rete: string;
  /** Avviso se il computer era già occupato: i numeri risultano più alti. */
  avviso?: string;
  aperture: Apertura[];
  tocchi: Tocco[];
  /** Animazioni di movimento che restano anche chiedendo al telefono di ridurle. */
  movimentoNonRidotto: (Animazione & { schermata: string })[];
  schermate: MisuraSchermata[];
  peso?: Peso;
  memoria: Memoria[];
  tracce: { compito: string; file: string }[];
  errori: string[];
}

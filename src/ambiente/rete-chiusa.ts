// Si carica con `node --import` nei server dell'app collaudata: chiude ogni connessione verso l'esterno.
// Un bersaglio può fornire risposte finte (COLLAUDATORE_FINTE: modulo con una funzione predefinita
// che riceve la richiesta e restituisce una risposta, oppure null).
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { hostLocale } from '../sicurezza.ts';

type Finta = (richiesta: Request) => Promise<Response | null>;

const modulo = process.env.COLLAUDATORE_FINTE;
const finta: Finta | null = modulo ? ((await import(pathToFileURL(modulo).href)) as { default: Finta }).default : null;

const originale = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const indirizzo = new URL(input instanceof Request ? input.url : String(input));
  if (hostLocale(indirizzo.hostname)) return originale(input, init);
  const risposta = await finta?.(new Request(input, init));
  if (risposta) return risposta;
  console.error(`[collaudatore] richiesta esterna bloccata: ${indirizzo.hostname}`);
  throw new TypeError('rete esterna bloccata dal Collaudatore');
};

// Seconda barriera per tutto ciò che non passa da fetch (moduli http/https, librerie).
const connetti = net.Socket.prototype.connect as (...argomenti: unknown[]) => net.Socket;
net.Socket.prototype.connect = function (this: net.Socket, ...argomenti: unknown[]) {
  const primo = Array.isArray(argomenti[0]) ? (argomenti[0] as unknown[])[0] : argomenti[0];
  const opzioni = typeof primo === 'object' && primo ? (primo as { host?: string; path?: string }) : null;
  const host = opzioni ? opzioni.host : typeof argomenti[1] === 'string' ? argomenti[1] : undefined;
  const fileLocale = opzioni?.path ?? (typeof primo === 'string' ? primo : undefined);
  if (!fileLocale && host && !hostLocale(host)) {
    console.error(`[collaudatore] connessione esterna bloccata: ${host}`);
    process.nextTick(() => this.destroy(new Error('rete esterna bloccata dal Collaudatore')));
    return this;
  }
  return connetti.apply(this, argomenti);
} as typeof net.Socket.prototype.connect;

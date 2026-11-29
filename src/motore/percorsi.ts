// Esegue un compito come lo farebbe una persona e misura tocchi, schermate, scorrimenti e attese.
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser, Locator, Page } from 'playwright';
import { ascoltaErrori } from '../controlli/errori.ts';
import type { Raccolta } from '../controlli/raccolta.ts';
import type { Bersaglio, Compito, EsitoCompito, NomeDispositivo } from '../tipi.ts';
import { aspettaFerma } from './attesa.ts';
import { nuovoContesto } from './browser.ts';
import { esamina, fotografa, modello, nomeSchermata } from './esamina.ts';
import { aspettaProssimo, aspettaSuccesso, leggiPasso, scegli } from './passi.ts';
import { trova } from './trova.ts';

// Tempi medi di una persona al telefono, usati solo per la stima (secondi)
const PERSONA = { tocco: 1.1, carattere: 0.3, scorrimento: 1, nuovaSchermata: 1.2 };

export interface OpzioniGiro {
  cartella: string;
  bloccate: Set<string>;
  raccolta: Raccolta;
  /** Per le misure di prestazioni: niente foto, controlli o video, che peserebbero sui tempi. */
  misure?: Misuratore;
}

export interface Misuratore {
  apri(utente: string): Promise<Page>;
  /** Aspetta che la prima schermata sia ferma. */
  arrivo(): Promise<void>;
  /** Esegue un'azione misurandola; "seguito" aspetta ciò che permette di continuare. */
  azione(passo: string, schermata: string, agisci: () => Promise<void>, seguito: () => Promise<unknown>): Promise<void>;
}

/** Quante "ditate" di scorrimento servono perché l'elemento compaia. */
async function scorrimentiNecessari(pagina: Page, elemento: Locator) {
  const riquadro = await elemento.boundingBox();
  const altezza = pagina.viewportSize()!.height;
  if (!riquadro) return 0;
  const fuori = riquadro.y + riquadro.height > altezza ? riquadro.y + riquadro.height - altezza : riquadro.y < 0 ? -riquadro.y : 0;
  return fuori > 4 ? Math.ceil(fuori / (altezza * 0.7)) : 0;
}

export async function eseguiCompito(
  browser: Browser, b: Bersaglio, compito: Compito, dispositivo: NomeDispositivo, o: OpzioniGiro, visibile = false,
): Promise<EsitoCompito> {
  const prefisso = `${compito.id}-${dispositivo}`;
  const unico = `${dispositivo}-${Date.now().toString(36)}`;
  const conUnico = (t: string) => t.replaceAll('{unico}', unico);
  const cartellaVideo = join(o.cartella, 'video', `tmp-${prefisso}`);
  const esito: EsitoCompito = {
    id: compito.id, nome: compito.nome, dispositivo, riuscito: false,
    tocchi: 0, caratteri: 0, scorrimenti: 0, schermate: [], attesaMs: 0, stimaSecondi: 0, passi: [],
  };
  const misure = o.misure;
  const contesto = misure ? null : await nuovoContesto(browser, b, dispositivo, {
    utente: compito.utente, bloccate: o.bloccate, video: visibile ? undefined : cartellaVideo,
  });
  const pagina = misure ? await misure.apri(compito.utente) : await contesto!.newPage();
  const scatta = (nomeFile: string) => (misure ? Promise.resolve(undefined) : fotografa(pagina, o.cartella, nomeFile));
  const nome = (percorso: string) => nomeSchermata(b, percorso, compito.utente);
  let schermata = nome(compito.inizio);
  if (!misure) ascoltaErrori(pagina, b.ignora ?? [], (t) => {
    // Prima dell'accesso la richiesta "chi sono?" risponde 401: è normale
    if (compito.utente === 'nessuno' && t.regola.startsWith('http-401')) return;
    o.raccolta.aggiungi(t, schermata, dispositivo);
  });

  const nuovaSchermata = async () => {
    const attuale = modello(new URL(pagina.url()).pathname);
    if (esito.schermate.at(-1) === attuale) return undefined;
    schermata = nome(attuale);
    esito.schermate.push(attuale);
    const foto = await scatta(`${prefisso}-${esito.schermate.length}-${attuale}`);
    if (foto) await esamina(pagina, o.raccolta, schermata, dispositivo, foto);
    return foto;
  };

  try {
    await pagina.goto(compito.inizio);
    await (misure ? misure.arrivo() : aspettaFerma(pagina));
    let attesa = 0;
    let fotoSchermata = await nuovaSchermata();
    let successo: Promise<boolean> | null = null;
    let attesaRisultato = 0;

    for (const [i, passo] of compito.passi.entries()) {
      const { descrizione, nome: cercato, genere } = leggiPasso(passo);
      const trovato = await trova(pagina, conUnico(cercato), genere, passo.facoltativo ? 2500 : 10_000);
      if (!trovato) {
        if (!passo.facoltativo) throw new Error(`Passo ${i + 1} (${descrizione}): non trovo «${cercato}» sullo schermo.`);
        esito.passi.push({ descrizione, saltato: true, attesaMs: 0, scorrimenti: 0, schermata });
        continue;
      }
      const { elemento } = trovato;
      const scorrimenti = passo.attendi ? 0 : await scorrimentiNecessari(pagina, elemento);
      esito.passi.push({ descrizione, saltato: false, attesaMs: attesa, scorrimenti, schermata, foto: fotoSchermata });
      fotoSchermata = undefined;
      esito.scorrimenti += scorrimenti;
      esito.attesaMs += attesa;

      // Il messaggio di riuscita può durare poco: lo si aspetta già mentre si compie l'ultimo passo
      const ultimo = i === compito.passi.length - 1;
      let daAzione = 0;
      if (ultimo && !misure) {
        successo = aspettaSuccesso(pagina, compito, conUnico).then((visto) => {
          attesaRisultato = Date.now() - daAzione;
          return visto;
        });
      }

      const agisci = async () => {
        daAzione = Date.now();
        if (passo.tocca !== undefined) {
          await elemento.tap();
          esito.tocchi++;
        } else if (passo.scrivi) {
          const testo = conUnico(passo.scrivi.testo);
          await elemento.tap();
          await elemento.fill('');
          // Durante le misure si scrive al ritmo di una persona veloce
          await elemento.pressSequentially(testo, { delay: misure ? 60 : 8 });
          esito.tocchi++;
          esito.caratteri += testo.length;
        } else if (passo.scegli) {
          await scegli(elemento, cercato, passo.scegli.opzione);
          esito.tocchi += 2; // aprire il menu e scegliere
        }
      };
      const prossimo = () => aspettaProssimo(pagina, compito.passi.slice(i + 1), conUnico);
      if (misure) {
        await misure.azione(descrizione, schermata, agisci,
          ultimo ? () => (successo = aspettaSuccesso(pagina, compito, conUnico)) : prossimo);
      } else {
        await agisci();
      }
      if (ultimo) break;
      if (!misure) {
        attesa = await prossimo();
        await aspettaFerma(pagina);
      }
      fotoSchermata = await nuovaSchermata();
    }

    if (!(await (successo ?? aspettaSuccesso(pagina, compito, conUnico)))) {
      throw new Error(`Alla fine non compare ${compito.riuscito_se.testo ? `«${conUnico(compito.riuscito_se.testo)}»` : `il percorso ${compito.riuscito_se.percorso}`}.`);
    }
    esito.riuscito = true;
    esito.attesaMs += attesaRisultato;
    if (!misure) await aspettaFerma(pagina);
    let foto = await nuovaSchermata();
    if (!foto && !misure) {
      // Stessa schermata ma con il risultato sopra: è uno stato nuovo, si ricontrolla
      foto = await fotografa(pagina, o.cartella, `${prefisso}-fine`);
      await esamina(pagina, o.raccolta, schermata, dispositivo, foto);
    }
    esito.passi.push({ descrizione: 'risultato', saltato: false, attesaMs: attesaRisultato, scorrimenti: 0, schermata, foto });
  } catch (e) {
    esito.errore = (e as Error).message.split('\n')[0];
    const foto = await scatta(`${prefisso}-errore`).catch(() => undefined);
    esito.passi.push({ descrizione: 'errore', saltato: false, attesaMs: 0, scorrimenti: 0, schermata, foto });
  }

  const video = contesto ? pagina.video() : null;
  await contesto?.close();
  // Il video si conserva solo se qualcosa è andato storto
  if (video && !esito.riuscito) {
    esito.video = `video/${prefisso}.webm`;
    await rename(await video.path(), join(o.cartella, esito.video));
  }
  await rm(cartellaVideo, { recursive: true, force: true });

  esito.stimaSecondi = Math.round(
    esito.tocchi * PERSONA.tocco + esito.caratteri * PERSONA.carattere + esito.scorrimenti * PERSONA.scorrimento +
    esito.schermate.length * PERSONA.nuovaSchermata + esito.attesaMs / 1000);
  return esito;
}

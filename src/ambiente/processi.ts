// Comandi e processi usati per avviare l'app da collaudare.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { dirname } from 'node:path';

interface Opzioni {
  cartella?: string;
  /** Variabili d'ambiente: si passano solo queste (più il minimo per far girare i programmi). */
  variabili?: Record<string, string>;
}

/** Niente eredità dall'ambiente di chi lancia: chiavi e segreti non arrivano all'app collaudata. */
function ambientePulito(variabili: Record<string, string> = {}) {
  const base: Record<string, string> = {};
  for (const nome of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'DOCKER_HOST', 'DOCKER_CONTEXT']) {
    const valore = process.env[nome];
    if (valore) base[nome] = valore;
  }
  return { ...base, TZ: 'Europe/Rome', ...variabili };
}

/** Esegue un comando fino alla fine e restituisce ciò che ha scritto. */
export function esegui(comando: string, argomenti: string[], opzioni: Opzioni = {}): Promise<string> {
  return new Promise((riuscito, fallito) => {
    const p = spawn(comando, argomenti, { cwd: opzioni.cartella, env: ambientePulito(opzioni.variabili) });
    let uscita = '';
    p.stdout.on('data', (d) => (uscita += d));
    p.stderr.on('data', (d) => (uscita += d));
    p.on('error', fallito);
    p.on('close', (codice) => {
      if (codice === 0) riuscito(uscita);
      else fallito(new Error(`"${comando} ${argomenti.join(' ')}" è fallito (${codice}):\n${uscita.slice(-3000)}`));
    });
  });
}

/** Avvia un processo che resta acceso, con il suo registro su file. */
export function avviaProcesso(comando: string, argomenti: string[], registro: string, opzioni: Opzioni = {}) {
  mkdirSync(dirname(registro), { recursive: true });
  const file = createWriteStream(registro);
  const p = spawn(comando, argomenti, { cwd: opzioni.cartella, env: ambientePulito(opzioni.variabili) });
  p.stdout.pipe(file, { end: false });
  p.stderr.pipe(file, { end: false });
  const chiuso = new Promise<void>((fatto) => p.on('close', () => { file.end(); fatto(); }));
  return {
    attivo: () => p.exitCode === null && p.signalCode === null,
    ultimeRighe: () => {
      try {
        return readFileSync(registro, 'utf8').slice(-3000);
      } catch {
        return '';
      }
    },
    async ferma() {
      if (p.exitCode !== null || p.signalCode !== null) return;
      p.kill('SIGTERM');
      const forza = setTimeout(() => p.kill('SIGKILL'), 5000);
      await chiuso;
      clearTimeout(forza);
    },
  };
}

export const pausa = (ms: number) => new Promise<void>((fatto) => setTimeout(fatto, ms));

export async function aspettaUrl(url: string, secondi = 40) {
  const fine = Date.now() + secondi * 1000;
  while (Date.now() < fine) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // non ancora pronto
    }
    await pausa(300);
  }
  throw new Error(`${url} non risponde dopo ${secondi} secondi`);
}

/** Fallisce se qualcuno usa già la porta: non si deve mai provare per sbaglio il server di un altro. */
export async function assicuraPortaLibera(porta: number) {
  for (const host of ['127.0.0.1', '::1']) {
    const occupata = await new Promise<boolean>((risposta) => {
      const s = net.connect({ port: porta, host });
      s.once('connect', () => { s.destroy(); risposta(true); });
      s.once('error', () => risposta(false));
    });
    if (occupata) throw new Error(`La porta ${porta} è già occupata: chiudi chi la usa prima di avviare il collaudo.`);
  }
}

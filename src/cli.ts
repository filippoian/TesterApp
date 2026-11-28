// Uso: node src/cli.ts <comando> <bersaglio> [opzioni]
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { avviaAmbiente, caricaBersaglio, elencoBersagli, RADICE } from './bersaglio.ts';
import { controllaPercorsi } from './controlli/passi.ts';
import { controllaPrestazioni } from './controlli/prestazioni.ts';
import { creaRaccolta } from './controlli/raccolta.ts';
import { apriBrowser, DISPOSITIVI } from './motore/browser.ts';
import { eseguiCompito } from './motore/percorsi.ts';
import { visitaSchermate } from './motore/visita.ts';
import { misuraPrestazioni } from './prestazioni/misura.ts';
import { pagina } from './report/html.ts';
import type { EsitoCompito, NomeDispositivo, Risultato, SchermataVisitata } from './tipi.ts';

const COMANDI = ['percorsi', 'prestazioni', 'tutto'];
const AIUTO = `Uso: node src/cli.ts <comando> <bersaglio> [opzioni]

  percorsi      compiti e visita delle schermate, iPhone e Android
  prestazioni   velocità, scatti, peso e memoria (Chromium rallentato)
  tutto         entrambi, in un unico report

  --compito <id>        esegue solo quel compito (ripetibile)
  --dispositivo <nome>  percorsi: iphone oppure android (ripetibile)
  --senza-schermate     percorsi: salta la visita di tutte le schermate
  --visibile            percorsi: mostra il browser mentre lavora
  --ripetizioni <n>     prestazioni: prove per ogni misura (predefinito 3)

Bersagli disponibili: ${elencoBersagli().join(', ') || 'nessuno'}`;

const { values: opzioni, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    compito: { type: 'string', multiple: true },
    dispositivo: { type: 'string', multiple: true },
    'senza-schermate': { type: 'boolean' },
    visibile: { type: 'boolean' },
    ripetizioni: { type: 'string', default: '3' },
    help: { type: 'boolean', short: 'h' },
  },
});
const [comando, nome] = positionals;
if (opzioni.help || !comando || !COMANDI.includes(comando) || !nome) {
  console.log(AIUTO);
  process.exit(opzioni.help ? 0 : 1);
}

const b = caricaBersaglio(nome);
const dispositivi = (opzioni.dispositivo ?? b.dispositivi) as NomeDispositivo[];
for (const d of dispositivi) if (!DISPOSITIVI[d]) throw new Error(`Dispositivo sconosciuto: ${d}`);
const compiti = opzioni.compito ? b.compiti.filter((c) => opzioni.compito!.includes(c.id)) : b.compiti;
if (!compiti.length) throw new Error('Nessun compito con quel nome.');
const ripetizioni = Number(opzioni.ripetizioni);
if (!Number.isInteger(ripetizioni) || ripetizioni < 1 || ripetizioni > 10) throw new Error('--ripetizioni deve essere un numero da 1 a 10.');

const inizio = Date.now();
const carico = loadavg()[0]!;
const log = (m: string) => console.log(`· ${m}`);
log(`Preparo ${b.titolo}…`);
const ambiente = await avviaAmbiente(nome, log);
let fermato = false;
const ferma = async () => {
  if (fermato) return;
  fermato = true;
  await ambiente.ferma();
};
for (const segnale of ['SIGINT', 'SIGTERM'] as const) process.once(segnale, () => void ferma().then(() => process.exit(130)));

try {
  const quando = new Date();
  const timbro = quando.toLocaleString('sv-SE').replace(' ', '_').replaceAll(':', '-');
  const cartella = join(RADICE, 'risultati', nome, `${timbro}_${ambiente.versione}`);
  await mkdir(join(cartella, 'foto'), { recursive: true });
  await mkdir(join(cartella, 'video'), { recursive: true });
  if (comando !== 'percorsi') await mkdir(join(cartella, 'tracce'), { recursive: true });

  const raccolta = creaRaccolta();
  const bloccate = new Set<string>();
  const giro = { cartella, bloccate, raccolta };
  const esiti: EsitoCompito[] = [];
  const schermate: SchermataVisitata[] = [];

  for (const [i, d] of comando === 'prestazioni' ? [] : dispositivi.entries()) {
    const browser = await apriBrowser(d, !!opzioni.visibile);
    try {
      log(DISPOSITIVI[d].etichetta);
      for (const c of compiti) {
        const e = await eseguiCompito(browser, b, c, d, giro, !!opzioni.visibile);
        esiti.push(e);
        console.log(`  ${e.riuscito ? '✓' : '✗'} ${e.nome}: ${e.tocchi} tocchi, ${e.schermate.length} schermate, circa ${e.stimaSecondi} s${e.errore ? `\n    ${e.errore}` : ''}`);
      }
      if (!opzioni['senza-schermate']) {
        // Il tema scuro cambia solo i colori: basta controllarlo su un dispositivo
        const viste = await visitaSchermate(browser, b, d, giro, i === 0);
        schermate.push(...viste);
        console.log(`  ${viste.length} schermate visitate`);
      }
    } finally {
      await browser.close();
    }
  }

  for (const { compito, trovata } of controllaPercorsi(esiti)) {
    raccolta.aggiungi(trovata, `compito: ${compito.nome}`, compito.dispositivo);
  }
  await rm(join(cartella, 'video', '.DS_Store'), { force: true });
  const prestazioni = comando === 'percorsi' ? undefined
    : await misuraPrestazioni(b, compiti, { cartella, bloccate, ripetizioni, carico, log });
  if (prestazioni) {
    for (const { schermata, trovata } of controllaPrestazioni(prestazioni)) raccolta.aggiungi(trovata, schermata, 'android');
  }

  const risultato: Risultato = {
    bersaglio: nome, titolo: b.titolo, versione: ambiente.versione, quando: quando.toISOString(),
    durataSecondi: Math.round((Date.now() - inizio) / 1000),
    compiti: esiti, schermate, segnalazioni: raccolta.concludi(), richiesteBloccate: [...bloccate].sort(), prestazioni,
  };
  await writeFile(join(cartella, 'dati.json'), JSON.stringify(risultato, null, 2));
  await writeFile(join(cartella, 'report.html'), pagina(risultato));
  console.log(`\n${risultato.segnalazioni.length} segnalazioni.\nRisultati: ${join(cartella, 'report.html')}`);
  if (esiti.some((e) => !e.riuscito) || prestazioni?.errori.length) process.exitCode = 2;
} finally {
  await ferma();
}

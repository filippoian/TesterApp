// L'ambiente di un bersaglio: avvia l'app in locale e dice come spegnerla.
import http from 'node:http';
import { join } from 'node:path';
import { assicuraPortaLibera } from '../../src/ambiente/processi.ts';
import { avviaServer } from '../../src/ambiente/server.ts';
import type { ContestoAmbiente } from '../../src/bersaglio.ts';
import type { AmbienteAvviato } from '../../src/tipi.ts';

export default async function avvia({ cartella }: ContestoAmbiente): Promise<AmbienteAvviato> {
  for (const porta of [4310, 4311]) await assicuraPortaLibera(porta);
  const api = await avviaApi(4311);
  const server = await avviaServer({ porta: 4310, cartella: join(cartella, 'app'), api: { prefisso: '/api/', porta: 4311 } });
  return { versione: 'esempio', ferma: async () => { await server.ferma(); await api.ferma(); } };
}

const NOTE = [
  { id: '3b1f6a52-0c1d-4e8a-9a57-1f2d6c4b8e10', testo: 'Chiamare il fornitore di farina entro venerdì' },
  { id: '8c2e9d47-5b3a-4f61-8d29-7a0e1c5f3b64', testo: 'Aumento in busta paga da decidere a fine mese' },
];

/**
 * La lista tenuta in memoria. Difetti voluti: accetta qualsiasi cosa, non riconosce gli invii ripetuti,
 * dà le note private a chiunque e lascia provare password all'infinito.
 */
async function avviaApi(porta: number) {
  const lista: string[] = [];
  const server = http.createServer(async (richiesta, risposta) => {
    const rispondi = (stato: number, dati: unknown, intestazioni: Record<string, string> = {}) => {
      risposta.writeHead(stato, { 'content-type': 'application/json', ...intestazioni });
      risposta.end(JSON.stringify(dati));
    };
    let corpo = '';
    for await (const pezzo of richiesta) corpo += pezzo;
    if (richiesta.url === '/api/accesso') {
      const { email, password } = JSON.parse(corpo) as { email: string; password: string };
      if (password !== 'prova') return rispondi(401, { errore: 'password errata' });
      return rispondi(200, { ok: true }, { 'set-cookie': `chi=${encodeURIComponent(email)}; Path=/; HttpOnly` });
    }
    if (richiesta.url === '/api/note') return rispondi(200, NOTE);
    if (richiesta.method === 'POST') lista.push(String((JSON.parse(corpo) as { cosa: unknown }).cosa));
    rispondi(200, lista.slice(-30));
  });
  await new Promise<void>((pronto) => server.listen(porta, '127.0.0.1', pronto));
  return { ferma: () => new Promise<void>((fatto) => { server.closeAllConnections(); server.close(() => fatto()); }) };
}

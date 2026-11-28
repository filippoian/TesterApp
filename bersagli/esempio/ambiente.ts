// L'ambiente di un bersaglio: avvia l'app in locale e dice come spegnerla.
import { join } from 'node:path';
import { assicuraPortaLibera } from '../../src/ambiente/processi.ts';
import { avviaServer } from '../../src/ambiente/server.ts';
import type { ContestoAmbiente } from '../../src/bersaglio.ts';
import type { AmbienteAvviato } from '../../src/tipi.ts';

export default async function avvia({ cartella }: ContestoAmbiente): Promise<AmbienteAvviato> {
  await assicuraPortaLibera(4310);
  const server = await avviaServer({ porta: 4310, cartella: join(cartella, 'app') });
  return { versione: 'esempio', ferma: server.ferma };
}

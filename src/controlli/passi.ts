// Dalle misure dei compiti: passaggi che forse si possono togliere. Sono proposte da valutare.
import type { EsitoCompito, Trovata } from '../tipi.ts';

export function controllaPercorsi(esiti: EsitoCompito[]): { compito: EsitoCompito; trovata: Trovata }[] {
  const lista: { compito: EsitoCompito; trovata: Trovata }[] = [];
  const aggiungi = (compito: EsitoCompito, trovata: Trovata) => lista.push({ compito, trovata });
  for (const e of esiti) {
    if (!e.riuscito) {
      aggiungi(e, {
        regola: `compito-fallito-${e.id}`, area: 'funzionalità', gravita: 'alta',
        titolo: `Compito non riuscito: ${e.nome}`, esempi: [e.errore ?? 'motivo sconosciuto'],
      });
    }
    for (const p of e.passi) {
      if (p.scorrimenti > 0) {
        aggiungi(e, {
          regola: `scorrere-${e.id}-${p.descrizione}`, area: 'usabilità', gravita: 'bassa',
          titolo: `Bisogna scorrere per arrivare al passo «${p.descrizione}»`,
          proposta: 'Valutare se spostare l\'elemento più in alto o tenere il pulsante principale sempre visibile.',
        });
      }
      if (p.attesaMs > 1500) {
        aggiungi(e, {
          regola: `attesa-${e.id}-${p.descrizione}`, area: 'velocità', gravita: p.attesaMs > 3000 ? 'media' : 'bassa',
          titolo: p.descrizione === 'risultato' ? `Il risultato di «${e.nome}» si fa aspettare` : `Attesa lunga prima del passo «${p.descrizione}»`, esempi: [`${(p.attesaMs / 1000).toFixed(1)} s su ${e.dispositivo}`],
          proposta: 'Mostrare subito la schermata e caricare il resto dopo.',
        });
      }
    }
    // Un passo facoltativo eseguito è un tocco in più rispetto al percorso più breve
    for (const p of e.passi.filter((p) => p.descrizione.endsWith('(solo se serve)') && !p.saltato)) {
      aggiungi(e, {
        regola: `passo-in-piu-${e.id}-${p.descrizione}`, area: 'usabilità', gravita: 'media',
        titolo: `Passo in più in «${e.nome}»: ${p.descrizione.replace(' (solo se serve)', '')}`,
        esempi: [`Succede su ${e.dispositivo}`],
        proposta: 'Valutare se la schermata può aprirsi già pronta per ciò che la persona vuole fare.',
      });
    }
  }
  return lista;
}

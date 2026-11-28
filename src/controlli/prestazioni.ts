// Dalle misure alle segnalazioni: soglie, colpevole e versione più leggera.
import type { Animazione, Colpevole, Prestazioni, Tocco } from '../prestazioni/tipi.ts';
import { secondi } from '../report/comuni.ts';
import type { Area, Gravita, Trovata } from '../tipi.ts';

/** Soglie "buono" e "scarso" dei tempi sentiti da chi usa l'app (indicazioni Web Vitals). */
export const SOGLIE = {
  risposta: [200, 500], contenuto: [2500, 4000], spostamento: [0.1, 0.25], blocco: [200, 600], ritardo: [20, 35], fotogramma: [100, 200],
} as const;

/** Oltre questa quota di lavoro con la schermata ferma si segnala, e si cerca chi sta lavorando. */
export const LAVORO_DA_FERMO = 5;

export const colpa = (colpevoli: Colpevole[], quanti = 2) =>
  colpevoli.filter((c) => c.ms >= 15).slice(0, quanti).map((c) => `${c.nome} (${c.ms} ms)`).join(', ');

export const descriviAnimazione = (a: Animazione) =>
  `${a.elemento}${a.componente ? ` in ${a.componente}` : ''} anima ${a.proprieta.join(', ') || 'lo stile'}${
    a.infinita ? ' senza fine' : ` per ${a.durataMs} ms`}${a.tipo === 'javascript' ? ' (da JavaScript)' : ''}`;

interface Rimedio { regola: string; titolo: string; proposta: string; gravita: Gravita }

/** Cosa costa troppo in un'animazione e con cosa sostituirlo; null se è già leggera. */
export function rimedio(a: Animazione): Rimedio | null {
  const usa = (modello: RegExp) => a.proprieta.some((p) => modello.test(p));
  if (usa(/^(width|height|(min|max)-?(width|height)|flex(-?basis)?|grid-?template.*|font-?size)$/i)) {
    return {
      regola: 'animazione-dimensioni', gravita: 'bassa', titolo: 'Animazione pesante: cambia le dimensioni a ogni fotogramma',
      proposta: 'Animare transform (scale) o clip-path al posto di larghezza e altezza: il telefono non deve più reimpaginare la pagina a ogni fotogramma.',
    };
  }
  if (usa(/^(top|left|right|bottom|inset.*|(margin|padding).*)$/i)) {
    return {
      regola: 'animazione-posizione', gravita: 'bassa', titolo: 'Animazione pesante: sposta gli elementi reimpaginando',
      proposta: 'Spostare con transform: translate invece di cambiare posizione, margini o spazi interni.',
    };
  }
  if (usa(/filter/i)) {
    return {
      regola: 'animazione-sfocatura', gravita: 'bassa', titolo: 'Animazione pesante: sfocature e filtri in movimento',
      proposta: 'Non animare la sfocatura: usare un velo semitrasparente e animarne solo l\'opacità.',
    };
  }
  if (usa(/shadow/i)) {
    return {
      regola: 'animazione-ombra', gravita: 'bassa', titolo: 'Animazione pesante: ombra ridisegnata a ogni fotogramma',
      proposta: 'Disegnare l\'ombra finale su uno strato sovrapposto e animarne solo l\'opacità.',
    };
  }
  if (usa(/^background(-?position.*|-?size)$/i)) {
    return {
      regola: 'animazione-sfondo', gravita: 'bassa', titolo: 'Animazione pesante: sfondo ridisegnato a ogni fotogramma',
      proposta: 'Muovere con transform uno strato sovrapposto (es. il riflesso dei segnaposto) invece della posizione dello sfondo.',
    };
  }
  if (a.tipo === 'javascript' && usa(/transform|opacity|translate|scale/i)) {
    return {
      regola: 'animazione-javascript', gravita: 'bassa', titolo: 'Animazione guidata da JavaScript a ogni fotogramma',
      proposta: 'Se il movimento è sempre uguale, affidarlo a un\'animazione CSS: resta fluida anche quando l\'app è occupata. Se segue un dato dal vivo (es. il volume del microfono), aggiornare circa 30 volte al secondo, senza transizioni CSS sullo stesso elemento e senza sfocature.',
    };
  }
  return null;
}

export function controllaPrestazioni(p: Prestazioni) {
  const trovate: { schermata: string; trovata: Trovata }[] = [];
  const segnala = (schermata: string, regola: string, gravita: Gravita, titolo: string, esempi: string[], proposta: string, area: Area = 'velocità') =>
    trovate.push({ schermata, trovata: { regola, area, gravita, titolo, esempi, proposta } });
  const grave = (valore: number, soglie: readonly [number, number]): Gravita => (valore > soglie[1] ? 'media' : 'bassa');

  for (const t of p.tocchi) controllaTocco(t, segnala, grave);

  for (const a of p.aperture) {
    if (a.contenutoPrincipaleMs <= SOGLIE.contenuto[0]) continue;
    segnala(a.schermata, 'prima-apertura-lenta', grave(a.contenutoPrincipaleMs, SOGLIE.contenuto), 'La prima apertura dell\'app è lenta su rete mobile',
      [`${a.schermata}: contenuto dopo ${secondi(a.contenutoPrincipaleMs)}, ${a.kb} KB scaricati`],
      'Ridurre il codice scaricato all\'avvio e mostrare subito una struttura della schermata.');
  }

  for (const s of p.schermate) {
    const qui = (regola: string, gravita: Gravita, titolo: string, esempi: string[], proposta: string) =>
      segnala(s.nome, regola, gravita, titolo, esempi, proposta);
    // Dove l'ambiente di prova è incompleto i tempi non si giudicano
    if (!s.limite) {
      if (s.contenutoPrincipaleMs > SOGLIE.contenuto[0]) {
        qui('schermata-lenta', grave(s.contenutoPrincipaleMs, SOGLIE.contenuto), 'La schermata impiega molto a mostrare il contenuto su un telefono medio',
          [`${s.nome}: ${secondi(s.contenutoPrincipaleMs)}`], 'Disegnare prima la parte visibile e caricare il resto dopo.');
      }
      if (s.bloccoMs > SOGLIE.blocco[1] / 2) {
        qui('blocco-in-apertura', grave(s.bloccoMs, [300, 600]), 'Mentre si apre, la schermata non risponde ai tocchi',
          [`${s.nome}: bloccata per ${s.bloccoMs} ms`], 'Spezzare il lavoro iniziale e rimandare ciò che non si vede subito.');
      }
      if (s.lente.length) {
        qui('dati-lenti', 'bassa', 'Alcune richieste di dati sono lente anche in locale', s.lente, 'Controllare le interrogazioni al database di queste richieste.');
      }
    }
    if (s.spostamento > SOGLIE.spostamento[0]) {
      qui('salti-in-apertura', grave(s.spostamento, SOGLIE.spostamento), 'Il contenuto salta mentre la schermata si carica',
        [`${s.nome} (indice ${s.spostamento.toFixed(2)}, in ${s.salti}): ${s.elementiSpostati.join(', ')}`],
        'Riservare lo spazio (altezze fisse o segnaposto) a ciò che arriva dopo.');
    }
    if (s.doppie.length && !s.limite) {
      qui('richieste-doppie', 'bassa', 'La stessa richiesta parte più volte aprendo la schermata', s.doppie,
        'Chiedere il dato una volta sola e condividerlo tra i componenti.');
    }
    if (s.grosse.length) qui('dati-grandi', 'bassa', 'Risposte con molti dati', s.grosse, 'Mandare solo i campi e le righe che si vedono (pagine).');
    if (s.immaginiEccessive.length) {
      qui('immagini-grandi', 'bassa', 'Immagini molto più grandi di come vengono mostrate', s.immaginiEccessive, 'Servire versioni ridotte delle immagini.');
    }
    if (s.nodi > 1500) {
      qui('pagina-affollata', 'bassa', 'Schermata con moltissimi elementi', [`${s.nome}: ${s.nodi} elementi`], 'Mostrare le liste a blocchi.');
    }
    if (s.lavoroDaFermoPct >= LAVORO_DA_FERMO) {
      const chi = colpa(s.colpevoliDaFermo, 3);
      qui('lavora-da-ferma', s.lavoroDaFermoPct >= 25 ? 'media' : 'bassa', 'Il telefono lavora anche con la schermata ferma (batteria)',
        [`${s.nome}: occupato per il ${s.lavoroDaFermoPct}% del tempo${chi ? `. Il tempo va in: ${chi}` : ''}${
          s.animazioniDaFermo.length ? `. In movimento: ${s.animazioniDaFermo.slice(0, 2).map(descriviAnimazione).join('; ')}` : ''}`],
        'Fermare animazioni, timer e disegni ripetuti quando non servono o la parte non si vede.');
    }
    if (s.animazioniDaFermo.length) {
      const leggere = !s.animazioniDaFermo.some(rimedio);
      qui('animazione-sempre-accesa', 'bassa', 'Animazioni che non si fermano mai', s.animazioniDaFermo.map(descriviAnimazione),
        leggere
          ? 'Muovono solo transform e opacity, quindi pesano poco sul processore; tengono però attiva la grafica. Valutare di fermarle dopo qualche secondo.'
          : 'Limitarle nel tempo, oppure animare solo transform e opacity e fermarle quando non si vedono.');
      for (const a of s.animazioniDaFermo) {
        const r = rimedio(a);
        if (r) qui(r.regola, s.lavoroDaFermoPct >= LAVORO_DA_FERMO ? 'media' : r.gravita, r.titolo, [descriviAnimazione(a)], r.proposta);
      }
    }
    const ripetute = [...new Set(s.richiesteDaFermo.filter((r, i) => s.richiesteDaFermo.indexOf(r) !== i))];
    if (ripetute.length && !s.limite) {
      qui('richieste-continue', 'media', 'La schermata ferma continua a interrogare il server', ripetute.map((r) => `${s.nome}: ${r}`),
        'Allungare l\'intervallo, sospendere quando l\'app non è visibile o usare un avviso dal server.');
    }
    const c = s.scorrimento;
    if (c && !s.limite && (c.inRitardoPct >= SOGLIE.ritardo[0] || c.peggioreMs >= SOGLIE.fotogramma[0])) {
      qui('scorrimento-a-scatti', c.inRitardoPct >= SOGLIE.ritardo[1] ? 'media' : 'bassa', 'Scorrendo, la schermata va a scatti',
        [`${s.nome}: ${c.inRitardoPct}% di fotogrammi in ritardo, il peggiore ${c.peggioreMs} ms${c.sfocature.length ? `; sfocature attive su ${c.sfocature.join(', ')}` : ''}`],
        c.sfocature.length ? 'Provare uno sfondo pieno al posto della sfocatura (backdrop-filter), che si ricalcola mentre si scorre.'
          : 'Alleggerire ciò che viene ridisegnato durante lo scorrimento.');
    }
  }

  for (const a of p.movimentoNonRidotto) {
    segnala(a.schermata, 'movimento-non-ridotto', 'bassa', 'L\'app si muove anche se il telefono chiede di ridurre il movimento',
      [descriviAnimazione(a)], 'Con «prefers-reduced-motion» sostituire gli spostamenti con una dissolvenza o niente.', 'accessibilità');
  }

  const peso = p.peso;
  if (peso) {
    const app = 'tutta l\'app';
    if (peso.kbRete > 500) {
      segnala(app, 'app-pesante', peso.kbRete > 1500 ? 'media' : 'bassa', 'La prima apertura scarica molti dati',
        [`${peso.kbRete} KB: ${peso.perTipo.map((t) => `${t.tipo} ${t.kb} KB`).join(', ')}`], 'Dividere il codice per schermata e alleggerire caratteri e immagini.');
    }
    const inutile = Math.round((peso.kbCodice * peso.codiceNonUsatoPct) / 100);
    if (peso.codiceNonUsatoPct >= 35 && inutile > 100) {
      // I file dell'app quasi intatti sono quelli che si possono rimandare; le librerie di base no
      const fermi = peso.parti.filter((x) => !x.nome.startsWith('libreria ') && x.nonUsatoPct >= 85);
      const kbFermi = fermi.reduce((n, x) => n + x.kb, 0);
      segnala(app, 'codice-non-usato', inutile > 400 ? 'media' : 'bassa', 'All\'avvio si scarica molto codice che non serve ancora',
        [`${peso.codiceNonUsatoPct}% di ${peso.kbCodice} KB non usato aprendo «${peso.schermata}»`,
          ...(fermi.length ? [`${fermi.length} file dell'app quasi inutilizzati (${kbFermi} KB), per esempio ${fermi.slice(0, 6).map((x) => `${x.nome} ${x.kb} KB`).join(', ')}`] : [])],
        'Caricare ogni schermata solo quando si apre (import dinamico), a partire dai file elencati.');
    }
    const grandi = peso.parti.filter((x) => x.nome.startsWith('libreria ') && x.kb >= 80 && !/^libreria react(-dom)?$/.test(x.nome));
    if (grandi.length) {
      segnala(app, 'libreria-pesante', 'bassa', 'Librerie che occupano molto spazio nel codice iniziale',
        grandi.map((x) => `${x.nome}: ${x.kb} KB`), 'Valutare un\'alternativa più piccola, importarne solo i pezzi usati o caricarla quando serve.');
    }
  }

  for (const m of p.memoria) {
    const cresce = (da: number, a: number, minimo: number) => a - da > minimo && a > da * 1.25;
    if (!cresce(m.mbInizio, m.mbFine, 3) && !cresce(m.ascoltatoriInizio, m.ascoltatoriFine, 50) && !cresce(m.nodiInizio, m.nodiFine, 500)) continue;
    segnala('tutta l\'app', 'memoria-in-crescita', 'media', 'Navigando a lungo la memoria continua a crescere',
      [`${m.utente}, ${m.giri} giri tra ${m.schermate} schermate: memoria ${m.mbInizio} → ${m.mbFine} MB, elementi ${m.nodiInizio} → ${m.nodiFine}, ascoltatori ${m.ascoltatoriInizio} → ${m.ascoltatoriFine}`],
      'Controllare che uscendo da una schermata si rimuovano ascoltatori, timer e dati tenuti da parte.');
  }
  return trovate;
}

function controllaTocco(
  t: Tocco,
  segnala: (schermata: string, regola: string, gravita: Gravita, titolo: string, esempi: string[], proposta: string) => void,
  grave: (valore: number, soglie: readonly [number, number]) => Gravita,
) {
  const dove = `${t.compito} · ${t.passo}`;
  const chi = colpa(t.colpevoli);
  const responsabile = chi ? `. Il tempo va in: ${chi}` : '';
  if (t.rispostaMs !== null && t.rispostaMs > SOGLIE.risposta[0]) {
    segnala(t.schermata, 'risposta-lenta', t.rispostaMs > 1000 ? 'alta' : grave(t.rispostaMs, SOGLIE.risposta), 'Il tocco risponde in ritardo',
      [`${dove}: ${t.rispostaMs} ms${responsabile}`],
      'Mostrare subito un riscontro (pulsante premuto, schermata di arrivo) e spostare dopo il lavoro pesante del responsabile indicato.');
  }
  if (t.bloccoMs > SOGLIE.blocco[0]) {
    segnala(t.schermata, 'blocco-dopo-tocco', grave(t.bloccoMs, SOGLIE.blocco), 'Dopo il tocco l\'app resta bloccata',
      [`${dove}: ${t.bloccoMs} ms senza poter rispondere${responsabile}`],
      'Spezzare il lavoro in parti brevi (startTransition, attese tra un blocco e l\'altro) o calcolare meno cose insieme.');
  }
  const scatta = (t.inRitardoPct >= SOGLIE.ritardo[0] && t.prontaMs >= 200) || t.peggioreMs >= SOGLIE.fotogramma[0];
  if (scatta) {
    const pesanti = t.animazioni.filter(rimedio);
    const inMovimento = (pesanti.length ? pesanti : t.animazioni).slice(0, 2).map(descriviAnimazione).join('; ');
    segnala(t.schermata, 'scatti', t.inRitardoPct >= SOGLIE.ritardo[1] || t.peggioreMs >= SOGLIE.fotogramma[1] ? 'media' : 'bassa',
      'Movimenti a scatti dopo il tocco',
      [`${dove}: ${t.inRitardoPct}% di fotogrammi in ritardo, il peggiore ${t.peggioreMs} ms${inMovimento ? `. In movimento: ${inMovimento}` : ''}${responsabile}`],
      'Durante le animazioni muovere solo transform e opacity e non fare calcoli pesanti: caricare o disegnare il contenuto prima o dopo il movimento.');
  }
  // Un'animazione pesante pesa di più se mentre si muove i fotogrammi arrivano spesso in ritardo
  for (const a of t.animazioni) {
    const r = rimedio(a);
    if (r) segnala(t.schermata, r.regola, t.inRitardoPct >= SOGLIE.ritardo[0] ? 'media' : r.gravita, r.titolo, [descriviAnimazione(a)], r.proposta);
  }
  if (t.spostamento > SOGLIE.spostamento[0]) {
    segnala(t.schermata, 'salto-dopo-tocco', grave(t.spostamento, SOGLIE.spostamento), 'Il contenuto salta dopo un\'azione',
      [`${dove} (indice ${t.spostamento.toFixed(2)}, in ${t.salti}): ${t.elementiSpostati.join(', ')}`], 'Riservare lo spazio a ciò che compare in ritardo.');
  }
}

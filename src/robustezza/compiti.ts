// Le cattiverie provate su ogni compito: doppi tocchi, dati assurdi, rete che cade, indietro e ricarica.
import type { Locator } from 'playwright';
import { trova } from '../motore/trova.ts';
import type { Compito, Passo } from '../tipi.ts';
import { messaggio, nuove, sbordamenti, tecnico, type Vista } from './pagina.ts';
import { chiave, NonValutabile, type Guasto, type Sessione } from './sessione.ts';
import type { Categoria, Problema } from './tipi.ts';

/** Ciò che si è imparato eseguendo il compito normalmente. */
export interface Base {
  /** Passo che salva i dati, e la richiesta con cui lo fa. */
  salva?: { passo: number; chiave: string; volte: number };
  /** Quante voci di cronologia ci sono dopo ogni passo. */
  cronologia: number[];
  /** Quante volte il dato compare nella schermata di verifica dopo un giro normale; undefined se non verificabile. */
  salvati?: number;
  /** Tipo di campo per ogni passo di scrittura. */
  campi: Record<number, Tipo>;
  /** Passi su campi che l'app dichiara facoltativi: lasciarli vuoti è permesso. */
  facoltativi: number[];
  /** Passi il cui elemento si trova con il nome esatto. */
  esatti: number[];
}

type Tipo = 'testo' | 'numero' | 'email' | 'password';

export interface Scenario {
  categoria: Categoria;
  titolo: string;
  /** Le prove sui dati non dipendono dal browser: basta un dispositivo. */
  unaVolta?: boolean;
  prova: (s: Sessione) => Promise<void>;
}

export async function giroNormale(s: Sessione): Promise<Base> {
  const compito = s.o.compito!;
  const base: Base = { cronologia: [], campi: {}, facoltativi: [], esatti: [] };
  await s.apri();
  for (const [i, p] of compito.passi.entries()) {
    if (p.tocca !== undefined) {
      if (await trova(s.pagina, s.conUnico(p.tocca), 'tocco', p.facoltativo ? 2500 : 8000, true)) base.esatti.push(i);
    }
    if (p.scrivi) {
      const campo = await trova(s.pagina, p.scrivi.campo, 'campo', p.facoltativo ? 2500 : 8000);
      if (campo) {
        base.campi[i] = await tipoCampo(campo.elemento, p.scrivi.testo);
        if (await dichiaratoFacoltativo(campo.elemento)) base.facoltativi.push(i);
      }
    }
    if (p.scegli) {
      const menu = await trova(s.pagina, p.scegli.campo, 'campo', 8000);
      const iniziale = await menu?.elemento.evaluate((el) => (el as HTMLSelectElement).selectedOptions?.[0]?.text ?? '');
      if (/^\W*(nessun|tutt[ie]\b|non |facoltativ)/i.test(iniziale ?? '')) base.facoltativi.push(i);
    }
    await s.passo(i);
    // La richiesta può partire con un attimo di ritardo
    const prima = s.partite[0];
    if (prima) base.salva = { passo: i, chiave: prima, volte: s.partite.filter((k) => k === prima).length };
    base.cronologia[i] = await s.pagina.evaluate(() => history.length);
  }
  if (!(await s.riuscito(15_000))) throw new NonValutabile('il compito non riesce nemmeno senza cattiverie');
  await s.ferma();
  const salvati = await s.contaSalvati();
  if (salvati) base.salvati = salvati;
  return base;
}

/** L'app scrive accanto al campo che si può lasciare vuoto. */
function dichiaratoFacoltativo(elemento: Locator) {
  return elemento.evaluate((el) => {
    const etichetta = el.closest('label');
    const descritto = el.getAttribute('aria-describedby')?.split(' ').map((id) => document.getElementById(id)?.textContent);
    // Il vicino conta solo se è una nota: se contiene un altro campo, parla di quello
    const nota = (v: Element | null | undefined) => (v && !v.matches('input, textarea, select') && !v.querySelector('input, textarea, select') ? v.textContent : undefined);
    const vicini = [etichetta?.textContent, nota(el.nextElementSibling), nota(etichetta?.nextElementSibling),
      el.getAttribute('placeholder'), ...(descritto ?? [])];
    return vicini.some((t) => !!t && t.length < 160 && /facoltativ|opzional|se (lo|la|le|li) lasci vuot/i.test(t));
  });
}

function tipoCampo(elemento: Locator, esempio: string): Promise<Tipo> {
  return elemento.evaluate((el, testo) => {
    const c = el as HTMLInputElement;
    if (c.type === 'password') return 'password';
    if (c.type === 'email' || /^\S+@\S+$/.test(testo)) return 'email';
    return c.type === 'number' || /numeric|decimal/.test(c.inputMode) || /^\s*-?\d+([.,]\d+)?\s*$/.test(testo) ? 'numero' : 'testo';
  }, esempio);
}

/** Il testo più lungo (non segreto) scritto nel compito: serve a capire se è andato perso. */
function testoDaRitrovare(s: Sessione, base: Base) {
  return s.o.compito!.passi
    .map((p, i) => (p.scrivi && base.campi[i] !== 'password' ? s.conUnico(p.scrivi.testo) : ''))
    .sort((a, b) => b.length - a.length)[0] || undefined;
}

const haPassword = (base: Base) => Object.values(base.campi).includes('password');

async function finoAlSalvataggio(s: Sessione, base: Base) {
  await s.apri();
  await s.passiDa(0, base.salva!.passo);
  const p = await s.pulsante(base.salva!.passo);
  if (!p) throw new NonValutabile('il pulsante che salva non c\'è');
  return p;
}

const nomePasso = (c: Compito, i: number) => c.passi[i]!.tocca ?? c.passi[i]!.scegli?.campo ?? c.passi[i]!.scrivi?.campo ?? '';

function sabota(s: Sessione, base: Base, quale: Guasto) {
  s.guasto = { quale, vale: (r) => chiave(r) === base.salva!.chiave };
}

/** Il server ha un doppione? Si guarda ciò che si vede; se non si può, le richieste accettate. */
async function controllaDoppioni(s: Sessione, base: Base, causa: string, regola: string) {
  const volte = s.accettate(base.salva!.chiave);
  if (volte <= base.salva!.volte) return;
  const salvati = await s.contaSalvati();
  if (salvati !== undefined && base.salvati !== undefined) {
    if (salvati > base.salvati) {
      s.problema({
        regola, area: 'robustezza', gravita: 'alta', titolo: `${causa}: il dato viene salvato più volte`,
        dettaglio: `risulta salvato ${salvati} volte invece di ${base.salvati}`,
        proposta: 'Dare a ogni invio un codice unico creato sul telefono e far ignorare al server i ripetuti; bloccare il pulsante appena toccato.',
      });
    } else s.note.push(`partite ${volte} richieste, ma il dato risulta salvato una volta sola: bene`);
  } else if (!haPassword(base)) {
    s.problema({
      regola: `${regola}-richieste`, area: 'robustezza', gravita: 'bassa', titolo: `${causa}: partono più invii`,
      dettaglio: `${volte} richieste ${base.salva!.chiave} accettate dal server (da controllare che non creino doppioni)`,
      proposta: 'Bloccare il pulsante appena toccato e far ignorare al server gli invii ripetuti.',
    });
  }
}

// ───────────────────────── Doppi tocchi ─────────────────────────

function doppiTocchi(c: Compito, base: Base): Scenario[] {
  const tocchi = c.passi.map((p, i) => ({ p, i })).filter(({ p }) => p.tocca !== undefined && !p.facoltativo);
  const lista: Scenario[] = tocchi.map(({ i }) => ({
    categoria: 'doppi', titolo: `Doppio tocco veloce su «${nomePasso(c, i)}»`,
    prova: async (s) => {
      await s.apri();
      await s.passiDa(0, i);
      const p = await s.pulsante(i);
      if (!p || p.spento) throw new NonValutabile('il pulsante non è toccabile');
      await s.sabotaggio(`Tocca due volte di seguito «${nomePasso(c, i)}»`);
      await s.toccaPunto(p.elemento, [120]);
      await s.ferma();
      const salvataggio = base.salva?.passo === i;
      if (!salvataggio) {
        const cronologia = await s.pagina.evaluate(() => history.length);
        if (base.cronologia[i] !== undefined && cronologia > base.cronologia[i]) {
          s.problema({
            regola: 'doppio-apre-due-volte', area: 'usabilità', gravita: 'bassa', titolo: 'Con un doppio tocco la schermata si apre due volte',
            dettaglio: `«${nomePasso(c, i)}»: per tornare indietro servono ${cronologia - base.cronologia[i] + 1} gesti`,
            proposta: 'Ignorare il secondo tocco mentre la schermata si sta aprendo.',
          });
        }
      }
      try {
        await s.passiDa(i + 1, c.passi.length);
        if (!(await s.riuscito(10_000))) throw new NonValutabile('manca la conferma');
      } catch (e) {
        if (!(e instanceof NonValutabile)) throw e;
        s.problema({
          regola: 'doppio-blocca', area: 'robustezza', gravita: 'media', titolo: 'Dopo un doppio tocco il compito non si completa',
          dettaglio: `«${nomePasso(c, i)}»: ${e.message}`, proposta: 'Il secondo tocco non deve annullare o spostare ciò che ha avviato il primo.',
        });
      }
      if (base.salva) await controllaDoppioni(s, base, 'Doppio tocco', 'doppio-tocco-doppione');
    },
  }));
  if (base.salva && c.passi[base.salva.passo]!.tocca !== undefined) {
    lista.push({
      categoria: 'doppi', titolo: `Tocchi ripetuti su «${nomePasso(c, base.salva.passo)}» con il server lento`,
      prova: async (s) => {
        const p = await finoAlSalvataggio(s, base);
        if (p.spento) throw new NonValutabile('il pulsante non è toccabile');
        sabota(s, base, { tipo: 'lento', ms: 3500 });
        await s.sabotaggio(`Server lento: tocca «${nomePasso(c, base.salva!.passo)}» tre volte, una ogni 0,7 secondi`);
        await s.toccaPunto(p.elemento, [700, 700]);
        await s.pagina.waitForTimeout(4000);
        await s.ferma();
        await controllaDoppioni(s, base, 'Tocchi ripetuti mentre il server è lento', 'tocchi-impazienti-doppione');
      },
    });
  }
  return lista;
}

// ───────────────────────── Dati assurdi ─────────────────────────

interface Valore {
  id: string;
  descrizione: string;
  testo: (originale: string, unico: string) => string;
  atteso: 'rifiuto' | 'accetta' | 'libero';
  gravita?: Problema['gravita'];
}

const v = (id: string, descrizione: string, testo: Valore['testo'] | string, atteso: Valore['atteso'], gravita?: Problema['gravita']): Valore =>
  ({ id, descrizione, testo: typeof testo === 'string' ? () => testo : testo, atteso, gravita });

const VALORI: Record<Tipo, Valore[]> = {
  testo: [
    v('vuoto', 'un campo vuoto', '', 'rifiuto', 'bassa'),
    v('spazi', 'solo spazi', '      ', 'rifiuto', 'media'),
    v('lunghissimo', '3000 caratteri senza spazi', (_, u) => `${u}${'M'.repeat(3000)}`, 'libero'),
    v('emoji', 'emoji, accenti e simboli', (_, u) => `🙂👷‍♂️ àèìòù €£ «» " ' \\ 中文 ${u}`, 'accetta'),
    // Il codice porta il nome della prova: quello lasciato sul server da altre prove non conta
    v('codice', 'codice HTML', (_, u) => `<img src=x-${u} onerror="window.__${u}=1"> ${u}`, 'libero'),
    v('sql', 'apici e comandi da database', (_, u) => `'); DROP TABLE rapporti; -- ${u}`, 'accetta'),
  ],
  numero: [
    v('vuoto', 'un campo vuoto', '', 'rifiuto', 'bassa'),
    v('zero', 'zero', '0', 'rifiuto', 'bassa'),
    v('negativo', 'un numero negativo', '-5', 'rifiuto', 'media'),
    v('enorme', 'un numero enorme', '99999999', 'rifiuto', 'media'),
    v('lettere', 'lettere al posto di un numero', 'abc', 'rifiuto', 'media'),
    v('doppia-virgola', 'un numero con due virgole', '1,2,3', 'rifiuto', 'media'),
  ],
  email: [
    v('vuoto', 'un campo vuoto', '', 'rifiuto', 'media'),
    v('senza-chiocciola', 'un indirizzo senza @', 'marco', 'rifiuto', 'media'),
    v('maiuscole', 'maiuscole e spazi intorno (come fa la tastiera del telefono)', (o) => ` ${o.charAt(0).toUpperCase()}${o.slice(1)} `, 'accetta'),
    v('lunghissimo', '500 caratteri', `${'a'.repeat(500)}@esempio.test`, 'rifiuto', 'media'),
  ],
  password: [
    v('vuoto', 'un campo vuoto', '', 'rifiuto', 'alta'),
    v('sbagliata', 'una password sbagliata', 'sbagliata-di-proposito', 'rifiuto', 'alta'),
    v('lunghissimo', 'una password di 10.000 caratteri', 'p'.repeat(10_000), 'rifiuto', 'alta'),
  ],
};

/** Esegue il compito cambiando alcuni valori, poi giudica come ha reagito l'app. */
async function conDati(s: Sessione, base: Base, cambia: (p: Passo, i: number) => string | null | undefined, valore: Valore, campo: string) {
  const compito = s.o.compito!;
  const salva = base.salva!;
  await s.apri();
  // I suggerimenti compaiono mentre si scrive: il confronto parte da prima del primo campo
  let prima: Vista | undefined;
  for (let i = 0; i < salva.passo; i++) {
    if (!prima && (compito.passi[i]!.scrivi || compito.passi[i]!.scegli)) prima = await s.segna();
    const nuovo = cambia(compito.passi[i]!, i);
    if (nuovo === null) s.annota(`Non scegliere niente in «${nomePasso(compito, i)}»`);
    else await s.passo(i, nuovo);
  }
  prima ??= await s.segna();
  const p = await s.pulsante(salva.passo, 2500);
  const cosa = `${valore.descrizione} in ${campo}`;
  if (p && !p.spento) {
    await s.sabotaggio(`Prova con ${cosa}`);
    s.annota(`Tocca «${nomePasso(compito, salva.passo)}»`);
    await s.toccaPunto(p.elemento);
    await s.pagina.waitForTimeout(500);
  }
  await s.ferma();
  const dopo = await s.vista();
  await s.scatta();
  const accettato = s.accettate(salva.chiave) > 0;
  // Il messaggio del browser su un campo esce solo se si è davvero toccato il pulsante
  const toccato = !!p && !p.spento;
  const spiegazione = messaggio(prima, toccato ? dopo : { ...dopo, avvisoDelBrowser: false }, s.scritti);

  if (await s.pagina.evaluate((u) => `__${u}` in window || !!document.querySelector(`img[src="x-${u}"]`), s.unico)) {
    s.problema({
      regola: 'codice-eseguito', area: 'robustezza', gravita: 'alta', titolo: 'Ciò che si scrive viene eseguito come codice della pagina',
      dettaglio: cosa, proposta: 'Mostrare sempre il testo dell\'utente come testo, mai come HTML.',
    });
  }
  if (accettato) {
    if (valore.atteso === 'rifiuto') {
      const accesso = campo.includes('password');
      s.problema({
        regola: accesso ? 'accesso-con-password-sbagliata' : `accetta-${valore.id}`, area: accesso ? 'robustezza' : 'funzionalità',
        gravita: valore.gravita ?? 'media',
        titolo: accesso ? 'L\'accesso riesce con una password sbagliata' : `Viene accettato anche ${valore.descrizione}`,
        dettaglio: `${cosa}: il server ha accettato`,
        proposta: valore.id === 'vuoto' || valore.id === 'zero'
          ? 'Controllare che sia voluto; altrimenti chiedere il dato prima di salvare, sul telefono e sul server.'
          : 'Controllare il valore sul telefono (con un messaggio chiaro) e anche sul server.',
      });
    }
    if (['lunghissimo', 'emoji', 'codice'].includes(valore.id)) await controllaImpaginazione(s, cosa);
  } else {
    const rifiuti = s.rifiutate(salva.chiave);
    if (valore.atteso === 'accetta') {
      s.problema({
        regola: `rifiuta-valido-${valore.id}`, area: 'funzionalità', gravita: 'media', titolo: `Viene rifiutato un testo normale: ${valore.descrizione}`,
        dettaglio: `${cosa}${spiegazione ? `: «${spiegazione}»` : ''}`, proposta: 'Accettare il testo, ripulendo da soli spazi e maiuscole dove non contano.',
      });
    }
    if (!p || p.spento) {
      // Se il pulsante non c'è proprio (al suo posto ce n'è un altro) non c'è niente di spento da spiegare
      if (p && valore.atteso === 'rifiuto' && !spiegazione) {
        s.problema({
          regola: 'spento-senza-spiegare', area: 'usabilità', gravita: 'bassa', titolo: 'Il pulsante resta spento senza dire cosa manca',
          dettaglio: `«${nomePasso(compito, salva.passo)}» con ${cosa}`,
          proposta: 'Scrivere accanto al campo cosa serve, oppure lasciare il pulsante attivo e spiegare al tocco.',
        });
      }
      s.note.push(p ? 'il pulsante resta spento' : 'il pulsante non compare');
    } else if (!spiegazione) {
      const filtrato = await s.pagina.evaluate((t) => !!t && ![...document.querySelectorAll<HTMLInputElement>('input, textarea')].some((c) => c.value === t),
        s.scritti.at(-1) ?? '');
      if (!rifiuti.length && filtrato && valore.atteso === 'rifiuto') s.note.push('il campo ha corretto da solo il valore');
      else {
        s.problema({
          regola: 'rifiuta-senza-spiegare', area: 'usabilità', gravita: 'media', titolo: 'Il salvataggio non parte e l\'app non dice perché',
          dettaglio: `${cosa}: nessun messaggio${rifiuti.length ? ` (il server risponde ${rifiuti.join(', ')})` : ''}`,
          proposta: 'Mostrare vicino al campo che cosa non va, in parole semplici.',
        });
      }
    } else {
      if (tecnico(spiegazione)) messaggioTecnico(s, spiegazione, cosa);
      s.note.push(`rifiutato con il messaggio «${spiegazione}»`);
    }
  }
}

function messaggioTecnico(s: Sessione, testo: string, quando: string) {
  s.problema({
    regola: 'messaggio-tecnico', area: 'usabilità', gravita: 'media', titolo: 'Messaggio di errore incomprensibile per chi usa l\'app',
    dettaglio: `«${testo}» (${quando})`, proposta: 'Tradurre l\'errore in una frase in italiano che dica cosa è successo e cosa fare.',
  });
}

async function controllaImpaginazione(s: Sessione, cosa: string) {
  const controlla = async (dove: string) => {
    const r = await sbordamenti(s.pagina, s.unico);
    if (!r.elementi.length) return;
    s.problema({
      regola: 'testo-rompe-pagina', area: 'design', gravita: r.lato ? 'media' : 'bassa', titolo: 'Un testo insolito rompe l\'impaginazione',
      dettaglio: `${cosa}, ${dove}${r.lato ? ' la pagina scorre di lato' : ''}: ${r.elementi.join(', ')}`,
      proposta: 'Far andare a capo le parole lunghe (overflow-wrap: anywhere) o tagliarle con i puntini.',
    });
  };
  await controlla('subito dopo il salvataggio');
  const verifica = s.o.compito!.verifica;
  if (verifica) {
    await s.pagina.goto(verifica.percorso);
    s.annota(`Apri ${verifica.percorso}`);
    await s.ferma();
    await controlla(`in ${verifica.percorso}`);
  }
}

function datiAssurdi(c: Compito, base: Base): Scenario[] {
  if (!base.salva) return [];
  const prima = c.passi.slice(0, base.salva.passo);
  const lista: Scenario[] = [];
  const scritture = prima.map((p, i) => ({ p, i })).filter(({ p }) => p.scrivi);
  for (const { p, i } of scritture) {
    const campo = `«${p.scrivi!.campo}»`;
    const permessi = base.facoltativi.includes(i) ? ['vuoto'] : [];
    for (const valore of VALORI[base.campi[i] ?? 'testo'].filter((x) => !permessi.includes(x.id))) {
      lista.push({
        categoria: 'dati', unaVolta: true, titolo: `${campo}: ${valore.descrizione}`,
        prova: (s) => conDati(s, base, (_, j) => (j === i ? valore.testo(s.conUnico(p.scrivi!.testo), s.unico) : undefined), valore, campo),
      });
    }
  }
  // Un menu che parte già su «Nessuno» prevede di non scegliere: non c'è niente da provare
  const daScegliere = prima.map((p, i) => ({ p, i })).filter(({ p, i }) => p.scegli && !base.facoltativi.includes(i));
  for (const { p, i } of daScegliere) {
    const campo = `«${p.scegli!.campo}»`;
    const valore = v('non-scelto', 'nessuna scelta', '', 'rifiuto', 'bassa');
    lista.push({
      categoria: 'dati', unaVolta: true, titolo: `${campo}: niente di scelto`,
      prova: (s) => conDati(s, base, (_, j) => (j === i ? null : undefined), valore, campo),
    });
  }
  if (scritture.length + prima.filter((p) => p.scegli).length > 1) {
    const valore = v('tutto-vuoto', 'tutti i campi vuoti', '', 'rifiuto', 'media');
    lista.push({
      categoria: 'dati', unaVolta: true, titolo: 'Tutti i campi vuoti',
      prova: (s) => conDati(s, base, (q) => (q.scrivi ? '' : q.scegli ? null : undefined), valore, 'tutta la schermata'),
    });
  }
  return lista;
}

// ───────────────────────── Rete e server ─────────────────────────

const GUASTI = {
  offline: { titolo: 'La rete sparisce mentre si salva', cartello: 'Togli la rete' },
  persa: { titolo: 'Il server salva ma la risposta si perde', cartello: 'La risposta del server si perde per strada' },
  errore: { titolo: 'Il server è guasto mentre si salva', cartello: 'Il server risponde con un errore (502)' },
} as const;

function reteCheCade(c: Compito, base: Base): Scenario[] {
  if (!base.salva) return [];
  const salva = base.salva;
  const pulsante = nomePasso(c, salva.passo);
  const lista: Scenario[] = (Object.keys(GUASTI) as (keyof typeof GUASTI)[]).map((tipo) => ({
    categoria: 'rete', titolo: GUASTI[tipo].titolo,
    prova: async (s) => {
      const p = await finoAlSalvataggio(s, base);
      const mio = testoDaRitrovare(s, base);
      const prima = await s.segna();
      sabota(s, base, { tipo });
      if (tipo === 'offline') await s.contesto.setOffline(true);
      await s.sabotaggio(GUASTI[tipo].cartello);
      s.annota(`Tocca «${pulsante}»`);
      await s.toccaPunto(p.elemento);
      await s.pagina.waitForTimeout(1500);
      // L'app può riprovare da sola prima di arrendersi
      await s.ferma(10_000);
      await s.pagina.waitForTimeout(1500);
      const dopo = await s.vista();
      const dettoRiuscito = await s.riuscito(500);
      const spiegazione = messaggio(prima, dopo, s.scritti);
      const ancora = mio ? await s.conservato(mio) : true;
      const bottone = await s.pulsante(salva.passo, 500);
      await s.scatta();

      s.guasto = undefined;
      if (tipo === 'offline') await s.contesto.setOffline(false);
      await s.sabotaggio('La rete torna a funzionare');
      await s.pagina.evaluate(() => window.dispatchEvent(new Event('online'))).catch(() => {});
      await s.pagina.waitForTimeout(4000);
      await s.ferma();
      // Con la risposta persa il server ha già il dato, senza che il telefono lo sappia
      const daSolo = s.accettate(salva.chiave) > (tipo === 'persa' ? 1 : 0);
      let riprovato = false;
      // Riprovare ha senso solo se ciò che si era scritto è ancora lì
      if ((tipo === 'persa' || !daSolo) && !dettoRiuscito && ancora) {
        const ancoraAttivo = await s.pulsante(salva.passo, 800);
        if (ancoraAttivo && !ancoraAttivo.spento) {
          riprovato = true;
          s.annota(`Tocca di nuovo «${pulsante}»`);
          await s.toccaPunto(ancoraAttivo.elemento);
          await s.pagina.waitForTimeout(2000);
          await s.ferma();
        }
      }
      const arrivato = s.accettate(salva.chiave) > 0;

      if (spiegazione && tecnico(spiegazione)) messaggioTecnico(s, spiegazione, GUASTI[tipo].titolo.toLowerCase());
      if (dettoRiuscito && !arrivato) {
        s.problema({
          regola: 'dice-salvato-ma-no', area: 'robustezza', gravita: 'alta', titolo: 'L\'app dice che è andata bene, ma il dato non arriva',
          dettaglio: GUASTI[tipo].titolo, proposta: 'Confermare solo dopo la risposta del server, oppure mettere l\'invio in coda e dirlo.',
        });
      } else if (!dettoRiuscito && !spiegazione && daSolo && (!bottone || bottone.spento)) {
        // Resta in attesa e poi invia: il dato è salvo, ma chi aspetta non sa perché
        s.problema({
          regola: 'attesa-muta-rete', area: 'usabilità', gravita: 'media', titolo: 'Senza rete l\'app resta in attesa senza dire perché',
          dettaglio: `${GUASTI[tipo].titolo.toLowerCase()}: tornata la rete l'invio parte da solo, ma intanto nessun messaggio`,
          proposta: 'Scrivere «Sei senza rete: invio appena torna», e conservare il dato anche se l\'app viene chiusa.',
        });
      } else if (!dettoRiuscito && !spiegazione) {
        s.problema({
          regola: `errore-muto-${tipo}`, area: 'usabilità', gravita: ancora && bottone ? 'media' : 'alta',
          titolo: `${GUASTI[tipo].titolo}: nessun messaggio`, dettaglio: 'dopo il tocco l\'app non dice che qualcosa è andato storto',
          proposta: 'Mostrare «Non è stato possibile salvare» con il pulsante «Riprova».',
        });
      }
      if (!arrivato && !ancora && !haPassword(base) && !(mio && (await s.conservato(mio)))) {
        s.problema({
          regola: 'perde-scritto-rete', area: 'robustezza', gravita: 'alta', titolo: 'Se il salvataggio fallisce, ciò che si è scritto va perso',
          dettaglio: GUASTI[tipo].titolo, proposta: 'Tenere il testo nel campo (o in una coda sul telefono) finché il server non conferma.',
        });
      }
      if (!arrivato && !dettoRiuscito && !riprovato && ancora && !haPassword(base)) {
        s.problema({
          regola: 'non-si-puo-riprovare', area: 'robustezza', gravita: 'media', titolo: 'Dopo un salvataggio fallito non c\'è modo di riprovare',
          dettaglio: `${GUASTI[tipo].titolo}: tornata la rete non parte da solo e «${pulsante}» non è toccabile`,
          proposta: 'Riprovare da soli quando torna la rete, o lasciare un pulsante «Riprova».',
        });
      } else if (riprovato && !arrivato) {
        s.problema({
          regola: 'riprova-non-funziona', area: 'robustezza', gravita: 'alta', titolo: 'Tornata la rete, riprovare non funziona',
          dettaglio: GUASTI[tipo].titolo, proposta: 'Dopo un errore riportare la schermata in uno stato da cui si può salvare.',
        });
      }
      if (tipo === 'persa') {
        const salvati = await s.contaSalvati();
        if (salvati !== undefined && base.salvati !== undefined && salvati > base.salvati) {
          s.problema({
            regola: 'risposta-persa-doppione', area: 'robustezza', gravita: 'alta', titolo: 'Se la risposta si perde, il dato finisce salvato due volte',
            dettaglio: `risulta salvato ${salvati} volte invece di ${base.salvati}`,
            proposta: 'Creare sul telefono un codice unico per ogni invio e riusarlo quando si riprova: il server ignora i ripetuti.',
          });
        } else if (salvati === undefined && s.accettate(salva.chiave) > 1 && !haPassword(base)) {
          s.problema({
            regola: 'risposta-persa-richieste', area: 'robustezza', gravita: 'bassa', titolo: 'Dopo una risposta persa lo stesso invio arriva due volte',
            dettaglio: `il server accetta ${s.accettate(salva.chiave)} richieste ${salva.chiave} (da controllare che non creino doppioni)`,
            proposta: 'Usare un codice unico per invio, così il server riconosce i ripetuti.',
          });
        }
      }
      if (spiegazione) s.note.push(`messaggio mostrato: «${spiegazione}»`);
      if (daSolo && tipo !== 'persa') s.note.push('tornata la rete, l\'invio è partito da solo');
    },
  }));

  lista.push({
    categoria: 'rete', titolo: 'Il server impiega 12 secondi a salvare',
    prova: async (s) => {
      const p = await finoAlSalvataggio(s, base);
      const prima = await s.segna();
      sabota(s, base, { tipo: 'lento', ms: 12_000 });
      await s.sabotaggio('Il server è lentissimo');
      s.annota(`Tocca «${pulsante}» e aspetta`);
      await s.toccaPunto(p.elemento);
      await s.pagina.waitForTimeout(3000);
      const durante = await s.vista();
      await s.scatta();
      const bottone = await s.pulsante(salva.passo, 300);
      const segno = durante.url !== prima.url || !bottone || bottone.spento || durante.attesa > prima.attesa ||
        durante.animazioni > prima.animazioni || nuove(prima, durante, s.scritti).length > 0;
      if (!segno) {
        s.problema({
          regola: 'lento-senza-segnale', area: 'usabilità', gravita: 'media', titolo: 'Mentre salva, l\'app non mostra che sta lavorando',
          dettaglio: `dopo 3 secondi la schermata è identica e «${pulsante}» sembra ancora da toccare`,
          proposta: 'Mostrare subito una rotellina nel pulsante e bloccarlo finché il server non risponde.',
        });
      }
      await s.pagina.waitForTimeout(10_000);
      await s.ferma();
      if (!(await s.riuscito(3000))) {
        const spiegazione = messaggio(prima, await s.vista(), s.scritti);
        if (!spiegazione) {
          s.problema({
            regola: 'lento-non-conclude', area: 'robustezza', gravita: 'media', titolo: 'Dopo una risposta lenta l\'app non conferma né segnala errori',
            dettaglio: 'il server ha risposto dopo 12 secondi', proposta: 'Gestire le risposte lente: confermare quando arrivano o dire che è scaduto il tempo.',
          });
        }
      }
    },
  });

  if (c.utente !== 'nessuno') {
    lista.push({
      categoria: 'rete', titolo: 'L\'accesso scade mentre si compila',
      prova: async (s) => {
        const p = await finoAlSalvataggio(s, base);
        const mio = testoDaRitrovare(s, base);
        const prima = await s.segna();
        const biscotti = await s.contesto.cookies();
        await s.contesto.clearCookies();
        await s.sabotaggio('L\'accesso è scaduto (cancellati i cookie)');
        s.annota(`Tocca «${pulsante}»`);
        await s.toccaPunto(p.elemento);
        await s.pagina.waitForTimeout(2000);
        await s.ferma();
        const dopo = await s.vista();
        const spiegazione = messaggio(prima, dopo, s.scritti);
        const alLogin = await s.pagina.locator('input[type="password"]').filter({ visible: true }).count() > 0;
        await s.scatta();
        if (!spiegazione && !alLogin) {
          s.problema({
            regola: 'scaduto-muto', area: 'usabilità', gravita: 'media', titolo: 'Con l\'accesso scaduto il salvataggio fallisce senza spiegazioni',
            dettaglio: 'nessun messaggio e nessun ritorno alla schermata di accesso', proposta: 'Dire che bisogna rientrare e portare alla schermata di accesso, conservando i dati.',
          });
        }
        await s.contesto.addCookies(biscotti);
        await s.sabotaggio('Rientra e torna alla stessa schermata');
        await s.pagina.goto(s.o.compito!.inizio);
        await s.ferma();
        await s.passiPerTornare();
        await s.pagina.waitForTimeout(3000);
        const salvati = await s.contaSalvati();
        const recuperato = s.accettate(salva.chiave) > 0 || (salvati ?? 0) > 0 || (!!mio && (await s.conservato(mio)));
        if (mio && !recuperato) {
          s.problema({
            regola: 'perde-scritto-scaduto', area: 'robustezza', gravita: 'media', titolo: 'Se l\'accesso scade, ciò che si stava scrivendo va perso',
            dettaglio: 'dopo il nuovo accesso il testo non c\'è più', proposta: 'Salvare una bozza sul telefono e ripristinarla dopo l\'accesso.',
          });
        }
      },
    });
  }
  return lista;
}

// ───────────────────────── Indietro e ricarica ─────────────────────────

async function indietro(s: Sessione) {
  if ((await s.pagina.evaluate(() => history.length)) < 2) throw new NonValutabile('non c\'è una schermata precedente');
  await s.sabotaggio('Torna indietro');
  await s.pagina.goBack({ timeout: 5000 }).catch(() => {});
  await s.pagina.waitForTimeout(500);
  if (s.pagina.url() === 'about:blank') throw new NonValutabile('non c\'è una schermata precedente');
}

async function schermoVuoto(s: Sessione, quando: string) {
  const vista = await s.vista();
  if (vista.righe.join('').length >= 10) return;
  s.problema({
    regola: 'schermo-bianco', area: 'robustezza', gravita: 'alta', titolo: 'La schermata resta vuota', dettaglio: quando,
    proposta: 'Gestire questo caso mostrando la schermata precedente o un messaggio con un pulsante per continuare.',
  });
}

function indietroNelMomentoSbagliato(c: Compito, base: Base): Scenario[] {
  if (!base.salva) return [];
  const salva = base.salva;
  const pulsante = nomePasso(c, salva.passo);
  const lista: Scenario[] = [{
    categoria: 'indietro', titolo: 'Indietro mentre sta salvando',
    prova: async (s) => {
      const p = await finoAlSalvataggio(s, base);
      sabota(s, base, { tipo: 'lento', ms: 3000 });
      s.annota(`Tocca «${pulsante}» (il server risponde dopo 3 secondi)`);
      await s.toccaPunto(p.elemento);
      await s.pagina.waitForTimeout(600);
      await indietro(s);
      const subito = new URL(s.pagina.url()).pathname;
      await s.pagina.waitForTimeout(4000);
      await s.ferma();
      const poi = new URL(s.pagina.url()).pathname;
      if (poi !== subito && !haPassword(base)) {
        s.problema({
          regola: 'indietro-poi-sposta', area: 'usabilità', gravita: 'media', titolo: 'Dopo essere tornati indietro l\'app sposta da sola',
          dettaglio: `tornati a ${subito}, quando il server risponde si finisce in ${poi}`,
          proposta: 'Se l\'utente ha cambiato schermata, confermare con un avviso senza spostarlo.',
        });
      }
      await schermoVuoto(s, 'dopo «indietro» durante il salvataggio');
      await controllaDoppioni(s, base, 'Indietro mentre salva', 'indietro-doppione');
    },
  }, {
    categoria: 'indietro', titolo: 'Indietro dopo aver salvato',
    prova: async (s) => {
      await s.apri();
      await s.passiDa(0, c.passi.length);
      if (!(await s.riuscito(15_000))) throw new NonValutabile('il compito non è riuscito');
      await s.ferma();
      await indietro(s);
      await s.ferma();
      await schermoVuoto(s, 'tornando indietro dopo il salvataggio');
      if (haPassword(base)) {
        if (await s.pagina.locator('input[type="password"]').filter({ visible: true }).count()) {
          s.problema({
            regola: 'indietro-torna-accesso', area: 'usabilità', gravita: 'bassa', titolo: 'Dopo l\'accesso, «indietro» riporta alla schermata di accesso',
            dettaglio: 'si vede di nuovo il modulo con la password', proposta: 'Sostituire la schermata di accesso nella cronologia invece di aggiungerne una.',
          });
        }
        return;
      }
      const mio = testoDaRitrovare(s, base);
      const ancoraAttivo = await s.pulsante(salva.passo, 1500);
      if (ancoraAttivo && !ancoraAttivo.spento && mio && (await s.conservato(mio))) {
        s.annota(`Il modulo è ancora compilato: tocca di nuovo «${pulsante}»`);
        await s.toccaPunto(ancoraAttivo.elemento);
        await s.pagina.waitForTimeout(1500);
        await s.ferma();
        await controllaDoppioni(s, base, 'Indietro e salva di nuovo', 'indietro-salva-due-volte');
      }
    },
  }];
  if (!haPassword(base) && testiPrima(c, salva.passo)) {
    lista.push({
      categoria: 'indietro', titolo: 'Indietro a metà compilazione, poi avanti',
      prova: async (s) => {
        await finoAlSalvataggio(s, base);
        const mio = testoDaRitrovare(s, base)!;
        await indietro(s);
        await s.ferma();
        await s.sabotaggio('Torna avanti alla schermata di prima');
        await s.pagina.goForward({ timeout: 5000 }).catch(() => {});
        await s.ferma();
        await s.passiPerTornare();
        if (!(await s.conservato(mio))) {
          s.problema({
            regola: 'perde-scritto-indietro', area: 'usabilità', gravita: 'media', titolo: 'Tornando indietro si perde ciò che si stava scrivendo, senza avviso',
            dettaglio: 'rientrando nella schermata il campo è vuoto', proposta: 'Conservare una bozza, o chiedere conferma prima di uscire.',
          });
        } else s.note.push('il testo è ancora lì');
      },
    });
  }
  return lista;
}

const testiPrima = (c: Compito, fino: number) => c.passi.slice(0, fino).some((p) => p.scrivi);

async function ricarica(s: Sessione, perche: string) {
  await s.sabotaggio(perche);
  s.guasto = undefined;
  await s.pagina.reload({ timeout: 10_000 });
  await s.ferma();
}

function ricaricaDuranteLUso(c: Compito, base: Base): Scenario[] {
  if (!base.salva) return [];
  const salva = base.salva;
  const pulsante = nomePasso(c, salva.passo);
  const lista: Scenario[] = [];
  for (const arrivato of [true, false]) {
    lista.push({
      categoria: 'ricarica', titolo: arrivato ? 'Ricarica mentre salva (il server ha già ricevuto)' : 'Ricarica mentre salva (l\'invio è ancora in viaggio)',
      prova: async (s) => {
        const p = await finoAlSalvataggio(s, base);
        const mio = testoDaRitrovare(s, base);
        sabota(s, base, arrivato ? { tipo: 'lento', ms: 4000 } : { tipo: 'inviaggio', ms: 4000 });
        s.annota(`Tocca «${pulsante}» (${arrivato ? 'il server salva ma risponde lentamente' : 'la richiesta resta in viaggio'})`);
        await s.toccaPunto(p.elemento);
        await s.pagina.waitForTimeout(800);
        await ricarica(s, 'Ricarica l\'app');
        await s.pagina.waitForTimeout(3000);
        await s.passiPerTornare();
        await schermoVuoto(s, 'dopo la ricarica durante il salvataggio');
        const ancora = !!mio && (await s.conservato(mio));
        if (arrivato) {
          const ancoraAttivo = await s.pulsante(salva.passo, 800);
          if (ancoraAttivo && !ancoraAttivo.spento && ancora && !haPassword(base)) {
            s.annota(`Il modulo è ancora compilato: tocca di nuovo «${pulsante}»`);
            await s.toccaPunto(ancoraAttivo.elemento);
            await s.pagina.waitForTimeout(1500);
            await s.ferma();
          }
          await s.pagina.waitForTimeout(1500);
          await controllaDoppioni(s, base, 'Ricarica durante il salvataggio', 'ricarica-doppione');
        } else if (!haPassword(base) && mio) {
          const salvati = await s.contaSalvati();
          if (!ancora && !s.accettate(salva.chiave) && !(salvati ?? 0)) {
            s.problema({
              regola: 'ricarica-perde-invio', area: 'robustezza', gravita: 'alta', titolo: 'Se l\'app si ricarica durante l\'invio, il dato sparisce',
              dettaglio: 'non è salvato, non è in coda e non è più nel campo',
              proposta: 'Salvare il dato sul telefono prima di inviarlo e toglierlo solo dopo la conferma del server.',
            });
          } else s.note.push('il dato è stato conservato o inviato');
        }
      },
    });
  }
  if (!haPassword(base) && testiPrima(c, salva.passo)) {
    lista.push({
      categoria: 'ricarica', titolo: 'L\'app si ricarica a metà compilazione',
      prova: async (s) => {
        await finoAlSalvataggio(s, base);
        const mio = testoDaRitrovare(s, base)!;
        await s.pagina.waitForTimeout(1500);
        await ricarica(s, 'Ricarica l\'app (sul telefono succede cambiando app)');
        await s.passiPerTornare();
        if (!(await s.conservato(mio))) {
          s.problema({
            regola: 'perde-scritto-ricarica', area: 'usabilità', gravita: 'media', titolo: 'Se l\'app si ricarica, ciò che si stava scrivendo va perso',
            dettaglio: 'il campo è tornato vuoto', proposta: 'Salvare una bozza sul telefono: l\'iPhone chiude spesso le app in secondo piano.',
          });
        } else s.note.push('la bozza è stata ritrovata');
      },
    });
  }
  return lista;
}

export const scenariDelCompito = (c: Compito, base: Base): Scenario[] =>
  [...doppiTocchi(c, base), ...datiAssurdi(c, base), ...reteCheCade(c, base), ...indietroNelMomentoSbagliato(c, base), ...ricaricaDuranteLUso(c, base)]
    .map((x) => ({ ...x, prova: (s: Sessione) => { s.esatti = new Set(base.esatti); return x.prova(s); } }));

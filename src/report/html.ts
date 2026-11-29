// La pagina dei risultati: un unico file, si apre nel browser senza server.
import { DISPOSITIVI } from '../motore/browser.ts';
import type { Esempio, EsitoCompito, Gravita, NomeDispositivo, Risultato, Segnalazione } from '../tipi.ts';
import { e, secondi } from './comuni.ts';
import { sezionePrestazioni } from './prestazioni.ts';
import { sezioneRobustezza } from './robustezza.ts';

/** Passi, video e foto per rifare il problema. */
function riproduzione(x: Esempio) {
  const r = x.riproduzione;
  if (!r) return '';
  return `<details class="altri"><summary>Come riprodurlo <span class="tenue">(${e(r.conferme)})</span></summary>
    <div class="prova"><ol>${r.passi.map((p) => `<li>${e(p)}</li>`).join('')}</ol>
    ${r.video ? `<video src="${e(r.video)}" controls muted preload="metadata"></video>` : ''}
    ${r.foto ? miniatura(r.foto, 'alla fine della prova') : ''}</div></details>`;
}

const nomeDispositivo = (d: string) => DISPOSITIVI[d as NomeDispositivo]?.etichetta ?? d;
const GRAVITA: Gravita[] = ['alta', 'media', 'bassa'];

const copertura = (r: Risultato): [string, string, string][] => [
  ['Percorsi: tocchi, schermate, scorrimenti, attese', r.compiti.length ? 'fatto' : 'non in questo giro', 'Solo i compiti scritti nel file'],
  ['Visita delle schermate ed errori durante l\'uso', r.schermate.length ? 'fatto' : 'non in questo giro', 'Seguendo i collegamenti, senza premere ogni pulsante'],
  ['Design, caratteri, contrasto, pulsanti piccoli', r.schermate.length ? 'in parte' : 'non in questo giro', 'Regole automatiche; il giudizio sullo stile arriva con l\'esplorazione'],
  r.prestazioni
    ? ['Velocità e ottimizzazione: scatti, blocchi, peso, memoria', 'fatto', 'Solo Chromium rallentato; si misurano i compiti scritti e le schermate elencate']
    : ['Velocità e ottimizzazione: scatti, blocchi, peso, memoria', 'non in questo giro', 'Si misurano con il comando «prestazioni»'],
  r.robustezza
    ? ['Robustezza: doppi tocchi, dati assurdi, rete che cade, indietro, ricarica', 'fatto', 'Sui compiti scritti e sulle schermate elencate']
    : ['Robustezza: doppi tocchi, dati assurdi, rete che cade, indietro, ricarica', 'non in questo giro', 'Si prova con il comando «robustezza»'],
  ['Ogni singolo comando; funzioni mancanti o inutili', 'fase 4', 'Esplorazione con Claude Code: proposte, decidi tu'],
  ['Report finale e confronto prima/dopo', 'fase 5', ''],
  ['App native e telefono vero', 'fase 6', ''],
];

function tabellaCompiti(compiti: EsitoCompito[]) {
  const righe = compiti.map((c) => `<tr>
    <td><a href="#c-${e(c.id)}-${c.dispositivo}">${e(c.nome)}</a></td><td>${e(nomeDispositivo(c.dispositivo))}</td>
    <td><span class="etichetta ${c.riuscito ? 'bene' : 'alta'}">${c.riuscito ? 'riuscito' : 'fallito'}</span></td>
    <td class="n">${c.tocchi}</td><td class="n">${c.caratteri}</td><td class="n">${c.scorrimenti}</td><td class="n">${c.schermate.length}</td>
    <td class="n">${secondi(c.attesaMs)}</td><td class="n">${c.stimaSecondi} s</td></tr>`).join('');
  return `<div class="largo"><table><thead><tr><th>Compito</th><th>Dispositivo</th><th>Esito</th><th class="n">Tocchi</th>
    <th class="n">Caratteri</th><th class="n">Scorrimenti</th><th class="n">Schermate</th><th class="n">Attesa app</th><th class="n">Tempo stimato</th></tr></thead>
    <tbody>${righe}</tbody></table></div>
    <p class="tenue">Il <b>tempo stimato</b> è quello di una persona (1,1 s a tocco, 0,3 s a carattere, 1,2 s per orientarsi in ogni schermata), non quello del robot.
    L'<b>attesa app</b> è il tempo, dopo ogni azione, prima di poter fare quella successiva o di vedere il risultato.</p>`;
}

const miniatura = (foto: string | undefined, testo: string) =>
  foto ? `<figure><a href="${e(foto)}" target="_blank"><img src="${e(foto)}" loading="lazy" alt="${e(testo)}"></a><figcaption>${e(testo)}</figcaption></figure>` : '';

function dettaglioCompito(c: EsitoCompito) {
  const passi = c.passi.filter((p) => p.descrizione !== 'risultato' && p.descrizione !== 'errore')
    .map((p) => `<li class="${p.saltato ? 'tenue' : ''}">${e(p.descrizione)}${p.saltato ? ' · non serviva' : ''}
      ${p.scorrimenti ? ` · <b>${p.scorrimenti} scorrimenti</b>` : ''}${p.attesaMs > 800 ? ` · attesa ${secondi(p.attesaMs)}` : ''}</li>`).join('');
  const finale = c.passi.find((p) => p.descrizione === 'risultato');
  return `<details id="c-${e(c.id)}-${c.dispositivo}" ${c.riuscito ? '' : 'open'}>
    <summary><b>${e(c.nome)}</b> · ${e(nomeDispositivo(c.dispositivo))} ${c.riuscito ? '' : '<span class="etichetta alta">fallito</span>'}</summary>
    ${c.errore ? `<p class="errore">${e(c.errore)}</p>` : ''}<ol>${passi}</ol>${finale ? `<p class="tenue">Risultato visibile dopo ${secondi(finale.attesaMs)}.</p>` : ''}
    ${c.video ? `<video src="${e(c.video)}" controls preload="metadata"></video>` : ''}
    <div class="pellicola">${c.passi.map((p) => miniatura(p.foto, p.descrizione)).join('')}</div></details>`;
}

function scheda(s: Segnalazione) {
  const dove = (lista: string[]) => `${lista.slice(0, 3).join(', ')}${lista.length > 3 ? ` e altre ${lista.length - 3}` : ''}`;
  const riga = (x: Esempio) => `<li>${e(x.testo)} <span class="tenue">· ${e(dove(x.schermate))}${x.foto ? ` · <a href="${e(x.foto)}" target="_blank">foto</a>` : ''}</span>${riproduzione(x)}</li>`;
  const [primi, altri] = [s.esempi.slice(0, 5), s.esempi.slice(5)];
  const esempi = primi.length ? `<ul>${primi.map(riga).join('')}</ul>
    ${altri.length ? `<details class="altri"><summary>Altri ${altri.length} esempi</summary><ul>${altri.map(riga).join('')}</ul></details>` : ''}` : '';
  return `<article class="segnalazione" data-area="${e(s.area)}" data-gravita="${s.gravita}">
    <header><span class="etichetta ${s.gravita}">${s.gravita}</span><span class="etichetta">${e(s.area)}</span>
      <code>${s.schermate.length === 1 ? e(s.schermate[0]) : `${s.schermate.length} schermate`}</code></header>
    <h3>${e(s.titolo)}</h3>${esempi}${s.proposta ? `<p><b>Proposta:</b> ${e(s.proposta)}</p>` : ''}
    <p class="tenue">${s.schermate.length > 1 ? `Dove: ${e(s.schermate.join(', '))}<br>` : ''}${e(s.dispositivi.map(nomeDispositivo).join(', '))} · codice ${s.id}${
      s.foto ? ` · <a href="${e(s.foto)}" target="_blank">vedi la schermata</a>` : ''}</p></article>`;
}

export function pagina(r: Risultato) {
  const conta = (g: Gravita) => r.segnalazioni.filter((s) => s.gravita === g).length;
  const aree = [...new Set(r.segnalazioni.map((s) => s.area))].sort();
  const riusciti = r.compiti.filter((c) => c.riuscito).length;
  const bottoni = (gruppo: string, valori: string[]) =>
    ['tutte', ...valori].map((v, i) => `<button data-gruppo="${gruppo}" data-valore="${e(v)}" aria-pressed="${i === 0}">${e(v)}</button>`).join('');
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Collaudo ${e(r.titolo)}</title><style>
:root{color-scheme:light dark;--sfondo:#f4f5f7;--carta:#fff;--testo:#17181c;--tenue:#5f636d;--bordo:#dfe1e6;--alta:#b3261e;--media:#8a5300;--bassa:#35588f;--bene:#16703a}
@media(prefers-color-scheme:dark){:root{--sfondo:#111215;--carta:#1b1d22;--testo:#ecedf0;--tenue:#a2a6b0;--bordo:#30333b;--alta:#ff8a80;--media:#ffbe5c;--bassa:#9cc0ff;--bene:#5ed68a}}
*{box-sizing:border-box}body{margin:0;background:var(--sfondo);color:var(--testo);font:16px/1.55 system-ui,sans-serif}
main{max-width:1060px;margin:0 auto;padding:32px 20px 80px}h1{font-size:30px;margin:0}h2{font-size:21px;margin:44px 0 12px}h3{font-size:16px;margin:8px 0}
.tenue{color:var(--tenue);font-size:14px}a{color:var(--bassa)}code{font-size:13px;color:var(--tenue)}
.numeri{display:flex;flex-wrap:wrap;gap:12px;margin-top:20px}.numero{background:var(--carta);border:1px solid var(--bordo);border-radius:12px;padding:12px 18px;min-width:140px}
.numero b{display:block;font-size:28px;font-variant-numeric:tabular-nums}
.largo{overflow-x:auto;background:var(--carta);border:1px solid var(--bordo);border-radius:12px}table{border-collapse:collapse;width:100%;font-size:14px}
th,td{padding:9px 12px;text-align:left;border-bottom:1px solid var(--bordo)}tbody tr:last-child td{border:0}.n{text-align:right;font-variant-numeric:tabular-nums}
.etichetta{display:inline-block;border:1px solid currentColor;border-radius:99px;padding:0 9px;font-size:12px;font-weight:600;margin-right:6px;color:var(--tenue)}
.alta{color:var(--alta)}.media{color:var(--media)}.bassa{color:var(--bassa)}.bene{color:var(--bene)}.errore{color:var(--alta)}
details,.segnalazione{background:var(--carta);border:1px solid var(--bordo);border-radius:12px;padding:14px 18px;margin-bottom:10px}summary{cursor:pointer}
.pellicola{display:flex;gap:12px;overflow-x:auto;padding-bottom:8px}figure{margin:0;flex:0 0 180px}figure img{width:100%;border:1px solid var(--bordo);border-radius:10px;display:block}
figcaption{font-size:12px;color:var(--tenue);margin-top:4px}video{max-width:280px;display:block;margin-bottom:12px;border-radius:10px}
.griglia{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}.griglia figure{flex:none}
.primo{text-align:left}th:not(.primo){white-space:normal}td .altri p{margin:4px 0}.barre{padding:8px 14px}.barre div{display:grid;grid-template-columns:minmax(120px,2fr) 3fr auto;gap:12px;align-items:center;padding:3px 0;font-size:13px}.barre span:first-child{overflow-wrap:anywhere}.barre i{display:block;height:10px}.barre u{display:flex;justify-content:flex-end;height:100%;background:var(--bassa);border-radius:4px;overflow:hidden}.barre s{display:block;background:var(--carta);opacity:.65}
.prova{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start;margin-top:8px}.prova ol{margin:0;flex:1 1 260px}.prova video{width:220px;margin:0;border:1px solid var(--bordo)}.prova figure{flex:0 0 150px}ul.prove{padding-left:4px;list-style:none;font-size:14px;overflow-wrap:anywhere}
.filtri{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}button{font:inherit;font-size:13px;border:1px solid var(--bordo);background:var(--carta);color:var(--testo);border-radius:99px;padding:5px 13px;cursor:pointer}
button[aria-pressed=true]{background:var(--testo);color:var(--sfondo)}.segnalazione ul{margin:6px 0;padding-left:20px;font-size:14px;overflow-wrap:anywhere}.altri{border:0;padding:0;margin:0;font-size:14px}
</style></head><body><main>
<h1>Collaudo di ${e(r.titolo)}</h1>
<p class="tenue">${e(new Date(r.quando).toLocaleString('it-IT'))} · versione ${e(r.versione)} · durata ${Math.round(r.durataSecondi / 60)} min · solo ambiente locale con dati finti</p>
<div class="numeri">
  ${r.compiti.length ? `<div class="numero"><b>${riusciti}/${r.compiti.length}</b>compiti riusciti</div>` : ''}
  ${r.schermate.length ? `<div class="numero"><b>${r.schermate.length}</b>visite a schermate</div>` : ''}
  ${GRAVITA.map((g) => `<div class="numero"><b class="${g}">${conta(g)}</b>gravità ${g}</div>`).join('')}
</div>
${r.compiti.length ? `<h2>Compiti</h2>${tabellaCompiti(r.compiti)}${r.compiti.map(dettaglioCompito).join('')}` : ''}
<h2>Segnalazioni</h2>
<p class="tenue">Sono trovate da regole automatiche: vanno valutate, non tutte sono per forza da correggere.</p>
<div class="filtri">${bottoni('gravita', GRAVITA)}</div><div class="filtri">${bottoni('area', aree)}</div>
${r.segnalazioni.map(scheda).join('') || '<p>Nessuna segnalazione.</p>'}
${r.robustezza ? sezioneRobustezza(r.robustezza) : ''}
${r.prestazioni ? sezionePrestazioni(r.prestazioni) : ''}
${r.schermate.length ? '<h2>Schermate visitate</h2>' : ''}
${[...new Set(r.schermate.map((s) => s.dispositivo))].map((d) => `<h3>${e(nomeDispositivo(d))}</h3><div class="griglia">${r.schermate.filter((s) => s.dispositivo === d)
    .map((s) => miniatura(s.foto, `${s.nome} · ${s.utente} · ${secondi(s.prontaMs)} · ${s.comandi} comandi${s.nota ? ` · ${s.nota}` : ''}`)).join('')}</div>`).join('')}
<h2>Cosa è stato controllato</h2>
<div class="largo"><table><thead><tr><th>Controllo</th><th>Stato</th><th>Note</th></tr></thead><tbody>
${copertura(r).map(([a, b, c]) => `<tr><td>${e(a)}</td><td>${e(b)}</td><td class="tenue">${e(c)}</td></tr>`).join('')}</tbody></table></div>
${r.richiesteBloccate.length ? `<p class="tenue">Indirizzi esterni bloccati dal Collaudatore: ${e(r.richiesteBloccate.join(', '))}</p>` : ''}
</main><script>
const scelta={gravita:'tutte',area:'tutte'};
for(const b of document.querySelectorAll('button[data-gruppo]'))b.onclick=()=>{scelta[b.dataset.gruppo]=b.dataset.valore;
for(const x of document.querySelectorAll('button[data-gruppo="'+b.dataset.gruppo+'"]'))x.setAttribute('aria-pressed',x===b);
for(const a of document.querySelectorAll('.segnalazione'))a.hidden=Object.entries(scelta).some(([k,v])=>v!=='tutte'&&a.dataset[k]!==v)};
</script></body></html>`;
}

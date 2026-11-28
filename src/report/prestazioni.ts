// La parte del report dedicata alle prestazioni.
import { colpa, descriviAnimazione, SOGLIE } from '../controlli/prestazioni.ts';
import type { Prestazioni } from '../prestazioni/tipi.ts';
import { e, secondi } from './comuni.ts';

const voto = (valore: number, [buono, scarso]: readonly [number, number]) => (valore > scarso ? 'alta' : valore > buono ? 'media' : 'bene');
const cella = (testo: string, classe = '') => `<td class="n ${classe}">${testo}</td>`;
const tabella = (colonne: string[], righe: string[]) =>
  `<div class="largo"><table><thead><tr>${colonne.map((c, i) => `<th${i ? '' : ' class="primo"'}>${e(c)}</th>`).join('')}</tr></thead><tbody>${righe.join('')}</tbody></table></div>`;

function tocchi(p: Prestazioni) {
  if (!p.tocchi.length) return '';
  const righe = p.tocchi.map((t) => {
    const dettagli = [
      colpa(t.colpevoli, 3) && `<b>Il tempo va in:</b> ${e(colpa(t.colpevoli, 3))}`,
      t.animazioni.length && `<b>In movimento:</b> ${t.animazioni.slice(0, 4).map((a) => e(descriviAnimazione(a))).join('<br>')}`,
    ].filter(Boolean).join('<br>');
    return `<tr><td><b>${e(t.passo)}</b><br><span class="tenue">${e(t.compito)} · ${e(t.schermata)}</span>
      ${dettagli ? `<details class="altri"><summary>perché</summary><p class="tenue">${dettagli}</p></details>` : ''}</td>
      ${t.rispostaMs === null ? cella('&lt;16 ms', 'bene') : cella(`${t.rispostaMs} ms`, voto(t.rispostaMs, SOGLIE.risposta))}
      ${cella(t.passo.startsWith('scrivi') ? '—' : t.prontaMs >= 14_000 ? 'non si ferma' : secondi(t.prontaMs))}${cella(`${t.bloccoMs} ms`, voto(t.bloccoMs, SOGLIE.blocco))}
      ${cella(`${t.inRitardoPct}%`, voto(t.inRitardoPct, SOGLIE.ritardo))}${cella(`${t.peggioreMs} ms`, voto(t.peggioreMs, SOGLIE.fotogramma))}</tr>`;
  });
  return `<h3>Tocchi</h3>${tabella(['Azione', 'Risposta', 'Tutto fermo dopo', 'Bloccata per', 'Fotogrammi in ritardo', 'Peggiore'], righe)}
    <p class="tenue"><b>Risposta</b>: dal tocco alla prima immagine che lo mostra (buono fino a 200 ms). <b>Tutto fermo dopo</b>: fino all'ultimo cambiamento
    sullo schermo, comprese attese del server (non ha senso mentre si scrive). <b>Fotogrammi in ritardo</b>: quelli arrivati dopo più di 25 ms mentre l'app lavorava.</p>`;
}

function schermate(p: Prestazioni) {
  if (!p.schermate.length) return '';
  const righe = p.schermate.map((s) => `<tr><td>${e(s.nome)} <span class="tenue">· ${e(s.utente)}${s.limite ? ` · ${e(s.limite)}` : ''}</span></td>
    ${cella(secondi(s.contenutoPrincipaleMs), voto(s.contenutoPrincipaleMs, SOGLIE.contenuto))}
    ${cella(`${s.bloccoMs} ms`, voto(s.bloccoMs, [300, 600]))}${cella(s.spostamento.toFixed(2).replace('.', ','), voto(s.spostamento, SOGLIE.spostamento))}
    ${cella(String(s.richiesteApi))}${cella(String(s.nodi))}${cella(`${s.lavoroDaFermoPct}%`, voto(s.lavoroDaFermoPct, [10, 25]))}
    ${s.scorrimento ? cella(`${s.scorrimento.inRitardoPct}%`, voto(s.scorrimento.inRitardoPct, SOGLIE.ritardo)) : cella('—')}</tr>`);
  return `<h3>Schermate</h3>${tabella(['Schermata', 'Contenuto', 'Bloccata', 'Salti', 'Richieste', 'Elementi', 'Lavoro da ferma', 'Scorrimento in ritardo'], righe)}`;
}

function peso(p: Prestazioni) {
  const aperture = p.aperture.map((a) => `<tr><td>${e(a.schermata)} <span class="tenue">· ${e(a.utente)}</span></td>
    ${cella(secondi(a.primoContenutoMs))}${cella(secondi(a.contenutoPrincipaleMs), voto(a.contenutoPrincipaleMs, SOGLIE.contenuto))}
    ${cella(`${a.kb} KB`)}${cella(String(a.richieste))}</tr>`);
  const s = p.peso;
  const parti = s?.parti.slice(0, 12) ?? [];
  const massimo = Math.max(1, ...parti.map((x) => x.kb));
  return `<h3>Prima apertura</h3>${aperture.length ? tabella(['Schermata', 'Primo contenuto', 'Contenuto principale', 'Scaricati', 'Richieste'], aperture) : ''}
    <p class="tenue">Cache vuota, ${e(p.rete)}.</p>
    ${s ? `<h3>Peso dell'app</h3><p><b>${s.kbRete} KB</b> scaricati aprendo «${e(s.schermata)}» (${s.perTipo.map((t) => `${e(t.tipo)} ${t.kb} KB`).join(', ')}).
      Del codice (${s.kbCodice} KB non compressi) il <b>${s.codiceNonUsatoPct}%</b> in quel momento non viene usato.</p>
      <div class="largo barre">${parti.map((x) => `<div><span>${e(x.nome)}</span><i><u style="width:${Math.round((100 * x.kb) / massimo)}%"><s style="width:${x.nonUsatoPct}%"></s></u></i><span class="n">${x.kb} KB · ${x.nonUsatoPct}% non usato</span></div>`).join('')}</div>
      <p class="tenue">La parte chiara di ogni barra è codice non usato all'avvio.${s.conMappe ? '' : ' Mancano le source map: i nomi sono quelli dei file compressi.'}</p>` : ''}`;
}

export function sezionePrestazioni(p: Prestazioni) {
  const memoria = p.memoria.map((m) => `<li>${e(m.utente)}: ${m.mbInizio} → ${m.mbFine} MB, elementi ${m.nodiInizio} → ${m.nodiFine}, ascoltatori ${m.ascoltatoriInizio} → ${m.ascoltatoriFine}
    <span class="tenue">(${m.giri} giri tra ${m.schermate} schermate)</span></li>`).join('');
  return `<h2>Prestazioni</h2>
    <p class="tenue">Chromium con il processore rallentato ${p.rallentamento} volte (un telefono medio); valore centrale di ${p.ripetizioni} prove. Servono a confrontare
    prima e dopo: su un telefono vero i numeri cambiano.</p>
    ${p.avviso ? `<p class="errore">${e(p.avviso)}</p>` : ''}
    ${tocchi(p)}${peso(p)}${schermate(p)}
    ${memoria ? `<h3>Memoria navigando a lungo</h3><ul>${memoria}</ul>` : ''}
    ${p.tracce.length ? `<h3>Tracce registrate</h3><ul>${p.tracce.map((t) => `<li><a href="${e(t.file)}" download>${e(t.compito)}</a></li>`).join('')}</ul>
      <p class="tenue">Si aprono in Chrome: Strumenti per sviluppatori → Prestazioni → carica profilo.</p>` : ''}
    ${p.errori.length ? `<h3>Non misurato</h3><ul>${p.errori.map((x) => `<li class="errore">${e(x)}</li>`).join('')}</ul>` : ''}`;
}

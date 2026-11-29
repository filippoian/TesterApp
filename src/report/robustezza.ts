// La parte del report dedicata alle prove dell'utente cattivo: cosa è stato provato e com'è andata.
import { CATEGORIE, type Categoria, type EsitoProva, type Robustezza } from '../robustezza/tipi.ts';
import { e } from './comuni.ts';

export function sezioneRobustezza(r: Robustezza) {
  const categorie = (Object.keys(CATEGORIE) as Categoria[]).filter((c) => r.prove.some((p) => p.categoria === c));
  const quante = (lista: EsitoProva[], esito: EsitoProva['esito']) => lista.filter((p) => p.esito === esito).length;
  const righe = categorie.map((c) => {
    const lista = r.prove.filter((p) => p.categoria === c);
    return `<tr><td>${e(CATEGORIE[c])}</td><td class="n">${lista.length}</td><td class="n bene">${quante(lista, 'superata')}</td>
      <td class="n ${quante(lista, 'problema') ? 'alta' : ''}">${quante(lista, 'problema')}</td><td class="n">${quante(lista, 'non valutata')}</td></tr>`;
  }).join('');
  const voce = (p: EsitoProva) => `<li><span class="${p.esito === 'superata' ? 'bene' : p.esito === 'problema' ? 'alta' : 'tenue'}">${p.esito === 'superata' ? '✓' : p.esito === 'problema' ? '✗' : '–'}</span>
    <b>${e(p.dove)}</b> · ${e(p.titolo)} <span class="tenue">· ${e(p.dispositivo)}${p.nota ? ` · ${e(p.nota)}` : ''}${
    p.problemi.length ? ` · ${e(p.problemi.map((x) => x.titolo).join('; '))}` : ''}${p.video ? ` · <a href="${e(p.video)}" target="_blank">video</a>` : ''}</span></li>`;
  return `<h2>Utente cattivo</h2>
    ${r.daFinire ? '<p class="errore">Giro non finito: mancano ancora delle prove.</p>' : ''}
    <div class="largo"><table><thead><tr><th>Cosa</th><th class="n">Prove</th><th class="n">Superate</th><th class="n">Con problemi</th><th class="n">Non valutate</th></tr></thead><tbody>${righe}</tbody></table></div>
    <p class="tenue">I problemi, con passi e video, sono nell'elenco delle segnalazioni. «Non valutata» significa che la prova non si è potuta fare o giudicare.
    Ogni prova con un problema viene ripetuta una volta: «1 volta su 2» indica un difetto che non si presenta sempre, oppure un falso allarme.</p>
    ${categorie.map((c) => `<details><summary>${e(CATEGORIE[c])}: tutte le prove</summary><ul class="prove">${r.prove.filter((p) => p.categoria === c).map(voce).join('')}</ul></details>`).join('')}
    ${r.errori.length ? `<h3>Non provato</h3><ul>${r.errori.map((x) => `<li class="errore">${e(x)}</li>`).join('')}</ul>` : ''}`;
}

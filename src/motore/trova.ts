// Trova gli elementi come li trova una persona: per il nome che si legge (o che legge lo screen reader).
// Se un compito non trova un pulsante per nome, spesso è il pulsante ad avere un'etichetta poco chiara.
import type { Locator, Page } from 'playwright';

export type Genere = 'tocco' | 'campo' | 'testo';

function candidati(pagina: Page, nome: string, genere: Genere, soloEsatto: boolean): Locator[] {
  const lista: Locator[] = [];
  for (const exact of soloEsatto ? [true] : [true, false]) {
    if (genere === 'tocco') {
      for (const ruolo of ['button', 'link', 'tab', 'radio', 'checkbox', 'switch', 'menuitem'] as const) {
        lista.push(pagina.getByRole(ruolo, { name: nome, exact }));
      }
      lista.push(pagina.getByLabel(nome, { exact }), pagina.getByText(nome, { exact }));
    } else if (genere === 'campo') {
      const campi = pagina.locator('input, textarea, select, [contenteditable="true"]');
      lista.push(pagina.getByLabel(nome, { exact }).and(campi), pagina.getByPlaceholder(nome, { exact }));
    } else {
      lista.push(pagina.getByText(nome, { exact }));
    }
  }
  return lista;
}

/** Il primo elemento visibile con quel nome, entro il tempo dato; altrimenti null. */
export async function trova(pagina: Page, nome: string, genere: Genere, massimoMs: number, soloEsatto = false) {
  const fine = Date.now() + massimoMs;
  const lista = candidati(pagina, nome, genere, soloEsatto);
  do {
    for (const candidato of lista) {
      const visibili = candidato.filter({ visible: true });
      const quanti = await visibili.count().catch(() => 0);
      if (quanti) return { elemento: visibili.first(), quanti };
    }
    await pagina.waitForTimeout(50);
  } while (Date.now() < fine);
  return null;
}

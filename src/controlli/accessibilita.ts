// Contrasto, etichette e altre regole WCAG, controllate con axe-core.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from 'playwright';
import type { Gravita, Trovata } from '../tipi.ts';

const richiedi = createRequire(import.meta.url);
const SORGENTE = readFileSync(richiedi.resolve('axe-core/axe.min.js'), 'utf8');
const ITALIANO = JSON.parse(readFileSync(richiedi.resolve('axe-core/locales/it.json'), 'utf8')) as object;

const GRAVITA: Record<string, Gravita> = { critical: 'alta', serious: 'media', moderate: 'bassa', minor: 'bassa' };

export async function controllaAccessibilita(pagina: Page, solo?: string[]): Promise<Trovata[]> {
  // Si valuta il codice come espressione: così non lo ferma la Content Security Policy della pagina
  await pagina.evaluate(SORGENTE);
  const violazioni = await pagina.evaluate(async ({ lingua, solo }) => {
    const axe = (window as unknown as { axe: any }).axe;
    axe.configure({ locale: lingua });
    const esito = await axe.run(document, {
      runOnly: solo ? { type: 'rule', values: solo } : { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      // Regola sperimentale: segnala anche i numerini dei contatori, troppo rumore
      rules: { 'label-content-name-mismatch': { enabled: false } },
    });
    return esito.violations.map((v: any) => ({
      id: v.id as string,
      impatto: (v.impact ?? 'minor') as string,
      titolo: v.help as string,
      esempi: v.nodes.map((n: any) => {
        const el = document.querySelector(n.target[0]) as HTMLElement | null;
        const testo = (el?.getAttribute('aria-label') || el?.innerText || n.target.join(' ')).replace(/\s+/g, ' ').trim().slice(0, 50);
        const c = n.any?.[0]?.data;
        return c?.contrastRatio ? `«${testo}» contrasto ${c.contrastRatio}:1 (serve ${c.expectedContrastRatio}), ${c.fgColor} su ${c.bgColor}` : `«${testo}»`;
      }) as string[],
    }));
  }, { lingua: ITALIANO, solo });
  return violazioni.map((v: { id: string; impatto: string; titolo: string; esempi: string[] }) => ({
    regola: `axe-${v.id}`,
    area: v.id === 'color-contrast' ? 'design' : 'accessibilità',
    gravita: GRAVITA[v.impatto] ?? 'bassa',
    titolo: v.id === 'color-contrast' ? 'Contrasto troppo basso tra testo e sfondo' : v.titolo,
    proposta: v.id === 'color-contrast' ? 'Scurire il testo o lo sfondo finché il rapporto raggiunge il minimo indicato.' : undefined,
    esempi: v.esempi,
  }));
}

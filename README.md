# Collaudatore

Un tester automatico per app web usate dal telefono: esegue i compiti di un utente, visita le schermate,
misura, segnala problemi e propone miglioramenti. Funziona **solo su app avviate sul proprio computer,
con dati finti**.

## Cosa fa oggi e cosa manca

| Area | Stato |
|---|---|
| Compiti utente: tocchi, caratteri, scorrimenti, schermate, attese, passi in più | ✅ fase 1 |
| Visita di tutte le schermate (anche scoperte dai collegamenti), errori e richieste fallite | ✅ fase 1 |
| Design, caratteri, contrasto (anche tema scuro), pulsanti piccoli, accessibilità | ✅ regole automatiche |
| Velocità e ottimizzazione: scatti, blocchi, spostamenti di pagina, peso (CPU rallentata 4×) | ⏳ fase 2 |
| Robustezza: doppi tocchi, dati assurdi, campi vuoti, rete che cade, indietro e ricarica | ⏳ fase 3 |
| Ogni singolo comando, stile, funzioni utili mancanti e funzioni inutili (con Claude Code) | ⏳ fase 4 |
| Report completo con confronto prima/dopo | ⏳ fase 5 |
| App native iOS/Android (Maestro), temperatura e batteria | ⏳ fase 6 |

## Installazione

Serve Node 24.

```sh
npm install
npx playwright install chromium webkit
```

## Uso

```sh
npm run percorsi -- esempio                      # prova con l'app di esempio inclusa
npm run percorsi -- <bersaglio>                  # compiti e schermate, iPhone e Android
npm run percorsi -- <bersaglio> --compito <id> --dispositivo iphone --senza-schermate
npm run percorsi -- <bersaglio> --visibile       # guarda il browser mentre lavora
```

I risultati vanno in `risultati/<bersaglio>/<data>_<versione>/`: `report.html` (si apre nel browser),
`dati.json`, le foto e il video dei compiti falliti.

## Aggiungere un'app

Crea `bersagli/<nome>/` (l'esempio in `bersagli/esempio/` è il modello). Queste cartelle restano sul tuo
computer: git ignora tutto tranne l'esempio.

| File | Contenuto |
|---|---|
| `bersaglio.yaml` | indirizzo locale, dispositivi, utenti di prova, schermate |
| `compiti.yaml` | i compiti, passo per passo |
| `ambiente.ts` | avvia l'app (database, dati finti, server) e dice come spegnerla |

Un compito:

```yaml
- id: aggiungi
  nome: Aggiungi una cosa alla lista
  utente: nessuno
  inizio: /
  passi:
    - scrivi: { campo: Cosa serve, testo: "Pane {unico}" }
    - tocca: Aggiungi
  riuscito_se: { testo: "Pane {unico}" }
```

- Azioni: `tocca`, `scrivi`, `scegli` (menu a tendina), `attendi`. Con `facoltativo: true` il passo si esegue
  solo se l'elemento compare.
- I nomi sono quelli che si leggono sullo schermo (o che legge lo screen reader).
- `{unico}` cambia a ogni giro; `{utente.email}` e `{utente.password}` vengono da `bersaglio.yaml`.

Per entrare con un utente: `accesso: { percorso: /api/... }`, una richiesta POST con `email` e `password`.

## Sicurezza

- Sono ammessi solo indirizzi di questo computer, e non esiste un'opzione per disattivare il controllo.
- Il browser blocca ogni richiesta verso l'esterno.
- I server dell'app si avviano con `src/ambiente/rete-chiusa.ts`: niente connessioni esterne, e i servizi a
  pagamento si sostituiscono con risposte finte.
- Le chiavi presenti nell'ambiente di chi lancia non passano all'app collaudata.

## Limiti

- WebKit di Playwright non è un iPhone: tastiera, microfono, bordi dello schermo e gesti di sistema vanno
  provati sul telefono vero.
- I tempi sono misurati su un computer: servono per confrontare prima e dopo.
- Le segnalazioni automatiche sono indizi da valutare, non ordini.

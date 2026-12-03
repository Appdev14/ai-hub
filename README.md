# ai-hub

Prototyp lokálního chatu nad AI CLI (Claude Code, Codex) na jednom místě. TypeScript, Effect 4, React, Oxlint.

## Spuštění

Potřebuje Node 22.12+ a aspoň jedno přihlášené CLI (`claude` nebo `codex`). API klíče se nezadávají, používá se přihlášení CLI. Bez nich jde appku vyzkoušet s providerem **Demo**.

```sh
npm install
npm start          # build UI + server na http://127.0.0.1:4317
```

Vývoj ve dvou terminálech: `npm run dev:server` a `npm run dev:web` (http://127.0.0.1:5173).

Kontrola: `npm run check` (typecheck, Oxlint, testy, build).

## Co umí

- Výběr AI a modelu pro každý thread, i uprostřed konverzace.
- Průběžný výpis odpovědi, stav (čeká / přemýšlí / píše), časomíra a tokeny za odpověď i za thread.
- Přerušení tlačítkem nebo `Esc`: proces CLI se ukončí.
- Zpráva odeslaná během odpovědi čeká ve frontě a odejde po dokončení. Po přerušení nebo chybě se vrátí do pole.
- Thready: **Otevřené** a **Uzavřené** (Settle / Znovu otevřít), smazání.
- Nastavení: výchozí AI a model, systémový prompt, klávesa pro odeslání, vzhled.

## Jak to funguje

`src/server` je Effect server, který pro každý tah spustí CLI jako podproces a posílá události do prohlížeče přes SSE. `src/web` je React klient, `src/shared` společná schémata.

Konverzace se v CLI navazuje přes `--resume`. Po přerušení, chybě nebo přepnutí AI se začne nová session a dosavadní historie se pošle jako text.

Data jsou v `~/.local/share/ai-hub/data.json` (jinam přes `AI_HUB_DATA`, port přes `PORT`).

## Bezpečnost

- Server poslouchá jen na `127.0.0.1` a kontroluje `Host`, `Origin` a `Content-Type`.
- Claude běží bez nástrojů, MCP serverů a hooků.
- Codex běží v read-only sandboxu. I tak v něm může číst soubory na disku.
- Server nemá přihlašování. Nevystavuj ho do sítě.

## Omezení prototypu

- Codex (`codex exec`) neposílá odpověď po částech, objeví se až celá zpráva.
- U přerušené odpovědi CLI neuvedou konečný počet tokenů.
- Fronta zpráv žije jen v otevřené kartě prohlížeče.
- Oxlint je připnutý na 1.94.0, novější binárky padají na procesorech bez AVX2.

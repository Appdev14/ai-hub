# ai-hub

Lokální webové rozhraní pro **Claude Code** a **Codex** na jednom místě. Obě CLI běží jako plnohodnotní agenti: spouštějí příkazy, čtou a upravují soubory, používají tvoje nastavení, MCP servery, `CLAUDE.md` / `AGENTS.md` a přihlášení. TypeScript, Effect 4, React, Oxlint.

## Spuštění

Potřebuje Node 22.12+ a přihlášené `claude` nebo `codex`. Bez nich jde UI vyzkoušet s providerem **Demo** (zpráva `/tool` ukáže schvalování).

```sh
npm install
npm start
```

Server vypíše odkaz s tokenem (`http://127.0.0.1:4317/api/login?token=…`). Otevři ho jednou, prohlížeč si token zapamatuje.

Vývoj ve dvou terminálech: `npm run dev:server` a `npm run dev:web`. Kontrola: `npm run check`.

## Co umí

- Výběr AI a modelu pro každý thread.
- Pracovní složka a režim oprávnění pro každý thread.
- Žádosti o schválení příkazů a úprav, otázky od agenta, „Povolit pro tento chat“.
- Průběžný text, volání nástrojů s výstupem, stav, časomíra a tokeny.
- Přerušení tlačítkem nebo `Esc` ukončí CLI i běžící příkaz. Konverzace pak pokračuje v téže session.
- Fronta zprávy během odpovědi, otevřené a uzavřené thready, nastavení.

## Oprávnění

| Režim | Claude Code (`permissionMode`) | Codex (schvalování / sandbox) |
| --- | --- | --- |
| Plánování / Jen čtení | `plan` | `never` / `read-only` |
| Ptát se před akcí (výchozí) | `default` | `untrusted` / `workspace-write` |
| Úpravy bez ptaní / Auto | `acceptEdits` | `on-request` / `workspace-write` |
| Plný přístup | `bypassPermissions` | `never` / `danger-full-access` |

Chování odpovídá samotným CLI. Co máš povolené ve svém nastavení Claude Code, projde bez dotazu i v režimu „Ptát se“, a bezpečné příkazy pro čtení CLI také neschvalují.

„Povolit pro tento chat“ si pamatuje server (příkazy přesně, ostatní nástroje podle názvu) do restartu nebo změny režimu.

## Jak to funguje

Claude běží přes Claude Agent SDK nad nainstalovaným `claude`, Codex přes `codex app-server`. Na každý tah se spustí proces ve vlastní skupině, aby ho šlo celý ukončit. Události jdou do prohlížeče přes SSE.

Data jsou v `~/.local/share/ai-hub/` (jinam přes `AI_HUB_DATA`, port přes `PORT`).

## Bezpečnost

Server umí spustit na počítači cokoli. Poslouchá jen na `127.0.0.1`, vyžaduje token (soubor `token` v datové složce) a kontroluje `Host`, `Origin` a `Content-Type`. Nevystavuj ho do sítě.

## Omezení prototypu

- Slash příkazy, přílohy a obrázky v UI nejsou.
- Příkazy spuštěné na pozadí neběží dál po skončení tahu.
- Fronta zpráv žije jen v otevřené kartě prohlížeče.
- Oxlint je připnutý na 1.94.0, novější binárky padají na procesorech bez AVX2.

# ai-hub

Lokální webové rozhraní pro **Claude Code** a **Codex** na jednom místě. Obě CLI běží jako plnohodnotní agenti: spouštějí příkazy, čtou a upravují soubory, používají tvoje nastavení, MCP servery, `CLAUDE.md` / `AGENTS.md` a přihlášení. TypeScript, Effect 4, React, Oxlint.

## Spuštění

Potřebuje Node 22.12+ a přihlášené `claude` nebo `codex`. Bez nich jde UI vyzkoušet s providerem **Demo** (zpráva `/tool` ukáže schvalování).

```sh
npm install
npm start
```

Server vypíše odkaz s tokenem (`http://127.0.0.1:4317/api/login?token=…`). Otevři ho jednou, prohlížeč si token zapamatuje.

### Electron

```sh
npm run electron
```

Okno nad stejným serverem (běžící použije, jinak ho spustí). Zatím jen vývojové spuštění, bez balíčkování. Ubuntu navíc chce jednou nastavit sandbox:

```sh
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

Vývoj ve dvou terminálech: `npm run dev:server` a `npm run dev:web`. Kontrola: `npm run check`.

## Co umí

- Tlačítko `+` přidá lokální složku, `+` u složky v ní založí thread. Složka je pracovním adresářem agenta.
- Pro každý thread AI, konkrétní model, effort a režim oprávnění. Seznam modelů a úrovní se při startu čte z CLI.
- Panel dole má **History**: uzavřené thready a všechny konverzace z Claude Code na tomto počítači, i ty z terminálu. Konverzace se načte po rozkliknutí, „Znovu otevřít“ naváže na stejnou Claude session. Do souborů Claude appka sama nezapisuje ani z nich nemaže.
- Otevřený thread uzavřeš fajfkou v panelu. Hledání podle jména složky najde i uzavřené.
- Během odpovědi běží animovaný duch (`dusik_animace.svg`), při přemýšlení dvakrát rychleji.
- `#` nabídne issues z GitHub repozitáře složky. Vybrané číslo se zvýrazní a model k němu dostane název a odkaz. `Esc` nechá `#` jako obyčejný text. Potřebuje přihlášené `gh`.
- Náhledy příloh: obrázky, PDF, text a kód, kancelářské dokumenty (převádí LibreOffice).
- Žádosti o schválení příkazů a úprav, otázky od agenta, „Povolit pro tento chat“.
- Průběžný text, volání nástrojů s výstupem, stav, časomíra a tokeny.
- Přerušení tlačítkem nebo `Esc` ukončí CLI i běžící příkaz. Konverzace pak pokračuje v téže session.
- Fronta zprávy během odpovědi, nastavení.
- `/` otevře nabídku příkazů (šipky, `Tab`/`Enter`, `Esc`). Claude: vše, co hlásí CLI. Codex: tvoje skilly, `/compact` a `/review`.
- Přílohy: tlačítko, přetažení nebo vložení ze schránky, 10 souborů po 20 MB.
- Hledání v otevřených i uzavřených chatech (`Ctrl+K`), bez ohledu na diakritiku.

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

- Příkazy Claude Code, které fungují jen v interaktivním terminálu, v nabídce nejsou nebo nic neudělají.
- Nahrané, ale neodeslané přílohy zůstanou na disku do smazání chatu.
- Nabídka `#` bere nejvýš 200 issues, bez pull requestů.
- Odebrání složky její thready jen uzavře, zůstanou v History.
- History obsahuje jen Claude Code, konverzace Codexu se neimportují. V neotevřených konverzacích se hledá podle názvu a složky, ne v textu zpráv.
- Smazaný thread se v History už neukáže, přepis na disku ale zůstane.
- Pokud Codex hlásí `bwrap: loopback: Failed RTM_NEWADDR`, jeho sandbox blokuje AppArmor (`kernel.apparmor_restrict_unprivileged_userns`). Týká se to i Codexu v terminálu.
- Příkazy spuštěné na pozadí neběží dál po skončení tahu.
- Fronta zpráv žije jen v otevřené kartě prohlížeče.
- Oxlint je připnutý na 1.94.0, novější binárky padají na procesorech bez AVX2.

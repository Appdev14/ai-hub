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

- **Projekty** jsou lokální složky (pracovní adresář agenta). Nový thread založíš u projektu, nebo bez něj: pak dostane vlastní složku `YYYY-MM-DD-první-slova-id` v datové složce. Projekt jde připnout, archivovat a přesunout; zmizelou složku appka pozná a nabídne „Najít adresář“.
- **Stav threadu se odvozuje z časů, ne ze stavového pole.** Sidebar řadí do sekcí Pinned, Active a Settled, Working a Snoozed jsou sbalené skupiny. Settle thread uklidí (shodí pin i snooze), snooze ho schová do zvoleného času a před ním probudí, když agent potřebuje schválení, odpověď nebo selže. Každou změnu jde vrátit toastem „Zpět“ (`Ctrl+Z`). Pinned se přeskupují tažením.
- Prázdný thread je koncept: nový thread znovu použije poslední prázdný, projekt jde měnit, dokud se nic neodešle.
- Pro každý thread AI, konkrétní model, effort a režim oprávnění. Seznam modelů a úrovní se při startu čte z CLI.
- Odznaky v sidebaru: čeká na schválení, otázka agenta, pracuje, selhalo, nové (nepřečtená odpověď) a „Woke“ po probuzení ze snoozu. Otevření threadu je vymaže.
- Zkratky: `Ctrl+N` nový thread v aktuálním projektu, `Ctrl+Alt+N` bez projektu, `Ctrl+K` hledání, `Ctrl+B` sidebar, `Ctrl+Shift+S` settle, `Esc` zastaví běžící tah.
- Během odpovědi běží animovaný duch (`dusik_animace.svg`), při přemýšlení dvakrát rychleji.
- `#` nabídne issues z GitHub repozitáře složky. Vybrané číslo se zvýrazní a model k němu dostane název a odkaz. `Esc` nechá `#` jako obyčejný text. Potřebuje přihlášené `gh`.
- Náhledy příloh: obrázky, PDF, text a kód, kancelářské dokumenty (převádí LibreOffice).
- Žádosti o schválení příkazů a úprav, otázky od agenta, „Povolit pro tento chat“.
- Průběžný text, volání nástrojů s výstupem, stav, časomíra a tokeny.
- Přerušení tlačítkem nebo `Esc` ukončí CLI i běžící příkaz. Konverzace pak pokračuje v téže session.
- Fronta zprávy během odpovědi, nastavení.
- `/` otevře nabídku příkazů (šipky, `Tab`/`Enter`, `Esc`). Claude: vše, co hlásí CLI. Codex: tvoje skilly, `/compact` a `/review`.
- Přílohy: tlačítko, přetažení nebo vložení ze schránky, 10 souborů po 20 MB.
- Hledání v threadech (`Ctrl+K`) v názvech i textu zpráv, bez ohledu na diakritiku.
- Nastavení je modální okno (výchozí model, effort a oprávnění, vzhled, projekty, archiv) a ukládá se hned.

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

Data jsou v `~/.local/share/ai-hub/` (jinam přes `AI_HUB_DATA`, port přes `PORT`). Formát má číslo verze: starý `data.json` se přejmenuje na `.bak` a převezmou se jen nastavení. Slovník pojmů je v [GLOSSARY.md](GLOSSARY.md).

## Bezpečnost

Server umí spustit na počítači cokoli. Poslouchá jen na `127.0.0.1`, vyžaduje token (soubor `token` v datové složce) a kontroluje `Host`, `Origin` a `Content-Type`. Nevystavuj ho do sítě.

## Omezení prototypu

- Příkazy Claude Code, které fungují jen v interaktivním terminálu, v nabídce nejsou nebo nic neudělají.
- Nahrané, ale neodeslané přílohy zůstanou na disku do smazání chatu.
- Nabídka `#` bere nejvýš 200 issues, bez pull requestů.
- Konverzace z terminálového Claude Code se do appky neimportují (historie z verze 1 je pryč, stará data zůstala v `.bak`).
- Časovač snoozu běží na serveru po 15 s, probuzení tedy může přijít s až takovým zpožděním.
- Systémové notifikace, odznak aplikace, paleta příkazů a úzké rozložení jsou mimo rozsah tohoto redesignu.
- Pokud Codex hlásí `bwrap: loopback: Failed RTM_NEWADDR`, jeho sandbox blokuje AppArmor (`kernel.apparmor_restrict_unprivileged_userns`). Týká se to i Codexu v terminálu.
- Příkazy spuštěné na pozadí neběží dál po skončení tahu.
- Fronta zpráv žije jen v otevřené kartě prohlížeče.
- Oxlint je připnutý na 1.94.0, novější binárky padají na procesorech bez AVX2.

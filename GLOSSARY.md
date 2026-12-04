# AI Hub

Pojmy pro pracovní prostředí a vykonávání práce pomocí AI agentů.

## Language

**Workspace**:
Samostatné pracovní prostředí s vlastními MCPs, skills, webhook pipelines, issues, členstvím uživatelů a workery.

**Lokální workspace**:
Workspace jednoho vlastníka provozovaný v klientovi, jehož data jsou uložená v uživatelově počítači. Po zavření klienta přestává řídit spouštění nových úloh.

**Serverový workspace**:
Workspace provozovaný na serveru, ke kterému se uživatelé připojují klientem. Jeho řízení práce pokračuje i po zavření klienta.

**Worker**:
Připojený proces, který vykonává práci workspace prostřednictvím agenta. Může běžet na jiném zařízení než samotný workspace.

**Agent**:
AI vykonavatel pracující uvnitř workeru na zadané úloze.

**Webhook pipeline**:
Automatický postup spuštěný přijetím webhook události. Může vytvářet issues, zadávat práci agentům a ukládat výsledky.

**Issue**:
Zadání práce pro člověka nebo agenta, které existuje nezávisle na jednotlivých pokusech o vyřešení.

**Běh agenta**:
Konkrétní spuštění agenta s vlastním průběhem a výsledkem. Jedno issue může mít více běhů.

**Thread**:
Konverzace uživatele s agentem, která se vede a uklízí jako jeden celek. Je zařazena právě v jedné sekci: Pinned, Active, Snoozed nebo Settled. Thread, který čeká na uživatele, je v Active.

**Active**:
Výchozí sekce threadu, který není připnutý, uspaný ani uzavřený.

**Pinned**:
Thread připnutý nad ostatní. Připnutí ruší Snoozed i Settled a připnutý thread zůstává v Pinned, i když agent pracuje.

**Working**:
Stav threadu, ve kterém agent právě pracuje. Nepřipnuté thready ve stavu Working jsou v Active na vlastní polici.

**Snooze / Snoozed**:
Ruční uspání threadu na zvolenou dobu. Uspaný thread je z hlavního seznamu schovaný, dokud neuplyne čas, nebo ho uživatel nevrátí zpět. Agent v něm pracuje dál.

**Woke**:
Značka threadu, který se po Snooze vrátil sám (čas uplynul, nebo agent potřebuje uživatele). Trvá, dokud ho uživatel neotevře.

**Settle / Settled**:
Uzavření threadu jako hotového. Konverzace se nemaže a lze ji vrátit zpět.

**Project**:
Pojmenovaný odkaz na adresář na disku. Thread v něm pracuje a zůstává v něm po celý život; projekt nemá vlastní MCPs, skills ani členy.
_Avoid_: Složka, folder

**Thread bez projektu**:
Thread, který nepatří do žádného projektu a pracuje ve vlastním adresáři jen pro sebe.
_Avoid_: Scratch chat

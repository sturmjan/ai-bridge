# Bezpečnost - AI Bridge

> [!CAUTION]
> AI Bridge umožňuje programu na druhém konci HTTP požadavku řídit AI agenta na tvém počítači. S **plným** klíčem je to totéž jako předat svůj uživatelský účet. Než někomu dáš klíč, přečti si tuhle stránku.

## Jak je to postavené

```mermaid
flowchart LR
  A[Volající] -->|Bearer klíč| B[API port 7777]
  A -.->|volitelně tunel| B
  B --> C{Režim klíče + tvé schválení}
  C --> D[claude / codex / agy]
  D --> E[Soubory a síť]
  U[Ty] -->|127.0.0.1:7778| P[Panel]
  P --> C
```

- Bridge je Node.js server, který běží pod **tvým uživatelským účtem** a spouští AI CLI jako podproces s jeho přihlášením.
- API port přijímá požadavky s Bearer klíčem. Panel je druhý port na `127.0.0.1` bez hesla (kontejner heslo přidává).
- **Bridge není sandbox.** Kam AI dosáhne, omezují přepínače oprávnění samotného CLI, ne operační systém. Skutečnou hranici přidá jen [kontejner](CONTAINER.md).

## Klíče

| Režim | Co držitel může | Kdo to vynucuje | Komu dát |
| --- | --- | --- | --- |
| `chat` | text dovnitř, text ven; žádné nástroje ani soubory | přepínače Claude CLI | cizím lidem |
| `read` | číst a prohledávat jednu složku | přepínače Claude CLI | lidem, kteří smí vidět vše v té složce |
| `full` | číst, zapisovat, spouštět příkazy, používat síť | nic | jen sobě |

Požadavek může svůj klíč jen zúžit, nikdy rozšířit. `chat` a `read` fungují jen s Claude.

## Co tě chrání

- Klíče jsou 192bitové náhodné hodnoty. Další klíče se ukládají jen jako SHA-256 a ukážou se jednou. Hlavní token je uložený čitelně.
- Každý klíč potřebuje tvé schválení s omezenou platností (8 hodin, pokud nezvolíš jinak).
- Po 20 neplatných tokenech se adresa na 10 minut odmítá; jeden klíč smí mít nejvýš 5 čekajících požadavků.
- Plný klíč neprojde tunelem, dokud to nepovolíš.
- Panel odmítá cizí weby (kontrola Host, Origin a typu obsahu).
- Sdílené klíče nenavážou na session, nevyberou si ID uživatele a nedostanou podrobnosti chyb.
- Požadavky se zapisují do logu přístupů.
- Dalším klíčům jde nastavit platnost a počet dotazů za den (viz [REMOTE_ACCESS.md](REMOTE_ACCESS.md)).
- Limity spotřeby brání bridge vyčerpat tvé předplatné (viz [LIMITS.md](LIMITS.md)).

## Rizika

| Riziko | Co znamená | Co dělat |
| --- | --- | --- |
| Plný klíč = tvůj účet | Držitel si přečte `bridge-config.json`, použije panel na loopbacku, schválí si sám přístup a dosáhne na vše, co tvůj účet. | Plný klíč nikdy nesdílej. Hlavní token přepni na `chat` nebo `read`, pokud aplikaci stačí. |
| Whitelist složek není hranice | Kontroluje jen výchozí složku plného klíče. Prázdný seznam povolí cokoliv. | Nespoléhej na něj. Použij kontejner. |
| `chat` a `read` stojí na CLI | Chyba nebo změna přepínače v Claude Code může omezení prolomit. | Pro cizí lidi použij kontejner; po aktualizaci CLI otestuj. |
| Tajemství ve složce `read` | Přečíst jde vše ve složce, i soubory `.env`. | Sdílej složku k tomu připravenou, bez tajemství a odkazů ven. |
| Schválení platí po dobu, ne na požadavek | Během platnosti klíč funguje bez ptaní. | Schvaluj na krátko a po práci odvolej. |
| Prompt injection | Text v souborech, na webu nebo ve zprávách může model navést. U plného klíče to znamená příkazy. | Plným klíčem nezpracovávej nedůvěryhodný obsah. |
| Únik tvého e-mailu | Claude CLI vkládá e-mail účtu do kontextu modelu a držitel textového klíče se na něj může zeptat. | Nastav oddělené přihlášení (níže) nebo použij zvláštní účet. |
| Čisté HTTP v síti | Při `host: 0.0.0.0` jdou klíče i texty nešifrovaně. Instalátor pro Windows navíc port povolí ve firewallu. | Poslouchej na `127.0.0.1` a použij Tailscale nebo Cloudflare Tunnel. |
| Veřejný tunel | Adresu může zkoušet kdokoliv z internetu. | Raději Tailscale; u Cloudflare přidej Access jako druhý zámek. |
| Log obsahuje texty | Dotazy a odpovědi leží nešifrovaně v `bridge.db`. | Řekni to lidem, se kterými sdílíš. Chraň datovou složku. |
| Malware na počítači | Programy pod tvým účtem přečtou konfiguraci a zavolají panel. | Běžná ochrana počítače. |
| Tvé předplatné | Cizí lidé čerpají tvé limity a sdílení může porušovat podmínky poskytovatele. | Ověř podmínky; ať ostatní raději používají vlastní přihlášení. |

## Doporučený provoz

| Situace | Nastavení |
| --- | --- |
| Jen ty, jeden počítač | Poslouchat na `127.0.0.1`. Hlavní token v nejužším režimu, se kterým aplikace funguje. |
| Ty z jiných svých zařízení | Totéž plus Tailscale. |
| Jiní lidé | [Kontejner](CONTAINER.md), jen `chat` klíče (každému vlastní), schvalování zapnuté, u každého klíče platnost a denní strop, nastavený stop limit, nepoužívané klíče mazat. |
| Jiní lidé potřebují vidět soubory | Kontejner, klíč `read`, připojená složka připravená pro ně. |

Port panelu nezveřejňuj a na routeru nepřesměrovávej porty.

### Oddělené přihlášení pro sdílené klíče

Spusť `claude setup-token` a token ulož do souboru `claude-shared-token` v datové složce. Textové a čtecí klíče pak běží s odděleným nastavením a tímto tokenem. Zatím to není ověřené. Token nikdy nedávej do gitu ani do chatu.

## TLS bez tunelu

```bash
openssl req -x509 -newkey rsa:4096 -keyout key.pem -out cert.pem -days 365 -nodes -subj "/CN=bridge.your-host.com"
```

```json
{ "tls": { "enabled": true, "cert": "C:/certs/cert.pem", "key": "C:/certs/key.pem" } }
```

Volající aplikace musí certifikátu důvěřovat; ověřování nevypínej.

## Když něco unikne

| Co se stalo | Co udělat |
| --- | --- |
| Sdílený klíč | Smaž ho v záložce **Klíče**. |
| Hlavní token | Vygeneruj v panelu nový a uprav aplikaci. |
| Plný klíč použil cizí člověk | Ber počítač jako kompromitovaný: změň hesla a tokeny na něm uložené, CLI odhlas a přihlas znovu. |
| CA tools token (`cabt_*`) | Vygeneruj nový ve své aplikaci. |

## Hlášení chyb

Použij soukromé hlášení zranitelností na GitHubu (záložka Security, „Report a vulnerability"), ne veřejné issues.

# Ochrana limitů

Aby ti aplikace přes bridge nevyčerpala předplatné. Nastavuje se v panelu v části **Ochrana limitů**, platí pro každého poskytovatele zvlášť.

| Nastavení | Výchozí | Význam |
| --- | --- | --- |
| Hlídat limity | zapnuto | Celá ochrana. |
| Bridge smí spotřebovat nejvýš | 30 % | Kolik procentních bodů session okna smí spotřebovat jen bridge. |
| Zastavit při session limitu | 85 % | Celkové vytížení účtu, včetně tvé vlastní práce. |
| Zastavit při týdenním limitu | 95 % | Totéž pro delší okno, pokud ho poskytovatel má. |
| Odmítnout, když nejde změřit | vypnuto | Co dělat bez měření. Vypnuto = pustit. |

Po překročení bridge odmítne nový požadavek a **běžící proces ukončí**. Klient dostane:

```json
{ "error": "Session limit claude je na 86 % (stop pri 85 %).", "usage_limit": true, "provider": "claude", "resets_at": 1798360200000 }
```

se stavem `429`. `resets_at` je čas obnovení okna v milisekundách.

## Odkud jsou čísla

**Session** je nejkratší okno, které poskytovatel o účtu hlásí. U Claude to je 5 hodin. Jiné účty můžou mít jen týdenní nebo měsíční okno, panel jeho délku ukazuje.

| Poskytovatel | Zdroj | Cena | Během běhu |
| --- | --- | --- | --- |
| claude | `rate_limit_event` v každém běhu, před i po běhu miniaturní dotaz na Haiku | cca 700 tokenů na měření | hlásí CLI samo |
| codex | `codex app-server`, `account/rateLimits/read` | zdarma | každých 30 s |
| gemini | `agy -p /usage` | zdarma | každých 30 s |

## Co to nezaručí

- **Strop není na token přesný.** Běžící požadavek může limit přestřelit o to, co stihne spotřebovat mezi dvěma měřeními. Souběžné požadavky se sčítají.
- **Podíl bridge je horní odhad.** Poskytovatel neříká, kdo kolik spotřeboval. Bridge sčítá nárůst během svých požadavků, takže když vedle něj pracuješ, započítá se i tvoje spotřeba.
- **Hodnoty jsou zaokrouhlené**, obvykle na celá procenta. Malé požadavky se můžou projevit až po několika.
- **Bez měření se ve výchozím stavu pouští** (nepřihlášené CLI, starý `agy`, účet na API klíč). Když to nechceš, zapni „odmítnout".

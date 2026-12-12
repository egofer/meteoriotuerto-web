# REFERENCIAS_CALCULO.md — Fórmulas, valores esperados, unidades y tolerancias

**Versión de metodología:** `1.0.0`  
**Fuente de verdad verificada:** [`tests/golden/expected/golden_references_v1.json`](tests/golden/expected/golden_references_v1.json)  
**Motor independiente:** [`tests/golden/compute_golden_references.py`](tests/golden/compute_golden_references.py)

---

## 1. Entorno de ejecución de referencia

Los cálculos independientes de la versión `1.0.0` se ejecutaron y validaron en el entorno siguiente:

| Componente | Versión verificada |
| :--- | :--- |
| **Sistema operativo** | `Linux 7.0.0-48-generic` |
| **Python** | `3.14.4` |
| **pandas** | `2.3.3` |
| **numpy** | `2.3.5` |
| **Node.js** | `v24.13.1` |

---

## 2. Fórmulas, definiciones estadísticas y criterios temporales

### 2.1. Presión atmosférica reducida al nivel del mar (SLP)
La consola Ecowitt almacena la presión relativa con una calibración histórica incorrecta en `2022–2024` y con variaciones de offset en episodios extremos. El cálculo oficial se aplica directamente sobre la presión absoluta del sensor ($P_{\text{abs}}$, en hPa) a la altitud oficial $h = 115{,}0\text{ m}$ mediante la fórmula hipsométrica de la Organización Meteorológica Mundial (OMM):

$$P_{\text{slp}} = P_{\text{abs}} \cdot \left(1 - \frac{0{,}0065 \cdot h}{T_K + 0{,}0065 \cdot h}\right)^{-5{,}257}$$

donde $T_K = T_{\text{media}}\,(^\circ\text{C}) + 273{,}15$ (con temperatura estándar de $15{,}0^\circ\text{C}$ si faltase la serie térmica). Los extremos anuales (`pressure_max` y `pressure_min`) se obtienen combinando la serie diaria y los registros de 30 minutos calculados con esta misma ecuación.

### 2.2. Temperaturas, humedad y amplitud térmica
- **Temperatura media diaria, mensual y anual:** media aritmética de los registros diarios válidos publicados por la estación (`°C`, redondeo final a 1 decimal en JSON).
- **Extremos diarios y de 30 minutos:** máximos (`temp_max`, `°C`) y mínimos (`temp_min`, `°C`) absolutos, junto con su fecha y hora civil local cuando proceden de bloques de 30 minutos.
- **Amplitud térmica diaria:** $A_T = T_{\max} - T_{\min}$ (`°C`).
- **Humedad relativa (`%`):** media aritmética diaria/mensual y extremo mínimo diario. Cuando la tabla diaria presente valores perdidos o corruptos (caso `2024-05-31`), se reconcilia desde los tramos válidos de 30 minutos del mismo día (`humidity_min = 67.0 %`, `humidity_mean = 86.7 %` sobre `45` tramos).

### 2.3. Precipitación, rachas secas/húmedas y balance hídrico
- **Acumulado:** suma aritmética sobre días válidos en milímetros (`mm`); porcentaje de días de lluvia `rain_days_pct` calculado estrictamente como $(\text{días con } P \ge 0{,}2\text{ mm} / \text{días con dato válido de lluvia}) \times 100$.
- **Acumulador subhorario con reinicio diario (`rain_accum_with_reset`):** suma de incrementos positivos `r[i] - r[i-1]` cuando `r[i] >= r[i-1]` o incorporación completa de `r[i]` cuando se detecta reinicio del contador a cero (`r[i] < r[i-1]`).
- **Rachas húmedas y secas (`spells`):** racha húmeda cuando $P \ge 0{,}2\text{ mm}$ y seca cuando $P < 0{,}2\text{ mm}$; todo día ausente o `NaN` reinicia inmediatamente la racha activa (`streak = 0`).
- **Balance hídrico acumulado (`water_balance_accum`):** suma acumulada diaria de $P_d - ET_{0,d}$ considerando `0.0` cuando falta uno de los dos sumandos y existe el otro, garantizando coherencia al cierre anual con $P_{\text{anual}} - ET_{0,\text{anual}}$.

### 2.4. Evapotranspiración de referencia ($ET_0$) y grados día
- **Evapotranspiración (`FAO-56 Hargreaves-Samani`):** con latitud $\varphi = 43{,}341^\circ\text{ N}$ y radiación extraterrestre diaria $R_a$ (`MJ m^-2 d^-1`), convertida a milímetros equivalentes ($1 / 2{,}45 = 0{,}408$):

$$ET_0 = 0{,}0023 \cdot (0{,}408 \cdot R_a) \cdot (T_{\text{media}} + 17{,}8) \cdot \sqrt{\max(0,\; T_{\max} - T_{\min})}$$

con truncamiento a `0.0 mm/día` si $T_{\text{media}} \le -17{,}8^\circ\text{C}$ o si $T_{\max} \le T_{\min}$. Si falta cualquiera de las tres temperaturas del día (`2025-11-20`), resulta `null` en diario y no se asigna artificialmente `0.0`.
- **Grados día (`HDD`, `CDD`, `GDD`):** calculados con bases oficiales $15{,}5^\circ\text{C}$ (calefacción), $22{,}0^\circ\text{C}$ (refrigeración) y $10{,}0^\circ\text{C}$ (crecimiento vegetativo).

### 2.5. Viento, rumbos, escala Beaufort y efecto Foehn
- **Dirección en 16 rumbos (`to_sector16`):** sectores de $22{,}5^\circ$ centrados en los 16 rumbos cardinales (`(deg + 11.25) // 22.5 % 16`), con el rumbo predominante anual/mensual obtenido por **moda de frecuencias** sobre los 16 sectores.
- **Media circular ponderada (`circular_mean_deg`):** $\text{atan2}\left(\sum w_i \sin \theta_i,\; \sum w_i \cos \theta_i\right) \bmod 360^\circ$.
- **Escala Beaufort (`0` a `12`):** umbrales oficiales con desigualdad estricta `<` en cada límite superior: `< 1`, `< 6`, `< 12`, `< 20`, `< 29`, `< 39`, `< 50`, `< 62`, `< 75`, `< 89`, `< 103`, `< 118` y $\ge 118\text{ km/h}$ para grado `12`.
- **Continuidad estacional `DJF`:** el invierno meteorológico de un año $Y$ se compone de diciembre de $Y-1$ más enero y febrero de $Y$, tanto en `seasons[0]` como en el módulo de viento estacional.
- **Detección Foehn:** salto térmico en ventana temporal exacta de `dt_utc - 3 h` (no por posición de filas), acompañado de descenso de humedad y dirección en el sector sur/suroeste.

### 2.6. Radiación solar, insolación y tiempo solar
- **Filtro de picos solares espurios (`noon_toa_wm2`):** rechazo de lecturas diarias cuya irradiancia supera $1{,}05 \cdot I_{\text{TOA,mediodía}}(\text{día})$ (elimina `2023-01-03` con `1064,9 W/m²` y `2023-03-26` con `1350,5 W/m²`).
- **Horas de sol estimadas (`sunshine_hours_weighted`):** umbral OMM $\ge 120\text{ W/m}^2$ ponderado por la cadencia real entre marcas UTC consecutivas del sensor (`4,0 h` en bloques iniciales de enero de 2023, `0,5 h` en operación estándar).
- **Orto, ocaso y duración del día (`noaa_solar_times`):** algoritmo solar NOAA referido al meridiano oficial local (`Europe/Madrid`), con duración entera exacta `sunsetLocalMin - sunriseLocalMin`.
- **Lunas llenas del mes:** exploración del rango de días `0 .. daysInMonth + 1` bajo época sinódica de referencia (`29,53058867 días`) proyectada a la zona local.

### 2.7. Series temporales, DST y criterio OMM de completitud
- **Desambiguación DST:** conversión explícita de cadenas locales mediante `ZoneInfo("Europe/Madrid")` y columna de ocurrencia (`fold = 0 / 1`), seguida de deduplicación por timestamp UTC (`dt_utc`). Conserva `46` intervalos el domingo de marzo (`2025-03-30`) y `50` intervalos el domingo de octubre (`2025-10-26`).
- **Completitud OMM (`>= 80 %`):** en las normales del quinquenio `2022–2026` solo entran años con $(\text{días válidos} / \text{días calendario del mes}) \ge 0{,}80$ (excluye automáticamente `mayo 2024`, `septiembre 2023`, `octubre 2023` y `diciembre 2026`). En los periodos estacionales de referencia se exige `coverage_pct >= 80.0 %` (excluye `SON 2023`).
- **Duración de año provisional (`observed_span_days`):** días naturales entre `YYYY-01-01` y `max(fecha)`.

---

## 3. Tolerancias admisibles por variable

Las comprobaciones automatizadas verifican las tolerancias siguientes respecto a los valores de [`golden_references_v1.json`](tests/golden/expected/golden_references_v1.json):

| Variable / indicador | Unidad | Tolerancia admisible | Precisión de referencia |
| :--- | :--- | :--- | :--- |
| Temperatura (media, máxima, mínima, amplitud) | `°C` | `±0.1` | 1 decimal |
| Precipitación acumulada | `mm` | `±0.1` | 1 decimal |
| Presión SLP | `hPa` | `±0.1` | 1–2 decimales |
| Velocidad y racha de viento | `km/h` | `±0.1` | 1 decimal |
| Humedad relativa | `%` | `±1.0` | 0–1 decimales |
| Irradiancia solar | `W/m²` | `±0.1` | 1 decimal |
| Horas de sol estimadas | `h` | `±0.1` | 1 decimal |
| Evapotranspiración $ET_0$ | `mm` | `±0.1` | 1 decimal |
| Balance hídrico | `mm` | `±0.2` | 1 decimal |
| Grados día (`HDD`, `CDD`, `GDD`) | `°C·d` | `±0.2` | 1 decimal |
| Frecuencias de rosa de vientos | `%` | `±0.05` | 2 decimales |

Para variables categóricas, recuentos exactos, fechas, horas de extremos, sectores cardinales (`16` rumbos), grados Beaufort (`0–12`) y días de luna llena, la tolerancia es **exacta (`0`)**.

---

## 4. Valores esperados de referencia (`GD-001` a `GD-010`)

| Subconjunto | Indicadores clave y valores de referencia aprobados (`v1.0.0`) |
| :--- | :--- |
| **GD-001** | `10` días (`480` tramos de 30 min): `temp_mean_c = 14.7`, `temp_max_abs_c = 30.4`, `temp_min_abs_c = 5.7`, `rain_total_mm = 22.9`, `eto_total_mm = 34.6`, `pressure_mean_slp_hpa = 1023.2`, `sunshine_hours = 86.5` |
| **GD-002** | `5` días (`240` tramos deduplicados): `peak_temp_max_c = 42.1` (`14:30`), `peak_humidity_min_pct = 28`, `peak_temp_amp_c = 23.7`, `peak_wind_gust_kmh = 21.9`, `aug11_is_foehn = false` |
| **GD-003** | `5` días: `temp_min_abs_c = -3.1` (`2024-01-20`), `jan20_temp_amp_c = 16.1`, `frost_days = 2`, `hdd_15_5 = 35.9` |
| **GD-004** | Temporal Fien (`11` días): `352.3 mm` acumulados, máx. diario `125.9 mm` (`2023-01-16`); Tormenta `2025-06-10` (`48` tramos): `145.2 mm/h` y `44.2 mm` en hora a las `20:30` |
| **GD-005** | `18` días (`5.3 mm`): `max_wet_days = 2` (`2026-06-02..03`), `max_dry_days = 15` (`2026-05-18..2026-06-01`), lunas llenas mayo `[1, 31]` y junio `[30]` |
| **GD-006** | `2022-01-28` (`abs 1025.1` → `slp 1039.6`), `2023-02-05` (`daily_slp 1041.7`, `max_slp 1043.8`), Karlotta `2024-02-08` (`97.2 km/h` a las `16:00`, Foehn `["2024-02-08"]`), Foehn `2025-06-11` (`salto 3h = 12.1 °C`), `2026-02-05` (`abs 973.0` → `daily_slp 986.4`, `min_slp 981.3` a las `10:00`) |
| **GD-007** | `DJF 2023–2024`: `91 / 91` días esperados, `temp_mean_c = 10.3`, `rain_total_mm = 599.5`, `wind_speed_mean_kmh = 3.6`; `2024-02-29` presente con `16.8 mm` y `9.1 °C` |
| **GD-008** | `288` filas limpias: `2025-03-30 = 46` tramos, `2025-10-26 = 50` tramos (`50` marcas UTC únicas) |
| **GD-009** | `2023-01-03` solar `1064.9` → `null`; `2023-03-26` `1350.5` → `null`; `2023-01-07` `jump_3h_c = null`; `2023-01-01..07` sol `52.0 h`; `2024-05-31` (`45` tramos) `hum_min = 67`, `hum_mean = 86.7`; `2025-11-20` `rain = 52.6`, `eto = null`; `vpd_max_kpa = 14.0`; `wb_accum = 156.5` |
| **GD-010** | `ET0` (`mar=2.8`, `jun=6.3`, `dic=0.8`, `amplitud 0=0.0`, `T<=-17.8=0.0`); `SLP 115m` (`986.39`, `981.26`, `1041.75`, fallback `1013.74`); Beaufort `0..12` exacto; `16` rumbos exactos; media circular (`0.0`, `0.0`, `135.0`, ponderada `354.9616`); racha con hueco NaN (`3` húmedos / `4` secos); reinicio pluviométrico (`5.4`, `6.0`); tiempos solares `2026-01-01` (`08:47–17:48`, `541 min`), `2026-03-20` (`07:20–19:26`, `726 min`), `2026-06-21` (`06:34–21:58`, `924 min`) |

---

## 5. Valores de referencia consolidados `2022–2026` (corte `2026-12-10`)

Total de días válidos observados: **`1772`** días.

| Año | Días / span | 30m | Tmed (`°C`) | Tmax (`°C`) | Tmin (`°C`) | Lluvia (`mm`) | Días ll. (`%`) | Viento (`km/h`) | Racha (`km/h`) | Hum. med / min (`%`) | Pmed / Pmax / Pmin (`hPa`) | Solar (`W/m²`) | Sol (`h`) | ET0 (`mm`) | Balance (`mm`) | DJF (días, T, P, V) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **2022** | `365 / 365` | `0` | `14.7` | `39.4` | `-2.1` | `1604.8` | `57.8` | `2.6` | `73.4` | `82.3 / 15` | `1020.2 / 1039.6 / 997.7` | `1279.3` | `—` | `1033.8` | `571.0` | `59/59`, `8.1`, `277.4`, `2.5` |
| **2023** | `340 / 365` | `15629` | `14.4` | `40.4` | `-1.7` | `2140.4` | `62.6` | `2.5` | `73.4` | `84.6 / 19` | `1020.2 / 1043.8 / 983.8` | `1150.0` | `2417.5` | `935.5` | `1204.9` | `90/90`, `9.3`, `781.6`, `3.4` |
| **2024** | `359 / 366` | `16582` | `14.3` | `42.1` | `-3.1` | `2047.9` | `64.9` | `2.5` | `97.2` | `85.5 / 15` | `1019.6 / 1042.4 / 983.4` | `1084.9` | `2441.0` | `945.7` | `1102.2` | `91/91`, `10.3`, `599.5`, `3.6` |
| **2025** | `364 / 365` | `17246` | `14.7` | `40.2` | `-2.2` | `1706.9` | `59.7` | `2.7` | `86.4` | `84.6 / 24` | `1018.8 / 1040.4 / 991.3` | `1040.2` | `2489.5` | `1013.7` | `693.2` | `90/90`, `10.2`, `569.5`, `3.7` |
| **2026** | `344 / 344` | `16429` | `15.3` | `41.3` | `-1.4` | `1699.6` | `53.5` | `2.4` | `73.4` | `86.0 / 17` | `1019.4 / 1041.6 / 981.3` | `1028.1` | `2395.5` | `1026.3` | `673.3` | `90/90`, `10.5`, `585.2`, `4.9` |

- **Referencia base `2022–2025` (`reference_baseline_2022_2025`):** temperatura media anual `14.53 °C`, precipitación anual media `1875.0 mm`, media de días de lluvia `218.8`, `HDD 921.1`, `CDD 51.1`, `GDD 1794.5`, `ET0 982.2 mm`, balance hídrico medio `892.8 mm`.
- **Resumen del quinquenio `2022–2026` (`quinquennium_2022_2026.annual_summary`):** temperatura media `14.6 °C`, precipitación total `1912.8 mm`, `ET0` `1013.8 mm`, balance hídrico `898.8 mm` (criterio OMM `>= 80 %`: los meses `5`, `9`, `10` y `12` emplean `4` años; los ocho meses restantes emplean `5` años).

---

## 6. Limitaciones conocidas documentadas

1. El archivo `2022` no dispone de exportaciones de `30 minutos` (`0` registros), por lo que carece de horas de sol estimadas y su máxima barométrica refleja el máximo medio diario reducido a SLP (`1039,6 hPa`).
2. Entre el `2023-01-01` y el `2023-01-10`, la estación registró bloques de `4 horas`; el indicador `sunshine_hours_weighted` conserva fielmente dicha resolución mediante ponderación temporal (`4,0 h` por bloque), evitando subestimaciones artificiales, aunque con menor precisión horaria que los tramos de `30 minutos`.
3. En septiembre y octubre de `2023` faltan `25` días seguidos por incidencia eléctrica/comunicaciones; el criterio OMM `>= 80 %` los excluye de las normales mensuales y del trimestre `SON 2023` en lugar de interpolar datos inexistentes.

# Incidencias resueltas y validadas (`MeteoRiotuerto Web`)

**Fecha de cierre:** 2026-12-12  
**Origen:** `auditoria/INCIDENCIAS.md` (45 entradas totales: 35 defectos clasificables como Crítica/Alta/Media/Baja y 10 Observaciones)  
**Estado:** **35 de 35 incidencias técnicas resueltas y validadas independientemente (`5/5` críticas, `9/9` altas, `11/11` medias, `10/10` bajas)**, además del tratamiento y documentación de las **10 observaciones metodológicas**.

> Ninguna incidencia se ha marcado como resuelta sin haber sido implementada, reproducida de forma independiente y aprobada por el Agente 6.

---

## 1. Incidencias críticas (5 / 5 resueltas)

| ID | Título resumido | Solución aplicada | Evidencia de validación independiente |
| :--- | :--- | :--- | :--- |
| `AUD-001` | Reconstrucción de presión barométrica `SLP` desde `Pressure::Absolute` | Implementado `compute_slp_hpa(p_abs, temp_c, 115.0)` y `enrich_daily_slp_extremes` en `scripts/build_data.py`; regenerados todos los JSONs. | El `2026-02-05` pasa a `986,4 hPa` medio y `981,3 hPa` mínimo; `0` días con `pressure_rel < pressure_abs` en `2022–2026`. |
| `AUD-002` | Récord `pressure_max` (`1051,7 hPa`) inflado por offset de `+25,4 hPa` | Recalculados los récords absolutos desde `SLP` reconstruida (`2022-01-28` pasa a `1039,6 hPa`). | `records.json` e `index.json` publican `pressure_max = 1043,8 hPa` (`2023-02-05 10:30`, media diaria `1041,7 hPa`) y `pressure_min = 981,3 hPa` (`2026-02-05 10:00`). |
| `AUD-003` | `ReferenceError: degToCardinal` en `openMonthlySheetModal` | Sustituido por `degToSector16(wdir)` en `src/js/app.js`. | Ejecución real de `openMonthlySheetModal` en Node.js VM con rumbo válido sin errores. |
| `AUD-004` | `ReferenceError: round` en `exportFestivalsToExcel` | Definida `roundNum(val, dec)` segura ante nulos y reemplazadas las 15 llamadas en `src/js/app.js`. | Ejecución en Node.js VM generando las 3 hojas XLSX con datos reales de `2022–2026`. |
| `AUD-005` | `renderChartAccessibleTable` suma series ya acumuladas (`rain_accum`, `cumulative_precipitation`) | Clasificación explícita por dataset (`cum_last`, `sum`, `mean`) en `src/js/app.js`; uso del último valor válido mensual en acumulados y supresión de suma en magnitudes intensivas. | Diciembre 2025 de `rain_accum` en `chart-alm-dailyrain` muestra `1706,9 mm` (en lugar de `51.068,5 mm`). |

---

## 2. Incidencias altas (9 / 9 resueltas)

| ID | Título resumido | Solución aplicada | Evidencia de validación independiente |
| :--- | :--- | :--- | :--- |
| `AUD-006` | `.diff(6)` en algoritmo Foehn sin validar `Δt == 3 h` | Búsqueda temporal exacta sobre `dt_utc - 3 h` en `compute_foehn_analysis`. | `2023-01-07` deja de mostrar `+9,1 °C` (24 h) y pasa a `null`; `2025-06-11` mantiene `+12,1 °C` exactos en `3 h`. |
| `AUD-007` | Humedad mínima errónea `88 %` el `2024-05-31` | Eliminado el parche literal `88.0`; `reconcile_daily_with_30min` deriva `67,0 %` (mín.) y `86,7 %` (media) desde los 45 tramos limpios de `2024_30min.csv`. | `almanac_2024.json` cumple `67 <= 86,7 <= 99`; invariante protegido en `validate_data.py`. |
| `AUD-008` | Regla OMM `>= 80 %` omitida en años cerrados y con truncamiento `int` | Aplicado `(valid_days / calendar_days) >= 0.80` a todos los años (`2022–2026`) y `coverage_pct >= 80.0` en `baseline_reference_2022_2025`; `SON 2026` cerrado al completarse noviembre. | `sep-23` (`70 %`), `oct-23` (`48,4 %`), `may-24` (`77,4 %`), `dic-26` (`32,3 %`) y `SON 2023` (`72,5 %`) excluidos según normativa OMM. |
| `AUD-009` | `exportComparisonsSynopticToExcel` lee 5 claves inexistentes | Corregidas a `temp_anomaly_vs_series`, `rain_anomaly_mm`, `frost_days`, `hot_days_30` y `tropical_nights`. | Ejecución en Node.js VM verificando las 23 columnas pobladas. |
| `AUD-010` | `exportAlmanacMonthlyToExcel` escribe `days_ge_30mm` en `≥10 mm` | Corregido a `stP.days_ge_10mm` en `src/js/app.js`. | Fila anual 2025 en Node.js VM muestra `53` días (`= sum(monthly.rain_days_10)`). |
| `AUD-011` | `generate_og_cards.py` lee claves inexistentes (`—` en tarjetas) | Claves corregidas, símbolos compatibles con `DejaVuSans`, insignia alineada y las 12 imágenes regeneradas. | Verificadas las 12 tarjetas en `1200×630` px con métricas reales de `data/almanac_*.json`. |
| `AUD-012` | Contradicción editorial Foehn en `index.json` (`2024-08-11`) | Regeneración atómica conjunta de `index.json` y `records.json` desde `build_data.py`. | `index.json.headline_records == records.json.absolute_records` (viento en calma). |
| `AUD-013` | Dualidad no documentada de invierno `DJF` | Unificado `DJF` continuo (`Dic(N-1)+Ene+Feb`) en `wind_analysis.seasons.winter` y `seasons[0]`. | Igualdad exacta de periodo y `wind_speed_mean` (`2,5`, `3,4`, `3,6`, `3,7`, `4,9 km/h`) en `2022–2026`. |
| `AUD-014` | `sw.js` cachea `api.weather.com` e impide fallback `live.json` | Excluido `api.weather.com` y orígenes externos no CDN de la rama 3; caché subida a `v1.2.17`. | Verificado en VM Node.js que `api.weather.com` no activa `respondWith`. |

---

## 3. Incidencias medias (11 / 11 resueltas)

| ID | Título resumido | Solución y validación |
| :--- | :--- | :--- |
| `AUD-016` | Pérdida de `2` lecturas DST de octubre (`2025-10-26`, `2026-10-25`) | Localización `Europe/Madrid` con `fold=0/1` por orden de aparición y deduplicación por `dt_utc`. Verificados `50` tramos en `2025-10-26` y `2026-10-25` (`17.246` obs. en 2025). |
| `AUD-017` | `rain_days_pct` dividido entre `valid_temp_days` | Denominador corregido a `valid_rain_days`. En 2025 pasa de `59,9 %` (`218/364`) a `59,7 %` (`218/365`). |
| `AUD-018` | `water_balance_accum` omite `52,6 mm` el `2025-11-20` | Acumulación de `r_v - e_v` con `0.0` cuando uno falta. Cierre 2025 en `693,2 mm` igual a `stats.water_balance.water_balance_mm`. |
| `AUD-019` | `findFullMoonDaysInMonth` duplica lunas llenas en cambio de mes | Barrido ampliado `0..daysInMonth + 1` en UTC. En 2026 devuelve mayo `[1, 31]` y junio `[30]`. |
| `AUD-020` | `+01:00` fijo todo el año en `data/live.json` | Uso de `ZoneInfo("Europe/Madrid")` (`+01:00` invierno, `+02:00` verano). Verificado en ambos solsticios/estaciones. |
| `AUD-021` | Mezcla UTC/local en frescura, `generated_at` y `app.js` | Normalización a `Europe/Madrid` en `check_freshness.py`, `build_data.py` y `computeDataFreshness` / `renderCotidiano`. |
| `AUD-022` | Picos solares espurios `≤ 1361 W/m²` en 2023 | Filtro físico respecto a `toa_noon`. Anulados `2023-01-03` (`1064,9 W/m²`) y `2023-03-26` (`1350,5 W/m²`), preservado `2022-09-22` (`1279,3 W/m²`). |
| `AUD-023` | Insolación OMM pondera por `0,5 h` bloques de `4 h` | Ponderación por cadencia real (`4,0 h` / `0,5 h`). Verificados `52,0 h` en `GD-009a` y actualización de `2023–2025` (`2417,5`, `2441,0`, `2489,5 h`). |
| `AUD-024` | `observed_span_days` usa `len(df_d)` en año provisional | Cálculo por días calendario desde `YYYY-01-01` hasta `max(date)`. Verificado con serie sintética con hueco. |
| `AUD-025` | `almanac_2026.json` compilado con corte parcial `2026-12-09 18:30` | Recompilado desde CSV consolidado hasta `2026-12-10` (`2026-12-09` completo `48/48` tramos) y añadido `last_day_is_partial` en `meta_30`. |
| `AUD-026` | `computePhenologicalCalendar` no reinicia racha ante `null` | Añadido `else { streak = 0; }` en los 4 eventos de racha. Verificado en Node.js VM sobre noviembre 2025. |

---

## 4. Incidencias bajas (10 / 10 resueltas)

| ID | Título resumido | Solución y validación |
| :--- | :--- | :--- |
| `AUD-027` | Límites Beaufort `<=` inconsistentes con etiquetas y tope F10 vs F11+ | Escala unificada `F0..F12` con `<` estricto en `build_data.py` y `app.js`. Verificada en 27 casos frontera. |
| `AUD-028` | `schema.json` omite `live.json`, diverge en claves y dice «vectorial» | Añadido `live.json`, sincronizadas las claves de `daily_series` y `AlmanacDocument`, y documentada la moda sectorial en `open_data_catalog.py`. |
| `AUD-029` | Enlaces profundos rotos en crónicas (`/rain`, `/wind_gust_max`) | Corregidos a `/rain_daily` y `/wind_gust` en `src/js/app.js` y `test_data_pipeline.py`. |
| `AUD-030` | Insignia `Penman-Monteith` y nota fija `59,2 %` | Corregido a `FAO-56 Hargreaves-Samani`; promedio de confort y referencia calculados dinámicamente (`60,5 %`). |
| `AUD-031` | `La Cavada (80 m)` y `San Antonio` en `#fiestas` | Unificado a `La Cavada (62 m)` y `San Juan` en `src/js/app.js`. |
| `AUD-032` | Icono `heatwave`, `</section>` duplicado, `11 archivos` y foco en Glosario | Añadido `heatwave`, eliminado `</section>` sobrante, actualizado `12 archivos` y refactorizado `updateGlossaryResults()` sin destruir el `<input>`. |
| `AUD-033` | Hardware divergente en `data/live.json` | Derivado de `STATION_META["hardware"]` (`Sainlogic WS3500 + Ecowitt GW1200`). |
| `AUD-034` | Desempate implícito en `top_n_days` | Ordenación determinista `[col, "date"]` (`ascending=[ascending, True]`). |
| `AUD-035` | Falta de nota explicativa en `quinquennium_2022_2026.rain_total_mm` | Añadida nota metodológica en `comparisons.json`, vista `#comparativas` y `docs/METODOLOGIA.md`. |
| `AUD-036` | Redondeo independiente de `duration` solar (`±1 min`) | `duration` derivada de `sunsetLocalMin - sunriseLocalMin` tras redondear ambos. Verificada coincidencia al minuto en todo 2026. |

---

## 5. Observaciones metodológicas tratadas (`10 / 10`)

- **Implementadas en código:** `AUD-015` (plantilla `EDITORIAL_CHRONICLES[2026]` limpiada y episodios provisionales dinámicos), `AUD-039` (normalización `VPD` Pa a kPa en ingesta), `AUD-042` (`records_lustrum` dinámico) y `AUD-045` (consolidación del `2026-12-10` en `data/*.json`).
- **Documentadas explícitamente en `docs/METODOLOGIA.md`:** `AUD-037` (régimen horario `CET` vs `Europe/Madrid`), `AUD-038` (huecos históricos y corrección `2023-09-22..10-11`), `AUD-040` (`ET0` con `Tmean` integrada y redondeo diario), `AUD-041` (ponderación anual equitativa en `reference_baseline`), `AUD-043` (moda sectorial en 16 rumbos) y `AUD-044` (alineación bisiesta `29-feb`).

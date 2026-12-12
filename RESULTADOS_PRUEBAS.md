# Resultados de pruebas y validación independiente (`MeteoRiotuerto Web`)

**Fecha de ejecución:** 2026-12-12  
**Entorno de verificación:** Python `3.14.4`, pandas `2.3.3`, numpy `2.3.5`, Pillow `12.1.1`, Node.js `v24.13.1`, Linux `7.0.0-48-generic`  
**Responsable de validación:** Agente 6 (Auditor independiente de validación)

---

## 1. Resumen cuantitativo de resultados

| Batería / verificación | Pruebas ejecutadas | Superadas | Fallidas | Diferencias detectadas | Tolerancias aplicadas | Estado |
| :--- | :---: | :---: | :---: | :--- | :--- | :--- |
| Verificación independiente del Golden Dataset (`compute_golden_references.py --verify`) | 10 subconjuntos (`GD-001..GD-010`) + 27 SHA-256 entradas + 1 SHA-256 esperado | 10 / 10 (y 28 / 28 huellas) | 0 | Ninguna (`0,0` sobre referencias v1.0.0) | `±0,1` °C/mm/hPa/h, `±0,2` ET₀/DD/WB, `0` conteos | **Aprobado** |
| Suite principal del repositorio (`tests/test_data_pipeline.py`) | 70 | 70 | 0 | Ninguna (incluye seguridad, privacidad y servidor HTTP local) | Según especificación de cada test | **Aprobado** |
| Suite permanente Golden y regresión (`tests/test_golden_regression.py`) | 28 | 28 | 0 | Ninguna entre `data/*.json`, `build_data.py`, `app.js`, `sw.js`, `OG` y cálculos independientes | `±0,1` °C/mm/hPa/km/h/h, `±0,2` ET₀/DD/WB, `±0,05 %` rosa, `0` conteos | **Aprobado** |
| Validador de integridad (`scripts/validate_data.py`) | 12 archivos JSON/GeoJSON e invariantes | 12 / 12 | 0 | Ninguna | `±0,5` humedad, `±0,2` presión, `±0,5 mm` balance | **Aprobado** |
| Sensor de frescura (`scripts/check_freshness.py`) | 1 comprobación (`Europe/Madrid`) | 1 | 0 | `delay_days = 2` (`2026-12-10` vs `2026-12-12`, estado `fresh`) | Umbral `<= 2` días | **Aprobado** |
| Verificación sintáctica JavaScript (`node -c`) | 2 (`src/js/app.js`, `sw.js`) | 2 | 0 | Ninguna | Sintaxis estricta | **Aprobado** |
| Suite original de auditoría (solo lectura, `auditoria/scripts/test_audit_suite.py`) | 33 | 16 `ok` + 16 `unexpected success` | 0 reales (`1 expected failure` por diseño del test sobre CSV bruto) | Los 16 defectos verificables en `data/`, `app.js`, `sw.js` y `generate_og_cards.py` pasaron a `unexpected success` tras corregirse | N/A | **Aprobado (contraste)** |

> **Nota sobre `test_AUD016` en `auditoria/scripts/test_audit_suite.py`:** esa prueba concreta consulta directamente `df_raw["ts"].nunique()` sobre la columna de texto sin zona horaria del CSV bruto de 2025 (que siempre vale `48` al repetirse la cadena `"2025-10-26 02:00:00"`), sin invocar `build_data.load_and_clean_30min`. La corrección real de `AUD-016` queda verificada de forma directa en `test_golden_regression.py` (`50/50` intervalos conservados en `2025-10-26` y `17.246` registros en `almanac_2025.json`).

---

## 2. Cobertura por tipo de prueba

1. **Pruebas unitarias y sintéticas (`GD-010` y `test_data_pipeline.py`):**
   - `ET0` FAO-56 Hargreaves-Samani en equinoccio, solsticios de verano e invierno, amplitud nula (`0,0`) y temperaturas bajo `-17,8 °C` (`0,0`).
   - Reducción barométrica `SLP` a `115 m` (con datos reales de borrasca, anticiclón y temperatura faltante).
   - Escala Beaufort `F0` a `F12` en los 27 valores frontera (`0,0` a `135,0 km/h`) tanto en Python (`build_data.py`) como en JavaScript (`app.js`).
   - Conversión a 16 sectores eólica, media circular cruzando `0°`/`360°`, rachas con `NaN` y huecos de fecha, reinicios de acumulador pluviométrico, fase lunar en cambio de mes (`mayo–junio 2026`) y tiempos solares NOAA al minuto en 2026.
2. **Pruebas de integración y agregaciones temporales (`GD-001` a `GD-009` y `data/*.json`):**
   - Series diarias, mensuales, estacionales (`DJF` continuo, `MAM`, `JJA`, `SON`), anuales y quinquenales (`2022–2026`, corte `2026-12-10`, `1.772` días válidos).
   - Año bisiesto `2024` (`366` días, `2024-02-29` con `16,8 mm`) y frontera invernal `DJF 2023-2024`.
   - Transiciones DST `Europe/Madrid` de marzo (`46` tramos) y octubre (`50` tramos con `fold=0/1`).
   - Coherencia entre tablas mensuales, `stats`, `cumulative_precipitation`, `water_balance_accum` y gráficas accesibles/exportaciones Excel.
3. **Pruebas de interfaz, accesibilidad, caché y tarjetas sociales (Node.js VM y Pillow):**
   - Ejecución en VM Node.js de `openMonthlySheetModal`, `exportFestivalsToExcel`, `exportComparisonsSynopticToExcel`, `exportAlmanacMonthlyToExcel`, `renderChartAccessibleTable`, `findFullMoonDaysInMonth`, `computePhenologicalCalendar`, `computeSolarTimes`, `computeDataFreshness`, `speedToBeaufort` y `sw.js` `fetch`.
   - Verificación física de las 12 tarjetas JPEG en `assets/img/og/` (`1200×630` RGB, sin guiones `—` ni glifos faltantes).

---

## 3. Verificación final post-corrección

Tras todas las ediciones finales (incluidos los documentos entregables y los commits locales), se ejecutó la batería íntegra:

- `python3 tests/golden/compute_golden_references.py --verify`: superado sin diferencias.
- `python3 scripts/validate_data.py`: `12` archivos JSON/GeoJSON validados con `0` errores.
- `python3 scripts/check_freshness.py`: `status = fresh`, `delay_days = 2`.
- `python3 -m unittest discover -s tests -v`: **`98` pruebas superadas en `4,419 s` (`OK`)**.
- `node -c src/js/app.js && node -c sw.js`: sintaxis válida.

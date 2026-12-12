# Golden Dataset independiente de MeteoRiotuerto Web

## 1. Propósito y separación de responsabilidades

El directorio `tests/golden/` alberga el conjunto de referencia independiente (Golden Dataset) destinado a validar las fórmulas meteorológicas, las reglas de limpieza y las agregaciones climatológicas de MeteoRiotuerto Web sin sesgo de confirmación.

Para garantizar la objetividad de las pruebas:

1. **Custodia exclusiva del Agente 6 (Auditor independiente):** Únicamente el Agente 6 está autorizado para crear, calcular independientemente, aprobar y modificar los ficheros de entrada (`tests/golden/inputs/`), el calculador independiente (`tests/golden/compute_golden_references.py`), los resultados esperados (`tests/golden/expected/golden_references_v1.json`) y el registro de autorización (`tests/golden/AUTHORIZATION_LOG.md`).
2. **Aislamiento de código:** El script `tests/golden/compute_golden_references.py` tiene prohibido importar `scripts/build_data.py`, `scripts/validate_data.py` o cualquier módulo perteneciente a `scripts/`. Todas las ecuaciones (hipsométrica SLP a 115 m, irradiancia cenital extraterrestre TOA, evapotranspiración FAO-56 Hargreaves-Samani, grados día, escala Beaufort estricta, rosa de 16 rumbos, desambiguación `Europe/Madrid` y reglas OMM) se implementan de forma autónoma con la librería estándar de Python, `pandas` y `numpy`.
3. **Inmutabilidad verificada por SHA-256:** Cada fichero de entrada figura con su huella criptográfica en `tests/golden/inputs/manifest.json` y el fichero de referencias autorizadas dispone de su huella en `tests/golden/expected/golden_references_v1.sha256`. Ningún cambio pasa desapercibido en integración continua.

## 2. Estructura del directorio

- `tests/golden/inputs/`: 26 subconjuntos CSV extraídos de los archivos originales de Ecowitt conservando intactas sus dos líneas de cabecera y sus valores originales, junto con `GD-010_synthetic_controlled.json` (casos sintéticos analíticos) y `manifest.json`.
- `tests/golden/compute_golden_references.py`: motor independiente de cálculo y verificación (`--verify` por defecto para solo lectura en CI; `--authorize` reservado al Agente 6).
- `tests/golden/expected/golden_references_v1.json`: valores de referencia aprobados para los 10 subconjuntos (`GD-001` a `GD-010`) y para la serie histórica consolidada `2022–2026` (con corte en `2026-12-10`), junto con las tolerancias explícitas por variable.
- `tests/golden/expected/golden_references_v1.sha256`: huella SHA-256 oficial del fichero de referencias.
- `tests/golden/AUTHORIZATION_LOG.md`: acta formal de aprobaciones, entorno de cálculo y trazabilidad de versiones.

## 3. Inventario de escenarios (`GD-001` a `GD-010`)

| Identificador | Cobertura principal | Archivos de entrada |
| :--- | :--- | :--- |
| `GD-001` | Días normales de primavera (abril de 2026) | `GD-001_normal_days_2026_04_daily.csv`, `GD-001_normal_days_2026_04_30min.csv` |
| `GD-002` | Ola de calor extrema en calma (`42,1 °C`, `2024-08-11 14:30`) y coma decimal | `GD-002_heatwave_2024_08_daily.csv`, `GD-002_heatwave_2024_08_30min.csv` |
| `GD-003` | Helada severa e inversión térmica (`-3,1 °C`, `2024-01-20`) | `GD-003_frost_inversion_2024_01_daily.csv` |
| `GD-004` | Temporal Fien (`125,9 mm`, enero 2023) y tormenta (`145,2 mm/h`, `2025-06-10`) | `GD-004_intense_rain_2023_01_daily.csv`, `GD-004b_storm_2025_06_10_30min.csv` |
| `GD-005` | Periodo seco mayo-junio 2026 y frontera mensual lunar | `GD-005_dry_spell_2026_05_06_daily.csv` |
| `GD-006` | Barometría SLP (`2022-01-28`, `2023-02-05`, `2026-02-05`), Karlotta (`97,2 km/h`) y Foehn (`2025-06-11`) | `GD-006a..e_*.csv` (9 archivos separados por esquema de columnas) |
| `GD-007` | Frontera interanual `DJF 2023–2024` y año bisiesto (`2024-02-29`, `16,8 mm`) | `GD-007_year_leap_boundaries_2023_12_daily.csv`, `GD-007_year_leap_boundaries_2024_01_03_daily.csv` |
| `GD-008` | Transiciones DST `Europe/Madrid` 2025 (`46` tramos en marzo y `50` en octubre) | `GD-008_dst_transitions_2025_30min.csv` |
| `GD-009` | Bloques de 4 h, picos solares 2023, hueco OMM `< 80 %`, paquete RF `2024-05-31`, `2025-11-20` con `eto = null` y VPD en Pa | `GD-009a..c_*.csv` (6 archivos) |
| `GD-010` | Casos sintéticos analíticos (ET0, SLP, Beaufort, 16 rumbos, media circular, rachas, reset pluviométrico, fase lunar y tiempos solares) | `GD-010_synthetic_controlled.json` |

## 4. Procedimiento formal de autorización y control de cambios (Apartado 7.8)

Cualquier actualización futura del Golden Dataset debe seguir estrictamente estos 7 pasos bajo responsabilidad del Agente 6:

1. **Justificación documental:** Registrar el motivo técnico o meteorológico de la modificación (nueva regla OMM, corrección de fórmula o incorporación de un nuevo ejercicio completo) antes de tocar ningún fichero.
2. **Validación sobre fuentes primarias:** Contrastar de forma independiente los registros originales en `.cache/meteoriotuerto/` y las ecuaciones de referencia en `docs/METODOLOGIA.md` sin reutilizar código de `scripts/`.
3. **Evaluación de impacto:** Determinar qué subconjuntos de `tests/golden/inputs/` o qué agregados de `full_series_2022_2026` resultan afectados y documentar el alcance exacto.
4. **Regeneración controlada:** Ejecutar `python3 tests/golden/compute_golden_references.py --authorize --full-archive-dir .cache/meteoriotuerto` para recalcular `tests/golden/expected/golden_references_v1.json`.
5. **Sellado criptográfico:** Confirmar la actualización de las huellas SHA-256 en `tests/golden/inputs/manifest.json` y `tests/golden/expected/golden_references_v1.sha256`, y verificar en modo solo lectura con `python3 tests/golden/compute_golden_references.py --verify`.
6. **Ejecución integral de regresión:** Superar sin errores `python3 scripts/validate_data.py` y `python3 -m unittest discover -s tests -v` (incluyendo `tests/test_golden_regression.py`).
7. **Acta de aprobación:** Anotar la nueva versión, la fecha, el entorno de ejecución, la huella SHA-256 resultante y el dictamen explícito en `tests/golden/AUTHORIZATION_LOG.md`.

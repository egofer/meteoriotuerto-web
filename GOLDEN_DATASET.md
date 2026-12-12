# GOLDEN_DATASET.md — Conjuntos de datos de referencia

**Versión del Golden Dataset:** `1.0.0`  
**Fecha de autorización:** `2026-12-12 12:17:17 CET`  
**Custodio exclusivo:** Agente 6 (Auditor independiente de validación)  
**Huella SHA-256 de referencias:** `7cbf8a2c429ca1f354ed26cc329551d3b1695a3282f7b52b93e341740cdb1c75`  
**Directorio de custodia en el repositorio:** [`tests/golden/`](tests/golden/README.md)

---

## 1. Propósito y separación de responsabilidades

El sistema permanente de pruebas de referencia (Golden Dataset) permite comprobar de forma automatizada e independiente que los cálculos meteorológicos, las agregaciones temporales, las reglas de control de calidad y los filtros horarios de **MeteoRiotuerto Web** mantienen la exactitud matemática tras cualquier cambio futuro en el código o en sus dependencias.

Con arreglo al apartado 7.8 del protocolo de corrección:

1. **Inmutabilidad de entradas y referencias:** los 26 archivos CSV y el fichero sintético almacenados en `tests/golden/inputs/` conservan intactas las dos filas de cabecera originales de Ecowitt y sus valores brutos originales. Cada fichero dispone de su huella criptográfica en [`tests/golden/inputs/manifest.json`](tests/golden/inputs/manifest.json).
2. **Aislamiento total respecto al código auditado:** el motor independiente [`tests/golden/compute_golden_references.py`](tests/golden/compute_golden_references.py) tiene prohibido importar `scripts/build_data.py`, `scripts/validate_data.py` o cualquier módulo de `scripts/`. Esta restricción se comprueba de forma automática mediante inspección AST en `tests/test_golden_regression.py`.
3. **Separación de roles:** ningún agente de corrección ni el coordinador técnico puede modificar ni aprobar cambios en las entradas, fórmulas de referencia, tolerancias o resultados esperados. Toda modificación requiere propuesta motivada, verificación independiente del Agente 6, ejecución completa de pruebas y registro en [`tests/golden/AUTHORIZATION_LOG.md`](tests/golden/AUTHORIZATION_LOG.md).

---

## 2. Procedencia y metadatos comunes de las fuentes

Todos los subconjuntos históricos (`GD-001` a `GD-009`) proceden de los nueve archivos CSV brutos verificados durante la fase 1 de auditoría (corte consolidado hasta `2026-12-10`) de la estación meteorológica de La Cavada, Riotuerto, Cantabria (`43.341 °N, 3.670 °W`, `115 m` s. n. m., hardware Sainlogic WS3500 + pasarela Ecowitt GW1200):

- **Formato de origen:** exportaciones Excel-CSV de Ecowitt con separador `;`, coma decimal `,`, doble cabecera (categoría y variable con unidad) y codificación `UTF-8` con firma BOM.
- **Resolución temporal:** diaria (`1 día`, prefijo `*_daily.csv`) y subhoraria (`30 minutos`, prefijo `*_30min.csv`; bloques de `4 horas` en los diez primeros días de enero de 2023).
- **Zona horaria:** hora civil española `Europe/Madrid` (`CET UTC+1` / `CEST UTC+2`), con desambiguación de cambios de hora mediante columna de ocurrencia y reloj UTC continuo.
- **Valores ausentes:** cadenas `--`, vacías o `NaN` interpretadas como nulos numéricos; las estadísticas preservan explícitamente los días sin dato y evitan la imputación artificial.

---

## 3. Catálogo de escenarios seleccionados (`GD-001` a `GD-010`)

Se seleccionaron diez escenarios autónomos que cubren situaciones meteorológicas representativas, valores extremos verificados, anomalías reales de sensor detectadas durante la auditoría y casos sintéticos con solución analítica exacta.

| ID | Escenario y criterio de selección | Periodo | Archivos en `tests/golden/inputs/` | Incidencias cubiertas |
| :--- | :--- | :--- | :--- | :--- |
| **GD-001** | Días meteorológicamente normales de primavera con lluvias ligeras y estabilidad barométrica | `2026-04-01` a `2026-04-10` | `GD-001_normal_days_2026_04_daily.csv`, `GD-001_normal_days_2026_04_30min.csv` | Coherencia general diario vs. 30 min, ET0, SLP |
| **GD-002** | Ola de calor extrema en calma estival con coma decimal y humedad mínima acusada (`42,1 °C`) | `2024-08-09` a `2024-08-13` | `GD-002_heatwave_2024_08_daily.csv`, `GD-002_heatwave_2024_08_30min.csv` | Decimales, extremos estivales, ausencia de falso Foehn |
| **GD-003** | Helada severa e inversión térmica invernal (`-3,1 °C` el `2024-01-20`) | `2024-01-18` a `2024-01-22` | `GD-003_frost_inversion_2024_01_daily.csv` | Heladas, amplitud térmica diaria y HDD 15,5 |
| **GD-004** | Temporal Fien (`352,3 mm` en 11 días; máx. diario `125,9 mm`) y tormenta convectiva (`145,2 mm/h`) | `2023-01-14` a `2023-01-24` y `2025-06-10` | `GD-004_intense_rain_2023_01_daily.csv`, `GD-004b_storm_2025_06_10_30min.csv` | Acumulados diarios, intensidad de lluvia y rachas pluviométricas |
| **GD-005** | Periodo seco prolongado (`15` días sin lluvia ≥ 0,2 mm) con cruce mensual y frontera lunar | `2026-05-17` a `2026-06-03` | `GD-005_dry_spell_2026_05_06_daily.csv` | `AUD-026` (racha seca reiniciada) y `AUD-019` (dos lunas llenas en mayo) |
| **GD-006** | Barometría SLP (`2022-01-28`, `2023-02-05` `1043,8 hPa`, `2026-02-05` `981,3 hPa`), ciclogénesis Karlotta (`97,2 km/h`) y Foehn verificado | `2022-01-28`, `2023-02-04..06`, `2024-02-07..09`, `2025-06-10..12`, `2026-02-04..06` | `GD-006a` a `GD-006e` (`9` archivos separados según esquema anual) | `AUD-001`, `AUD-002` y detección Foehn en eventos extremos |
| **GD-007** | Frontera interanual de invierno meteorológico `DJF 2023–2024` y año bisiesto (`2024-02-29`) | `2023-12-01` a `2024-03-01` | `GD-007_year_leap_boundaries_2023_12_daily.csv`, `GD-007_year_leap_boundaries_2024_01_03_daily.csv` | `AUD-013` (continuidad `DJF`) y cobertura completa de `91` días en año bisiesto |
| **GD-008** | Cambios de horario de verano e invierno en `Europe/Madrid` (`46` tramos en marzo y `50` en octubre) | `2025-03-29..31` y `2025-10-25..27` | `GD-008_dst_transitions_2025_30min.csv` | `AUD-016`, `AUD-020`, `AUD-021` |
| **GD-009** | Anomalías históricas: bloques de 4 h, picos solares espurios 2023, laguna OMM `< 80 %` en sep/oct 2023, paquete RF `2024-05-31`, `2025-11-20` con `eto=null` y VPD en Pa | `2023-01-01..07`, `2023-03-26`, `2023-09-01..10-31`, `2024-05-30..06-01`, `2025-11-18..22` | `GD-009a` a `GD-009c` (`6` archivos) | `AUD-006`, `AUD-007`, `AUD-008`, `AUD-018`, `AUD-022`, `AUD-023`, `AUD-039` |
| **GD-010** | Batería sintética controlada con resultados exactos de manual | Sintético | `GD-010_synthetic_controlled.json` | `AUD-001`, `AUD-019`, `AUD-026`, `AUD-027`, `AUD-036`, Beaufort, rumbos, media circular y reinicio pluviométrico |

Además de estos 10 subconjuntos autónomos, [`golden_references_v1.json`](tests/golden/expected/golden_references_v1.json) conserva el bloque `full_series_2022_2026`, calculado de manera independiente sobre la copia íntegra del archivo `2022–2026` hasta el corte `2026-12-10` (`1772` días válidos), lo que permite verificar bit a bit los 12 documentos JSON publicados en `data/`.

---

## 4. Organización en el repositorio y flujo de trazabilidad

```text
tests/golden/
├── README.md                           # Guía operativa y protocolo de 7 pasos
├── AUTHORIZATION_LOG.md                # Acta de aprobaciones del Agente 6
├── compute_golden_references.py        # Calculador independiente (0 imports de scripts/)
├── inputs/
│   ├── manifest.json                   # Procedencia, metadatos, política de nulos y SHA-256
│   ├── GD-001..GD-009_*.csv            # 26 archivos CSV inmutables de entrada
│   └── GD-010_synthetic_controlled.json
└── expected/
    ├── golden_references_v1.json       # Referencias aprobadas (v1.0.0)
    └── golden_references_v1.sha256     # Sello SHA-256 verificado en CI
```

El flujo completo queda garantizado de extremo a extremo:  
**Datos originales inmutables** (`manifest.json`) → **Metodología documentada** (`REFERENCIAS_CALCULO.md`) → **Implementación independiente** (`compute_golden_references.py`) → **Referencias selladas** (`golden_references_v1.json`) → **Comparación automática en regresión y CI** (`test_golden_regression.py`).

---

## 5. Control de cambios y autorización del Golden Dataset

De conformidad con el apartado 7.8:

- El comando por defecto en desarrollo y en GitHub Actions es `python3 tests/golden/compute_golden_references.py --verify`, que funciona en modo estricto de solo lectura y falla con código de salida distinto de cero ante cualquier discrepancia en valores o en huellas SHA-256.
- El modo de escritura (`--authorize`) está reservado exclusivamente al Agente 6, tras verificar de manera independiente las fórmulas y los datos primarios y dejar constancia fechada en [`tests/golden/AUTHORIZATION_LOG.md`](tests/golden/AUTHORIZATION_LOG.md). Si cambia una metodología en el futuro, deberá conservarse la versión `v1` y publicarse una versión nueva con su correspondiente acta.

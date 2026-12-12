# REGRESSION_TESTS.md — Documentación de la batería de pruebas automatizadas y CI

**Suite total integrada:** `98` pruebas automatizadas (`unittest`), comprobación sintáctica en `Node.js` (`node -c`), verificador criptográfico e independiente (`compute_golden_references.py --verify`) y validador de datos (`validate_data.py`).  
**Integración continua (CI):** [`.github/workflows/regression-tests.yml`](.github/workflows/regression-tests.yml)

---

## 1. Arquitectura de las pruebas de regresión

La verificación automática de MeteoRiotuerto Web se divide en dos suites complementarias bajo [`tests/`](tests/test_golden_regression.py), ejecutables juntas con un único comando estándar de Python y supervisadas por GitHub Actions en cada `push` y `pull_request` sobre `main`.

### 1.1. Suite del esquema, privacidad, accesibilidad y pipeline (`tests/test_data_pipeline.py`)
Contiene **70 pruebas** agrupadas en `TestMeteorologicalCalculations`, centradas en:

- Validación integral del directorio `data/` mediante `validate_data.py` (`test_validate_directory_passes_with_zero_errors`).
- Seguridad, privacidad y limpieza del árbol Git (`test_security_and_privacy_guarantees`): inspecciona todos los archivos rastreados con `git ls-files` para impedir fugas de credenciales, MAC, IPs locales, rutas privadas del sistema o coordenadas de alta precisión (> 3 decimales).
- Coherencia estructural de almanaques, grados día, curva acumulada, detección Foehn, exclusión de años provisionales de la base histórica, cobertura completa de la interfaz web, metadatos Schema.org/Open Graph, accesibilidad de tablas y cobertura de las pruebas de evolución del producto.
- Actualizaciones incorporadas tras la corrección: versión de caché `v1.2.17` en Service Worker e `index.html`, rutas abiertas `/rain_daily` y `/wind_gust`, y regla uniforme OMM `>= 80 %` en los meses `5`, `9`, `10` y `12`.

### 1.2. Suite independiente Golden Dataset y regresión de auditoría (`tests/test_golden_regression.py`)
Contiene **28 pruebas** distribuidas en cuatro clases especializadas:

| Clase de pruebas | Pruebas | Alcance verificado |
| :--- | :--- | :--- |
| **`TestGoldenImmutabilityAndReproducibility`** | `4` | Verifica la huella SHA-256 de los 27 archivos en `tests/golden/inputs/`, la huella `golden_references_v1.sha256`, la ausencia absoluta de importaciones de `scripts/` en `compute_golden_references.py` (mediante `ast.parse`) y la ejecución limpia de `compute_golden_references.py --verify` |
| **`TestPublishedDataAgainstGolden`** | `5` | Verifica la presencia de los 12 archivos JSON en `data/` y contrasta los almanaques `2022–2026`, `records.json`, `comparisons.json`, `index.json`, `live.json`, `schema.json`, `station.geojson` y `glossary.json` contra los valores calculados de forma independiente |
| **`TestBackendAuditRegressions`** | `10` | Reproduce una a una las regresiones backend sobre `GD-006`, `GD-008`, `GD-009` y casos sintéticos: `AUD-001`, `AUD-002`, `AUD-006`, `AUD-007`, `AUD-008`, `AUD-012`, `AUD-013`, `AUD-015`, `AUD-016`, `AUD-017`, `AUD-018`, `AUD-020`, `AUD-021`, `AUD-022`, `AUD-023`, `AUD-024`, `AUD-025`, `AUD-027`, `AUD-034`, `AUD-035`, `AUD-039` y `AUD-042` |
| **`TestFrontendSWAndOGAuditRegressions`** | `9` | Ejecuta `src/js/app.js` y `sw.js` en una máquina virtual real de `Node.js` (`vm.runInContext` con DOM instrumentado) e inspecciona las `12` tarjetas Open Graph JPEG (`assets/img/og/*.jpg`), cubriendo `AUD-003`, `AUD-004`, `AUD-005`, `AUD-009`, `AUD-010`, `AUD-011`, `AUD-014`, `AUD-019`, `AUD-021`, `AUD-026`, `AUD-027`, `AUD-029`, `AUD-030`, `AUD-031`, `AUD-032` y `AUD-036` |

---

## 2. Reglas de ejecución obligatoria

Con arreglo al apartado 7.5, toda la batería debe ejecutarse y superarse íntegramente:

1. Después de cualquier modificación en `scripts/`, `src/js/`, `sw.js`, `index.html` o `data/`.
2. Antes de crear un commit en la rama principal o integrar un pull request.
3. Tras actualizar versiones de Python, `pandas`, `numpy`, `Pillow` o `Node.js`.
4. Antes de cualquier despliegue a producción o actualización programada de tarjetas Open Graph.

---

## 3. Comandos estándar de ejecución local

### Verificación completa (recomendada)

```bash
node -c src/js/app.js && node -c sw.js
python3 scripts/validate_data.py
python3 tests/golden/compute_golden_references.py --verify
python3 -m unittest discover -s tests -v
```

### Comprobación de frescura de datos (tras sincronización)

```bash
python3 scripts/check_freshness.py
```

---

## 4. Integración continua (GitHub Actions)

El flujo definido en [`.github/workflows/regression-tests.yml`](.github/workflows/regression-tests.yml) automatiza en Ubuntu (`python 3.14` + `node 24`) las fases siguientes ante cada `push`, `pull_request` sobre `main` o disparo manual (`workflow_dispatch`):

1. Instalación de dependencias fijadas desde `requirements.txt` (`pandas`, `numpy`, `Pillow`).
2. Comprobación sintáctica de `src/js/app.js` y `sw.js` con `node -c`.
3. Ejecución de `python3 scripts/validate_data.py`.
4. Verificación criptográfica y matemática independiente en modo solo lectura mediante `python3 tests/golden/compute_golden_references.py --verify`.
5. Ejecución completa de las `98` pruebas mediante `python3 -m unittest discover -s tests -v`.

**Bloqueo por fallo:** el flujo no incorpora `continue-on-error` y rechaza cualquier cambio que altere un hash SHA-256 sin acta de autorización en `tests/golden/AUTHORIZATION_LOG.md` o que produzca una desviación superior a la tolerancia aprobada.

# Registro de Autorización del Golden Dataset (`tests/golden/`)

Este documento constituye el acta oficial de aprobación, custodia y control de cambios del Golden Dataset independiente de MeteoRiotuerto Web.

## Regla de separación de responsabilidades

- **Autoridad exclusiva:** Solo el **Agente 6 (Auditor independiente de validación)** puede autorizar, regenerar o modificar el contenido de `tests/golden/`.
- **Prohibición de dependencia circular:** El motor `tests/golden/compute_golden_references.py` no importa ningún módulo de `scripts/` ni de `src/`.
- **Inmutabilidad en CI:** Los flujos de integración continua ejecutan únicamente `--verify` en modo de solo lectura y verifican la integridad SHA-256 de los 27 ficheros en `tests/golden/inputs/` y de `tests/golden/expected/golden_references_v1.json`.

---

## Procedimiento de autorización en 7 pasos (Apartado 7.8)

1. **Propuesta y justificación:** Documentar el cambio metodológico o la ampliación de cobertura requeridos.
2. **Contraste independiente:** Verificar las ecuaciones y los registros brutos sin depender del código auditado.
3. **Análisis de alcance:** Identificar los subconjuntos (`GD-001` a `GD-010`) y los agregados históricos afectados.
4. **Cálculo y autorización:** Ejecutar `python3 tests/golden/compute_golden_references.py --authorize`.
5. **Verificación de sellado SHA-256:** Comprobar las huellas en `manifest.json` y `golden_references_v1.sha256` mediante `--verify`.
6. **Pruebas de regresión completas:** Ejecutar `validate_data.py` y `unittest` sobre toda la suite en `tests/`.
7. **Registro formal:** Dejar constancia fechada de versión, entorno, huellas y resultado en este registro.

---

## Historial de autorizaciones

### Versión `1.0.0` (Aprobación inicial tras cierre de correcciones)

- **Fecha y hora de autorización:** `2026-12-12 12:17:17 CET`
- **Versión de metodología:** `1.0.0`
- **Autorizado por:** Agente 6 (Auditor independiente de validación)
- **Corte de datos consolidados:** `2026-12-10` (`1772` días válidos observados entre `2022-01-01` y `2026-12-10`)
- **Entorno de ejecución:**
  - Python: `3.14.4`
  - pandas: `2.3.3`
  - numpy: `2.3.5`
  - Node.js: `v24.13.1`
  - Sistema operativo: `Linux 7.0.0-48-generic`
- **Huella SHA-256 de referencias esperadas (`tests/golden/expected/golden_references_v1.json`):**
  - `7cbf8a2c429ca1f354ed26cc329551d3b1695a3282f7b52b93e341740cdb1c75`
- **Inventario validado:**
  - `27` archivos en `tests/golden/inputs/` (26 CSVs Ecowitt en 10 escenarios y 1 JSON sintético controlado `GD-010`, todos sellados en `tests/golden/inputs/manifest.json`).
  - `10/10` subconjuntos (`GD-001` a `GD-010`) reproducidos con coincidencia exacta mediante `python3 tests/golden/compute_golden_references.py --verify`.
  - `0` discrepancias matemáticas entre el recálculo independiente completo (`2022–2026`) y los 12 productos JSON publicados en `data/`.
- **Dictamen:** **APROBADO**. El Golden Dataset v1.0.0 queda sellado como referencia canónica para la suite permanente `tests/test_golden_regression.py`.

# Incidencias pendientes y limitaciones conocidas (`MeteoRiotuerto Web`)

**Fecha de emisión:** 2026-12-12  
**Estado de incidencias técnicas (`AUD-001` a `AUD-036`):** **0 incidencias abiertas o pendientes de corrección**.

---

## 1. Situación tras la fase de corrección y validación

Las 35 incidencias clasificadas como críticas (5), altas (9), medias (11) y bajas (10) en `auditoria/INCIDENCIAS.md`, así como las mejoras técnicas derivadas de `AUD-015`, `AUD-039`, `AUD-042` y `AUD-045`, han sido corregidas, reproducidas de forma independiente y aprobadas por el Agente 6.

No queda ninguna discrepancia matemática ni defecto de código pendiente de resolución.

---

## 2. Limitaciones estructurales de origen y elementos no verificables externamente

Aunque no constituyen errores de la aplicación, se dejan documentadas con transparencia las siguientes limitaciones inherentes a los registros de origen o a fuentes externas:

1. **Ausencia de serie semihoraria en 2022 (`riotuerto_2022_30min.csv`):** el repositorio primario `egofer/meteoriotuerto` solo conserva la serie diaria para 2022 (`365` días). En consecuencia, para 2022 `estimated_sunshine_hours` y las horas exactas de extremos permanecen como `null`, y los extremos barométricos diarios `pressure_rel_min` y `pressure_rel_max` se igualan a la `SLP` media diaria reconstruida al no disponerse de lecturas de 30 min limpias.
2. **Lagunas instrumentales históricas (`2023` y `2024`) y corte parcial de `2026-12-10`:** faltan `25` días en 2023 (`2023-09-22..10-11`, `10-17` y `10-23..26`) y `7` días en mayo de 2024 (`2024-05-05..07` vacíos y `2024-05-13..16` ausentes). Conforme a la política estricta de no interpolación, estos días se mantienen como `null`. El último día consolidado del año en curso (`2026-12-10`) corresponde a un corte parcial (`42/48` tramos hasta las `20:30`) que se completará automáticamente en la siguiente sincronización diaria.
3. **Régimen horario histórico en `2023–2024` (`CET` fijo `UTC+1`):** los archivos semihorarios brutos de `2023` y `2024` registran la hora de verano en `UTC+1` sin cambio de horario estacional, por lo que las marcas horarias históricas de extremos en verano de `2023–2024` (como `2024-08-11 14:30`) reflejan el sello horario original `CET` de la exportación Ecowitt.
4. **Respuestas históricas en vivo de Weather Underground (`api.weather.com`):** al tratarse de un servicio externo en tiempo real sin archivo histórico propio, solo es verificable en el repositorio el código cliente de consulta/respaldo y la contingencia estática `data/live.json`.
5. **Desempate IEEE-754 en `top_amplitude_days` (`23,7 °C`):** el cálculo de amplitud diaria `temp_max - temp_min` antes de redondear a 1 decimal produce en `2024-08-11` (`42,1 - 18,4 = 23,700000000000003`) un residuo binario superior al de `2022-04-10` (`23,7`), por lo que la ordenación sobre valor sin redondear sitúa `2024-08-11` en el puesto 5 y `2022-04-10` en el 6. Al aplicarse idéntico criterio en `build_data.py` y en la referencia independiente, ambos coinciden exactamente y queda documentado en `REFERENCIAS_CALCULO.md`.

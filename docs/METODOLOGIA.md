# Metodología científica, criterios estadísticos y control de calidad

## 1. Objeto y alcance del documento

Este documento describe los procedimientos empleados en MeteoRiotuerto para transformar los registros instrumentales de la estación meteorológica automática de Barrio de Arriba (Riotuerto, Cantabria) en los indicadores climáticos, series históricas, efemérides y comparativas publicados en la web.

---

## 2. Emplazamiento, instrumentación y régimen horario

### 2.1. Coordenadas y entorno fisiográfico

- **Localidad y municipio:** Barrio de Arriba, Riotuerto (Cantabria, España).
- **Coordenadas geográficas de referencia (nivel barrio):** `43.341° N, 3.670° W` (`43.341, -3.670` en sistema WGS84 / EPSG:4326, redondeadas a 3 decimales, equivalentes a ~110 m de resolución espacial, para preservar la privacidad doméstica manteniendo el contexto topográfico y climático).
- **Altitud:** 115 m s. n. m.
- **Singularidades topográficas:** Ubicada en el fondo del valle del río Covadal (afluente de la cuenca del Miera), a 14 km de la costa cantábrica y a 5 km del puerto de Alisas. Presenta una acusada retención orográfica ante flujos húmedos del noroeste y episodios de recalentamiento adiabático (efecto Foehn) durante advecciones del sur.

### 2.2. Equipamiento meteorológico

- **Conjunto de sensores exteriores:** Estación automática Sainlogic WS3500 instalada en mástil de 3 metros libre de obstáculos inmediatos.
- **Pasarela de adquisición:** Ecowitt GW1200.
- **Intervalo de muestreo y archivo:** 30 minutos.
- **Inicio de operaciones:** 29 de noviembre de 2020 (serie consolidada en el repositorio de datos abiertos desde el 1 de enero de 2022).

### 2.3. Régimen horario de las series

Las series semihorarias originales presentan dos regímenes horarios diferenciados según el año de exportación:

- **Periodo 2023–2024:** Horario `CET` fijo (`UTC+1`, `Etc/GMT-1`) durante todo el año, sin saltos estacionales.
- **Periodo 2025–2026:** Zona horaria `Europe/Madrid` (`CET` en invierno, `UTC+1`; `CEST` en verano, `UTC+2`). Durante el repliegue otoñal de octubre, la hora repetida (`02:00` a `03:00`) se desambigua en UTC mediante el orden de aparición (`fold=0` para `CEST` y `fold=1` para `CET`), de modo que se preservan las 50 lecturas de esa jornada. En el adelanto primaveral de marzo se mantienen los 46 tramos reales del día.

---

## 3. Cobertura temporal y auditoría de los archivos originales

Antes de generar los productos JSON, el motor de procesamiento (`scripts/build_data.py`) audita los archivos CSV del repositorio primario `egofer/meteoriotuerto`:

1. **Año 2022 (`riotuerto_2022_daily.csv`):**
   - Serie diaria completa con 365 días válidos sobre 365 (100 %).
   - No existe archivo semihorario (`30min.csv`) publicado en el repositorio para 2022. Por ello, para este ejercicio se calculan las estadísticas diarias, mensuales y anuales, mientras que las horas de insolación directa y los extremos subdiarios quedan sin datos (`null`).
2. **Año 2023 (`riotuerto_2023_daily.csv` y `riotuerto_2023_30min.csv`):**
   - Serie diaria con 340 días válidos sobre 365 (93,2 %). Existe una interrupción técnica documentada de 20 días del 22 de septiembre al 11 de octubre de 2023, además de 5 jornadas aisladas en octubre (17 y 23 a 26).
   - En el archivo bruto `riotuerto_2023_30min.csv` se detectó un bloque incrustado de 340 filas de resúmenes diarios (índices 42 a 381) y 288 filas correspondientes a enero de 2024. El procesador filtra automáticamente ambos bloques sin alterar el archivo original, conservando los 15.629 registros intradiarios propios de 2023.
3. **Año 2024 (`riotuerto_2024_diario.csv` y `riotuerto_2024_30min.csv`):**
   - Año bisiesto con 359 días válidos sobre 366 (98,1 %).
   - El archivo `riotuerto_2024_diario.csv` emplea coma decimal entrecomillada (`"10,7"`), cabeceras de categoría en español e incluye 6 columnas de temperatura y humedad interior. El procesador normaliza el separador decimal y excluye los sensores interiores para mantener la homogeneidad con el resto de la serie exterior.
   - El archivo bruto `riotuerto_2024_30min.csv` contenía el año concatenado por duplicado (33.366 filas). Tras deduplicar marcas temporales en UTC y excluir registros de 2023 y 2025, se obtienen 16.582 registros semihorarios únicos.
4. **Año 2025 (`riotuerto_2025_daily.csv` y `riotuerto_2025_30min.csv`):**
   - Serie prácticamente íntegra con 364 días válidos sobre 365 (99,7 %) y 17.246 registros semihorarios tras preservar las 50 lecturas del cambio horario de octubre.
   - Incorpora el déficit de presión de vapor (`VPD`) a partir de agosto de 2025. Entre agosto y diciembre de 2025 la pasarela exportó `VPD(kPa)` en pascales (Pa), por lo que el procesador normaliza a kilopascales dividiendo entre `1.000` todo valor superior a `15,0`.
5. **Año 2026 (`riotuerto_2026_daily.csv` y `riotuerto_2026_30min.csv`):**
   - Año en curso con 344 días consolidados hasta el 10/12/2026 (100 % del periodo transcurrido, con actualización diaria automatizada vía GitHub Actions) y 16.429 registros semihorarios. El sistema registra además la trazabilidad de corte intradiario del último día (`last_day_date`, `last_day_30min_records` y `last_day_is_partial`) respecto a los tramos esperados del día (46, 48 o 50).
   - Se identifica en toda la web con carácter provisional y se excluye del cálculo de la línea base de referencia (2022–2025).

---

## 4. Definición matemática de los indicadores

### 4.1. Termometría

- **Temperatura media diaria ($T_{\text{med}}$):** Promedio aritmético de los registros de 30 minutos del día natural (`00:00` a `23:59` hora local), es decir, de las 48 muestras semihorarias habituales.
- **Temperatura máxima ($T_{\text{máx}}$) y mínima diaria ($T_{\text{mín}}$):** Valor máximo de `Temperature High(℃)` y valor mínimo de `Temperature Low(℃)` registrados durante el día natural.
- **Amplitud u oscilación térmica diaria ($\Delta T$):** Diferencia $\Delta T = T_{\text{máx}} - T_{\text{mín}}$ en un mismo día natural.
- **Umbrales térmicos contabilizados:**
  - *Día de helada:* $T_{\text{mín}} \le 0,0\text{ °C}$.
  - *Día cálido:* $T_{\text{máx}} \ge 25,0\text{ °C}$.
  - *Día de calor:* $T_{\text{máx}} \ge 30,0\text{ °C}$.
  - *Día de calor intenso:* $T_{\text{máx}} \ge 35,0\text{ °C}$.
  - *Día de calor extremo:* $T_{\text{máx}} \ge 40,0\text{ °C}$.
  - *Noche tropical:* $T_{\text{mín}} \ge 20,0\text{ °C}$.
  - *Noche ecuatorial o tórrida:* $T_{\text{mín}} \ge 25,0\text{ °C}$.

### 4.2. Pluviometría

- **Precipitación diaria ($P_{\text{día}}$):** Acumulado máximo diario alcanzado por el contador pluviométrico (`Daily(mm)`) al cierre del día natural.
- **Umbrales de días de lluvia:**
  - *Día de lluvia apreciable:* $P_{\text{día}} \ge 0,2\text{ mm}$ (paso mínimo de báscula del pluviómetro).
  - *Día de lluvia significativa:* $P_{\text{día}} \ge 1,0\text{ mm}$.
  - *Día de lluvia abundante:* $P_{\text{día}} \ge 10,0\text{ mm}$.
  - *Día de lluvia muy fuerte o torrencial:* $P_{\text{día}} \ge 30,0\text{ mm}$.
- **Rachas húmedas y secas:** Número máximo de días consecutivos con observación válida que cumplen $P_{\text{día}} \ge 0,2\text{ mm}$ (racha húmeda) o $P_{\text{día}} < 0,2\text{ mm}$ (racha seca). Si existe un hueco instrumental de días sin datos, la secuencia se corta para evitar fusionar periodos separados por una laguna.

### 4.3. Barometría y reducción al nivel del mar (SLP / QFF)

En los archivos originales, la columna `Pressure::Relative(hPa)` presentaba una descalibración variable respecto a la presión absoluta medida por el sensor, llegando en numerosas jornadas a arrojar valores inferiores a `Pressure::Absolute(hPa)` o desviaciones superiores a `5,0 hPa` respecto a la reducción física esperada para `115 m s. n. m.`.

Para garantizar la coherencia física de toda la serie, el procesador reconstruye la presión reducida al nivel del mar (`SLP` / `QFF`) a partir de `Pressure::Absolute(hPa)` mediante la ecuación hipsométrica estándar con gradiente térmico vertical de $0{,}0065\text{ °C/m}$:

$$P_{\text{SLP}} = P_{\text{abs}} \cdot \left(1 - \frac{0{,}0065 \cdot h}{T + 273{,}15 + 0{,}0065 \cdot h}\right)^{-5{,}257}$$

donde $h = 115\text{ m}$ es la altitud de la estación y $T$ es la temperatura media correspondiente al registro (con valor de respaldo de $14{,}5\text{ °C}$ si faltara temperatura). Los extremos diarios `pressure_rel_min` y `pressure_rel_max` combinan la `SLP` diaria con los mínimos y máximos de la `SLP` semihoraria cuando existe archivo de 30 minutos. Los valores originales se conservan en el procesamiento bajo las columnas `*_raw` para auditoría interna.

### 4.4. Anemometría, rosa de vientos y escala Beaufort

- **Velocidad media diaria y anual:** Media aritmética de la velocidad del viento en $\text{km/h}$.
- **Racha máxima:** Valor máximo alcanzado por `Wind Gust(km/h)` en el día, mes o año.
- **Rosa de los vientos (16 sectores):** Clasificación de los acimuts en 16 sectores de $22,5^\circ$ centrados en los rumbos cardinales, colaterales y subcolaterales ($\text{N}, \text{NNE}, \dots, \text{NNW}$). El rumbo predominante de cada año, estación o mes se determina por la moda sectorial, es decir, el sector con mayor número de observaciones válidas.
- **Escala Beaufort continua (`F0` a `F12`):** Cada registro de velocidad se clasifica mediante límite superior estricto (`<`) sin huecos decimales entre grados: `F0` ($< 1,0\text{ km/h}$), `F1` ($< 6,0$), `F2` ($< 12,0$), `F3` ($< 20,0$), `F4` ($< 29,0$), `F5` ($< 39,0$), `F6` ($< 50,0$), `F7` ($< 62,0$), `F8` ($< 75,0$), `F9` ($< 89,0$), `F10` ($< 103,0$), `F11` ($< 118,0$) y `F12` ($\ge 118,0\text{ km/h}$).

### 4.5. Radiación solar e insolación estimada

- **Control físico frente a irradiancia extraterrestre cenital (`toa_noon`):** Para cada fecha y la latitud de la estación (`43,341° N`), se calcula la irradiancia extraterrestre teórica al mediodía solar (`toa_noon`) a partir de la constante solar ($1.361\text{ W/m}^2$), la distancia relativa Tierra-Sol y la declinación solar diaria. Se anulan como picos espurios las lecturas que superan $1.361\text{ W/m}^2$, las que exceden $1{,}50 \cdot \text{toa\_noon}$ y las que combinan `UVI > 12` con irradiancia superior a $1{,}25 \cdot \text{toa\_noon}$.
- **Horas de insolación directa estimada:** Siguiendo el umbral de la OMM ($\ge 120\text{ W/m}^2$), la duración se pondera por el paso temporal real de cada registro válido de la serie `30min`: $0{,}5\text{ h}$ en los tramos semihorarios regulares y $4{,}0\text{ h}$ en los bloques de archivo de 4 horas (registros en punto a las `01:00`, `05:00`, `09:00`, `13:00`, `17:00` y `21:00` con separación $\ge 4{,}0\text{ h}$ respecto a las lecturas adyacentes).

### 4.6. Evapotranspiración de referencia ($\text{ET}_0$) y balance hídrico

La demanda evaporativa diaria se estima con la ecuación FAO-56 de Hargreaves-Samani (1985) para la latitud `43,341° N`:

$$\text{ET}_0 = 0{,}0023 \cdot R_{a,\text{eq}} \cdot (T_{\text{med}} + 17{,}8) \cdot \sqrt{\max(0, T_{\text{máx}} - T_{\text{mín}})}$$

donde $R_{a,\text{eq}} = 0{,}408 \cdot R_a$ es la radiación extraterrestre diaria convertida a evaporación equivalente ($\text{mm/día}$). Como término térmico medio se emplea directamente la $T_{\text{med}}$ observada a partir de las 48 muestras semihorarias del día cuando existen, manteniendo la media diaria instrumental frente a la aproximación $(T_{\text{máx}} + T_{\text{mín}}) / 2$. Cada valor diario de $\text{ET}_0$ se redondea a `0,1 mm`; el balance hídrico diario se calcula como $P_{\text{día}} - \text{ET}_0$.

### 4.7. Identificación algorítmica de patrones compatibles con «surada» y efecto Foehn (EVO-005)

Dado que una estación meteorológica en superficie registra variables locales en un único punto del valle, el procesador identifica patrones instrumentales compatibles con episodios de «surada» y efecto Foehn cuando concurren tres condiciones:

1. **Umbral direccional empírico (`120°–245°`):** Rumbo medio diario o al menos 4 intervalos semihorarios ($\ge 2\text{ h}$) con humedad relativa $\le 45\text{ \%}$ comprendidos entre $120^\circ$ y $245^\circ$. Este intervalo amplía el cuadrante sur meteorológico estándar ($135^\circ\text{–}225^\circ$, SE–S–SO) de forma empírica para cubrir la canalización local del flujo observada en la veleta de Barrio de Arriba tanto en compresiones térmicas encauzadas desde el SE–SSE ($124^\circ\text{–}159^\circ$) como en vendavales del SSO–SO ($203^\circ\text{–}233^\circ$).
2. **Ausencia de precipitación frontal relevante:** Precipitación diaria $< 5,0\text{ mm}$.
3. **Firma termohigrométrica o eólica:**
   - *Patrón eólico:* racha máxima diaria $\ge 35,0\text{ km/h}$ y humedad relativa mínima $\le 45\text{ \%}$.
   - *Patrón de compresión adiabática cálida:* humedad relativa mínima $\le 38\text{ \%}$ acompañada de temperatura máxima $\ge 28,0\text{ °C}$ o amplitud térmica diaria $\ge 16,0\text{ °C}$ (con racha $\ge 22,0\text{ km/h}$).

---

## 5. Control de calidad y tratamiento de anomalías

1. **Prohibición de interpolación:** Los huecos temporales se mantienen explícitamente como `null`. Nunca se inventan ni interpolan valores para rellenar días ausentes.
2. **Detección de paquetes de radiofrecuencia corruptos y reconciliación `30min` -> `daily`:**
   - En la auditoría de `riotuerto_2024_30min.csv` se identificó en la marca `2024-05-31 04:30:00` un paquete de telemetría espurio con $T_{\text{mín}} = -14,6\text{ °C}$, humedad mínima del $1\text{ \%}$, irradiancia de $1.655,2\text{ W/m}^2$ e índice UV `15` en plena noche (mientras a las `04:00` y `05:00` la temperatura era de $10,4\text{ °C}$ y $11,1\text{ °C}$ con $99\text{ \%}$ de humedad).
   - En el archivo diario oficial `riotuerto_2024_diario.csv` la temperatura mínima ya figuraba corregida a $10,3\text{ °C}$, pero permanecían contaminados los extremos de radiación, UV y humedad. El pipeline anula la trama corrupta de las `04:30:00` en `df_30` y reconcilia la fila diaria mediante `reconcile_daily_with_30min`, recalculando desde los 45 tramos semihorarios válidos restantes de esa jornada una humedad mínima real del `67 %` y una humedad media real del `86,7 %`. Todas las correcciones quedan registradas en `coverage.quality_audit`.
3. **Filtrado de UV extremo:** Las lecturas de `UVI > 12` (fuera de escala física en superficie a $43^\circ\text{ N}$) se excluyen de las series y récords validados, conservando el valor bruto en `uvi_max_raw` para trazabilidad instrumental.

---

## 6. Climatología estacional, comparativas y representatividad OMM

1. **Invierno meteorológico continuo (`DJF`):** Tanto la climatología estacional como la rosa de los vientos invernal unifican el trimestre continuo formado por diciembre del año $N-1$ junto con enero y febrero del año $N$ (`Dic(N-1) + Ene(N) + Feb(N)`). La única excepción corresponde a `2022`, cuyo invierno abarca enero y febrero por haberse iniciado la serie consolidada el 1 de enero de 2022.
2. **Línea base interna (`reference_baseline`):** Los valores medios anuales de referencia de temperatura, precipitación, días de lluvia, grados día, $\text{ET}_0$ y balance hídrico en `comparisons.json` se obtienen como el promedio aritmético de los valores anuales cerrados de los años completos (`2022–2025`), excluyendo el ejercicio provisional (`2026`).
3. **Regla OMM de representatividad ($\ge 80\text{ \%}$):** La inclusión de un mes o ejercicio dentro de las agregaciones estacionales, las comparativas mensuales y las normales provisionales del primer quinquenio (`2022–2026`, conforme a WMO-No. 1203) exige una cobertura mínima del `80 %` de los días del calendario en todos los años evaluados (`2022–2026`). Los meses por debajo de ese umbral se excluyen del cálculo y se documentan en `excluded_months`.
4. **Alineación bisiesta (`29-feb`) en comparativas:** Las curvas diarias acumuladas interanuales de precipitación se proyectan sobre un calendario maestro de `366` días (`2024-01-01` a `2024-12-31`, incluyendo `29-feb`). En los años no bisiestos, el acumulado en `29-feb` mantiene el valor alcanzado el `28-feb` para preservar la alineación exacta del resto del año.
5. **Limitación temporal según normativa OMM:** De acuerdo con los criterios de la Organización Meteorológica Mundial (OMM), la fijación de normales climatológicas estándar exige series continuadas y homogéneas de al menos 30 años (por ejemplo, `1991–2020`). Con registros consolidados desde 2022, la web describe la variabilidad interanual y los episodios recientes mediante promedios de corto periodo sin establecer normales climatológicas oficiales de 30 años ni atribuir tendencias climáticas de largo plazo.

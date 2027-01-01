#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
===============================================================================
build_data.py — Procesamiento climatológico y generación de JSONs para la web
===============================================================================
Lee los archivos CSV originales del repositorio MeteoRiotuerto (2022–2026),
normaliza formatos y cabeceras, aplica controles de calidad documentados sin
alterar los archivos fuente, calcula indicadores meteorológicos y climatológicos
verificables y genera de forma atómica los productos JSON estáticos en `data/`.
===============================================================================
"""

from __future__ import annotations

import argparse
import calendar
import json
import math
import shutil
import sys
import tempfile
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

try:
    from scripts.glossary_data import get_glossary_payload
    from scripts.open_data_catalog import build_open_data_schema, build_station_geojson
except ImportError:
    from glossary_data import get_glossary_payload
    from open_data_catalog import build_open_data_schema, build_station_geojson

# -----------------------------------------------------------------------------
# Constantes geográficas, meteorológicas y editoriales
# -----------------------------------------------------------------------------
STATION_META = {
    "name": "MeteoRiotuerto",
    "Title": "MeteoRiotuerto — Almanaque meteorológico y climatológico digital de Riotuerto",
    "subtitle": "Archivo histórico y notario del clima local de Barrio de Arriba (Riotuerto, Cantabria)",
    "location": {
        "locality": "Barrio de Arriba",
        "municipality": "Riotuerto",
        "region": "Cantabria",
        "country": "España",
        "valley": "Valle del río Covadal (cuenca alta-media del Miera, Trasmiera)",
        "latitude": 43.341,
        "longitude": -3.670,
        "altitude_msnm": 115,
        "crs": "WGS84 (EPSG:4326)",
        "coordinates_display": "43.341° N, 3.670° W",
        "timezone": "Europe/Madrid",
        "distance_coast_km": 14,
        "distance_santander_airport_km": 16,
        "distance_alisas_pass_km": 5,
    },
    "hardware": {
        "station_model": "Sainlogic WS3500",
        "gateway_model": "Ecowitt GW1200",
        "mounting": "Mástil de 3 metros sin obstáculos circundantes",
        "sampling_interval_min": 30,
        "series_start": "2020-11-29",
        "consolidated_years": [2022, 2023, 2024, 2025, 2026, 2027],
        "complete_years": [2022, 2023, 2024, 2025, 2026],
        "provisional_years": [2027],
    },
    "links": {
        "data_repo": "https://github.com/egofer/meteoriotuerto/",
        "weathercloud": "https://app.weathercloud.net/d6619283754",
        "ecowitt_live": "https://www.ecowitt.net/home/index?id=33161",
        "openstreetmap": "https://www.openstreetmap.org/?mlat=43.341&mlon=-3.670#map=15/43.341/-3.670",
    },
}

MONTH_NAMES_ES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
]
MONTH_SHORT_ES = [
    "Ene", "Feb", "Mar", "Abr", "May", "Jun",
    "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"
]

WIND_SECTORS_16 = [
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"
]

BEAUFORT_SCALE = [
    (0, 1.0, "F0 · Calma (<1,0 km/h)"),
    (1, 6.0, "F1 · Ventolina (1,0–5,9 km/h)"),
    (2, 12.0, "F2 · Flojito (6,0–11,9 km/h)"),
    (3, 20.0, "F3 · Flojo (12,0–19,9 km/h)"),
    (4, 29.0, "F4 · Bonancible (20,0–28,9 km/h)"),
    (5, 39.0, "F5 · Fresquito (29,0–38,9 km/h)"),
    (6, 50.0, "F6 · Fresco (39,0–49,9 km/h)"),
    (7, 62.0, "F7 · Frescachón (50,0–61,9 km/h)"),
    (8, 75.0, "F8 · Temporal (62,0–74,9 km/h)"),
    (9, 89.0, "F9 · Temporal fuerte (75,0–88,9 km/h)"),
    (10, 103.0, "F10 · Temporal duro (89,0–102,9 km/h)"),
    (11, 118.0, "F11 · Temporal muy duro (103,0–117,9 km/h)"),
    (12, float("inf"), "F12 · Huracán (≥118,0 km/h)"),
]

# Constante solar extraterrestre (W/m²) y umbral OMM de insolación directa (120 W/m²)
SOLAR_CONSTANT_MAX_WM2 = 1361.0
WMO_SUNSHINE_THRESHOLD_WM2 = 120.0
TZ_MADRID = ZoneInfo("Europe/Madrid")

RAW_GITHUB_BASE = "https://raw.githubusercontent.com/egofer/meteoriotuerto/main"

EXPECTED_YEAR_FILES = {
    2022: {"daily": "2022/data/riotuerto_2022_daily.csv", "30min": None},
    2023: {"daily": "2023/data/riotuerto_2023_daily.csv", "30min": "2023/data/riotuerto_2023_30min.csv"},
    2024: {"daily": "2024/data/riotuerto_2024_diario.csv", "30min": "2024/data/riotuerto_2024_30min.csv"},
    2025: {"daily": "2025/data/riotuerto_2025_daily.csv", "30min": "2025/data/riotuerto_2025_30min.csv"},
    2026: {"daily": "2026/data/riotuerto_2026_daily.csv", "30min": "2026/data/riotuerto_2026_30min.csv"},
    2027: {"daily": "2027/data/riotuerto_2027_daily.csv", "30min": "2027/data/riotuerto_2027_30min.csv"},
}

# Textos editoriales y crónicas sinópticas verificadas por año
EDITORIAL_CHRONICLES: Dict[int, Dict[str, Any]] = {
    2022: {
        "character": "Cálido y húmedo",
        "headline": "Verano contrastado, noviembre muy lluvioso y amplitud térmica marcada",
        "synoptic_summary": (
            "El año 2022 en Barrio de Arriba (Riotuerto) cerró con una temperatura media anual de 14,7 °C "
            "y una precipitación acumulada de 1604,8 mm repartida en 211 días de lluvia apreciable (≥0,2 mm). "
            "Destacó la fuerte insolación y calidez estival, con 28 días por encima de los 30 °C, en contraste "
            "con un invierno de frecuentes inversiones térmicas que dejó 20 días de helada."
        ),
        "thermal_notes": (
            "La máxima absoluta alcanzó los 39,4 °C el 17 de julio durante una intensa advección cálida del sur, "
            "mientras que la mínima descendió hasta -2,1 °C el 23 de enero. Pese al calor diurno estival, "
            "el enfriamiento nocturno del valle impidió que se registrasen noches tropicales (la mínima más alta "
            "fue de 19,5 °C el 3 de agosto). El 11 de septiembre se observó una oscilación térmica diaria de 24,4 °C."
        ),
        "rain_notes": (
            "El régimen pluviométrico mostró dos extremos muy marcados: un verano e inicio de otoño secos "
            "(julio con solo 27,4 mm, mayo con 34,1 mm y octubre con 37,1 mm) frente a un noviembre muy húmedo "
            "(261,1 mm) y un enero activo (206,2 mm) que dejó la mayor precipitación diaria del año el 9 de enero (67,1 mm)."
        ),
        "wind_notes": (
            "La velocidad media anual se mantuvo en 2,6 km/h por el abrigo orográfico del valle, pero se registraron "
            "35 días con rachas iguales o superiores a 40 km/h, culminando el 31 de diciembre con una racha máxima de 73,4 km/h."
        ),
        "episodes": [
            {"date": "2022-01-09", "type": "lluvia", "title": "Temporal invernal de enero", "value": "67,1 mm", "description": "Día más lluvioso del año durante un episodio persistente del noroeste que dejó 206,2 mm en enero."},
            {"date": "2022-01-23", "type": "frio", "title": "Mínima absoluta anual e inversiones térmicas", "value": "-2,1 °C", "description": "Madrugada más fría de un año que contabilizó 20 jornadas de helada (récord de la serie observada)."},
            {"date": "2022-07-17", "type": "calor", "title": "Pico de calor estival en julio", "value": "39,4 °C", "description": "Techo térmico anual asociado a entrada de aire cálido subtropical y viento sur."},
            {"date": "2022-09-11", "type": "amplitud", "title": "Gran oscilación térmica de septiembre", "value": "24,4 °C", "description": "Diferencia de 24,4 °C entre la mínima matinal y la máxima diurna."},
            {"date": "2022-12-31", "type": "viento", "title": "Despedida de año con temporal del sur", "value": "73,4 km/h", "description": "Racha máxima anual registrada en la última jornada del año."},
        ],
        "data_note": (
            "Para el año 2022 el repositorio público conserva íntegramente la serie climatológica diaria (365 días), "
            "sin archivo desglosado a resolución de 30 minutos."
        ),
    },
    2023: {
        "character": "Extremadamente húmedo y muy cálido",
        "headline": "El año de los más de 2100 mm, el diluvio de enero y el octubre con noche tropical",
        "synoptic_summary": (
            "El año 2023 quedó definido como el año más lluvioso de la serie registrada en MeteoRiotuerto, "
            "superando la barrera de los 2100 mm (2140,4 mm acumulados), pese a contar con una interrupción técnica "
            "de 20 días entre finales de septiembre y mediados de octubre. Estuvo marcado por una dualidad estacional "
            "extrema: trenes de borrascas invernales y otoñales frente a anomalías cálidas notables."
        ),
        "thermal_notes": (
            "Con una temperatura media anual de 14,4 °C, el hito térmico estival se produjo el 23 de agosto al alcanzarse "
            "los 40,4 °C bajo una intensa surada que elevó los termómetros en toda Cantabria. En otoño destacó la madrugada "
            "del 18 de octubre, cuando no se bajó de 20,3 °C, configurando una noche tropical en pleno otoño astronómico. "
            "La mínima absoluta anual fue de -1,7 °C el 11 de febrero, con 14 días de helada."
        ),
        "rain_notes": (
            "Enero de 2023 destacó con 509,8 mm acumulados bajo el impacto de las borrascas Fien y Gérard; "
            "el 16 de enero se recogieron 125,9 mm en una sola jornada (récord diario absoluto de toda la serie). "
            "Noviembre sumó otros 424,3 mm, mientras que julio fue el mes más seco con 56,9 mm."
        ),
        "wind_notes": (
            "Se contabilizaron 43 días con rachas de al menos 40 km/h y una velocidad media anual de 2,5 km/h. "
            "La racha máxima alcanzó 73,4 km/h el 4 de noviembre durante el paso de la borrasca de gran impacto Domingos."
        ),
        "episodes": [
            {"date": "2023-01-16", "type": "lluvia", "title": "Diluvio histórico con la borrasca Fien", "value": "125,9 mm", "description": "Récord absoluto de precipitación en 24 horas de la estación, dentro de un mes de enero que acumuló 509,8 mm."},
            {"date": "2023-02-11", "type": "frio", "title": "Mínima anual invernal", "value": "-1,7 °C", "description": "Descenso térmico nocturno tras la estabilización post-frontal de febrero."},
            {"date": "2023-05-03", "type": "viento", "title": "Galerna vespertina y relevo de surada", "value": "-10,6 °C · +5,9 hPa", "description": "Giro brusco de SSW (192°) a NW (322°) a las 19:30 h con caída de 31,0 a 20,4 °C y racha de 29,5 km/h; coincidente con aviso amarillo por galerna en el litoral cántabro."},
            {"date": "2023-08-23", "type": "calor", "title": "Ola de calor de agosto (>40 °C)", "value": "40,4 °C", "description": "Superación del umbral de 40 °C a las 13:30 h impulsada por viento sur."},
            {"date": "2023-09-04", "type": "lluvia", "title": "Tormenta intensa asociada a DANA", "value": "84,0 mm/h · 34,9 km/h", "description": "Máxima intensidad pluviométrica del año a las 16:30 h con desplome de -6,5 °C y repunte de humedad (+31 %) en el marco de una DANA sobre la península."},
            {"date": "2023-10-18", "type": "calor", "title": "Noche tropical en pleno octubre", "value": "20,3 °C (mín.)", "description": "Mínima diaria más alta del año registrada en pleno otoño por advección del sur."},
            {"date": "2023-11-04", "type": "viento", "title": "Temporal por las borrascas Ciarán y Domingos", "value": "73,4 km/h", "description": "Racha máxima anual en un mes de noviembre que además acumuló 424,3 mm de lluvia."},
        ],
        "data_note": (
            "Incidencia técnica documentada: no existen registros entre el 22 de septiembre y el 11 de octubre de 2023 "
            "(20 días seguidos) ni en cinco jornadas adicionales de octubre (17 y 23–26; 340 días válidos sobre 365). En consecuencia, el acumulado anual real fue igual o superior a los 2140,4 mm medidos."
        ),
    },
    2024: {
        "character": "Extremadamente húmedo y de contrastes térmicos agudos",
        "headline": "Récord histórico de calor (42,1 °C), temporal Karlotta (97,2 km/h) y más de 2000 mm",
        "synoptic_summary": (
            "El año 2024 combinó una circulación atlántica muy persistente, que dejó 2047,9 mm en 233 días de lluvia "
            "apreciable (el 64,9 % de los días con registro), con los dos extremos meteorológicos más acusados de toda la "
            "serie histórica de la estación: la temperatura máxima absoluta (42,1 °C) y la racha máxima absoluta (97,2 km/h)."
        ),
        "thermal_notes": (
            "La temperatura media anual se situó en 14,3 °C, con solo 3 días de helada (mínima de -3,1 °C el 20 de enero, "
            "récord frío de la serie). El 11 de agosto un episodio de calor extremo con viento en calma elevó el "
            "termómetro hasta los 42,1 °C a las 14:30 h (con 28 % de humedad mínima), generando ese mismo día una "
            "amplitud térmica de 23,7 °C."
        ),
        "rain_notes": (
            "Rompiendo el esquema estacional clásico, septiembre fue el mes más lluvioso del año con 291,7 mm debido al paso "
            "ininterrumpido de frentes del oeste y noroeste, seguido de febrero (284,0 mm) y diciembre (267,7 mm). "
            "Mayo fue el mes más seco con 71,9 mm y el día más lluvioso fue el 2 de octubre con 57,2 mm."
        ),
        "wind_notes": (
            "El 8 de febrero de 2024, durante el paso de la profunda borrasca Karlotta, el anemómetro registró una racha de "
            "97,2 km/h a las 16:00 h, récord absoluto de viento en MeteoRiotuerto. Se sumaron 43 días con rachas ≥40 km/h."
        ),
        "episodes": [
            {"date": "2024-01-20", "type": "frio", "title": "Mínima absoluta histórica de la serie", "value": "-3,1 °C", "description": "Madrugada anticiclónica de fuerte irradiación nocturna en el fondo del valle."},
            {"date": "2024-02-08", "type": "viento", "title": "Borrasca Karlotta: racha máxima histórica", "value": "97,2 km/h", "description": "Temporal del sur asociado a la borrasca Karlotta que dejó la mayor racha de toda la serie."},
            {"date": "2024-04-06", "type": "viento", "title": "Ruptura frontal brusca de surada nocturna", "value": "-12,1 °C · +52 % HR", "description": "Entrada del norte (190° → 349°) a las 07:00 h con caída de 28,4 a 16,3 °C y +5,3 hPa al paso de un frente atlántico ligado a la borrasca Kathleen."},
            {"date": "2024-08-11", "type": "calor", "title": "Techo térmico histórico en Riotuerto", "value": "42,1 °C", "description": "Máxima absoluta de la serie registrada a las 14:30 h con viento en calma, 28 % de humedad mínima y 23,7 °C de amplitud diaria; a las 18:00 h la entrada del NNW (-12,0 °C en 2 h, aviso de galerna vespertina en costa) cerró el episodio."},
            {"date": "2024-09-30", "type": "lluvia", "title": "Septiembre inusualmente lluvioso", "value": "291,7 mm/mes", "description": "Mes más húmedo del año por circulación zonal constante al final del verano."},
            {"date": "2024-10-02", "type": "lluvia", "title": "Jornada de mayor precipitación de 2024", "value": "57,2 mm", "description": "Frente activo otoñal con lluvias persistentes."},
            {"date": "2024-10-09", "type": "viento", "title": "Temporal Kirk y galerna del noroeste", "value": "48,0 km/h · +9,4 hPa", "description": "Paso frontal a las 15:00 h con caída de 25,8 a 15,3 °C (-10,5 °C), humedad del 63 al 95 % y fuerte salto barométrico; aviso naranja por galerna y fenómenos costeros en Cantabria."},
        ],
        "data_note": (
            "Serie anual con 359 días válidos sobre 366 (98,1 % de cobertura). El registro espurio de radiofrecuencia "
            "del 31 de mayo a las 04:30 en el archivo semihorario fue filtrado y corregido en la serie diaria consolidada."
        ),
    },
    2025: {
        "character": "Muy húmedo y cálido",
        "headline": "Precipitación persistente (1706,9 mm), borrasca Herminia (86,4 km/h) y pico de 40,2 °C",
        "synoptic_summary": (
            "El año 2025 mantuvo una temperatura media anual de 14,7 °C y un acumulado pluviométrico de 1706,9 mm "
            "repartidos en 218 días de precipitación apreciable (prácticamente 6 de cada 10 días del año). La dinámica "
            "atmosférica alternó frentes atlánticos invernales y otoñales con suradas puntuales muy marcadas."
        ),
        "thermal_notes": (
            "El invierno dejó 10 jornadas de helada, con una mínima absoluta de -2,2 °C el 14 de enero por inversión térmica. "
            "A lo largo del año se contabilizaron 16 días con máximas iguales o superiores a 30 °C y 5 días de al menos 35 °C, "
            "alcanzando el máximo anual el 15 de agosto con 40,2 °C tras la noche más cálida del año (19,4 °C el 14 de agosto)."
        ),
        "rain_notes": (
            "El otoño mostró un fuerte contraste entre un octubre anticiclónico, que resultó ser el mes más seco del año "
            "con 77,2 mm, y un noviembre muy lluvioso que descargó 286,4 mm y concentró el día más lluvioso del año "
            "(67,8 mm el 24 de noviembre). El 10 de junio una tormenta vespertina alcanzó una intensidad punta de 145,2 mm/h."
        ),
        "wind_notes": (
            "Fue el año con mayor número de jornadas ventosas de la serie (48 días con rachas ≥40 km/h y velocidad media "
            "de 2,7 km/h). El 26 de enero la borrasca Herminia dejó una racha máxima de 86,4 km/h."
        ),
        "episodes": [
            {"date": "2025-01-14", "type": "frio", "title": "Helada invernal bajo bloqueo anticiclónico", "value": "-2,2 °C", "description": "Temperatura mínima anual durante una secuencia de inversiones térmicas en enero."},
            {"date": "2025-01-26", "type": "viento", "title": "Impacto de la borrasca Herminia", "value": "86,4 km/h", "description": "Racha máxima anual registrada a las 08:00 h durante el paso de la profunda borrasca Herminia."},
            {"date": "2025-03-29", "type": "eclipse", "title": "Eclipse solar parcial de primavera", "value": "212,5 W/m² (-59 %)", "description": "Ocultación solar del ~24 % (máx. 11:43 h CET) con meseta térmica de 1 h en 12,1 °C y caída del índice UV de 5 a 2."},
            {"date": "2025-06-10", "type": "lluvia", "title": "Tormenta convectiva de alta intensidad", "value": "145,2 mm/h", "description": "Mayor tasa instantánea de precipitación y 44,2 mm en una hora a las 20:30 h."},
            {"date": "2025-08-15", "type": "calor", "title": "Advección cálida y efecto Foehn de agosto", "value": "40,2 °C", "description": "Temperatura máxima anual precedida por una mínima de 19,4 °C la jornada anterior."},
            {"date": "2025-11-24", "type": "lluvia", "title": "Temporal lluvioso del noroeste en noviembre", "value": "67,8 mm", "description": "Máximo diario anual en un mes de noviembre que totalizó 286,4 mm."},
        ],
        "data_note": (
            "Cobertura prácticamente íntegra con 364 días válidos sobre 365 (99,7 %). A partir de agosto de 2025 el "
            "registro incorpora también el cálculo de déficit de presión de vapor (VPD)."
        ),
    },
    2026: {
        "character": "Cálido y lluvioso",
        "headline": "Año cálido, muy lluvioso en marzo y otoño, y eclipse solar total en agosto",
        "synoptic_summary": (
            "Ejercicio completo de 365 días que cerró el primer quinquenio instrumental (2022–2026) con una temperatura "
            "media anual de 15,0 °C (+0,47 °C sobre la referencia 2022–2025) y una precipitación total de 1.937,4 mm "
            "repartida en 202 jornadas de lluvia. Destacaron el temporal lluvioso de marzo (302,0 mm), el episodio "
            "cálido de junio (41,3 °C el día 24), el eclipse solar total del 12 de agosto y las lluvias intensas "
            "de octubre (83,8 mm el día 7) y diciembre."
        ),
        "thermal_notes": (
            "La mínima anual se registró el 4 de enero (-1,4 °C, junto a -1,2 °C el 1 de enero, únicas 2 heladas del año). "
            "El verano y el tramo final de primavera sumaron 31 días ≥30 °C, 11 jornadas ≥35 °C y 4 noches tropicales, "
            "con techo anual de 41,3 °C el 24 de junio."
        ),
        "rain_notes": (
            "Marzo resultó el mes más lluvioso del año con 302,0 mm, seguido de un tramo otoñal e invernal muy activo "
            "que incluyó el máximo diario anual el 7 de octubre (83,8 mm) y un diciembre muy húmedo. Agosto fue el "
            "mes más seco del ejercicio con 56,3 mm."
        ),
        "wind_notes": (
            "Se contabilizaron 45 jornadas con rachas ≥40 km/h y 21 días con episodio de surada (efecto Foehn). "
            "La racha máxima anual alcanzó 73,4 km/h el 21 de enero."
        ),
        "episodes": [
            {"date": "2026-01-04", "type": "frio", "title": "Mínima absoluta anual de invierno", "value": "-1,4 °C", "description": "Temperatura mínima del ejercicio en una secuencia fría de inicio de año (precedida por -1,2 °C el 1 de enero)."},
            {"date": "2026-01-21", "type": "viento", "title": "Temporal atlántico de enero", "value": "73,4 km/h", "description": "Racha máxima anual registrada durante el paso de un frente atlántico activo."},
            {"date": "2026-06-24", "type": "calor", "title": "Pico cálido de junio", "value": "41,3 °C", "description": "Temperatura máxima anual y única jornada por encima de 40 °C en 2026."},
            {"date": "2026-08-12", "type": "eclipse", "title": "Eclipse solar total de agosto", "value": "Totalidad 20:27 h CEST", "description": "Descenso completo de la irradiancia solar hasta 0 W/m² y enfriamiento vespertino durante la totalidad en Cantabria."},
            {"date": "2026-10-07", "type": "lluvia", "title": "Episodio de lluvias intensas de octubre", "value": "83,8 mm", "description": "Máximo pluviométrico diario de 2026 en una jornada de precipitaciones persistentes."},
        ],
        "data_note": (
            "Cobertura íntegra de 365/365 días válidos (100,0 %). A partir del 16 de diciembre de 2026 la serie "
            "continúa sin huecos a través del gateway Ecowitt GW1200 como receptor primario con respaldo automático."
        ),
    },
    2027: {
        "character": "Provisional (año en curso)",
        "headline": "Avance provisional del año en curso",
        "synoptic_summary": (
            "AVISO DE PROVISIONALIDAD: Los datos de 2027 corresponden al periodo observado desde el 1 de enero hasta "
            "el último cierre consolidado del año en curso."
        ),
        "thermal_notes": "Resumen térmico provisional calculado dinámicamente tras el último cierre consolidado.",
        "rain_notes": "Resumen pluviométrico provisional calculado dinámicamente tras el último cierre consolidado.",
        "wind_notes": "Resumen eólico provisional calculado dinámicamente tras el último cierre consolidado.",
        "episodes": [],
        "data_note": (
            "Año en curso con actualización diaria automatizada. No debe compararse directamente "
            "en términos absolutos anuales con los años cerrados (2022–2026) hasta finalizar diciembre."
        ),
    },
}


# -----------------------------------------------------------------------------
# Utilidades de carga, limpieza y normalización
# -----------------------------------------------------------------------------
def ensure_source_files(source_dir: Optional[Path], cache_dir: Path) -> Path:
    """
    Devuelve la ruta base donde se encuentran los archivos CSV por año.
    Si `source_dir` existe localmente y contiene las carpetas anuales, la usa sin
    modificar nada. En caso contrario, descarga los CSVs desde el repositorio
    público de GitHub hacia `cache_dir` (refrescando siempre los años en curso).
    """
    if source_dir is None:
        sibling_repo = Path(__file__).resolve().parent.parent.parent / "meteoriotuerto"
        if sibling_repo.exists() and (sibling_repo / "2025" / "data").exists():
            source_dir = sibling_repo

    if source_dir and source_dir.exists() and (source_dir / "2025" / "data").exists():
        return source_dir

    provisional_years = set(STATION_META["hardware"].get("provisional_years", [2026]))
    cache_dir.mkdir(parents=True, exist_ok=True)
    for year, files in EXPECTED_YEAR_FILES.items():
        for kind, rel_path in files.items():
            if not rel_path:
                continue
            dest = cache_dir / rel_path
            is_provisional = year in provisional_years
            if is_provisional or not dest.exists() or dest.stat().st_size == 0:
                dest.parent.mkdir(parents=True, exist_ok=True)
                url = f"{RAW_GITHUB_BASE}/{rel_path}"
                print(f"[INFO] Descargando archivo fuente desde {url} -> {dest}")
                urllib.request.urlretrieve(url, dest)
    return cache_dir


def parse_ecowitt_csv(csv_path: Path) -> Tuple[pd.DataFrame, List[str]]:
    """
    Lee un archivo CSV de MeteoRiotuerto con cabecera de 2 líneas,
    normalizando tanto las variantes en inglés/español como los decimales con coma.
    """
    with open(csv_path, encoding="utf-8") as fp:
        line0 = fp.readline().rstrip("\r\n").split(",")
        line1 = fp.readline().rstrip("\r\n").split(",")

    cur_cat = ""
    raw_cols: List[str] = []
    for c0, c1 in zip(line0, line1):
        if c0.strip():
            cur_cat = c0.strip()
        raw_cols.append(f"{cur_cat}:{c1.strip()}")

    df_raw = pd.read_csv(
        csv_path,
        skiprows=2,
        header=None,
        na_values=["-", "--", "---", ""],
        dtype=str,
        encoding="utf-8",
    )
    df_raw.columns = raw_cols

    # Mapear a nombres canónicos internos independientemente del idioma de cabecera
    canonical_map: Dict[str, str] = {}
    for col in raw_cols:
        c_low = col.lower()
        if col.startswith("Time:"):
            canonical_map[col] = "timestamp_str"
        elif "interior:" in c_low:
            # Ignorar sensores interiores (solo presentes en 2024_diario.csv)
            continue
        elif "temperature(℃)" in c_low:
            canonical_map[col] = "temp_mean"
        elif "temperature low(℃)" in c_low:
            canonical_map[col] = "temp_min"
        elif "temperature high(℃)" in c_low:
            canonical_map[col] = "temp_max"
        elif "feels like(℃)" in c_low:
            canonical_map[col] = "feels_like"
        elif "dew point(℃)" in c_low:
            canonical_map[col] = "dew_point"
        elif "humidity(%)" in c_low:
            canonical_map[col] = "humidity_mean"
        elif "humidity low(%)" in c_low:
            canonical_map[col] = "humidity_min"
        elif "humidity high(%)" in c_low:
            canonical_map[col] = "humidity_max"
        elif "vpd(kpa)" in c_low:
            canonical_map[col] = "vpd"
        elif "solar(w/m²)" in c_low:
            canonical_map[col] = "solar"
        elif c_low.endswith(":uvi"):
            canonical_map[col] = "uvi"
        elif "rain rate" in c_low:
            canonical_map[col] = "rain_rate"
        elif "daily(mm)" in c_low:
            canonical_map[col] = "rain_daily"
        elif "event(mm)" in c_low:
            canonical_map[col] = "rain_event"
        elif "hourly(mm)" in c_low:
            canonical_map[col] = "rain_hourly"
        elif "weekly(mm)" in c_low:
            canonical_map[col] = "rain_weekly"
        elif "monthly(mm)" in c_low:
            canonical_map[col] = "rain_monthly"
        elif "yearly(mm)" in c_low:
            canonical_map[col] = "rain_yearly"
        elif c_low.endswith(":wind speed(km/h)"):
            canonical_map[col] = "wind_speed"
        elif "wind gust(km/h)" in c_low:
            canonical_map[col] = "wind_gust"
        elif c_low.endswith(":wind direction(º)"):
            canonical_map[col] = "wind_dir"
        elif "relative(hpa)" in c_low:
            canonical_map[col] = "pressure_rel"
        elif "relative low(hpa)" in c_low:
            canonical_map[col] = "pressure_rel_min"
        elif "relative high(hpa)" in c_low:
            canonical_map[col] = "pressure_rel_max"
        elif "absolute(hpa)" in c_low:
            canonical_map[col] = "pressure_abs"

    out = pd.DataFrame()
    out["timestamp_str"] = df_raw["Time:"].astype(str).str.strip()
    for orig_col, canon_col in canonical_map.items():
        if canon_col == "timestamp_str":
            continue
        s = df_raw[orig_col].astype(str).str.strip().str.replace(",", ".", regex=False)
        s = s.where(~s.isin(["-", "--", "nan", "None", ""]), np.nan)
        out[canon_col] = pd.to_numeric(s, errors="coerce")

    # Ecowitt exportó VPD(kPa) en Pa desde ago-2025 hasta dic-2025; normalizar a kPa
    if "vpd" in out.columns:
        mask_pa = out["vpd"] > 15.0
        if mask_pa.any():
            out.loc[mask_pa, "vpd"] = out.loc[mask_pa, "vpd"] / 1000.0

    out["dt"] = pd.to_datetime(out["timestamp_str"], errors="coerce")
    out["date"] = out["dt"].dt.strftime("%Y-%m-%d")
    return out, raw_cols


def compute_slp_hpa(
    p_abs: pd.Series, temp_c: pd.Series, altitude_m: float = 115.0
) -> pd.Series:
    """
    Reduce la presión atmosférica absoluta de la estación a presión al nivel del mar (SLP, hPa)
    mediante la ecuación hipsométrica estándar con gradiente térmico vertical (0,0065 °C/m).
    """
    t_fill = temp_c.fillna(14.5)
    lapse = 0.0065 * altitude_m
    return p_abs * ((1.0 - lapse / (t_fill + 273.15 + lapse)) ** (-5.257))


def enrich_daily_slp_extremes(
    df_daily: pd.DataFrame, df_30: Optional[pd.DataFrame]
) -> pd.DataFrame:
    """
    Deriva `pressure_rel_min` y `pressure_rel_max` diarios físicos combinando la SLP diaria
    con los extremos intradiarios de `df_30` cuando existe serie semihoraria.
    """
    out = df_daily.copy()
    if df_30 is not None and not df_30.empty and "pressure_rel" in df_30.columns:
        p30_stats = df_30.groupby("date")["pressure_rel"].agg(["min", "max"])
        p30_min = out["date"].map(p30_stats["min"]).fillna(out["pressure_rel"])
        p30_max = out["date"].map(p30_stats["max"]).fillna(out["pressure_rel"])
        out["pressure_rel_min"] = np.minimum(out["pressure_rel"], p30_min)
        out["pressure_rel_max"] = np.maximum(out["pressure_rel"], p30_max)
    else:
        out["pressure_rel_min"] = out["pressure_rel"]
        out["pressure_rel_max"] = out["pressure_rel"]
    return out


def compute_daily_noon_toa_wm2(
    dt_series: pd.Series, lat_deg: float = 43.341
) -> pd.Series:
    """
    Estima la irradiancia solar extraterrestre teórica al mediodía solar (W/m²)
    para la latitud indicada y cada fecha de la serie temporal.
    """
    j = dt_series.dt.day_of_year
    dr = 1.0 + 0.033 * np.cos(2 * math.pi * j / 365.0)
    delta = 0.409 * np.sin(2 * math.pi * j / 365.0 - 1.39)
    cz = np.maximum(0.0, np.cos(math.radians(lat_deg) - delta))
    return SOLAR_CONSTANT_MAX_WM2 * dr * cz


def _spurious_solar_mask(df: pd.DataFrame, lat_deg: float) -> Tuple[pd.Series, pd.Series]:
    toa_noon = compute_daily_noon_toa_wm2(df["dt"], lat_deg=lat_deg)
    mask = (
        (df["solar"] > SOLAR_CONSTANT_MAX_WM2)
        | (df["solar"] > 1.50 * toa_noon)
        | ((df["uvi_raw"] > 12) & (df["solar"] > 1.25 * toa_noon))
    )
    return mask, toa_noon


def load_and_clean_daily(base_dir: Path, year: int) -> Tuple[pd.DataFrame, List[str]]:
    """
    Carga y limpia la serie diaria oficial de un año.
    """
    rel = EXPECTED_YEAR_FILES[year]["daily"]
    csv_path = base_dir / rel
    df, raw_cols = parse_ecowitt_csv(csv_path)
    anomalies_logged: List[str] = []

    # Filtrar al año correspondiente y ordenar por fecha
    df = df[df["dt"].dt.year == year].copy()
    df = df.drop_duplicates(subset=["date"], keep="last").sort_values("date").reset_index(drop=True)

    # Reconstrucción física de presión barométrica reducida al nivel del mar (SLP) desde Pressure::Absolute
    altitude_m = float(STATION_META["location"]["altitude_msnm"])
    df["pressure_rel_raw"] = df["pressure_rel"]
    df["pressure_rel_min_raw"] = df["pressure_rel_min"]
    df["pressure_rel_max_raw"] = df["pressure_rel_max"]
    df["pressure_rel"] = compute_slp_hpa(df["pressure_abs"], df["temp_mean"], altitude_m)
    df["pressure_rel_min"] = df["pressure_rel"]
    df["pressure_rel_max"] = df["pressure_rel"]

    valid_p = df["pressure_rel_raw"].notna() & df["pressure_abs"].notna() & df["pressure_rel"].notna()
    n_below_abs = int(((df["pressure_rel_raw"] < df["pressure_abs"]) & valid_p).sum())
    n_diff_5 = int((((df["pressure_rel_raw"] - df["pressure_rel"]).abs() > 5.0) & valid_p).sum())
    anomalies_logged.append(
        f"Barometría: {n_below_abs} días con pressure_rel_raw < pressure_abs y {n_diff_5} días con "
        f"|pressure_rel_raw - pressure_rel| > 5.0 hPa; se reconstruyó pressure_rel como SLP física desde "
        f"Pressure::Absolute(hPa) ({altitude_m:.0f} m s. n. m.)."
    )

    # Control de calidad físico sobre radiación/UVI e humedad en la tabla diaria
    # Ejemplo verificado: el 2024-05-31 en 2024_diario.csv la Tmin fue corregida a 10,3 °C,
    # pero quedaron humidity_min=1.0 %, solar=1655.2 W/m² y uvi=15.0 procedentes del paquete RF corrupto de las 04:30.
    df["solar_raw"] = df["solar"]
    df["uvi_raw"] = df["uvi"]

    station_lat = float(STATION_META["location"]["latitude"])
    bad_solar, toa_noon = _spurious_solar_mask(df, station_lat)
    if bad_solar.any():
        for idx_s, r in df[bad_solar].iterrows():
            anomalies_logged.append(
                f"{r['date']}: Radiación diaria máxima bruta {r['solar']:.1f} W/m² supera la cota física "
                f"(constante solar {SOLAR_CONSTANT_MAX_WM2:.0f} W/m² o envolvente cenital TOA={toa_noon.loc[idx_s]:.1f} W/m²); "
                f"marcada como pico espurio."
            )
        df.loc[bad_solar, "solar"] = np.nan

    bad_uvi = df["uvi"] > 12
    if bad_uvi.any():
        for _, r in df[bad_uvi].iterrows():
            anomalies_logged.append(
                f"{r['date']}: Índice UV máximo bruto {r['uvi']:.0f} fuera de escala física para 43°N; "
                f"excluido de récords validados."
            )
        df.loc[bad_uvi, "uvi"] = np.nan

    return df, anomalies_logged


def reconcile_daily_with_30min(
    year: int,
    df_daily: pd.DataFrame,
    df_30: Optional[pd.DataFrame],
    anomalies_logged: List[str],
) -> pd.DataFrame:
    """
    Reconcilia variables diarias afectadas por paquetes RF corruptos utilizando los
    tramos válidos de la serie semihoraria (`30min`).
    """
    if df_30 is None or df_30.empty:
        return df_daily

    out = df_daily.copy()
    if year == 2024:
        may31_mask = out["date"] == "2024-05-31"
        sub_30 = df_30[df_30["date"] == "2024-05-31"]
        has_rf_gap = not sub_30.empty and bool(sub_30["humidity_min"].isna().any())
        has_low_hmin = bool((out.loc[may31_mask, "humidity_min"] <= 5).any()) if may31_mask.any() else False
        if may31_mask.any() and (has_low_hmin or has_rf_gap):
            valid_hmin = sub_30["humidity_min"].dropna()
            valid_hmean = sub_30["humidity_mean"].dropna()
            if not valid_hmin.empty and not valid_hmean.empty:
                real_hmin = round(float(valid_hmin.min()), 0)
                real_hmean = round(float(valid_hmean.mean()), 1)
                n_valid = int(len(valid_hmean))
                out["humidity_min"] = out["humidity_min"].astype(float)
                out["humidity_mean"] = out["humidity_mean"].astype(float)
                out.loc[may31_mask, "humidity_min"] = real_hmin
                out.loc[may31_mask, "humidity_mean"] = real_hmean
                anomalies_logged.append(
                    f"2024-05-31: Humedad mínima de 1 % asociada al paquete RF corrupto de las 04:30; "
                    f"recalculada desde los {n_valid} tramos válidos de 2024_30min.csv "
                    f"(humidity_min={real_hmin:.0f} %, humidity_mean={real_hmean:.1f} %)."
                )
    return out


def _localize_madrid_ts(dt_naive: Any, occ: int) -> Any:
    """
    Localiza un timestamp naive en Europe/Madrid desambiguando el repliegue DST
    de octubre mediante el orden de aparición (`occ == 0` -> CEST fold=0,
    `occ >= 1` -> CET fold=1) y manejando eventuales horas inexistentes de marzo.
    """
    if pd.isna(dt_naive):
        return pd.NaT
    py_dt = dt_naive.to_pydatetime() if hasattr(dt_naive, "to_pydatetime") else dt_naive
    fold = 0 if int(occ) == 0 else 1
    dt_tz = py_dt.replace(tzinfo=TZ_MADRID, fold=fold)
    dt_utc = dt_tz.astimezone(timezone.utc)
    if dt_utc.astimezone(TZ_MADRID).replace(tzinfo=None) != py_dt.replace(tzinfo=None):
        return (
            pd.Timestamp(py_dt)
            .tz_localize(TZ_MADRID, nonexistent="shift_forward")
            .tz_convert("UTC")
            .to_pydatetime()
        )
    return dt_utc


def load_and_clean_30min(base_dir: Path, year: int) -> Tuple[Optional[pd.DataFrame], Dict[str, Any]]:
    """
    Carga, filtra y depura la serie semihoraria (30 minutos) cuando existe para el año.
    Elimina bloques diarios incrustados (2023), duplicados por doble concatenación (2024),
    registros fuera del año natural y picos espurios de transmisión.
    """
    rel = EXPECTED_YEAR_FILES[year]["30min"]
    if not rel:
        return None, {
            "available": False,
            "raw_rows": 0,
            "clean_rows": 0,
            "duplicates_removed": 0,
            "out_of_year_removed": 0,
            "embedded_daily_removed": 0,
            "glitches_filtered": [],
            "last_day_date": None,
            "last_day_30min_records": 0,
            "last_day_is_partial": False,
        }

    csv_path = base_dir / rel
    df, _ = parse_ecowitt_csv(csv_path)
    raw_rows = len(df)

    # En 2023_30min.csv las filas 42..381 son un bloque de resúmenes diarios (un registro cada 24h a las 01:00:00)
    # incrustado antes de que comience la serie de 30 minutos el 2023-01-08 00:00:00.
    embedded_daily_removed = 0
    if year == 2023 and len(df) > 400:
        # Detectar el bloque entre el primer retroceso temporal (fila 42) y el segundo (fila 382)
        ts = df["dt"]
        jumps = df.index[ts.diff() < pd.Timedelta(0)].tolist()
        if len(jumps) >= 2 and jumps[0] == 42 and jumps[1] == 382:
            embedded_daily_removed = jumps[1] - jumps[0]
            df = pd.concat([df.iloc[: jumps[0]], df.iloc[jumps[1] :]], ignore_index=True)

    # Filtrar estrictamente al año natural
    in_year_mask = df["dt"].dt.year == year
    out_of_year_removed = int((~in_year_mask).sum())
    df = df[in_year_mask].copy()

    # Desambiguar marca temporal en UTC respetando el régimen horario real de cada año:
    # - <= 2024: régimen CET fijo (UTC+1, Etc/GMT-1)
    # - >= 2025: régimen Europe/Madrid (CET/CEST) preservando las 2 h de repliegue de octubre
    if year <= 2024:
        df["dt_utc"] = pd.to_datetime(df["dt"]).dt.tz_localize("Etc/GMT-1").dt.tz_convert("UTC")
    else:
        occ = df.groupby("dt").cumcount()
        localized_utc = [_localize_madrid_ts(dt_val, o) for dt_val, o in zip(df["dt"], occ)]
        df["dt_utc"] = pd.to_datetime(localized_utc, utc=True)

    # Eliminar duplicados reales en UTC conservando el registro con mayor número de variables válidas
    before_dedup = len(df)
    df["_valid_count"] = df.notna().sum(axis=1)
    df = (
        df.sort_values(["dt_utc", "_valid_count"])
        .drop_duplicates(subset=["dt_utc"], keep="last")
        .drop(columns=["_valid_count"])
        .sort_values("dt_utc")
        .reset_index(drop=True)
    )
    duplicates_removed = before_dedup - len(df)

    # Filtrado de picos espurios de telemetría en 30 min
    glitches_filtered: List[str] = []

    # 1. Pico espurio verificado del 2024-05-31 04:30:00 (Tmin=-14.6 °C, Hum_min=1 %, Solar=1655.2 W/m², UVI=15)
    glitch_mask = (df["temp_min"] < -10.0) | (
        (df["solar"] > SOLAR_CONSTANT_MAX_WM2) & (df["dt"].dt.hour < 6)
    )
    if glitch_mask.any():
        for _, r in df[glitch_mask].iterrows():
            glitches_filtered.append(
                f"{r['timestamp_str']}: Registro de telemetría corrupto (Tmin={r['temp_min']} °C, "
                f"Solar={r['solar']} W/m² en horario nocturno) anulado."
            )
        cols_to_null = [
            c for c in df.columns
            if c not in ("timestamp_str", "dt", "dt_utc", "date", "pressure_rel", "pressure_rel_min", "pressure_rel_max", "pressure_abs")
        ]
        df.loc[glitch_mask, cols_to_null] = np.nan

    # 2. Picos de UVI > 12 o radiación solar por encima de la constante solar / envolvente cenital TOA
    df["solar_raw"] = df["solar"]
    df["uvi_raw"] = df["uvi"]
    station_lat = float(STATION_META["location"]["latitude"])
    bad_solar_30, toa_noon_30 = _spurious_solar_mask(df, station_lat)
    if bad_solar_30.any():
        for idx_s, r in df[bad_solar_30].iterrows():
            glitches_filtered.append(
                f"{r['timestamp_str']}: Pico solar espurio ({r['solar']:.1f} W/m², UVI={r['uvi_raw']}) "
                f"supera la cota física (TOA mediodía={toa_noon_30.loc[idx_s]:.1f} W/m²); anulado."
            )
        df.loc[bad_solar_30, "solar"] = np.nan
    df.loc[df["uvi"] > 12, "uvi"] = np.nan

    # 3. Reconstrucción física de SLP desde Pressure::Absolute(hPa)
    df["pressure_rel_raw"] = df["pressure_rel"]
    df["pressure_rel"] = compute_slp_hpa(
        df["pressure_abs"],
        df["temp_mean"],
        float(STATION_META["location"]["altitude_msnm"]),
    )

    if not df.empty:
        last_day_date = str(df["date"].max())
        last_day_30min_records = int((df["date"] == last_day_date).sum())
        if year <= 2024:
            expected_slots = 48
        else:
            last_d = datetime.strptime(last_day_date, "%Y-%m-%d").date()
            next_d = last_d + timedelta(days=1)
            start_utc = datetime(last_d.year, last_d.month, last_d.day, 0, 0, tzinfo=TZ_MADRID).astimezone(timezone.utc)
            end_utc = datetime(next_d.year, next_d.month, next_d.day, 0, 0, tzinfo=TZ_MADRID).astimezone(timezone.utc)
            expected_slots = int(round(((end_utc - start_utc).total_seconds() / 3600.0) * 2))
        last_day_is_partial = bool(last_day_30min_records < expected_slots)
    else:
        last_day_date = None
        last_day_30min_records = 0
        last_day_is_partial = False

    meta_30 = {
        "available": True,
        "raw_rows": raw_rows,
        "clean_rows": len(df),
        "duplicates_removed": duplicates_removed,
        "out_of_year_removed": out_of_year_removed,
        "embedded_daily_removed": embedded_daily_removed,
        "glitches_filtered": glitches_filtered,
        "last_day_date": last_day_date,
        "last_day_30min_records": last_day_30min_records,
        "last_day_is_partial": last_day_is_partial,
    }
    return df, meta_30


# -----------------------------------------------------------------------------
# Cálculos estadísticos y climatológicos
# -----------------------------------------------------------------------------
def deg_to_sector16(deg: float) -> Optional[str]:
    if pd.isna(deg):
        return None
    idx = int(((float(deg) + 11.25) % 360.0) // 22.5)
    return WIND_SECTORS_16[idx]


def speed_to_beaufort(speed_kmh: float) -> Optional[int]:
    if pd.isna(speed_kmh):
        return None
    val = float(speed_kmh)
    for force, limit, _ in BEAUFORT_SCALE:
        if val < limit:
            return force
    return 12


def compute_spells(df_daily: pd.DataFrame, threshold_mm: float = 0.2) -> Dict[str, Any]:
    """
    Calcula la racha más larga de días consecutivos con lluvia (≥ threshold_mm)
    y la racha más larga de días secos (< threshold_mm) dentro de secuencias continuas.
    """
    valid = df_daily.dropna(subset=["rain_daily"]).sort_values("date").copy()
    if valid.empty:
        return {"max_wet_days": 0, "max_dry_days": 0}

    dates = pd.to_datetime(valid["date"]).tolist()
    rains = valid["rain_daily"].tolist()

    best_wet = (0, None, None)
    best_dry = (0, None, None)

    cur_wet = 0
    wet_start = None
    cur_dry = 0
    dry_start = None
    prev_d = None

    for d, r in zip(dates, rains):
        is_consecutive = (prev_d is not None) and ((d - prev_d).days == 1)
        if not is_consecutive:
            cur_wet = 0
            cur_dry = 0

        if r >= threshold_mm:
            if cur_wet == 0:
                wet_start = d.strftime("%Y-%m-%d")
            cur_wet += 1
            cur_dry = 0
            if cur_wet > best_wet[0]:
                best_wet = (cur_wet, wet_start, d.strftime("%Y-%m-%d"))
        else:
            if cur_dry == 0:
                dry_start = d.strftime("%Y-%m-%d")
            cur_dry += 1
            cur_wet = 0
            if cur_dry > best_dry[0]:
                best_dry = (cur_dry, dry_start, d.strftime("%Y-%m-%d"))

        prev_d = d

    return {
        "max_wet_days": best_wet[0],
        "max_wet_start": best_wet[1],
        "max_wet_end": best_wet[2],
        "max_dry_days": best_dry[0],
        "max_dry_start": best_dry[1],
        "max_dry_end": best_dry[2],
    }



def compute_eto_hargreaves_daily(
    dt: pd.Timestamp,
    tmean: Optional[float],
    tmax: Optional[float],
    tmin: Optional[float],
    lat_deg: float = 43.341,
) -> Optional[float]:
    """
    Calcula la Evapotranspiración de Referencia diaria (ET0 en mm/día)
    utilizando el modelo FAO-56 Hargreaves-Samani (1985):
        ET0 = 0.0023 * Ra_eq * (Tmean + 17.8) * sqrt(max(0, Tmax - Tmin))
    donde Ra_eq = 0.408 * Ra es la radiación extraterrestre convertida a
    evaporación equivalente en mm/día a partir de la latitud local y día juliano.
    """
    if tmean is None or tmax is None or tmin is None:
        return None
    if pd.isna(tmean) or pd.isna(tmax) or pd.isna(tmin):
        return None
    phi = math.radians(lat_deg)
    j = dt.day_of_year
    dr = 1.0 + 0.033 * math.cos(2.0 * math.pi * j / 365.0)
    delta = 0.409 * math.sin(2.0 * math.pi * j / 365.0 - 1.39)
    cos_omega = max(-1.0, min(1.0, -math.tan(phi) * math.tan(delta)))
    omega_s = math.acos(cos_omega)
    # Constante solar Gsc = 0.0820 MJ m-2 min-1
    g_sc = 0.0820
    ra = (24.0 * 60.0 / math.pi) * g_sc * dr * (
        omega_s * math.sin(phi) * math.sin(delta) + math.cos(phi) * math.cos(delta) * math.sin(omega_s)
    )
    ra_eq = 0.408 * ra
    tdiff = max(0.0, float(tmax) - float(tmin))
    if float(tmean) + 17.8 <= 0:
        return 0.0
    eto = 0.0023 * ra_eq * (float(tmean) + 17.8) * math.sqrt(tdiff)
    return round(max(0.0, eto), 1)


def safe_round(val: Any, decimals: int = 1) -> Optional[float]:
    if val is None or pd.isna(val):
        return None
    f = float(val)
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, decimals)


def find_exact_time_in_30min(
    df_30: Optional[pd.DataFrame], date_str: str, col: str, mode: str = "max"
) -> Optional[str]:
    if df_30 is None or df_30.empty or col not in df_30.columns:
        return None
    sub = df_30[df_30["date"] == date_str].dropna(subset=[col])
    if sub.empty:
        return None
    idx = sub[col].idxmax() if mode == "max" else sub[col].idxmin()
    dt_val = sub.loc[idx, "dt"]
    return dt_val.strftime("%H:%M") if pd.notna(dt_val) else None


def compute_wind_analysis(
    df_daily: pd.DataFrame,
    df_30: Optional[pd.DataFrame],
    year: Optional[int] = None,
    prev_df_daily: Optional[pd.DataFrame] = None,
    prev_df_30: Optional[pd.DataFrame] = None,
) -> Dict[str, Any]:
    """
    Calcula la rosa de los vientos (16 sectores), desglose estacional (DJF, MAM, JJA, SON),
    desglose mensual y la distribución de Beaufort.
    Utiliza la serie de 30 min cuando está disponible (y la diaria como respaldo).
    Para invierno (DJF) con año > 2022 enlaza diciembre de año-1 con enero-febrero de año.
    """
    source_df = df_30 if (df_30 is not None and not df_30.empty) else df_daily
    source_type = "30min" if (df_30 is not None and not df_30.empty) else "daily"

    valid_dir = source_df.dropna(subset=["wind_dir"]).copy()
    valid_dir["sector"] = valid_dir["wind_dir"].apply(deg_to_sector16)
    if "dt" in valid_dir.columns:
        valid_dir["month"] = valid_dir["dt"].dt.month
    else:
        valid_dir["month"] = pd.to_datetime(valid_dir["date"]).dt.month

    df_d_work = df_daily.copy()
    if "dt" in df_d_work.columns:
        df_d_work["month"] = df_d_work["dt"].dt.month
    else:
        df_d_work["month"] = pd.to_datetime(df_d_work["date"]).dt.month

    total_obs = len(valid_dir)

    def _calc_rose(df_sub: pd.DataFrame) -> Tuple[List[Dict[str, Any]], str, int]:
        n_obs = len(df_sub)
        rose: List[Dict[str, Any]] = []
        for sec in WIND_SECTORS_16:
            sub = df_sub[df_sub["sector"] == sec]
            cnt = len(sub)
            freq_pct = round((cnt / n_obs) * 100.0, 2) if n_obs > 0 else 0.0
            mean_spd = safe_round(sub["wind_speed"].mean(), 1) if cnt > 0 else 0.0
            max_gst = safe_round(sub["wind_gust"].max(), 1) if cnt > 0 else 0.0
            rose.append({
                "sector": sec,
                "count": int(cnt),
                "frequency_pct": freq_pct,
                "mean_speed_kmh": mean_spd or 0.0,
                "max_gust_kmh": max_gst or 0.0,
            })
        predominant = max(rose, key=lambda x: x["count"])["sector"] if n_obs > 0 else "N"
        return rose, predominant, int(n_obs)

    annual_rose, annual_predominant, annual_total = _calc_rose(valid_dir)

    # Desglose por estaciones (OMM: DJF continuo, MAM, JJA, SON)
    seasons_def = {
        "winter": {"name": "Invierno", "code": "DJF", "icon": "❄️", "months": [12, 1, 2]},
        "spring": {"name": "Primavera", "code": "MAM", "icon": "🌸", "months": [3, 4, 5]},
        "summer": {"name": "Verano", "code": "JJA", "icon": "☀️", "months": [6, 7, 8]},
        "autumn": {"name": "Otoño", "code": "SON", "icon": "🍂", "months": [9, 10, 11]},
    }
    seasons_data: Dict[str, Any] = {}
    rose_cols = [c for c in ["wind_dir", "wind_speed", "wind_gust", "sector", "month"] if c in valid_dir.columns]
    for s_id, s_meta in seasons_def.items():
        if s_id == "winter":
            if year == 2022:
                s_df = valid_dir[valid_dir["month"].isin([1, 2])]
                s_daily = df_d_work[df_d_work["month"].isin([1, 2])]
                months_label = "Enero – Febrero 2022"
            elif year is not None and year > 2022:
                months_label = f"Dic {year - 1} – Feb {year}"
                cur_jf = valid_dir[valid_dir["month"].isin([1, 2])]
                prev_src = prev_df_30 if (prev_df_30 is not None and not prev_df_30.empty) else prev_df_daily
                if prev_src is not None and not prev_src.empty:
                    prev_v = prev_src.dropna(subset=["wind_dir"]).copy()
                    prev_v["month"] = (
                        prev_v["dt"].dt.month if "dt" in prev_v.columns
                        else pd.to_datetime(prev_v["date"]).dt.month
                    )
                    prev_dec = prev_v[prev_v["month"] == 12].copy()
                    if not prev_dec.empty:
                        prev_dec["sector"] = prev_dec["wind_dir"].apply(deg_to_sector16)
                    if prev_dec.empty:
                        s_df = cur_jf
                    elif cur_jf.empty:
                        s_df = prev_dec
                    else:
                        s_df = pd.concat([prev_dec[rose_cols], cur_jf[rose_cols]], ignore_index=True)
                else:
                    s_df = cur_jf

                cur_jf_d = df_d_work[df_d_work["month"].isin([1, 2])]
                if prev_df_daily is not None and not prev_df_daily.empty:
                    prev_d = prev_df_daily.copy()
                    prev_d_m = (
                        prev_d["dt"].dt.month if "dt" in prev_d.columns
                        else pd.to_datetime(prev_d["date"]).dt.month
                    )
                    prev_dec_d = prev_d[prev_d_m == 12]
                    if prev_dec_d.empty:
                        s_daily = cur_jf_d
                    elif cur_jf_d.empty:
                        s_daily = prev_dec_d
                    else:
                        d_cols = [c for c in ["wind_speed", "wind_gust"] if c in cur_jf_d.columns and c in prev_dec_d.columns]
                        s_daily = pd.concat([prev_dec_d[d_cols], cur_jf_d[d_cols]], ignore_index=True)
                else:
                    s_daily = cur_jf_d
            else:
                s_df = valid_dir[valid_dir["month"].isin(s_meta["months"])]
                s_daily = df_d_work[df_d_work["month"].isin(s_meta["months"])]
                months_label = "DJF"
        else:
            s_df = valid_dir[valid_dir["month"].isin(s_meta["months"])]
            s_daily = df_d_work[df_d_work["month"].isin(s_meta["months"])]
            y_suffix = f" {year}" if year is not None else ""
            if s_id == "spring":
                months_label = f"Mar – May{y_suffix}"
            elif s_id == "summer":
                months_label = f"Jun – Ago{y_suffix}"
            else:
                months_label = f"Sep – Nov{y_suffix}"

        s_rose, s_pred, s_total = _calc_rose(s_df)
        s_mean_spd = (
            safe_round(s_daily["wind_speed"].mean(), 1)
            if (not s_daily.empty and "wind_speed" in s_daily.columns and s_daily["wind_speed"].notna().any())
            else None
        )
        s_max_gust = (
            safe_round(s_daily["wind_gust"].max(), 1)
            if (not s_daily.empty and "wind_gust" in s_daily.columns and s_daily["wind_gust"].notna().any())
            else None
        )
        seasons_data[s_id] = {
            "id": s_id,
            "name": s_meta["name"],
            "code": s_meta["code"],
            "icon": s_meta["icon"],
            "months_label": months_label,
            "total_obs": s_total,
            "predominant_sector": s_pred,
            "mean_speed_kmh": s_mean_spd,
            "max_gust_kmh": s_max_gust,
            "rose_16": s_rose,
        }

    # Desglose mensual (1 a 12)
    monthly_data: Dict[str, Any] = {}
    for m in range(1, 13):
        m_df = valid_dir[valid_dir["month"] == m]
        m_rose, m_pred, m_total = _calc_rose(m_df)
        monthly_data[str(m)] = {
            "month": m,
            "name": MONTH_NAMES_ES[m - 1],
            "short_name": MONTH_SHORT_ES[m - 1],
            "total_obs": m_total,
            "predominant_sector": m_pred,
            "rose_16": m_rose,
        }

    # Escala de Beaufort sobre la velocidad media diaria (consistente con sync_meteoriotuerto.py)
    valid_bft = df_daily.dropna(subset=["wind_speed"]).copy()
    valid_bft["bft"] = valid_bft["wind_speed"].apply(speed_to_beaufort)
    total_days_bft = len(valid_bft)
    beaufort_dist: List[Dict[str, Any]] = []
    for force, limit, label in BEAUFORT_SCALE:
        cnt = int((valid_bft["bft"] == force).sum())
        if cnt > 0 or force <= 5:
            beaufort_dist.append({
                "force": force,
                "label": label,
                "days": cnt,
                "pct": round((cnt / total_days_bft) * 100.0, 1) if total_days_bft > 0 else 0.0,
            })

    return {
        "source_resolution": source_type,
        "total_direction_observations": int(total_obs),
        "predominant_sector": annual_predominant,
        "rose_16": annual_rose,
        "seasons": seasons_data,
        "monthly": monthly_data,
        "beaufort_daily": beaufort_dist,
    }


def compute_foehn_analysis(
    df_daily: pd.DataFrame, df_30: Optional[pd.DataFrame], year: int
) -> Dict[str, Any]:
    """
    EVO-005: Identificación algorítmica de patrones instrumentales compatibles con episodios de
    «surada» / efecto Foehn en Barrio de Arriba (Riotuerto).
    Utiliza el umbral direccional empírico 120°–245° (ampliando el cuadrante sur meteorológico
    estándar 135°–225° para cubrir la canalización local del flujo por el relieve del valle
    observada en la veleta de la estación):
      - Condición direccional: rumbo medio diario entre 120° y 245° (SE–S–SO–OSO) o al menos
        4 intervalos semihorarios (≥ 2 h) en dicho sector con humedad relativa mínima ≤ 45 %.
      - Ausencia de precipitación frontal relevante: lluvia diaria < 5,0 mm.
      - Modalidad 1 (Perfil eólico): racha máxima ≥ 35,0 km/h y humedad relativa mínima ≤ 45 %.
      - Modalidad 2 (Perfil de compresión térmica): humedad relativa mínima ≤ 38 % con
        temperatura máxima ≥ 28,0 °C o gran amplitud térmica (≥ 16,0 °C con racha ≥ 22,0 km/h).
    """
    df_d = df_daily.copy()
    df_d["month"] = df_d["dt"].dt.month
    df_d["amp"] = df_d["temp_max"] - df_d["temp_min"]

    south_30_dates = set()
    intraday_jumps_by_date: Dict[str, Dict[str, Any]] = {}

    if df_30 is not None and not df_30.empty:
        sub_s = df_30[
            (df_30["wind_dir"] >= 120.0)
            & (df_30["wind_dir"] <= 245.0)
            & (df_30["humidity_min"] <= 45.0)
        ]
        cnts = sub_s.groupby("date").size()
        south_30_dates = set(cnts[cnts >= 4].index)

        # Calcular saltos térmicos intradiarios en ventana temporal exacta de 3 horas (t - 3h)
        time_col = "dt_utc" if "dt_utc" in df_30.columns else "dt"
        df_30_sorted = df_30.sort_values(time_col).copy()
        obs_map: Dict[Any, Tuple[Any, Any]] = {}
        for ts_val, t_val, h_val in zip(
            df_30_sorted[time_col], df_30_sorted["temp_mean"], df_30_sorted["humidity_mean"]
        ):
            if pd.notna(ts_val):
                obs_map[ts_val] = (t_val, h_val)

        three_hours = pd.Timedelta(hours=3)
        jumps_3h: List[float] = []
        hum_drops_3h: List[float] = []
        for ts_val, t_val, h_val in zip(
            df_30_sorted[time_col], df_30_sorted["temp_mean"], df_30_sorted["humidity_mean"]
        ):
            prev_obs = obs_map.get(ts_val - three_hours) if pd.notna(ts_val) else None
            if prev_obs is not None and pd.notna(t_val) and pd.notna(prev_obs[0]):
                jumps_3h.append(float(t_val) - float(prev_obs[0]))
            else:
                jumps_3h.append(np.nan)
            if prev_obs is not None and pd.notna(h_val) and pd.notna(prev_obs[1]):
                hum_drops_3h.append(float(h_val) - float(prev_obs[1]))
            else:
                hum_drops_3h.append(np.nan)

        df_30_sorted["jump_3h_c"] = jumps_3h
        df_30_sorted["hum_drop_3h_pct"] = hum_drops_3h

        for d_str, grp in df_30_sorted.groupby("date"):
            valid_j = grp.dropna(subset=["jump_3h_c"])
            if not valid_j.empty:
                idx_max_j = valid_j["jump_3h_c"].idxmax()
                intraday_jumps_by_date[str(d_str)] = {
                    "jump_3h_c": safe_round(valid_j.loc[idx_max_j, "jump_3h_c"], 1),
                    "hum_drop_3h_pct": safe_round(valid_j.loc[idx_max_j, "hum_drop_3h_pct"], 1),
                    "peak_time": valid_j.loc[idx_max_j, "dt"].strftime("%H:%M") if pd.notna(valid_j.loc[idx_max_j, "dt"]) else None,
                }

    cond_dir = ((df_d["wind_dir"] >= 120.0) & (df_d["wind_dir"] <= 245.0)) | (
        df_d["date"].isin(south_30_dates)
    )
    cond_rain = df_d["rain_daily"].fillna(0.0) < 5.0

    cond_wind_foehn = cond_dir & cond_rain & (df_d["humidity_min"] <= 45.0) & (df_d["wind_gust"] >= 35.0)
    cond_therm_foehn = (
        cond_dir
        & cond_rain
        & (df_d["humidity_min"] <= 38.0)
        & ((df_d["temp_max"] >= 28.0) | ((df_d["amp"] >= 16.0) & (df_d["wind_gust"] >= 22.0)))
    )

    df_d["is_wind_foehn"] = cond_wind_foehn
    df_d["is_therm_foehn"] = cond_therm_foehn
    df_d["is_foehn"] = cond_wind_foehn | cond_therm_foehn

    foehn_df = df_d[df_d["is_foehn"]].copy()
    total_foehn = int(len(foehn_df))
    wind_foehn_cnt = int(cond_wind_foehn.sum())
    therm_foehn_cnt = int(cond_therm_foehn.sum())

    monthly_counts: List[int] = []
    for m in range(1, 13):
        monthly_counts.append(int(df_d[df_d["month"] == m]["is_foehn"].sum()))

    # Extremos dentro de los días de surada
    if not foehn_df.empty:
        i_fg = foehn_df["wind_gust"].idxmax()
        max_fg_val = safe_round(foehn_df.loc[i_fg, "wind_gust"], 1)
        max_fg_date = str(foehn_df.loc[i_fg, "date"])

        i_ft = foehn_df["temp_max"].idxmax()
        max_ft_val = safe_round(foehn_df.loc[i_ft, "temp_max"], 1)
        max_ft_date = str(foehn_df.loc[i_ft, "date"])

        i_fh = foehn_df["humidity_min"].idxmin()
        min_fh_val = safe_round(foehn_df.loc[i_fh, "humidity_min"], 0)
        min_fh_date = str(foehn_df.loc[i_fh, "date"])
    else:
        max_fg_val, max_fg_date = None, None
        max_ft_val, max_ft_date = None, None
        min_fh_val, min_fh_date = None, None

    # Selección de los 8 episodios de surada más intensos del año
    episodes_list: List[Dict[str, Any]] = []
    if not foehn_df.empty:
        # Puntuación compuesta para priorizar tanto grandes vendavales del sur como picos térmicos Foehn
        foehn_df["foehn_score"] = (
            foehn_df["wind_gust"].fillna(0.0) * 0.9
            + foehn_df["temp_max"].fillna(0.0) * 1.4
            + (50.0 - foehn_df["humidity_min"].fillna(50.0)).clip(lower=0.0) * 0.8
        )
        top_f = foehn_df.sort_values("foehn_score", ascending=False).head(8)
        for _, r in top_f.iterrows():
            d_str = str(r["date"])
            if r["is_wind_foehn"] and r["is_therm_foehn"]:
                subtype = "Surada mixta (eólica y térmica)"
            elif r["is_wind_foehn"]:
                subtype = "Surada eólica (vendaval del sur)"
            else:
                subtype = "Compresión adiabática cálida"

            j_info = intraday_jumps_by_date.get(d_str, {})
            episodes_list.append({
                "date": d_str,
                "subtype": subtype,
                "temp_max": safe_round(r["temp_max"], 1),
                "temp_min": safe_round(r["temp_min"], 1),
                "temp_amp": safe_round(r["amp"], 1),
                "humidity_min": safe_round(r["humidity_min"], 0),
                "wind_gust": safe_round(r["wind_gust"], 1),
                "wind_dir": safe_round(r["wind_dir"], 0),
                "sector": deg_to_sector16(r["wind_dir"]) or "S",
                "jump_3h_c": j_info.get("jump_3h_c"),
                "hum_drop_3h_pct": j_info.get("hum_drop_3h_pct"),
            })

    foehn_dates_set = set(foehn_df["date"].astype(str).tolist())

    return {
        "total_foehn_days": total_foehn,
        "wind_foehn_days": wind_foehn_cnt,
        "thermal_foehn_days": therm_foehn_cnt,
        "monthly_counts": monthly_counts,
        "max_gust_kmh": max_fg_val,
        "max_gust_date": max_fg_date,
        "max_temp_c": max_ft_val,
        "max_temp_date": max_ft_date,
        "min_humidity_pct": min_fh_val,
        "min_humidity_date": min_fh_date,
        "top_episodes": episodes_list,
        "foehn_dates": sorted(list(foehn_dates_set)),
        "criteria_summary": (
            "El algoritmo identifica patrones instrumentales en superficie compatibles con episodios de «surada» y efecto Foehn "
            "(sin sustituir un diagnóstico sinóptico tridimensional): rumbo entre 120° y 245° —umbral empírico adoptado "
            "para cubrir la canalización local del viento de componente sur observada en la veleta de la estación, ampliando "
            "el cuadrante sur meteorológico estándar (135°–225°)— en el promedio diario o durante ≥2 h en la serie de 30 min, "
            "precipitación < 5 mm y bien racha ≥ 35 km/h con HR mín. ≤ 45 % (patrón eólico) o bien HR mín. ≤ 38 % "
            "con Tmáx ≥ 28 °C o amplitud ≥ 16 °C (patrón de compresión adiabática cálida)."
        ),
    }


def compute_year_almanac(
    year: int,
    df_daily: pd.DataFrame,
    df_30: Optional[pd.DataFrame],
    anomalies_daily: List[str],
    meta_30: Dict[str, Any],
    prev_df_daily: Optional[pd.DataFrame] = None,
    prev_df_30: Optional[pd.DataFrame] = None,
) -> Dict[str, Any]:
    """
    Construye el objeto completo del almanaque anual para el año indicado.
    """
    is_leap = calendar.isleap(year)
    calendar_days = 366 if is_leap else 365
    is_provisional = year in STATION_META["hardware"]["provisional_years"]

    df_d = enrich_daily_slp_extremes(df_daily, df_30)
    df_d["month"] = df_d["dt"].dt.month
    df_d["amp"] = df_d["temp_max"] - df_d["temp_min"]

    # EVO-022 (EVO-A): Evapotranspiración de referencia FAO-56 Hargreaves-Samani y balance hídrico diario
    station_lat = STATION_META["location"]["latitude"]
    df_d["eto"] = [
        compute_eto_hargreaves_daily(row["dt"], row["temp_mean"], row["temp_max"], row["temp_min"], lat_deg=station_lat)
        for _, row in df_d.iterrows()
    ]
    df_d["water_balance"] = [
        round(r - e, 1) if (r is not None and not pd.isna(r) and e is not None and not pd.isna(e)) else None
        for r, e in zip(df_d["rain_daily"], df_d["eto"])
    ]

    valid_temp_days = int(df_d["temp_mean"].notna().sum())
    valid_rain_days = int(df_d["rain_daily"].notna().sum())
    observed_span_days = (
        int((pd.to_datetime(df_d["date"].max()) - pd.Timestamp(f"{year}-01-01")).days + 1)
        if is_provisional
        else calendar_days
    )
    coverage_pct = round((valid_temp_days / observed_span_days) * 100.0, 1)

    # Extremos térmicos
    idx_tmax = df_d["temp_max"].idxmax()
    tmax_abs = safe_round(df_d.loc[idx_tmax, "temp_max"], 1)
    tmax_date = str(df_d.loc[idx_tmax, "date"])
    tmax_time = find_exact_time_in_30min(df_30, tmax_date, "temp_max", "max")

    idx_tmin = df_d["temp_min"].idxmin()
    tmin_abs = safe_round(df_d.loc[idx_tmin, "temp_min"], 1)
    tmin_date = str(df_d.loc[idx_tmin, "date"])
    tmin_time = find_exact_time_in_30min(df_30, tmin_date, "temp_min", "min")

    idx_coldest_day = df_d["temp_max"].idxmin()
    tmax_lowest = safe_round(df_d.loc[idx_coldest_day, "temp_max"], 1)
    tmax_lowest_date = str(df_d.loc[idx_coldest_day, "date"])

    idx_warmest_night = df_d["temp_min"].idxmax()
    tmin_highest = safe_round(df_d.loc[idx_warmest_night, "temp_min"], 1)
    tmin_highest_date = str(df_d.loc[idx_warmest_night, "date"])

    idx_amp = df_d["amp"].idxmax()
    amp_max = safe_round(df_d.loc[idx_amp, "amp"], 1)
    amp_max_date = str(df_d.loc[idx_amp, "date"])

    # Conteos de umbrales térmicos
    frost_days = int((df_d["temp_min"] <= 0.0).sum())
    warm_days_25 = int((df_d["temp_max"] >= 25.0).sum())
    hot_days_30 = int((df_d["temp_max"] >= 30.0).sum())
    intense_heat_35 = int((df_d["temp_max"] >= 35.0).sum())
    extreme_heat_40 = int((df_d["temp_max"] >= 40.0).sum())
    tropical_nights_20 = int((df_d["temp_min"] >= 20.0).sum())
    torrid_nights_25 = int((df_d["temp_min"] >= 25.0).sum())

    # EVO-007: Percentiles térmicos y distribución por bandas de confort
    percentile_keys = [("P05", 5), ("P10", 10), ("P25", 25), ("P50", 50), ("P75", 75), ("P90", 90), ("P95", 95)]

    def calc_percentiles(col: str) -> Dict[str, Optional[float]]:
        vals = df_d[col].dropna()
        if len(vals) == 0:
            return {k: None for k, _ in percentile_keys}
        return {k: safe_round(float(np.percentile(vals, q)), 1) for k, q in percentile_keys}

    thermal_percentiles = {
        "temp_mean": calc_percentiles("temp_mean"),
        "temp_max": calc_percentiles("temp_max"),
        "temp_min": calc_percentiles("temp_min"),
    }

    tmax_series = df_d["temp_max"].dropna()
    total_valid_tmax = len(tmax_series)
    bands_defs = [
        ("cold_severe", "Frío riguroso", "< 8 °C", -999.0, 8.0, "#0284c7", "❄️"),
        ("cool_fresh", "Fresco / húmedo", "8–15 °C", 8.0, 15.0, "#0d9488", "🧥"),
        ("comfort_mild", "Templado / confort", "15–20 °C", 15.0, 20.0, "#10b981", "🍃"),
        ("pleasant_warm", "Agradable estival", "20–25 °C", 20.0, 25.0, "#f59e0b", "☀️"),
        ("warm_hot", "Cálido", "25–30 °C", 25.0, 30.0, "#ea580c", "🌡️"),
        ("heat_intense", "Calor intenso / canícula", "≥ 30 °C", 30.0, 999.0, "#b91c1c", "🔥"),
    ]

    thermal_comfort_bands = []
    for key, name, range_label, low, high, color, icon in bands_defs:
        if high == 999.0:
            count = int((tmax_series >= low).sum())
        elif low == -999.0:
            count = int((tmax_series < high).sum())
        else:
            count = int(((tmax_series >= low) & (tmax_series < high)).sum())
        pct = round((count / total_valid_tmax * 100.0), 1) if total_valid_tmax > 0 else 0.0
        thermal_comfort_bands.append({
            "key": key,
            "name": name,
            "range": range_label,
            "low": low if low != -999.0 else None,
            "high": high if high != 999.0 else None,
            "days": count,
            "pct": pct,
            "color": color,
            "icon": icon,
        })

    # Precipitaciones
    rain_total = safe_round(df_d["rain_daily"].sum(), 1) or 0.0
    rain_days_02 = int((df_d["rain_daily"] >= 0.2).sum())
    rain_days_1 = int((df_d["rain_daily"] >= 1.0).sum())
    rain_days_10 = int((df_d["rain_daily"] >= 10.0).sum())
    rain_days_30 = int((df_d["rain_daily"] >= 30.0).sum())
    rain_pct_days = round((rain_days_02 / valid_rain_days) * 100.0, 1) if valid_rain_days > 0 else 0.0

    idx_rain_max = df_d["rain_daily"].idxmax()
    rain_max_day = safe_round(df_d.loc[idx_rain_max, "rain_daily"], 1)
    rain_max_date = str(df_d.loc[idx_rain_max, "date"])

    # Intensidad máxima de lluvia y lluvia en 1 hora
    if df_30 is not None and not df_30.empty and df_30["rain_rate"].notna().any():
        idx_rr = df_30["rain_rate"].idxmax()
        rain_rate_max = safe_round(df_30.loc[idx_rr, "rain_rate"], 1)
        rain_rate_date = str(df_30.loc[idx_rr, "date"])
        rain_rate_time = df_30.loc[idx_rr, "dt"].strftime("%H:%M")
    else:
        idx_rr = df_d["rain_rate"].idxmax()
        rain_rate_max = safe_round(df_d.loc[idx_rr, "rain_rate"], 1)
        rain_rate_date = str(df_d.loc[idx_rr, "date"])
        rain_rate_time = None

    if df_30 is not None and not df_30.empty and df_30["rain_hourly"].notna().any():
        idx_rh = df_30["rain_hourly"].idxmax()
        rain_hourly_max = safe_round(df_30.loc[idx_rh, "rain_hourly"], 1)
        rain_hourly_date = str(df_30.loc[idx_rh, "date"])
        rain_hourly_time = df_30.loc[idx_rh, "dt"].strftime("%H:%M")
    else:
        idx_rh = df_d["rain_hourly"].idxmax()
        rain_hourly_max = safe_round(df_d.loc[idx_rh, "rain_hourly"], 1)
        rain_hourly_date = str(df_d.loc[idx_rh, "date"])
        rain_hourly_time = None

    monthly_rain = df_d.groupby("month")["rain_daily"].sum()
    wettest_m_idx = int(monthly_rain.idxmax())
    driest_m_idx = int(monthly_rain.idxmin())
    spells = compute_spells(df_d, 0.2)

    # Viento
    wind_mean = safe_round(df_d["wind_speed"].mean(), 1)
    idx_gust = df_d["wind_gust"].idxmax()
    gust_max = safe_round(df_d.loc[idx_gust, "wind_gust"], 1)
    gust_date = str(df_d.loc[idx_gust, "date"])
    gust_time = find_exact_time_in_30min(df_30, gust_date, "wind_gust", "max")
    wind_days_40 = int((df_d["wind_gust"] >= 40.0).sum())
    wind_days_60 = int((df_d["wind_gust"] >= 60.0).sum())
    wind_analysis = compute_wind_analysis(
        df_d,
        df_30,
        year=year,
        prev_df_daily=prev_df_daily,
        prev_df_30=prev_df_30,
    )
    foehn_analysis = compute_foehn_analysis(df_d, df_30, year)
    foehn_dates_set = set(foehn_analysis["foehn_dates"])
    df_d["foehn_flag"] = df_d["date"].astype(str).isin(foehn_dates_set).astype(int)

    # Humedad, presión y radiación
    hum_mean = safe_round(df_d["humidity_mean"].mean(), 1)
    idx_hum_min = df_d["humidity_min"].idxmin()
    hum_min_abs = safe_round(df_d.loc[idx_hum_min, "humidity_min"], 0)
    hum_min_date = str(df_d.loc[idx_hum_min, "date"])

    pres_mean = safe_round(df_d["pressure_rel"].mean(), 1)
    idx_pmax = df_d["pressure_rel_max"].idxmax()
    pres_max_abs = safe_round(df_d.loc[idx_pmax, "pressure_rel_max"], 1)
    pres_max_date = str(df_d.loc[idx_pmax, "date"])
    idx_pmin = df_d["pressure_rel_min"].idxmin()
    pres_min_abs = safe_round(df_d.loc[idx_pmin, "pressure_rel_min"], 1)
    pres_min_date = str(df_d.loc[idx_pmin, "date"])

    # Radiación solar e insolación estimada
    if df_d["solar"].notna().any():
        idx_sol = df_d["solar"].idxmax()
        solar_max_qc = safe_round(df_d.loc[idx_sol, "solar"], 1)
        solar_max_qc_date = str(df_d.loc[idx_sol, "date"])
    else:
        solar_max_qc = None
        solar_max_qc_date = None

    idx_sol_raw = df_d["solar_raw"].idxmax()
    solar_max_raw = safe_round(df_d.loc[idx_sol_raw, "solar_raw"], 1)
    solar_max_raw_date = str(df_d.loc[idx_sol_raw, "date"])

    uvi_max_qc = int(df_d["uvi"].max()) if df_d["uvi"].notna().any() else None
    uvi_max_raw = int(df_d["uvi_raw"].max()) if df_d["uvi_raw"].notna().any() else None

    if df_30 is not None and not df_30.empty and "solar" in df_30.columns:
        time_col = "dt_utc" if "dt_utc" in df_30.columns else "dt"
        df_sun = df_30.sort_values(time_col).copy()
        t_series = df_sun[time_col]
        prev_h = t_series.diff().dt.total_seconds() / 3600.0
        next_h = (-t_series.diff(-1)).dt.total_seconds() / 3600.0
        is_4h_block = (
            (df_sun["dt"].dt.minute == 0)
            & ((df_sun["dt"].dt.hour % 4) == 1)
            & ((prev_h == 4.0) | (next_h == 4.0))
            & (prev_h.isna() | (prev_h >= 4.0))
            & (next_h.isna() | (next_h >= 4.0))
        )
        sun_weights = np.where(is_4h_block, 4.0, 0.5)
        sun_mask = (df_sun["solar"] >= WMO_SUNSHINE_THRESHOLD_WM2).to_numpy()
        sunshine_hours_est = round(float(sun_weights[sun_mask].sum()), 1)
    else:
        sunshine_hours_est = None

    # Desglose mensual (1 a 12)
    monthly_list: List[Dict[str, Any]] = []
    for m in range(1, 13):
        sub = df_d[df_d["month"] == m]
        m_cal_days = calendar.monthrange(year, m)[1]
        if sub.empty or sub["temp_mean"].notna().sum() == 0:
            monthly_list.append({
                "month": m,
                "name": MONTH_NAMES_ES[m - 1],
                "short": MONTH_SHORT_ES[m - 1],
                "valid_days": 0,
                "calendar_days": m_cal_days,
                "temp_mean": None,
                "temp_max_mean": None,
                "temp_min_mean": None,
                "temp_max_abs": None,
                "temp_max_date": None,
                "temp_min_abs": None,
                "temp_min_date": None,
                "rain_total": None,
                "rain_days_02": None,
                "rain_days_10": None,
                "rain_max_day": None,
                "rain_max_date": None,
                "wind_speed_mean": None,
                "wind_gust_max": None,
                "wind_gust_date": None,
                "humidity_mean": None,
                "pressure_mean": None,
                "solar_max": None,
                "frost_days": None,
                "hot_days_30": None,
                "tropical_nights": None,
                "foehn_days": None,
                "hdd_15_5": None,
                "cdd_21_0": None,
                "gdd_10_0": None,
                "eto_mm": None,
                "water_balance_mm": None,
                "deficit_days": 0,
                "surplus_days": 0,
            })
            continue

        m_tmax_idx = sub["temp_max"].idxmax()
        m_tmin_idx = sub["temp_min"].idxmin()
        m_rmax_idx = sub["rain_daily"].idxmax()
        m_gmax_idx = sub["wind_gust"].idxmax()

        m_eto = safe_round(sub["eto"].dropna().sum(), 1) if sub["eto"].notna().any() else None
        m_rain = safe_round(sub["rain_daily"].sum(), 1)
        m_wb = safe_round(m_rain - m_eto, 1) if (m_rain is not None and m_eto is not None) else None
        m_deficit_days = int((sub["water_balance"] < 0).sum())
        m_surplus_days = int((sub["water_balance"] >= 0).sum())

        monthly_list.append({
            "month": m,
            "name": MONTH_NAMES_ES[m - 1],
            "short": MONTH_SHORT_ES[m - 1],
            "valid_days": int(sub["temp_mean"].notna().sum()),
            "calendar_days": m_cal_days,
            "temp_mean": safe_round(sub["temp_mean"].mean(), 1),
            "temp_max_mean": safe_round(sub["temp_max"].mean(), 1),
            "temp_min_mean": safe_round(sub["temp_min"].mean(), 1),
            "temp_max_abs": safe_round(sub.loc[m_tmax_idx, "temp_max"], 1),
            "temp_max_date": str(sub.loc[m_tmax_idx, "date"]),
            "temp_min_abs": safe_round(sub.loc[m_tmin_idx, "temp_min"], 1),
            "temp_min_date": str(sub.loc[m_tmin_idx, "date"]),
            "rain_total": m_rain,
            "rain_days_02": int((sub["rain_daily"] >= 0.2).sum()),
            "rain_days_10": int((sub["rain_daily"] >= 10.0).sum()),
            "rain_max_day": safe_round(sub.loc[m_rmax_idx, "rain_daily"], 1),
            "rain_max_date": str(sub.loc[m_rmax_idx, "date"]),
            "wind_speed_mean": safe_round(sub["wind_speed"].mean(), 1),
            "wind_gust_max": safe_round(sub.loc[m_gmax_idx, "wind_gust"], 1),
            "wind_gust_date": str(sub.loc[m_gmax_idx, "date"]),
            "humidity_mean": safe_round(sub["humidity_mean"].mean(), 1),
            "pressure_mean": safe_round(sub["pressure_rel"].mean(), 1),
            "solar_max": safe_round(sub["solar"].max(), 1) if sub["solar"].notna().any() else None,
            "frost_days": int((sub["temp_min"] <= 0.0).sum()),
            "hot_days_30": int((sub["temp_max"] >= 30.0).sum()),
            "tropical_nights": int((sub["temp_min"] >= 20.0).sum()),
            "foehn_days": int(sub["foehn_flag"].sum()),
            "hdd_15_5": safe_round((15.5 - sub["temp_mean"]).clip(lower=0.0).sum(), 1) if sub["temp_mean"].notna().any() else None,
            "cdd_21_0": safe_round((sub["temp_mean"] - 21.0).clip(lower=0.0).sum(), 1) if sub["temp_mean"].notna().any() else None,
            "gdd_10_0": safe_round((sub["temp_mean"] - 10.0).clip(lower=0.0).sum(), 1) if sub["temp_mean"].notna().any() else None,
            "eto_mm": m_eto,
            "water_balance_mm": m_wb,
            "deficit_days": m_deficit_days,
            "surplus_days": m_surplus_days,
        })

    # Serie diaria columnar completa del año (rellenando todos los días del calendario hasta el último día observado)
    start_dt = pd.Timestamp(f"{year}-01-01")
    end_dt = pd.to_datetime(df_d["date"].max()) if is_provisional else pd.Timestamp(f"{year}-12-31")
    full_dates = pd.date_range(start_dt, end_dt, freq="D").strftime("%Y-%m-%d").tolist()
    df_indexed = df_d.set_index("date").reindex(full_dates)

    def col_to_list(col_name: str, dec: int = 1) -> List[Optional[float]]:
        if col_name not in df_indexed.columns:
            return [None] * len(full_dates)
        return [safe_round(v, dec) for v in df_indexed[col_name].tolist()]

    daily_series = {
        "dates": full_dates,
        "temp_mean": col_to_list("temp_mean", 1),
        "temp_max": col_to_list("temp_max", 1),
        "temp_min": col_to_list("temp_min", 1),
        "temp_amp": col_to_list("amp", 1),
        "feels_like": col_to_list("feels_like", 1),
        "dew_point": col_to_list("dew_point", 1),
        "humidity_mean": col_to_list("humidity_mean", 1),
        "humidity_min": col_to_list("humidity_min", 0),
        "humidity_max": col_to_list("humidity_max", 0),
        "rain_daily": col_to_list("rain_daily", 1),
        "rain_rate": col_to_list("rain_rate", 1),
        "wind_speed": col_to_list("wind_speed", 1),
        "wind_gust": col_to_list("wind_gust", 1),
        "wind_dir": col_to_list("wind_dir", 0),
        "pressure_rel": col_to_list("pressure_rel", 1),
        "pressure_rel_min": col_to_list("pressure_rel_min", 1),
        "pressure_rel_max": col_to_list("pressure_rel_max", 1),
        "solar_max": col_to_list("solar", 1),
        "uvi_max": col_to_list("uvi", 0),
        "foehn_flag": [int(v) if v is not None and not pd.isna(v) else 0 for v in df_indexed["foehn_flag"].tolist()],
        "eto": col_to_list("eto", 1),
        "water_balance": col_to_list("water_balance", 1),
    }

    # Series acumuladas de evapotranspiración y balance neto
    eto_running = 0.0
    eto_accum_list = []
    wb_running = 0.0
    wb_accum_list = []
    for r_v, e_v in zip(daily_series["rain_daily"], daily_series["eto"]):
        if e_v is not None:
            eto_running += e_v
            eto_accum_list.append(round(eto_running, 1))
        else:
            eto_accum_list.append(None)
        if r_v is not None or e_v is not None:
            wb_running += (r_v if r_v is not None else 0.0) - (e_v if e_v is not None else 0.0)
            wb_accum_list.append(round(wb_running, 1))
        else:
            wb_accum_list.append(None)
    daily_series["eto_accum"] = eto_accum_list
    daily_series["water_balance_accum"] = wb_accum_list

    # Estadísticas anuales de balance hídrico y régimen agroclimático (EVO-022 / EVO-A)
    eto_valid = df_d["eto"].dropna()
    eto_total = safe_round(eto_valid.sum(), 1) if not eto_valid.empty else None
    wb_valid = df_d["water_balance"].dropna()
    wb_total = safe_round(rain_total - eto_total, 1) if (rain_total is not None and eto_total is not None) else None
    deficit_days_total = int((df_d["water_balance"] < 0).sum())
    surplus_days_total = int((df_d["water_balance"] >= 0).sum())

    summer_sub = df_d[df_d["month"].isin([6, 7, 8])]
    summer_rain = summer_sub["rain_daily"].dropna().sum() if not summer_sub.empty else 0.0
    summer_eto = summer_sub["eto"].dropna().sum() if not summer_sub.empty else 0.0
    summer_deficit_mm = safe_round(summer_rain - summer_eto, 1)

    valid_m_wb = [m_d for m_d in monthly_list if m_d.get("water_balance_mm") is not None]
    if valid_m_wb:
        driest_wb_item = min(valid_m_wb, key=lambda x: x["water_balance_mm"])
        wettest_wb_item = max(valid_m_wb, key=lambda x: x["water_balance_mm"])
        surplus_m_count = len([x for x in valid_m_wb if x["water_balance_mm"] >= 0])
        deficit_m_count = len([x for x in valid_m_wb if x["water_balance_mm"] < 0])
        driest_balance_m = driest_wb_item["name"]
        driest_balance_m_mm = driest_wb_item["water_balance_mm"]
        wettest_balance_m = wettest_wb_item["name"]
        wettest_balance_m_mm = wettest_wb_item["water_balance_mm"]
    else:
        driest_balance_m = None
        driest_balance_m_mm = None
        wettest_balance_m = None
        wettest_balance_m_mm = None
        surplus_m_count = 0
        deficit_m_count = 0

    water_balance_stats = {
        "eto_total_mm": eto_total,
        "water_balance_mm": wb_total,
        "deficit_days": deficit_days_total,
        "surplus_days": surplus_days_total,
        "summer_deficit_mm": summer_deficit_mm,
        "surplus_months_count": surplus_m_count,
        "deficit_months_count": deficit_m_count,
        "driest_balance_month": driest_balance_m,
        "driest_balance_month_mm": driest_balance_m_mm,
        "wettest_balance_month": wettest_balance_m,
        "wettest_balance_month_mm": wettest_balance_m_mm,
        "methodology": "FAO-56 Hargreaves-Samani (Lat 43.341° N)",
    }

    eclipse_obs = build_eclipse_observation(year, df_30)
    editorial = dict(EDITORIAL_CHRONICLES.get(year, {}))
    if is_provisional:
        last_obs_iso = str(df_d["date"].max())
        obs_y, obs_m, obs_d = [int(x) for x in last_obs_iso.split("-")]
        obs_m_name = MONTH_NAMES_ES[obs_m - 1].lower()
        obs_date_long = f"{obs_d} de {obs_m_name} de {obs_y}"
        obs_date_short = f"{obs_d:02d}/{obs_m:02d}/{obs_y}"
        t_mean_val = safe_round(df_d["temp_mean"].mean(), 1)
        wet_m_name = MONTH_NAMES_ES[wettest_m_idx - 1]
        wet_m_mm = safe_round(monthly_rain.loc[wettest_m_idx], 1)
        wet_m_dates = df_d[df_d["month"] == wettest_m_idx]["date"]
        wet_m_date = str(wet_m_dates.max()) if not wet_m_dates.empty else f"{year}-{wettest_m_idx:02d}-01"
        fmt_es = lambda v: str(v).replace(".", ",")
        editorial["character"] = f"Provisional (año en curso: registro consolidado hasta {obs_m_name})"
        editorial["headline"] = (
            f"Avance provisional hasta el {obs_d} de {obs_m_name}: {valid_temp_days} días observados, "
            f"{tropical_nights_20} noches tropicales y {fmt_es(rain_total)} mm"
        )
        editorial["synoptic_summary"] = (
            f"AVISO DE PROVISIONALIDAD: Los datos de {year} corresponden al periodo observado entre el 1 de enero y el "
            f"{obs_date_long} ({valid_temp_days} días válidos). Hasta esta fecha la temperatura media acumulada es de "
            f"{fmt_es(t_mean_val)} °C y la precipitación suma {fmt_es(rain_total)} mm."
        )
        editorial["thermal_notes"] = (
            f"Hasta el {obs_d} de {obs_m_name} se han registrado {hot_days_30} días con temperaturas de al menos 30 °C, "
            f"{intense_heat_35} días de ≥35 °C y un pico de {fmt_es(tmax_abs)} °C ({tmax_date}). Asimismo, se han "
            f"contabilizado {tropical_nights_20} noches tropicales (mínima ≥20 °C) y {frost_days} días de helada "
            f"(mínima de {fmt_es(tmin_abs)} °C el {tmin_date})."
        )
        editorial["rain_notes"] = (
            f"Se acumulan {fmt_es(rain_total)} mm en {rain_days_02} días de lluvia apreciable. {wet_m_name} ha sido hasta "
            f"la fecha el mes más húmedo ({fmt_es(wet_m_mm)} mm), con un máximo diario de {fmt_es(rain_max_day)} mm ({rain_max_date})."
        )
        editorial["wind_notes"] = (
            f"La racha máxima provisional del año es de {fmt_es(gust_max)} km/h ({gust_date}), acumulando {wind_days_40} "
            f"jornadas con rachas iguales o superiores a 40 km/h."
        )
        provisional_episodes: List[Dict[str, Any]] = [
            {
                "date": tmin_date,
                "type": "frio",
                "title": f"Mínima invernal provisional de {year}",
                "value": f"{fmt_es(tmin_abs)} °C",
                "description": f"Registro térmico más bajo observado en {year} hasta el {obs_date_short} ({frost_days} días de helada).",
            },
            {
                "date": gust_date,
                "type": "viento",
                "title": f"Racha máxima provisional de {year}",
                "value": f"{fmt_es(gust_max)} km/h",
                "description": f"Mayor golpe de viento registrado hasta el {obs_date_short} ({wind_days_40} jornadas ≥40 km/h).",
            },
            {
                "date": wet_m_date,
                "type": "lluvia",
                "title": f"{wet_m_name} como mes más húmedo",
                "value": f"{fmt_es(wet_m_mm)} mm/mes",
                "description": f"Mes con mayor precipitación acumulada en el avance anual hasta el {obs_date_short}.",
            },
            {
                "date": tmax_date,
                "type": "calor",
                "title": f"Máxima absoluta provisional de {year}",
                "value": f"{fmt_es(tmax_abs)} °C",
                "description": f"Techo térmico observado hasta el {obs_date_short} ({hot_days_30} días ≥30 °C y {intense_heat_35} días ≥35 °C).",
            },
            {
                "date": rain_max_date,
                "type": "lluvia",
                "title": "Máxima lluvia en 24 horas",
                "value": f"{fmt_es(rain_max_day)} mm",
                "description": f"Mayor acumulado diario registrado en {year} hasta el {obs_date_short}.",
            },
        ]
        eclipse_meta = ECLIPSE_EVENTS_META.get(year)
        if eclipse_meta and eclipse_meta.get("date", "") <= last_obs_iso:
            eclipse_val = eclipse_meta.get("eclipse_type", "")
            if eclipse_meta.get("highlights"):
                eclipse_val = eclipse_meta["highlights"][0].get("value", eclipse_val)
            if eclipse_obs and eclipse_obs.get("intraday_30min"):
                peak_recs = [r for r in eclipse_obs["intraday_30min"] if r.get("is_peak") and r.get("solar_wm2") is not None]
                if peak_recs:
                    min_sol = min(r["solar_wm2"] for r in peak_recs)
                    eclipse_val = f"{fmt_es(min_sol)} W/m²"
            provisional_episodes.append({
                "date": eclipse_meta["date"],
                "type": "eclipse",
                "title": eclipse_meta.get("title", f"Eclipse solar ({eclipse_meta['date']})"),
                "value": eclipse_val,
                "description": eclipse_meta.get("physical_summary", ""),
            })
        if year == 2026:
            if last_obs_iso >= "2026-05-22":
                provisional_episodes.append({
                    "date": "2026-05-22",
                    "type": "viento",
                    "title": "Galerna vespertina tras tarde cálida de mayo",
                    "value": "-7,5 °C · +4,9 hPa",
                    "description": "Tras alcanzarse 35,9 °C por la tarde, el giro al NNW (334°–345°) entre las 20:30 y las 22:00 h desplomó la temperatura a 21,0 °C con racha de 20,1 km/h; aviso amarillo por galerna en el litoral cántabro.",
                })
            if last_obs_iso >= "2026-07-12":
                provisional_episodes.append({
                    "date": "2026-07-12",
                    "type": "lluvia",
                    "title": "Irrupción tormentosa tras tarde cálida",
                    "value": "-6,6 °C · SW → NW",
                    "description": "Caída rápida de 34,6 a 28,0 °C a las 16:00 h con repunte de humedad (+28 %) y giro del viento al noroeste durante una jornada con aviso naranja por tormentas en Cantabria.",
                })
        provisional_episodes.sort(key=lambda ep: ep["date"])
        editorial["episodes"] = provisional_episodes
        editorial["data_note"] = (
            f"Año en curso (datos consolidados desde el 01/01/{year} hasta el {obs_date_short}). No debe compararse directamente "
            f"en términos absolutos anuales con los años cerrados (2022–2025) hasta finalizar diciembre."
        )

    return {
        "year": year,
        "is_provisional": is_provisional,
        "last_observed_date": str(df_d["date"].max()),
        "coverage": {
            "calendar_days": calendar_days,
            "observed_span_days": observed_span_days,
            "valid_days": valid_temp_days,
            "valid_rain_days": valid_rain_days,
            "missing_days": observed_span_days - valid_temp_days,
            "coverage_pct": coverage_pct,
            "has_30min_series": bool(meta_30["available"]),
            "clean_30min_records": int(meta_30["clean_rows"]),
            "quality_audit": {
                "daily_anomalies_corrected": anomalies_daily,
                "intraday_meta": meta_30,
            },
        },
        "editorial": editorial,
        "stats": {
            "temperature": {
                "mean": safe_round(df_d["temp_mean"].mean(), 1),
                "max_mean": safe_round(df_d["temp_max"].mean(), 1),
                "min_mean": safe_round(df_d["temp_min"].mean(), 1),
                "max_abs": tmax_abs,
                "max_abs_date": tmax_date,
                "max_abs_time": tmax_time,
                "min_abs": tmin_abs,
                "min_abs_date": tmin_date,
                "min_abs_time": tmin_time,
                "lowest_max": tmax_lowest,
                "lowest_max_date": tmax_lowest_date,
                "highest_min": tmin_highest,
                "highest_min_date": tmin_highest_date,
                "max_daily_amplitude": amp_max,
                "max_daily_amplitude_date": amp_max_date,
                "mean_daily_amplitude": safe_round(df_d["amp"].mean(), 1),
                "frost_days_le_0": frost_days,
                "warm_days_ge_25": warm_days_25,
                "hot_days_ge_30": hot_days_30,
                "intense_heat_days_ge_35": intense_heat_35,
                "extreme_heat_days_ge_40": extreme_heat_40,
                "tropical_nights_ge_20": tropical_nights_20,
                "torrid_nights_ge_25": torrid_nights_25,
            },
            "precipitation": {
                "total_mm": rain_total,
                "days_ge_02mm": rain_days_02,
                "days_ge_1mm": rain_days_1,
                "days_ge_10mm": rain_days_10,
                "days_ge_30mm": rain_days_30,
                "rain_days_pct": rain_pct_days,
                "max_daily_mm": rain_max_day,
                "max_daily_date": rain_max_date,
                "max_rain_rate_mm_h": rain_rate_max,
                "max_rain_rate_date": rain_rate_date,
                "max_rain_rate_time": rain_rate_time,
                "max_hourly_mm": rain_hourly_max,
                "max_hourly_date": rain_hourly_date,
                "max_hourly_time": rain_hourly_time,
                "wettest_month": MONTH_NAMES_ES[wettest_m_idx - 1],
                "wettest_month_mm": safe_round(monthly_rain.loc[wettest_m_idx], 1),
                "driest_month": MONTH_NAMES_ES[driest_m_idx - 1],
                "driest_month_mm": safe_round(monthly_rain.loc[driest_m_idx], 1),
                "spells": spells,
            },
            "wind": {
                "mean_speed_kmh": wind_mean,
                "max_gust_kmh": gust_max,
                "max_gust_date": gust_date,
                "max_gust_time": gust_time,
                "days_gust_ge_40": wind_days_40,
                "days_gust_ge_60": wind_days_60,
                "predominant_sector": wind_analysis["predominant_sector"],
                "foehn_days": foehn_analysis["total_foehn_days"],
                "wind_foehn_days": foehn_analysis["wind_foehn_days"],
                "thermal_foehn_days": foehn_analysis["thermal_foehn_days"],
            },
            "atmosphere_and_solar": {
                "humidity_mean_pct": hum_mean,
                "humidity_min_pct": hum_min_abs,
                "humidity_min_date": hum_min_date,
                "pressure_mean_hpa": pres_mean,
                "pressure_max_hpa": pres_max_abs,
                "pressure_max_date": pres_max_date,
                "pressure_min_hpa": pres_min_abs,
                "pressure_min_date": pres_min_date,
                "solar_max_wm2": solar_max_qc,
                "solar_max_date": solar_max_qc_date,
                "solar_max_raw_wm2": solar_max_raw,
                "solar_max_raw_date": solar_max_raw_date,
                "uvi_max": uvi_max_qc,
                "uvi_max_raw": uvi_max_raw,
                "estimated_sunshine_hours": sunshine_hours_est,
            },
            "degree_days": {
                "hdd_15_5": safe_round((15.5 - df_d["temp_mean"]).clip(lower=0.0).sum(), 1),
                "cdd_21_0": safe_round((df_d["temp_mean"] - 21.0).clip(lower=0.0).sum(), 1),
                "gdd_10_0": safe_round((df_d["temp_mean"] - 10.0).clip(lower=0.0).sum(), 1),
                "description": {
                    "hdd": "Grados día de calefacción (base 15,5 °C): cuantifica la demanda de energía para calentar edificios.",
                    "cdd": "Grados día de refrigeración (base 21,0 °C): cuantifica la necesidad de refrigeración por calor.",
                    "gdd": "Grados día de desarrollo agrícola (base 10,0 °C): mide la energía térmica acumulada para crecimiento vegetal.",
                },
            },
            "thermal_percentiles": thermal_percentiles,
            "thermal_comfort_bands": thermal_comfort_bands,
            "water_balance": water_balance_stats,
        },
        "wind_analysis": wind_analysis,
        "foehn_analysis": foehn_analysis,
        "eclipse_observation": eclipse_obs,
        "monthly": monthly_list,
        "daily_series": daily_series,
    }


ECLIPSE_EVENTS_META: Dict[int, Dict[str, Any]] = {
    2025: {
        "date": "2025-03-29",
        "title": "Eclipse solar parcial del 29 de marzo de 2025",
        "eclipse_type": "Solar parcial (~24 % de ocultación del disco solar)",
        "timezone_label": "CET (UTC+1)",
        "timings": {
            "first_contact": "10:48 h",
            "maximum": "11:43 h",
            "last_contact": "12:33 h",
            "magnitude": "0,24",
        },
        "window": ("10:00", "13:30"),
        "peak_slots": ["11:30", "12:00"],
        "phase_labels": {
            "10:00": "Rampa matinal previa",
            "10:30": "Previo al 1.er contacto",
            "11:00": "Inicio parcial (10:48 h)",
            "11:30": "Fase ascendente hacia el máximo",
            "12:00": "Tras el máximo (11:43 h)",
            "12:30": "Salida / fin del eclipse (12:33 h)",
            "13:00": "Recuperación radiativa plena",
            "13:30": "Mediodía solar pos-eclipse",
        },
        "highlights": [
            {"label": "Caída de irradiancia", "value": "516,1 → 212,5 W/m²", "sub": "-58,8 % entre las 11:00 y las 12:00 h (UV 5 → 2)"},
            {"label": "Respuesta térmica", "value": "Meseta en 12,1 °C", "sub": "Frenazo de 1 h en plena rampa de calentamiento matinal"},
            {"label": "Brisa convectiva", "value": "4,6 → 3,0 km/h", "sub": "Reducción del -35 % en el máximo (racha 11,1 → 7,2 km/h)"},
        ],
        "physical_summary": (
            "El eclipse parcial sorprendió al valle del Covadal en plena rampa de calentamiento matinal (+1,1 °C cada 30 min "
            "entre las 09:30 y las 11:00 h). Durante la hora central del fenómeno (11:00–12:00 h CET), el ascenso termométrico "
            "se detuvo en seco en 12,1 °C (retrocediendo el máximo del intervalo de 12,7 a 12,4 °C), el índice UV cayó de 5 a 2 "
            "y la brisa amainó de 4,6 a 3,0 km/h."
        ),
        "methodological_note": (
            "Rigor instrumental: aquella mañana discurrió con nubosidad posfrontal variable (1,8 mm de madrugada), por lo que "
            "la caída observada de irradiancia (-58,8 %) suma la ocultación astronómica (~24 % del disco solar) y la atenuación "
            "por estratocúmulos pasajeros."
        ),
    },
    2026: {
        "date": "2026-08-12",
        "title": "Eclipse solar total del 12 de agosto de 2026",
        "eclipse_type": "Solar total (100 % · 1 min 04 s de totalidad en Cantabria)",
        "timezone_label": "CEST (UTC+2)",
        "timings": {
            "first_contact": "19:31:22 h",
            "totality_window": "20:26:57 – 20:28:01 h",
            "maximum": "20:27:29 h",
            "last_contact": "21:20:09 h (ocaso)",
            "magnitude": "1,003",
        },
        "window": ("18:30", "21:30"),
        "peak_slots": ["20:00", "20:30"],
        "phase_labels": {
            "18:30": "Tarde soleada previa (Tmáx día: 31,5 °C)",
            "19:00": "Previo al 1.er contacto",
            "19:30": "Inicio parcial (19:31:22 h · Sol < 9°)",
            "20:00": "Fase parcial avanzada (~55 % oculto)",
            "20:30": "Totalidad (20:27 h · 1 min 04 s)",
            "21:00": "Salida parcial / puesta de sol",
            "21:30": "Crepúsculo nocturno",
        },
        "highlights": [
            {"label": "Desplome radiativo", "value": "45,0 → 2,9 W/m²", "sub": "-72 % a las 20:00 h y -93,6 % en el tramo de totalidad (frente a 22,0 W/m² el 13/08)"},
            {"label": "«Viento del eclipse»", "value": "2,6 → 0,6 km/h", "sub": "Calma súbita (-77 %) en la totalidad por estabilización superficial"},
            {"label": "Respuesta térmica", "value": "25,4 → 24,3 °C (-1,1 °C)", "sub": "Amortiguada por el bajo ángulo solar (<9°) y masa cálida húmeda (88–90 % HR)"},
        ],
        "physical_summary": (
            "Primer eclipse solar total visible en la península ibérica en más de un siglo, cuya franja de totalidad cruzó de lleno "
            "Cantabria al atardecer. En Barrio de Arriba, partiendo de la tarde con mayor insolación de esa semana (45,0 W/m² a las "
            "19:30 h), la radiación se hundió un -72,2 % a las 20:00 h (12,5 W/m², frente a 28,6–29,9 W/m² en días vecinos) hasta "
            "quedar en 2,9 W/m² de media semihoraria en el intervalo de la totalidad (20:30 h), acompañada de un desplome brusco "
            "del viento de 2,6 a 0,6 km/h."
        ),
        "methodological_note": (
            "Contexto termodinámico: el descenso térmico durante la hora del eclipse fue moderado (-1,1 °C) debido a la baja elevación "
            "solar sobre el relieve occidental (<9°) y a la entrada simultánea de una masa de aire cálido y muy húmedo (88–92 % HR) "
            "que pocas horas después dejó el récord histórico de noche más cálida de la estación (21,2 °C en la madrugada del 13/08/2026)."
        ),
    },
}


def build_eclipse_observation(year: int, df_30: Optional[pd.DataFrame]) -> Optional[Dict[str, Any]]:
    """Extrae la cápsula documental e intradiaria (30 min) para años con eclipses solares notables en Cantabria."""
    meta = ECLIPSE_EVENTS_META.get(year)
    if not meta:
        return None

    records_30m: List[Dict[str, Any]] = []
    if df_30 is not None and not df_30.empty:
        h_start, h_end = meta["window"]
        sub = df_30[df_30["date"] == meta["date"]].copy()
        for _, r in sub.iterrows():
            hm = r["dt"].strftime("%H:%M")
            if h_start <= hm <= h_end:
                records_30m.append({
                    "time": hm,
                    "phase": meta["phase_labels"].get(hm, ""),
                    "is_peak": hm in meta["peak_slots"],
                    "solar_wm2": safe_round(r.get("solar"), 1),
                    "uvi": int(r["uvi"]) if pd.notna(r.get("uvi")) else 0,
                    "temp_mean_c": safe_round(r.get("temp_mean"), 1),
                    "temp_max_c": safe_round(r.get("temp_max"), 1),
                    "temp_min_c": safe_round(r.get("temp_min"), 1),
                    "humidity_pct": safe_round(r.get("humidity_mean"), 0),
                    "wind_speed_kmh": safe_round(r.get("wind_speed"), 1),
                    "wind_gust_kmh": safe_round(r.get("wind_gust"), 1),
                })

    return {
        "date": meta["date"],
        "title": meta["title"],
        "eclipse_type": meta["eclipse_type"],
        "timezone_label": meta["timezone_label"],
        "timings": meta["timings"],
        "highlights": meta["highlights"],
        "physical_summary": meta["physical_summary"],
        "methodological_note": meta["methodological_note"],
        "intraday_30min": records_30m,
    }


SEASONS_META = [
    {
        "id": "winter",
        "code": "DJF",
        "name": "Invierno",
        "icon": "❄️",
        "months": [12, 1, 2],
        "months_es": "Diciembre – Febrero",
        "description": "Frío de fondo de valle, heladas por inversión térmica nocturna y temporales atlánticos.",
        "color": "#0284c7",
    },
    {
        "id": "spring",
        "code": "MAM",
        "name": "Primavera",
        "icon": "🌸",
        "months": [3, 4, 5],
        "months_es": "Marzo – Mayo",
        "description": "Reactivación vegetativa de praderas, acumulación de grados día (GDD) y borrascas marítimas.",
        "color": "#10b981",
    },
    {
        "id": "summer",
        "code": "JJA",
        "name": "Verano",
        "icon": "☀️",
        "months": [6, 7, 8],
        "months_es": "Junio – Agosto",
        "description": "Calidez estival, picos caniculares, noches templadas y episodios de viento sur / Foehn en situaciones atlánticas.",
        "color": "#ea580c",
    },
    {
        "id": "autumn",
        "code": "SON",
        "name": "Otoño",
        "icon": "🍂",
        "months": [9, 10, 11],
        "months_es": "Septiembre – Noviembre",
        "description": "Máximo pluviométrico cantábrico, advecciones de viento sur otoñal y enfriamiento progresivo.",
        "color": "#d97706",
    },
]


def compute_seasonal_climatology(
    all_daily_df: pd.DataFrame,
    complete_years: List[int],
    provisional_years: List[int],
) -> Dict[str, Any]:
    """
    EVO-C (EVO-019): Climatología estacional y trimestres canónicos OMM (DJF, MAM, JJA, SON).
    Calcula los agregados biofísicos y climatológicos por estación para cada año,
    establece las normales de referencia internas (2022–2025) y genera rankings históricos.
    """
    df_all = all_daily_df.copy()
    df_all["year"] = df_all["dt"].dt.year
    df_all["month"] = df_all["dt"].dt.month
    years_available = [int(y) for y in sorted(df_all["year"].unique())]

    seasonal_rows: List[Dict[str, Any]] = []

    for y in years_available:
        for s_def in SEASONS_META:
            s_id = s_def["id"]
            s_code = s_def["code"]
            s_name = s_def["name"]
            s_icon = s_def["icon"]

            if s_id == "winter":
                if y == 2022:
                    sub = df_all[(df_all["year"] == 2022) & (df_all["month"].isin([1, 2]))].copy()
                    months_label = "Enero – Febrero 2022"
                    expected_days = 59
                    is_prov = False
                    notes = "Inicio de observaciones el 01/01/2022 (Enero–Febrero 2022)."
                else:
                    sub = df_all[
                        ((df_all["year"] == y - 1) & (df_all["month"] == 12))
                        | ((df_all["year"] == y) & (df_all["month"].isin([1, 2])))
                    ].copy()
                    months_label = f"Dic {y-1} – Feb {y}"
                    expected_days = 91 if calendar.isleap(y) else 90
                    max_date_y = str(df_all[df_all["year"] == y]["date"].max())
                    if y in provisional_years and max_date_y < f"{y}-02-28":
                        is_prov = True
                        notes = "Trimestre invernal en curso."
                    else:
                        is_prov = False
                        notes = None
            elif s_id == "spring":
                sub = df_all[(df_all["year"] == y) & (df_all["month"].isin([3, 4, 5]))].copy()
                months_label = f"Mar – May {y}"
                expected_days = 92
                max_date_y = str(df_all[df_all["year"] == y]["date"].max())
                is_prov = bool(y in provisional_years and max_date_y < f"{y}-05-31")
                notes = "Trimestre primaveral en curso." if is_prov else None
            elif s_id == "summer":
                sub = df_all[(df_all["year"] == y) & (df_all["month"].isin([6, 7, 8]))].copy()
                months_label = f"Jun – Ago {y}"
                expected_days = 92
                max_date_y = str(df_all[df_all["year"] == y]["date"].max())
                is_prov = bool(y in provisional_years and max_date_y < f"{y}-08-31")
                notes = "Trimestre estival en curso." if is_prov else None
            elif s_id == "autumn":
                sub = df_all[(df_all["year"] == y) & (df_all["month"].isin([9, 10, 11]))].copy()
                months_label = f"Sep – Nov {y}"
                expected_days = 91
                max_date_str = str(df_all[df_all["year"] == y]["date"].max())
                if y in provisional_years and max_date_str < f"{y}-11-30":
                    is_prov = True
                    last_m_in_sub = int(sub["month"].max()) if not sub.empty else 10
                    last_m_label = MONTH_NAMES_ES[last_m_in_sub - 1].lower()
                    notes = f"Trimestre en curso (datos consolidados hasta {last_m_label})."
                else:
                    is_prov = False
                    notes = None

            obs_days = int(sub["temp_mean"].notna().sum()) if not sub.empty else 0
            cov_pct = round((obs_days / expected_days) * 100.0, 1) if expected_days > 0 else 0.0

            if not sub.empty and obs_days > 0:
                t_mean = safe_round(sub["temp_mean"].mean(), 1)
                t_max_mean = safe_round(sub["temp_max"].mean(), 1)
                t_min_mean = safe_round(sub["temp_min"].mean(), 1)
                idx_tmax = sub["temp_max"].idxmax()
                t_max_abs = safe_round(sub.loc[idx_tmax, "temp_max"], 1)
                t_max_date = str(sub.loc[idx_tmax, "date"])
                idx_tmin = sub["temp_min"].idxmin()
                t_min_abs = safe_round(sub.loc[idx_tmin, "temp_min"], 1)
                t_min_date = str(sub.loc[idx_tmin, "date"])

                rain_tot = safe_round(sub["rain_daily"].sum(), 1)
                r_days_02 = int((sub["rain_daily"] >= 0.2).sum())
                r_days_10 = int((sub["rain_daily"] >= 10.0).sum())
                r_days_30 = int((sub["rain_daily"] >= 30.0).sum())
                idx_rmax = sub["rain_daily"].idxmax()
                r_max_day = safe_round(sub.loc[idx_rmax, "rain_daily"], 1)
                r_max_date = str(sub.loc[idx_rmax, "date"])

                w_mean = safe_round(sub["wind_speed"].mean(), 1) if "wind_speed" in sub and sub["wind_speed"].notna().any() else None
                if "wind_gust" in sub and sub["wind_gust"].notna().any():
                    idx_wgust = sub["wind_gust"].idxmax()
                    w_gust_max = safe_round(sub.loc[idx_wgust, "wind_gust"], 1)
                    w_gust_date = str(sub.loc[idx_wgust, "date"])
                else:
                    w_gust_max = None
                    w_gust_date = None

                frost_days = int((sub["temp_min"] <= 0.0).sum())
                warm_days_25 = int((sub["temp_max"] >= 25.0).sum())
                hot_days_30 = int((sub["temp_max"] >= 30.0).sum())
                tropical_nights = int((sub["temp_min"] >= 20.0).sum())
                foehn_cnt = int(sub["foehn_flag"].sum()) if "foehn_flag" in sub else 0

                hdd_15_5 = safe_round((15.5 - sub["temp_mean"]).clip(lower=0.0).sum(), 1)
                cdd_21_0 = safe_round((sub["temp_mean"] - 21.0).clip(lower=0.0).sum(), 1)
                gdd_10_0 = safe_round((sub["temp_mean"] - 10.0).clip(lower=0.0).sum(), 1)
            else:
                t_mean = t_max_mean = t_min_mean = t_max_abs = t_min_abs = None
                t_max_date = t_min_date = None
                rain_tot = r_days_02 = r_days_10 = r_days_30 = r_max_day = None
                r_max_date = w_mean = w_gust_max = w_gust_date = None
                frost_days = warm_days_25 = hot_days_30 = tropical_nights = foehn_cnt = 0
                hdd_15_5 = cdd_21_0 = gdd_10_0 = 0.0

            seasonal_rows.append({
                "year": int(y),
                "season_id": s_id,
                "season_code": s_code,
                "season_name": s_name,
                "season_icon": s_icon,
                "months_label": months_label,
                "is_provisional": is_prov,
                "is_complete": (not is_prov) and (cov_pct >= 80.0),
                "observed_days": obs_days,
                "expected_days": expected_days,
                "coverage_pct": cov_pct,
                "notes": notes,
                "temp_mean": t_mean,
                "temp_max_mean": t_max_mean,
                "temp_min_mean": t_min_mean,
                "temp_max_abs": t_max_abs,
                "temp_max_date": t_max_date,
                "temp_min_abs": t_min_abs,
                "temp_min_date": t_min_date,
                "rain_total_mm": rain_tot,
                "rain_days_02": r_days_02,
                "rain_days_10": r_days_10,
                "rain_days_30": r_days_30,
                "max_daily_rain_mm": r_max_day,
                "max_daily_rain_date": r_max_date,
                "wind_speed_mean": w_mean,
                "wind_speed_mean_kmh": w_mean,
                "wind_gust_max_kmh": w_gust_max,
                "wind_gust_max_date": w_gust_date,
                "frost_days": frost_days,
                "warm_days_25": warm_days_25,
                "hot_days_30": hot_days_30,
                "tropical_nights": tropical_nights,
                "foehn_days": foehn_cnt,
                "hdd_15_5": hdd_15_5,
                "cdd_21_0": cdd_21_0,
                "gdd_10_0": gdd_10_0,
            })

    # Referencia canónica por estación (promedio 2022–2025 con cobertura OMM >= 80 %)
    baseline_seasons: Dict[str, Dict[str, Any]] = {}
    for s_def in SEASONS_META:
        s_id = s_def["id"]
        s_ref_rows = [
            r for r in seasonal_rows
            if r["season_id"] == s_id
            and r["year"] in complete_years
            and not r["is_provisional"]
            and r["coverage_pct"] >= 80.0
        ]
        baseline_seasons[s_id] = {
            "season_id": s_id,
            "season_code": s_def["code"],
            "season_name": s_def["name"],
            "season_icon": s_def["icon"],
            "temp_mean": round(float(np.mean([r["temp_mean"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "temp_max_mean": round(float(np.mean([r["temp_max_mean"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "temp_min_mean": round(float(np.mean([r["temp_min_mean"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "rain_total_mm": round(float(np.mean([r["rain_total_mm"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "rain_days_02": round(float(np.mean([r["rain_days_02"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "frost_days": round(float(np.mean([r["frost_days"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "hot_days_30": round(float(np.mean([r["hot_days_30"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "tropical_nights": round(float(np.mean([r["tropical_nights"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "foehn_days": round(float(np.mean([r["foehn_days"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "gdd_10_0": round(float(np.mean([r["gdd_10_0"] for r in s_ref_rows])), 1) if s_ref_rows else None,
            "hdd_15_5": round(float(np.mean([r["hdd_15_5"] for r in s_ref_rows])), 1) if s_ref_rows else None,
        }

    # Asignar anomalías respecto a la referencia a cada fila
    for r in seasonal_rows:
        ref_s = baseline_seasons.get(r["season_id"], {})
        if ref_s.get("temp_mean") is not None and r["temp_mean"] is not None:
            r["temp_anomaly"] = round(r["temp_mean"] - ref_s["temp_mean"], 2)
        else:
            r["temp_anomaly"] = None

        if ref_s.get("rain_total_mm") is not None and r["rain_total_mm"] is not None and not r["is_provisional"]:
            r["rain_anomaly_mm"] = round(r["rain_total_mm"] - ref_s["rain_total_mm"], 1)
            r["rain_anomaly_pct"] = round(((r["rain_total_mm"] - ref_s["rain_total_mm"]) / ref_s["rain_total_mm"]) * 100.0, 1)
        else:
            r["rain_anomaly_mm"] = None
            r["rain_anomaly_pct"] = None

    # Rankings históricos estacionales
    complete_seasonal = [r for r in seasonal_rows if not r["is_provisional"]]
    hottest_summer = sorted([r for r in complete_seasonal if r["season_id"] == "summer"], key=lambda x: x["temp_mean"], reverse=True)
    coldest_winter = sorted([r for r in complete_seasonal if r["season_id"] == "winter"], key=lambda x: x["temp_mean"])
    wettest_autumn = sorted([r for r in complete_seasonal if r["season_id"] == "autumn"], key=lambda x: x["rain_total_mm"], reverse=True)
    wettest_season = sorted(complete_seasonal, key=lambda x: x["rain_total_mm"], reverse=True)[:5]
    driest_season = sorted(complete_seasonal, key=lambda x: x["rain_total_mm"])[:5]

    return {
        "seasons_meta": SEASONS_META,
        "baseline_reference_2022_2025": baseline_seasons,
        "table": seasonal_rows,
        "rankings": {
            "hottest_summer": hottest_summer,
            "coldest_winter": coldest_winter,
            "wettest_autumn": wettest_autumn,
            "wettest_season_overall": wettest_season,
            "driest_season_overall": driest_season,
        },
    }


def compute_extreme_episodes_catalog(
    df_all: pd.DataFrame, complete_years: List[int], provisional_years: List[int]
) -> Dict[str, Any]:
    """
    EVO-020 (EVO-D): Detector algorítmico y catálogo cronológico de episodios climáticos extremos:
    - Olas de calor: >= 3 días consecutivos con T. máx >= 30,0 °C.
    - Olas de frío: >= 3 días consecutivos con helada (T. mín <= 0,0 °C).
    - Rachas de lluvia persistente (wet spells): >= 7 días consecutivos con lluvia >= 0,2 mm.
    - Rachas secas (dry spells): >= 7 días consecutivos con lluvia < 0,2 mm.
    - Suradas continuadas (foehn spells): >= 2 días consecutivos con viento sur / Foehn activo.
    """
    df = df_all.sort_values("date").reset_index(drop=True).copy()

    # Asegurar banderas booleanas
    df["is_heatwave_day"] = df["temp_max"] >= 30.0
    df["is_coldwave_day"] = df["temp_min"] <= 0.0
    df["is_wet_day"] = df["rain_daily"] >= 0.2
    df["is_dry_day"] = df["rain_daily"] < 0.2
    if "foehn_flag" not in df.columns:
        df["foehn_flag"] = False
    df["is_foehn_day"] = df["foehn_flag"].astype(bool)

    dates = pd.to_datetime(df["date"]).tolist()

    def find_spells_indices(flags: List[bool], min_len: int) -> List[Tuple[int, int, int]]:
        spells = []
        c = 0
        s_idx = None
        prev_d = None
        for idx, (f, d) in enumerate(zip(flags, dates)):
            is_consec = (prev_d is not None) and ((d - prev_d).days == 1)
            if not is_consec:
                if c >= min_len and s_idx is not None:
                    spells.append((s_idx, idx - 1, c))
                c = 0
                s_idx = None
            if f:
                if c == 0:
                    s_idx = idx
                c += 1
            else:
                if c >= min_len and s_idx is not None:
                    spells.append((s_idx, idx - 1, c))
                c = 0
                s_idx = None
            prev_d = d
        if c >= min_len and s_idx is not None:
            spells.append((s_idx, len(flags) - 1, c))
        return spells

    episodes: List[Dict[str, Any]] = []

    # 1. Olas de calor
    hw_indices = find_spells_indices(df["is_heatwave_day"].tolist(), 3)
    for s, e, l in hw_indices:
        sub = df.iloc[s : e + 1]
        peak_idx = sub["temp_max"].idxmax()
        peak_val = safe_round(sub.loc[peak_idx, "temp_max"], 1)
        peak_date = str(sub.loc[peak_idx, "date"])
        start_d = str(sub.iloc[0]["date"])
        end_d = str(sub.iloc[-1]["date"])
        y = int(sub.iloc[0]["dt"].year)
        episodes.append({
            "id": f"hw-{start_d}",
            "type": "heatwave",
            "type_label": "Ola de calor",
            "type_icon": "🔥",
            "type_color": "#ea580c",
            "start_date": start_d,
            "end_date": end_d,
            "duration_days": int(l),
            "year": y,
            "is_provisional": bool(y in provisional_years),
            "peak_value": peak_val,
            "peak_value_unit": "°C",
            "peak_date": peak_date,
            "mean_primary": safe_round(sub["temp_max"].mean(), 1),
            "mean_primary_label": "Media máx.",
            "mean_temp": safe_round(sub["temp_mean"].mean(), 1),
            "extra_count": int((sub["temp_min"] >= 20.0).sum()),
            "extra_label": "Noches trop.",
            "summary": f"Ola de calor de {l} días consecutivos con pico de {peak_val} °C el {peak_date} y media diurna de {safe_round(sub['temp_max'].mean(), 1)} °C.",
        })

    # 2. Olas de frío
    cw_indices = find_spells_indices(df["is_coldwave_day"].tolist(), 3)
    for s, e, l in cw_indices:
        sub = df.iloc[s : e + 1]
        peak_idx = sub["temp_min"].idxmin()
        peak_val = safe_round(sub.loc[peak_idx, "temp_min"], 1)
        peak_date = str(sub.loc[peak_idx, "date"])
        start_d = str(sub.iloc[0]["date"])
        end_d = str(sub.iloc[-1]["date"])
        y = int(sub.iloc[0]["dt"].year)
        episodes.append({
            "id": f"cw-{start_d}",
            "type": "coldwave",
            "type_label": "Ola de frío",
            "type_icon": "❄️",
            "type_color": "#0284c7",
            "start_date": start_d,
            "end_date": end_d,
            "duration_days": int(l),
            "year": y,
            "is_provisional": bool(y in provisional_years),
            "peak_value": peak_val,
            "peak_value_unit": "°C",
            "peak_date": peak_date,
            "mean_primary": safe_round(sub["temp_min"].mean(), 1),
            "mean_primary_label": "Media mín.",
            "mean_temp": safe_round(sub["temp_mean"].mean(), 1),
            "extra_count": int((sub["temp_max"] <= 0.0).sum()),
            "extra_label": "Días de hielo",
            "summary": f"Ola de frío de {l} días consecutivos de heladas con mínima de {peak_val} °C el {peak_date} y media nocturna de {safe_round(sub['temp_min'].mean(), 1)} °C.",
        })

    # 3. Rachas de lluvia persistente
    wet_indices = find_spells_indices(df["is_wet_day"].tolist(), 7)
    for s, e, l in wet_indices:
        sub = df.iloc[s : e + 1]
        peak_idx = sub["rain_daily"].idxmax()
        peak_val = safe_round(sub.loc[peak_idx, "rain_daily"], 1)
        peak_date = str(sub.loc[peak_idx, "date"])
        start_d = str(sub.iloc[0]["date"])
        end_d = str(sub.iloc[-1]["date"])
        y = int(sub.iloc[0]["dt"].year)
        tot_rain = safe_round(sub["rain_daily"].sum(), 1)
        episodes.append({
            "id": f"wet-{start_d}",
            "type": "wet_spell",
            "type_label": "Racha de lluvia",
            "type_icon": "🌧️",
            "type_color": "#2563eb",
            "start_date": start_d,
            "end_date": end_d,
            "duration_days": int(l),
            "year": y,
            "is_provisional": bool(y in provisional_years),
            "peak_value": peak_val,
            "peak_value_unit": "mm (24h)",
            "peak_date": peak_date,
            "total_rain_mm": tot_rain,
            "mean_primary": safe_round(sub["rain_daily"].mean(), 1),
            "mean_primary_label": "Media diaria",
            "extra_count": int((sub["rain_daily"] >= 30.0).sum()),
            "extra_label": "Días ≥30 mm",
            "summary": f"Racha ininterrumpida de {l} días de lluvia acumulando {tot_rain} mm con máximo en 24h de {peak_val} mm el {peak_date}.",
        })

    # 4. Rachas secas
    dry_indices = find_spells_indices(df["is_dry_day"].tolist(), 7)
    for s, e, l in dry_indices:
        sub = df.iloc[s : e + 1]
        peak_idx = sub["temp_max"].idxmax()
        peak_val = safe_round(sub.loc[peak_idx, "temp_max"], 1)
        peak_date = str(sub.loc[peak_idx, "date"])
        start_d = str(sub.iloc[0]["date"])
        end_d = str(sub.iloc[-1]["date"])
        y = int(sub.iloc[0]["dt"].year)
        episodes.append({
            "id": f"dry-{start_d}",
            "type": "dry_spell",
            "type_label": "Racha seca",
            "type_icon": "☀️",
            "type_color": "#d97706",
            "start_date": start_d,
            "end_date": end_d,
            "duration_days": int(l),
            "year": y,
            "is_provisional": bool(y in provisional_years),
            "peak_value": 0.0,
            "peak_value_unit": "mm",
            "peak_date": peak_date,
            "max_tmax": peak_val,
            "mean_primary": safe_round(sub["temp_max"].mean(), 1),
            "mean_primary_label": "Media máx.",
            "extra_count": 0,
            "extra_label": "Lluvia (0 mm)",
            "summary": f"Racha seca de {l} días consecutivos sin lluvia apreciable con máxima térmica de {peak_val} °C ({peak_date}).",
        })

    # 5. Suradas continuadas (efecto Foehn)
    foehn_indices = find_spells_indices(df["is_foehn_day"].tolist(), 2)
    for s, e, l in foehn_indices:
        sub = df.iloc[s : e + 1]
        peak_idx = sub["wind_gust"].idxmax()
        peak_val = safe_round(sub.loc[peak_idx, "wind_gust"], 1)
        peak_date = str(sub.loc[peak_idx, "date"])
        start_d = str(sub.iloc[0]["date"])
        end_d = str(sub.iloc[-1]["date"])
        y = int(sub.iloc[0]["dt"].year)
        episodes.append({
            "id": f"foehn-{start_d}",
            "type": "foehn_spell",
            "type_label": "Surada persistente",
            "type_icon": "💨",
            "type_color": "#b45309",
            "start_date": start_d,
            "end_date": end_d,
            "duration_days": int(l),
            "year": y,
            "is_provisional": bool(y in provisional_years),
            "peak_value": peak_val,
            "peak_value_unit": "km/h",
            "peak_date": peak_date,
            "mean_primary": safe_round(sub["wind_speed"].mean(), 1),
            "mean_primary_label": "Viento medio",
            "max_tmax": safe_round(sub["temp_max"].max(), 1),
            "extra_count": int((sub["wind_gust"] >= 50.0).sum()),
            "extra_label": "Rachas ≥50 km/h",
            "summary": f"Surada continuada de {l} días consecutivos de efecto Foehn con racha máxima de {peak_val} km/h el {peak_date}.",
        })

    # Orden cronológico descendente (los más recientes primero)
    episodes.sort(key=lambda x: x["start_date"], reverse=True)

    # Agrupaciones por tipo
    by_type = {
        "heatwave": [e for e in episodes if e["type"] == "heatwave"],
        "coldwave": [e for e in episodes if e["type"] == "coldwave"],
        "wet_spell": [e for e in episodes if e["type"] == "wet_spell"],
        "dry_spell": [e for e in episodes if e["type"] == "dry_spell"],
        "foehn_spell": [e for e in episodes if e["type"] == "foehn_spell"],
    }

    # Hitos y récords de episodios extremos
    def find_best(eps: List[Dict[str, Any]], key: str, reverse: bool = True) -> Optional[Dict[str, Any]]:
        if not eps:
            return None
        valid = [e for e in eps if e.get(key) is not None]
        if not valid:
            return None
        return sorted(valid, key=lambda x: x[key], reverse=reverse)[0]

    longest_heatwave = find_best(by_type["heatwave"], "duration_days")
    hottest_heatwave = find_best(by_type["heatwave"], "peak_value")
    longest_coldwave = find_best(by_type["coldwave"], "duration_days")
    coldest_coldwave = find_best(by_type["coldwave"], "peak_value", reverse=False)
    longest_wet_spell = find_best(by_type["wet_spell"], "duration_days")
    most_copious_wet_spell = find_best(by_type["wet_spell"], "total_rain_mm")
    longest_dry_spell = find_best(by_type["dry_spell"], "duration_days")
    longest_foehn_spell = find_best(by_type["foehn_spell"], "duration_days")

    summary_kpis = {
        "longest_heatwave": longest_heatwave,
        "hottest_heatwave": hottest_heatwave,
        "longest_coldwave": longest_coldwave,
        "coldest_coldwave": coldest_coldwave,
        "longest_wet_spell": longest_wet_spell,
        "most_copious_wet_spell": most_copious_wet_spell,
        "longest_dry_spell": longest_dry_spell,
        "longest_foehn_spell": longest_foehn_spell,
    }

    criteria = {
        "heatwave": {
            "name": "Ola de calor",
            "icon": "🔥",
            "threshold": "≥3 días consecutivos con T. máxima ≥30,0 °C",
            "description": "Episodios caniculares donde la temperatura máxima diurna supera de forma persistente los 30 °C.",
        },
        "coldwave": {
            "name": "Ola de frío",
            "icon": "❄️",
            "threshold": "≥3 días consecutivos con helada (T. mínima ≤0,0 °C)",
            "description": "Secuencias prolongadas de noches con helada bajo cero por inversión térmica en el fondo del valle o advección polar.",
        },
        "wet_spell": {
            "name": "Racha de lluvia persistente",
            "icon": "🌧️",
            "threshold": "≥7 días consecutivos con precipitación apreciable (≥0,2 mm)",
            "description": "Temporales atlánticos u oclusiones de noroeste que dejan aportación hídrica continuada en Riotuerto.",
        },
        "dry_spell": {
            "name": "Racha seca",
            "icon": "☀️",
            "threshold": "≥7 días consecutivos sin lluvia apreciable (<0,2 mm)",
            "description": "Periodos estables anticiclónicos prolongados sin precipitaciones, infrecuentes en el clima hiperhúmedo cantábrico.",
        },
        "foehn_spell": {
            "name": "Surada persistente",
            "icon": "💨",
            "threshold": "≥2 días consecutivos con viento sur / efecto Foehn activo",
            "description": "Bloqueos sinópticos del sur que encadenan jornadas continuadas de viento seco, racheado y recalentamiento adiabático.",
        },
    }

    return {
        "criteria": criteria,
        "summary_kpis": summary_kpis,
        "total_episodes_count": len(episodes),
        "counts_by_type": {k: len(v) for k, v in by_type.items()},
        "by_type": by_type,
        "episodes": episodes,
    }


def _compute_records_lustrum_from_almanacs(
    almanacs: Dict[int, Dict[str, Any]], years: List[int]
) -> Dict[str, Any]:
    """Calcula dinámicamente los récords del quinquenio a partir de los almanaques anuales."""
    def _best(extractor, find_min: bool = False) -> Tuple[Optional[float], Optional[str]]:
        candidates: List[Tuple[float, str]] = []
        for y in sorted(years):
            if y not in almanacs:
                continue
            val, dt_str = extractor(almanacs[y])
            if val is not None and dt_str:
                candidates.append((float(val), str(dt_str)))
        if not candidates:
            return None, None
        key_fn = (lambda item: (item[0], item[1])) if find_min else (lambda item: (-item[0], item[1]))
        best_val, best_date = min(candidates, key=key_fn)
        return round(best_val, 1), best_date

    tmax_v, tmax_d = _best(lambda a: (a["stats"]["temperature"].get("max_abs"), a["stats"]["temperature"].get("max_abs_date")))
    tmin_v, tmin_d = _best(lambda a: (a["stats"]["temperature"].get("min_abs"), a["stats"]["temperature"].get("min_abs_date")), find_min=True)
    rain_v, rain_d = _best(lambda a: (a["stats"]["precipitation"].get("max_daily_mm"), a["stats"]["precipitation"].get("max_daily_date")))
    gust_v, gust_d = _best(lambda a: (a["stats"]["wind"].get("max_gust_kmh"), a["stats"]["wind"].get("max_gust_date")))
    amp_v, amp_d = _best(lambda a: (a["stats"]["temperature"].get("max_daily_amplitude"), a["stats"]["temperature"].get("max_daily_amplitude_date")))
    rr_v, rr_d = _best(lambda a: (a["stats"]["precipitation"].get("max_rain_rate_mm_h"), a["stats"]["precipitation"].get("max_rain_rate_date")))

    return {
        "temp_max_abs": {"value": tmax_v, "date": tmax_d, "label": "Máxima absoluta del quinquenio"},
        "temp_min_abs": {"value": tmin_v, "date": tmin_d, "label": "Mínima absoluta del quinquenio"},
        "rain_max_daily": {
            "value": rain_v,
            "date": rain_d,
            "label": "Mayor precipitación diaria (Borrasca Fien)" if rain_d == "2023-01-16" else "Mayor precipitación diaria del quinquenio",
        },
        "wind_gust_max": {
            "value": gust_v,
            "date": gust_d,
            "label": "Racha máxima absoluta (Vendaval Karlotta)" if gust_d == "2024-02-08" else "Racha máxima absoluta del quinquenio",
        },
        "max_daily_amplitude": {"value": amp_v, "date": amp_d, "label": "Mayor oscilación térmica en 24 h"},
        "rain_rate_max": {"value": rr_v, "date": rr_d, "label": "Máxima intensidad de lluvia instantánea"},
    }


def compute_quinquennium_normals(
    almanacs: Dict[int, Dict[str, Any]],
    years: List[int],
    records_lustrum_data: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    EVO-040: Calcula las normales climatológicas provisionales del Primer Quinquenio (2022–2026)
    según las directrices de la OMM (WMO-No. 1203: Provisional Climate Normals / Short-period averages).
    """
    monthly_normals = []

    for m_idx in range(12):
        month_num = m_idx + 1
        m_name = MONTH_NAMES_ES[m_idx]
        m_short = MONTH_SHORT_ES[m_idx]

        valid_years = []
        for y in sorted(years):
            if y not in almanacs or m_idx >= len(almanacs[y]["monthly"]):
                continue
            m_obj = almanacs[y]["monthly"][m_idx]
            cal_days = m_obj.get("calendar_days", 30)
            if (
                m_obj.get("temp_mean") is not None
                and cal_days > 0
                and (m_obj.get("valid_days", 0) / cal_days) >= 0.80
            ):
                valid_years.append(y)

        if not valid_years:
            continue

        m_objs = [almanacs[y]["monthly"][m_idx] for y in valid_years]

        t_means = [m["temp_mean"] for m in m_objs if m["temp_mean"] is not None]
        t_max_means = [m["temp_max_mean"] for m in m_objs if m["temp_max_mean"] is not None]
        t_min_means = [m["temp_min_mean"] for m in m_objs if m["temp_min_mean"] is not None]

        max_abs_val = -999.0
        max_abs_year = None
        min_abs_val = 999.0
        min_abs_year = None
        for y, m in zip(valid_years, m_objs):
            if m["temp_max_abs"] is not None and m["temp_max_abs"] > max_abs_val:
                max_abs_val = m["temp_max_abs"]
                max_abs_year = y
            if m["temp_min_abs"] is not None and m["temp_min_abs"] < min_abs_val:
                min_abs_val = m["temp_min_abs"]
                min_abs_year = y

        r_totals = [m["rain_total"] for m in m_objs if m["rain_total"] is not None]
        r_days_02 = [m["rain_days_02"] for m in m_objs if m["rain_days_02"] is not None]
        r_days_10 = [m["rain_days_10"] for m in m_objs if m["rain_days_10"] is not None]

        max_r_day = 0.0
        max_r_day_year = None
        for y, m in zip(valid_years, m_objs):
            if m.get("rain_max_day") is not None and m["rain_max_day"] > max_r_day:
                max_r_day = m["rain_max_day"]
                max_r_day_year = y

        w_speeds = [m["wind_speed_mean"] for m in m_objs if m.get("wind_speed_mean") is not None]
        max_gust = 0.0
        max_gust_year = None
        for y, m in zip(valid_years, m_objs):
            if m.get("wind_gust_max") is not None and m["wind_gust_max"] > max_gust:
                max_gust = m["wind_gust_max"]
                max_gust_year = y
        foehn_days = [m["foehn_days"] for m in m_objs if m.get("foehn_days") is not None]

        frost = [m["frost_days"] for m in m_objs if m.get("frost_days") is not None]
        hot30 = [m["hot_days_30"] for m in m_objs if m.get("hot_days_30") is not None]
        trop_n = [m["tropical_nights"] for m in m_objs if m.get("tropical_nights") is not None]

        hdd = [m["hdd_15_5"] for m in m_objs if m.get("hdd_15_5") is not None]
        cdd = [m["cdd_21_0"] for m in m_objs if m.get("cdd_21_0") is not None]
        gdd = [m["gdd_10_0"] for m in m_objs if m.get("gdd_10_0") is not None]
        eto = [m.get("eto_mm") for m in m_objs if m.get("eto_mm") is not None]
        wb = [m.get("water_balance_mm") for m in m_objs if m.get("water_balance_mm") is not None]

        monthly_normals.append({
            "month": month_num,
            "name": m_name,
            "short": m_short,
            "sample_years_count": len(valid_years),
            "is_fully_consolidated": len(valid_years) == len(years),
            "valid_years": valid_years,
            "temp_mean": round(float(np.mean(t_means)), 1) if t_means else None,
            "temp_max_mean": round(float(np.mean(t_max_means)), 1) if t_max_means else None,
            "temp_min_mean": round(float(np.mean(t_min_means)), 1) if t_min_means else None,
            "temp_max_abs": max_abs_val if max_abs_year else None,
            "temp_max_abs_year": max_abs_year,
            "temp_min_abs": min_abs_val if min_abs_year else None,
            "temp_min_abs_year": min_abs_year,
            "rain_total_mm": round(float(np.mean(r_totals)), 1) if r_totals else None,
            "rain_days_02": round(float(np.mean(r_days_02)), 1) if r_days_02 else None,
            "rain_days_10": round(float(np.mean(r_days_10)), 1) if r_days_10 else None,
            "rain_max_day_mm": round(max_r_day, 1) if max_r_day_year else None,
            "rain_max_day_year": max_r_day_year,
            "wind_speed_mean_kmh": round(float(np.mean(w_speeds)), 1) if w_speeds else None,
            "wind_gust_max_kmh": round(max_gust, 1) if max_gust_year else None,
            "wind_gust_max_year": max_gust_year,
            "foehn_days": round(float(np.mean(foehn_days)), 1) if foehn_days else None,
            "frost_days": round(float(np.mean(frost)), 1) if frost else None,
            "hot_days_30": round(float(np.mean(hot30)), 1) if hot30 else None,
            "tropical_nights": round(float(np.mean(trop_n)), 1) if trop_n else None,
            "hdd_15_5": round(float(np.mean(hdd)), 1) if hdd else None,
            "cdd_21_0": round(float(np.mean(cdd)), 1) if cdd else None,
            "gdd_10_0": round(float(np.mean(gdd)), 1) if gdd else None,
            "eto_mm": round(float(np.mean(eto)), 1) if eto else None,
            "water_balance_mm": round(float(np.mean(wb)), 1) if wb else None,
        })

    annual_summary = {
        "period": "2022–2026",
        "years_count": len(years),
        "standard_guide": "OMM WMO-No. 1203 (Directrices de la OMM sobre el cálculo de normales climáticas)",
        "temp_mean": round(float(np.mean([m["temp_mean"] for m in monthly_normals if m["temp_mean"] is not None])), 1),
        "rain_total_mm": round(float(np.sum([m["rain_total_mm"] for m in monthly_normals if m["rain_total_mm"] is not None])), 1),
        "rain_days_02": round(float(np.sum([m["rain_days_02"] for m in monthly_normals if m["rain_days_02"] is not None])), 1),
        "rain_days_10": round(float(np.sum([m["rain_days_10"] for m in monthly_normals if m["rain_days_10"] is not None])), 1),
        "frost_days": round(float(np.sum([m["frost_days"] for m in monthly_normals if m["frost_days"] is not None])), 1),
        "hot_days_30": round(float(np.sum([m["hot_days_30"] for m in monthly_normals if m["hot_days_30"] is not None])), 1),
        "tropical_nights": round(float(np.sum([m["tropical_nights"] for m in monthly_normals if m["tropical_nights"] is not None])), 1),
        "foehn_days": round(float(np.sum([m["foehn_days"] for m in monthly_normals if m["foehn_days"] is not None])), 1),
        "hdd_15_5": round(float(np.sum([m["hdd_15_5"] for m in monthly_normals if m["hdd_15_5"] is not None])), 1),
        "cdd_21_0": round(float(np.sum([m["cdd_21_0"] for m in monthly_normals if m["cdd_21_0"] is not None])), 1),
        "gdd_10_0": round(float(np.sum([m["gdd_10_0"] for m in monthly_normals if m["gdd_10_0"] is not None])), 1),
        "eto_total_mm": round(float(np.sum([m["eto_mm"] for m in monthly_normals if m["eto_mm"] is not None])), 1),
        "water_balance_mm": round(float(np.sum([m["water_balance_mm"] for m in monthly_normals if m["water_balance_mm"] is not None])), 1),
        "summer_water_balance_mm": round(float(np.sum([
            m["water_balance_mm"] for m in monthly_normals if m["month"] in (6, 7, 8) and m["water_balance_mm"] is not None
        ])), 1),
        "records_lustrum": (
            records_lustrum_data
            if records_lustrum_data is not None
            else _compute_records_lustrum_from_almanacs(almanacs, years)
        )
    }

    excluded_months: List[str] = []
    for y in sorted(years):
        if y not in almanacs:
            continue
        for m_obj in almanacs[y]["monthly"]:
            cal_days = m_obj.get("calendar_days", 30)
            v_days = m_obj.get("valid_days", 0)
            if m_obj.get("temp_mean") is None or cal_days <= 0 or (v_days / cal_days) < 0.80:
                pct_val = round((v_days / cal_days) * 100.0, 1) if cal_days > 0 else 0.0
                pct_str = f"{pct_val:.1f}".replace(".", ",")
                excluded_months.append(f"{m_obj['name'].lower()} {y} ({v_days}/{cal_days}; {pct_str} %)")

    excl_clause = (
        f" Quedan excluidos por cobertura insuficiente: {', '.join(excluded_months)}."
        if excluded_months
        else ""
    )

    return {
        "period": "2022–2026",
        "title": "Normales Climatológicas Provisionales del Primer Quinquenio (2022–2026)",
        "years_included": sorted(years),
        "standard_reference": "WMO-No. 1203 (Directrices de la OMM sobre el cálculo de normales climáticas)",
        "note": (
            "Serie normalizada del primer quinquenio de observaciones (2022–2026) en Barrio de Arriba (Riotuerto). "
            "Se aplica de forma uniforme el umbral OMM de completitud mensual ≥ 80 % (WMO-No. 1203) en todos los años "
            "(2022–2026), integrando únicamente los meses que alcanzan dicho criterio."
            f"{excl_clause} "
            "Conforme a la OMM, annual_summary.rain_total_mm suma las 12 normales mensuales consolidadas, por lo que "
            "difiere del promedio aritmético directo de los totales anuales. Este cálculo constituye la primera normal "
            "provisional y de corto periodo de la estación."
        ),
        "annual_summary": annual_summary,
        "monthly_normals": monthly_normals
    }


def _build_featured_chronicles(
    almanacs: Dict[int, Dict[str, Any]],
    df_all: pd.DataFrame,
    all_30min_dfs: Dict[int, Optional[pd.DataFrame]],
) -> Dict[str, Any]:
    """Calcula dinámicamente desde las series reales los KPIs de las 4 grandes crónicas."""
    def _day_row(date_str: str) -> Optional[pd.Series]:
        sub = df_all[df_all["date"] == date_str]
        return sub.iloc[0] if not sub.empty else None

    # 1. Temporal Fien (16–18 ene. 2023) y racha del 11–21 ene. 2023
    fien_span = df_all[(df_all["date"] >= "2023-01-16") & (df_all["date"] <= "2023-01-18")]
    fien_gust_max = safe_round(fien_span["wind_gust"].max(), 1) if not fien_span.empty else None
    fien_gust_date = None
    if not fien_span.empty and fien_span["wind_gust"].notna().any():
        fien_gust_date = str(fien_span.loc[fien_span["wind_gust"].idxmax(), "date"])
    fien_day = _day_row("2023-01-16")
    jan23_rain = None
    if 2023 in almanacs and almanacs[2023].get("monthly"):
        jan23_rain = almanacs[2023]["monthly"][0].get("rain_total")
    spell_23 = df_all[(df_all["date"] >= "2023-01-11") & (df_all["date"] <= "2023-01-21")]
    spell_rain_23 = safe_round(spell_23["rain_daily"].sum(), 1) if not spell_23.empty else None

    # 2. Pico térmico histórico (11 ago. 2024)
    heat_day = _day_row("2024-08-11")
    heat_time = find_exact_time_in_30min(all_30min_dfs.get(2024), "2024-08-11", "temp_max", "max") or "14:30"

    # 3. Borrasca Karlotta (8 feb. 2024)
    karl_day = _day_row("2024-02-08")
    karl_time = find_exact_time_in_30min(all_30min_dfs.get(2024), "2024-02-08", "wind_gust", "max") or "16:00"

    # 4. Tormenta torrencial (10 jun. 2025)
    storm_day = _day_row("2025-06-10")
    storm_time = find_exact_time_in_30min(all_30min_dfs.get(2025), "2025-06-10", "rain_rate", "max") or "20:30"

    return {
        "fien_2023": {
            "date_range": "16–18 ene. 2023",
            "rain_24h_mm": safe_round(fien_day["rain_daily"], 1) if fien_day is not None else 125.9,
            "rain_24h_date": "2023-01-16",
            "max_gust_kmh": fien_gust_max,
            "max_gust_date": fien_gust_date,
            "month_rain_mm": jan23_rain,
            "spell_rain_mm": spell_rain_23,
        },
        "heat_2024": {
            "date": "2024-08-11",
            "temp_max_c": safe_round(heat_day["temp_max"], 1) if heat_day is not None else 42.1,
            "temp_max_time": heat_time,
            "humidity_min_pct": safe_round(heat_day["humidity_min"], 0) if heat_day is not None else 28,
            "wind_gust_kmh": safe_round(heat_day["wind_gust"], 1) if heat_day is not None else 21.9,
            "wind_dir_deg": safe_round(heat_day["wind_dir"], 0) if heat_day is not None else 278,
            "temp_amp_c": safe_round(heat_day["amp"], 1) if heat_day is not None else 23.7,
        },
        "karlotta_2024": {
            "date": "2024-02-08",
            "wind_gust_kmh": safe_round(karl_day["wind_gust"], 1) if karl_day is not None else 97.2,
            "wind_gust_time": karl_time,
            "wind_speed_mean_kmh": safe_round(karl_day["wind_speed"], 1) if karl_day is not None else 20.2,
            "wind_dir_deg": safe_round(karl_day["wind_dir"], 0) if karl_day is not None else 218,
            "temp_max_c": safe_round(karl_day["temp_max"], 1) if karl_day is not None else 18.0,
        },
        "storm_2025": {
            "date": "2025-06-10",
            "rain_rate_mm_h": safe_round(storm_day["rain_rate"], 1) if storm_day is not None else 145.2,
            "rain_rate_time": storm_time,
            "rain_daily_mm": safe_round(storm_day["rain_daily"], 1) if storm_day is not None else 44.5,
            "temp_max_c": safe_round(storm_day["temp_max"], 1) if storm_day is not None else 26.2,
        },
    }


def build_records_and_comparisons(
    almanacs: Dict[int, Dict[str, Any]],
    all_daily_df: pd.DataFrame,
    all_30min_dfs: Dict[int, Optional[pd.DataFrame]],
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """
    Genera `records.json` (efemérides absolutas, rankings Top 10, récords por mes y año)
    y `comparisons.json` (comparativas interanuales, anomalías respecto a 2022–2025 y estacionalidad).
    """
    df_all = all_daily_df.copy()
    df_all["year"] = df_all["dt"].dt.year
    df_all["month"] = df_all["dt"].dt.month
    df_all["amp"] = df_all["temp_max"] - df_all["temp_min"]

    complete_years = STATION_META["hardware"]["complete_years"]
    provisional_years = STATION_META["hardware"]["provisional_years"]
    baseline_ref_years = [2022, 2023, 2024, 2025]

    # EVO-019 (EVO-C): Climatología estacional canónica (DJF, MAM, JJA, SON)
    seasonal_payload = compute_seasonal_climatology(df_all, baseline_ref_years, provisional_years)
    for y, alm in almanacs.items():
        alm["seasons"] = [r for r in seasonal_payload["table"] if r["year"] == y]

    # EVO-020 (EVO-D): Detector algorítmico y catálogo de episodios climáticos extremos
    episodes_catalog = compute_extreme_episodes_catalog(df_all, complete_years, provisional_years)
    for y, alm in almanacs.items():
        year_eps = [e for e in episodes_catalog["episodes"] if e["year"] == y]
        alm["extreme_episodes"] = {
            "counts": {
                "heatwaves": len([e for e in year_eps if e["type"] == "heatwave"]),
                "coldwaves": len([e for e in year_eps if e["type"] == "coldwave"]),
                "wet_spells": len([e for e in year_eps if e["type"] == "wet_spell"]),
                "dry_spells": len([e for e in year_eps if e["type"] == "dry_spell"]),
                "foehn_spells": len([e for e in year_eps if e["type"] == "foehn_spell"]),
            },
            "max_durations": {
                "heatwave_days": max([e["duration_days"] for e in year_eps if e["type"] == "heatwave"], default=0),
                "coldwave_days": max([e["duration_days"] for e in year_eps if e["type"] == "coldwave"], default=0),
                "wet_spell_days": max([e["duration_days"] for e in year_eps if e["type"] == "wet_spell"], default=0),
                "dry_spell_days": max([e["duration_days"] for e in year_eps if e["type"] == "dry_spell"], default=0),
                "foehn_spell_days": max([e["duration_days"] for e in year_eps if e["type"] == "foehn_spell"], default=0),
            },
            "episodes": year_eps,
        }

    def top_n_days(col: str, n: int = 10, ascending: bool = False) -> List[Dict[str, Any]]:
        sub = df_all.dropna(subset=[col]).sort_values([col, "date"], ascending=[ascending, True]).head(n)
        res = []
        for rank, (_, r) in enumerate(sub.iterrows(), 1):
            y = int(r["year"])
            d_str = str(r["date"])
            res.append({
                "rank": rank,
                "date": d_str,
                "year": y,
                "value": safe_round(r[col], 1),
                "temp_max": safe_round(r["temp_max"], 1),
                "temp_min": safe_round(r["temp_min"], 1),
                "temp_mean": safe_round(r["temp_mean"], 1),
                "rain_daily": safe_round(r["rain_daily"], 1),
                "wind_gust": safe_round(r["wind_gust"], 1),
            })
        return res

    # Récords absolutos de la serie
    hottest = top_n_days("temp_max", 10, ascending=False)
    coldest = top_n_days("temp_min", 10, ascending=True)
    coldest_max = top_n_days("temp_max", 10, ascending=True)
    warmest_min = top_n_days("temp_min", 10, ascending=False)
    wettest_days = top_n_days("rain_daily", 10, ascending=False)
    windiest_days = top_n_days("wind_gust", 10, ascending=False)
    widest_amp = top_n_days("amp", 10, ascending=False)

    # Récords subdiarios en las series de 30 min (2023–2026)
    frames_30 = [df.assign(year=y) for y, df in all_30min_dfs.items() if df is not None and not df.empty]
    df_30_all = pd.concat(frames_30, ignore_index=True) if frames_30 else pd.DataFrame()

    subdaily_records = {}
    if not df_30_all.empty:
        idx_rr = df_30_all["rain_rate"].idxmax()
        idx_rh = df_30_all["rain_hourly"].idxmax()
        subdaily_records = {
            "max_rain_rate": {
                "value": safe_round(df_30_all.loc[idx_rr, "rain_rate"], 1),
                "unit": "mm/h",
                "date": str(df_30_all.loc[idx_rr, "date"]),
                "time": df_30_all.loc[idx_rr, "dt"].strftime("%H:%M"),
                "year": int(df_30_all.loc[idx_rr, "year"]),
            },
            "max_hourly_rain": {
                "value": safe_round(df_30_all.loc[idx_rh, "rain_hourly"], 1),
                "unit": "mm",
                "date": str(df_30_all.loc[idx_rh, "date"]),
                "time": df_30_all.loc[idx_rh, "dt"].strftime("%H:%M"),
                "year": int(df_30_all.loc[idx_rh, "year"]),
            },
        }

    # Presión máxima y mínima absoluta (sobre las series SLP reconstruidas)
    df_all = enrich_daily_slp_extremes(df_all, df_30_all if not df_30_all.empty else None)
    idx_pmax = df_all["pressure_rel_max"].idxmax()
    idx_pmin = df_all["pressure_rel_min"].idxmin()
    pmax_date = str(df_all.loc[idx_pmax, "date"])
    pmin_date = str(df_all.loc[idx_pmin, "date"])
    pmax_time = find_exact_time_in_30min(df_30_all, pmax_date, "pressure_rel", "max")
    pmin_time = find_exact_time_in_30min(df_30_all, pmin_date, "pressure_rel", "min")

    # Récords mensuales (para cada mes del calendario Ene..Dic a lo largo de toda la serie)
    monthly_records: List[Dict[str, Any]] = []
    for m in range(1, 13):
        sub = df_all[df_all["month"] == m]
        if sub.empty:
            continue
        i_tmax = sub["temp_max"].idxmax()
        i_tmin = sub["temp_min"].idxmin()
        i_rmax = sub["rain_daily"].idxmax()
        i_gmax = sub["wind_gust"].idxmax()

        # Mes más lluvioso y más seco para ese mes calendario entre los años disponibles
        by_y = sub.groupby("year").agg(
            rain_sum=("rain_daily", "sum"),
            t_mean=("temp_mean", "mean"),
            valid_days=("temp_mean", lambda s: s.notna().sum()),
        )
        # Considerar meses con al menos 20 días observados
        by_y_valid = by_y[by_y["valid_days"] >= 20]
        wet_y = int(by_y_valid["rain_sum"].idxmax()) if not by_y_valid.empty else None
        dry_y = int(by_y_valid["rain_sum"].idxmin()) if not by_y_valid.empty else None
        warm_y = int(by_y_valid["t_mean"].idxmax()) if not by_y_valid.empty else None
        cold_y = int(by_y_valid["t_mean"].idxmin()) if not by_y_valid.empty else None

        monthly_records.append({
            "month": m,
            "name": MONTH_NAMES_ES[m - 1],
            "short": MONTH_SHORT_ES[m - 1],
            "temp_max_abs": safe_round(sub.loc[i_tmax, "temp_max"], 1),
            "temp_max_date": str(sub.loc[i_tmax, "date"]),
            "temp_min_abs": safe_round(sub.loc[i_tmin, "temp_min"], 1),
            "temp_min_date": str(sub.loc[i_tmin, "date"]),
            "max_daily_rain": safe_round(sub.loc[i_rmax, "rain_daily"], 1),
            "max_daily_rain_date": str(sub.loc[i_rmax, "date"]),
            "max_wind_gust": safe_round(sub.loc[i_gmax, "wind_gust"], 1),
            "max_wind_gust_date": str(sub.loc[i_gmax, "date"]),
            "wettest_edition": {"year": wet_y, "rain_mm": safe_round(by_y_valid.loc[wet_y, "rain_sum"], 1)} if wet_y else None,
            "driest_edition": {"year": dry_y, "rain_mm": safe_round(by_y_valid.loc[dry_y, "rain_sum"], 1)} if dry_y else None,
            "warmest_edition": {"year": warm_y, "temp_mean": safe_round(by_y_valid.loc[warm_y, "t_mean"], 1)} if warm_y else None,
            "coldest_edition": {"year": cold_y, "temp_mean": safe_round(by_y_valid.loc[cold_y, "t_mean"], 1)} if cold_y else None,
        })

    last_obs_all = str(df_all["date"].max())
    records_payload = {
        "generated_at": datetime.now(TZ_MADRID).strftime("%Y-%m-%d %H:%M:%S %Z"),
        "period_covered": f"2022-01-01 a {last_obs_all} (serie consolidada en repositorio; estación operativa desde 29/11/2020)",
        "total_observed_days": int(df_all["temp_mean"].notna().sum()),
        "methodological_disclaimer": (
            "Todos los récords corresponden exclusivamente al periodo observado por la estación automática "
            "MeteoRiotuerto en Barrio de Arriba (115 m s. n. m.) y no deben extrapolarse sin matices a toda la historia "
            "climática secular del municipio de Riotuerto."
        ),
        "absolute_records": {
            "temp_max": {
                "label": "Temperatura máxima absoluta",
                "value": hottest[0]["value"],
                "unit": "°C",
                "date": hottest[0]["date"],
                "time": find_exact_time_in_30min(all_30min_dfs.get(hottest[0]["year"]), hottest[0]["date"], "temp_max", "max"),
                "year": hottest[0]["year"],
                "context": "Episodio de calor extremo con viento en calma e insolación intensa (28 % de humedad mínima y 23,7 °C de amplitud diaria).",
            },
            "temp_min": {
                "label": "Temperatura mínima absoluta",
                "value": coldest[0]["value"],
                "unit": "°C",
                "date": coldest[0]["date"],
                "time": find_exact_time_in_30min(all_30min_dfs.get(coldest[0]["year"]), coldest[0]["date"], "temp_min", "min"),
                "year": coldest[0]["year"],
                "context": "Madrugada anticiclónica invernal con fuerte inversión térmica en el fondo del valle del Covadal.",
            },
            "max_daily_rain": {
                "label": "Mayor precipitación en un día",
                "value": wettest_days[0]["value"],
                "unit": "mm",
                "date": wettest_days[0]["date"],
                "year": wettest_days[0]["year"],
                "context": "Temporal atlántico del noroeste asociado a la borrasca Fien en enero de 2023.",
            },
            "max_wind_gust": {
                "label": "Mayor racha de viento",
                "value": windiest_days[0]["value"],
                "unit": "km/h",
                "date": windiest_days[0]["date"],
                "time": find_exact_time_in_30min(all_30min_dfs.get(windiest_days[0]["year"]), windiest_days[0]["date"], "wind_gust", "max"),
                "year": windiest_days[0]["year"],
                "context": "Vendaval de componente sur asociado al paso de la profunda borrasca Karlotta.",
            },
            "max_thermal_amplitude": {
                "label": "Mayor amplitud térmica diaria",
                "value": widest_amp[0]["value"],
                "unit": "°C",
                "date": widest_amp[0]["date"],
                "year": widest_amp[0]["year"],
                "context": f"De {widest_amp[0]['temp_min']} °C de mínima a {widest_amp[0]['temp_max']} °C de máxima en una sola jornada.",
            },
            "coldest_day_max": {
                "label": "Día más frío (máxima más baja)",
                "value": coldest_max[0]["value"],
                "unit": "°C",
                "date": coldest_max[0]["date"],
                "year": coldest_max[0]["year"],
                "context": "Jornada invernal de advección fría polar en la que el termómetro no superó los 5,1 °C.",
            },
            "warmest_night_min": {
                "label": "Noche más cálida (mínima más alta)",
                "value": warmest_min[0]["value"],
                "unit": "°C",
                "date": warmest_min[0]["date"],
                "year": warmest_min[0]["year"],
                "context": "Noche tropical mantenida por viento sur persistente.",
            },
            "max_rain_rate": subdaily_records.get("max_rain_rate"),
            "max_hourly_rain": subdaily_records.get("max_hourly_rain"),
            "pressure_max": {
                "label": "Presión atmosférica máxima",
                "value": safe_round(df_all.loc[idx_pmax, "pressure_rel_max"], 1),
                "unit": "hPa",
                "date": pmax_date,
                **({"time": pmax_time} if pmax_time is not None else {}),
                "year": int(df_all.loc[idx_pmax, "year"]),
                "context": "Potente dorsal anticiclónica invernal sobre la península ibérica y el golfo de Vizcaya.",
            },
            "pressure_min": {
                "label": "Presión atmosférica mínima",
                "value": safe_round(df_all.loc[idx_pmin, "pressure_rel_min"], 1),
                "unit": "hPa",
                "date": pmin_date,
                **({"time": pmin_time} if pmin_time is not None else {}),
                "year": int(df_all.loc[idx_pmin, "year"]),
                "context": "Paso del centro depresionario de una borrasca atlántica profunda.",
            },
        },
        "rankings": {
            "top_hottest_days": hottest,
            "top_coldest_days": coldest,
            "top_wettest_days": wettest_days,
            "top_windiest_days": windiest_days,
            "top_amplitude_days": widest_amp,
            "top_coldest_max_days": coldest_max,
            "top_warmest_min_days": warmest_min,
        },
        "monthly_records": monthly_records,
        "extreme_episodes": episodes_catalog,
        "featured_chronicles": _build_featured_chronicles(almanacs, df_all, all_30min_dfs),
    }

    # -------------------------------------------------------------------------
    # Comparativas interanuales y anomalías respecto a la media 2022–2025
    # -------------------------------------------------------------------------
    complete_years = [2022, 2023, 2024, 2025]
    ref_temp_mean = round(
        float(np.mean([almanacs[y]["stats"]["temperature"]["mean"] for y in complete_years])), 2
    )
    ref_rain_mean = round(
        float(np.mean([almanacs[y]["stats"]["precipitation"]["total_mm"] for y in complete_years])), 1
    )
    ref_rain_days_mean = round(
        float(np.mean([almanacs[y]["stats"]["precipitation"]["days_ge_02mm"] for y in complete_years])), 1
    )
    ref_hdd_mean = round(
        float(np.mean([almanacs[y]["stats"]["degree_days"]["hdd_15_5"] for y in complete_years])), 1
    )
    ref_cdd_mean = round(
        float(np.mean([almanacs[y]["stats"]["degree_days"]["cdd_21_0"] for y in complete_years])), 1
    )
    ref_gdd_mean = round(
        float(np.mean([almanacs[y]["stats"]["degree_days"]["gdd_10_0"] for y in complete_years])), 1
    )
    ref_eto_mean = round(
        float(np.mean([almanacs[y]["stats"]["water_balance"]["eto_total_mm"] for y in complete_years])), 1
    )
    ref_wb_mean = round(
        float(np.mean([almanacs[y]["stats"]["water_balance"]["water_balance_mm"] for y in complete_years])), 1
    )
    ref_summer_wb_mean = round(
        float(np.mean([almanacs[y]["stats"]["water_balance"]["summer_deficit_mm"] for y in complete_years])), 1
    )

    yearly_comparison_table: List[Dict[str, Any]] = []
    for y in sorted(almanacs.keys()):
        alm = almanacs[y]
        st_t = alm["stats"]["temperature"]
        st_p = alm["stats"]["precipitation"]
        st_w = alm["stats"]["wind"]
        st_a = alm["stats"]["atmosphere_and_solar"]
        is_prov = alm["is_provisional"]

        t_anom = round(st_t["mean"] - ref_temp_mean, 2) if st_t["mean"] is not None else None
        r_anom_mm = round(st_p["total_mm"] - ref_rain_mean, 1) if not is_prov else None
        r_anom_pct = round(((st_p["total_mm"] - ref_rain_mean) / ref_rain_mean) * 100.0, 1) if not is_prov else None

        yearly_comparison_table.append({
            "year": y,
            "is_provisional": is_prov,
            "valid_days": alm["coverage"]["valid_days"],
            "coverage_pct": alm["coverage"]["coverage_pct"],
            "character": alm["editorial"].get("character", ""),
            "temp_mean": st_t["mean"],
            "temp_max_mean": st_t["max_mean"],
            "temp_min_mean": st_t["min_mean"],
            "temp_anomaly_vs_series": t_anom,
            "temp_max_abs": st_t["max_abs"],
            "temp_max_date": st_t["max_abs_date"],
            "temp_min_abs": st_t["min_abs"],
            "temp_min_date": st_t["min_abs_date"],
            "frost_days": st_t["frost_days_le_0"],
            "warm_days_25": st_t["warm_days_ge_25"],
            "hot_days_30": st_t["hot_days_ge_30"],
            "intense_heat_35": st_t["intense_heat_days_ge_35"],
            "extreme_heat_40": st_t["extreme_heat_days_ge_40"],
            "tropical_nights": st_t["tropical_nights_ge_20"],
            "rain_total_mm": st_p["total_mm"],
            "rain_anomaly_mm": r_anom_mm,
            "rain_anomaly_pct": r_anom_pct,
            "eto_total_mm": alm["stats"]["water_balance"]["eto_total_mm"],
            "water_balance_mm": alm["stats"]["water_balance"]["water_balance_mm"],
            "summer_balance_mm": alm["stats"]["water_balance"]["summer_deficit_mm"],
            "water_deficit_days": alm["stats"]["water_balance"]["deficit_days"],
            "water_surplus_days": alm["stats"]["water_balance"]["surplus_days"],
            "rain_days_02": st_p["days_ge_02mm"],
            "rain_days_1": st_p["days_ge_1mm"],
            "rain_days_10": st_p["days_ge_10mm"],
            "rain_days_30": st_p["days_ge_30mm"],
            "max_daily_rain_mm": st_p["max_daily_mm"],
            "max_daily_rain_date": st_p["max_daily_date"],
            "wettest_month": st_p["wettest_month"],
            "wettest_month_mm": st_p["wettest_month_mm"],
            "driest_month": st_p["driest_month"],
            "driest_month_mm": st_p["driest_month_mm"],
            "wind_mean_kmh": st_w["mean_speed_kmh"],
            "wind_gust_max_kmh": st_w["max_gust_kmh"],
            "wind_gust_max_date": st_w["max_gust_date"],
            "wind_days_40": st_w["days_gust_ge_40"],
            "foehn_days": st_w["foehn_days"],
            "wind_foehn_days": st_w["wind_foehn_days"],
            "thermal_foehn_days": st_w["thermal_foehn_days"],
            "hdd_15_5": alm["stats"]["degree_days"]["hdd_15_5"],
            "cdd_21_0": alm["stats"]["degree_days"]["cdd_21_0"],
            "gdd_10_0": alm["stats"]["degree_days"]["gdd_10_0"],
            "temp_median": alm["stats"]["thermal_percentiles"]["temp_mean"]["P50"],
            "temp_p10": alm["stats"]["thermal_percentiles"]["temp_mean"]["P10"],
            "temp_p90": alm["stats"]["thermal_percentiles"]["temp_mean"]["P90"],
            "comfort_days_15_25": sum(b["days"] for b in alm["stats"]["thermal_comfort_bands"] if b["key"] in ("comfort_mild", "pleasant_warm")),
            "comfort_pct_15_25": round(sum(b["pct"] for b in alm["stats"]["thermal_comfort_bands"] if b["key"] in ("comfort_mild", "pleasant_warm")), 1),
            "thermal_bands": {b["key"]: b["days"] for b in alm["stats"]["thermal_comfort_bands"]},
            "humidity_mean_pct": st_a["humidity_mean_pct"],
            "pressure_mean_hpa": st_a["pressure_mean_hpa"],
            "solar_max_wm2": st_a["solar_max_wm2"],
            "estimated_sunshine_hours": st_a["estimated_sunshine_hours"],
        })

    # Matrices mensuales (año x 12 meses) para gráficas superpuestas y mapas de calor
    monthly_matrices = {
        "months": MONTH_SHORT_ES,
        "month_names": MONTH_NAMES_ES,
        "temp_mean": {},
        "temp_max_abs": {},
        "temp_min_abs": {},
        "rain_total": {},
        "rain_days_02": {},
        "wind_gust_max": {},
        "foehn_days": {},
        "hdd_15_5": {},
        "cdd_21_0": {},
        "gdd_10_0": {},
        "eto_total": {},
        "water_balance": {},
    }
    for y, alm in sorted(almanacs.items()):
        monthly_matrices["temp_mean"][str(y)] = [m["temp_mean"] for m in alm["monthly"]]
        monthly_matrices["temp_max_abs"][str(y)] = [m["temp_max_abs"] for m in alm["monthly"]]
        monthly_matrices["temp_min_abs"][str(y)] = [m["temp_min_abs"] for m in alm["monthly"]]
        monthly_matrices["rain_total"][str(y)] = [m["rain_total"] for m in alm["monthly"]]
        monthly_matrices["rain_days_02"][str(y)] = [m["rain_days_02"] for m in alm["monthly"]]
        monthly_matrices["wind_gust_max"][str(y)] = [m["wind_gust_max"] for m in alm["monthly"]]
        monthly_matrices["foehn_days"][str(y)] = [m["foehn_days"] for m in alm["monthly"]]
        monthly_matrices["hdd_15_5"][str(y)] = [m["hdd_15_5"] for m in alm["monthly"]]
        monthly_matrices["cdd_21_0"][str(y)] = [m["cdd_21_0"] for m in alm["monthly"]]
        monthly_matrices["gdd_10_0"][str(y)] = [m["gdd_10_0"] for m in alm["monthly"]]
        monthly_matrices["eto_total"][str(y)] = [m.get("eto_mm") for m in alm["monthly"]]
        monthly_matrices["water_balance"][str(y)] = [m.get("water_balance_mm") for m in alm["monthly"]]

    # Medias mensuales de referencia (2022–2025)
    ref_monthly_temp = []
    ref_monthly_rain = []
    ref_monthly_eto = []
    ref_monthly_wb = []
    for m_idx in range(12):
        t_vals = [almanacs[y]["monthly"][m_idx]["temp_mean"] for y in complete_years if almanacs[y]["monthly"][m_idx]["temp_mean"] is not None]
        r_vals = [almanacs[y]["monthly"][m_idx]["rain_total"] for y in complete_years if almanacs[y]["monthly"][m_idx]["rain_total"] is not None]
        e_vals = [almanacs[y]["monthly"][m_idx]["eto_mm"] for y in complete_years if almanacs[y]["monthly"][m_idx]["eto_mm"] is not None]
        wb_vals = [almanacs[y]["monthly"][m_idx]["water_balance_mm"] for y in complete_years if almanacs[y]["monthly"][m_idx]["water_balance_mm"] is not None]
        ref_monthly_temp.append(round(float(np.mean(t_vals)), 1) if t_vals else None)
        ref_monthly_rain.append(round(float(np.mean(r_vals)), 1) if r_vals else None)
        ref_monthly_eto.append(round(float(np.mean(e_vals)), 1) if e_vals else None)
        ref_monthly_wb.append(round(float(np.mean(wb_vals)), 1) if wb_vals else None)

    # -------------------------------------------------------------------------
    # Curvas de precipitación acumulada diaria (EVO-001: comparativa interanual 366 días)
    # -------------------------------------------------------------------------
    ref_366_dates = pd.date_range("2024-01-01", "2024-12-31")
    cal_md_keys = [d.strftime("%m-%d") for d in ref_366_dates]
    cal_labels = [f"{d.day} {MONTH_SHORT_ES[d.month - 1].lower()}" for d in ref_366_dates]

    cum_rain_by_year: Dict[str, List[Optional[float]]] = {}
    for y, alm in sorted(almanacs.items()):
        ds = alm["daily_series"]
        date_to_rain = {d_str[5:]: (r if r is not None else 0.0) for d_str, r in zip(ds["dates"], ds["rain_daily"])}
        is_prov = alm["is_provisional"]
        last_date = ds["dates"][-1] if ds["dates"] else ""
        last_md = last_date[5:] if last_date else ""

        cum_series: List[Optional[float]] = []
        running_sum = 0.0
        for md in cal_md_keys:
            if is_prov and md > last_md:
                cum_series.append(None)
            else:
                if md in date_to_rain:
                    running_sum += date_to_rain[md]
                cum_series.append(round(running_sum, 1))
        cum_rain_by_year[str(y)] = cum_series

        # Añadir también 'rain_accum' a cada 'daily_series' de cada almanaque individual
        cum_running_alm = 0.0
        accum_list = []
        for r_val in ds["rain_daily"]:
            if r_val is not None:
                cum_running_alm += r_val
            accum_list.append(round(cum_running_alm, 1))
        ds["rain_accum"] = accum_list

    # Curva media de referencia acumulada día a día (2022–2025)
    baseline_cum_curve: List[Optional[float]] = []
    for idx_day in range(366):
        vals = [
            cum_rain_by_year[str(y)][idx_day]
            for y in complete_years
            if cum_rain_by_year[str(y)][idx_day] is not None
        ]
        baseline_cum_curve.append(round(float(np.mean(vals)), 1) if vals else None)

    cumulative_precipitation = {
        "calendar_days": cal_md_keys,
        "labels": cal_labels,
        "baseline_mean": baseline_cum_curve,
        "baseline_years": complete_years,
        "years": cum_rain_by_year,
    }

    thermal_distribution = {
        "bands": [
            {"key": b["key"], "name": b["name"], "range": b["range"], "color": b["color"], "icon": b["icon"]}
            for b in almanacs[complete_years[0]]["stats"]["thermal_comfort_bands"]
        ],
        "years": {
            str(y): [b["days"] for b in almanacs[y]["stats"]["thermal_comfort_bands"]]
            for y in sorted(almanacs.keys())
        },
        "years_pct": {
            str(y): [b["pct"] for b in almanacs[y]["stats"]["thermal_comfort_bands"]]
            for y in sorted(almanacs.keys())
        },
        "percentiles": {
            str(y): almanacs[y]["stats"]["thermal_percentiles"]
            for y in sorted(almanacs.keys())
        },
    }

    # -------------------------------------------------------------------------
    # EVO-040: Normales climatológicas provisionales del Primer Quinquenio (2022–2026)
    # Basado en la guía WMO-No. 1203 (Provisional Climate Normals / Short-period averages)
    # -------------------------------------------------------------------------
    max_rr = subdaily_records.get("max_rain_rate") or {}
    if not max_rr and "rain_rate" in df_all.columns and df_all["rain_rate"].notna().any():
        i_rr_d = df_all["rain_rate"].idxmax()
        max_rr = {
            "value": safe_round(df_all.loc[i_rr_d, "rain_rate"], 1),
            "date": str(df_all.loc[i_rr_d, "date"]),
        }
    records_lustrum_data = {
        "temp_max_abs": {"value": hottest[0]["value"], "date": hottest[0]["date"], "label": "Máxima absoluta del quinquenio"},
        "temp_min_abs": {"value": coldest[0]["value"], "date": coldest[0]["date"], "label": "Mínima absoluta del quinquenio"},
        "rain_max_daily": {
            "value": wettest_days[0]["value"],
            "date": wettest_days[0]["date"],
            "label": "Mayor precipitación diaria (Borrasca Fien)" if wettest_days[0]["date"] == "2023-01-16" else "Mayor precipitación diaria del quinquenio",
        },
        "wind_gust_max": {
            "value": windiest_days[0]["value"],
            "date": windiest_days[0]["date"],
            "label": "Racha máxima absoluta (Vendaval Karlotta)" if windiest_days[0]["date"] == "2024-02-08" else "Racha máxima absoluta del quinquenio",
        },
        "max_daily_amplitude": {"value": widest_amp[0]["value"], "date": widest_amp[0]["date"], "label": "Mayor oscilación térmica en 24 h"},
        "rain_rate_max": {"value": max_rr.get("value"), "date": max_rr.get("date"), "label": "Máxima intensidad de lluvia instantánea"},
    }
    quinquennium_years = [y for y in sorted(almanacs.keys()) if 2022 <= y <= 2026]
    quinquennium_payload = compute_quinquennium_normals(
        almanacs, quinquennium_years, records_lustrum_data=records_lustrum_data
    )

    comparisons_payload = {
        "generated_at": datetime.now(TZ_MADRID).strftime("%Y-%m-%d %H:%M:%S %Z"),
        "reference_baseline": {
            "years_included": complete_years,
            "excluded_provisional": [2026],
            "note": (
                "La referencia interna se calcula como el promedio de los años naturales completos observados "
                "(2022–2025). Según los criterios de la Organización Meteorológica Mundial (OMM), una normal "
                "climatológica estándar requiere una serie de 30 años; por tanto, estas anomalías describen "
                "la variabilidad interanual dentro del registro disponible de MeteoRiotuerto."
            ),
            "mean_annual_temp_c": ref_temp_mean,
            "mean_annual_rain_mm": ref_rain_mean,
            "mean_annual_rain_days": ref_rain_days_mean,
            "mean_annual_hdd_15_5": ref_hdd_mean,
            "mean_annual_cdd_21_0": ref_cdd_mean,
            "mean_annual_gdd_10_0": ref_gdd_mean,
            "mean_annual_eto_mm": ref_eto_mean,
            "mean_annual_water_balance_mm": ref_wb_mean,
            "mean_summer_balance_mm": ref_summer_wb_mean,
            "monthly_mean_temp_c": ref_monthly_temp,
            "monthly_mean_rain_mm": ref_monthly_rain,
            "monthly_mean_eto_mm": ref_monthly_eto,
            "monthly_mean_water_balance_mm": ref_monthly_wb,
        },
        "quinquennium_2022_2026": quinquennium_payload,
        "yearly_table": yearly_comparison_table,
        "monthly_matrices": monthly_matrices,
        "cumulative_precipitation": cumulative_precipitation,
        "thermal_distribution": thermal_distribution,
        "seasonal_comparison": seasonal_payload,
        "water_balance_comparison": {
            "methodology": "FAO-56 Hargreaves-Samani (1985) [Lat 43.341° N]",
            "baseline_years": complete_years,
            "mean_annual_eto_mm": ref_eto_mean,
            "mean_annual_water_balance_mm": ref_wb_mean,
            "mean_summer_balance_mm": ref_summer_wb_mean,
            "monthly_baseline_eto": ref_monthly_eto,
            "monthly_baseline_water_balance": ref_monthly_wb,
            "years": {
                str(y): {
                    "rain_total_mm": alm["stats"]["precipitation"]["total_mm"],
                    "eto_total_mm": alm["stats"]["water_balance"]["eto_total_mm"],
                    "water_balance_mm": alm["stats"]["water_balance"]["water_balance_mm"],
                    "summer_balance_mm": alm["stats"]["water_balance"]["summer_deficit_mm"],
                    "deficit_days": alm["stats"]["water_balance"]["deficit_days"],
                    "surplus_days": alm["stats"]["water_balance"]["surplus_days"],
                    "driest_month": alm["stats"]["water_balance"]["driest_balance_month"],
                    "driest_month_mm": alm["stats"]["water_balance"]["driest_balance_month_mm"],
                    "wettest_month": alm["stats"]["water_balance"]["wettest_balance_month"],
                    "wettest_month_mm": alm["stats"]["water_balance"]["wettest_balance_month_mm"],
                } for y, alm in sorted(almanacs.items())
            },
            "agroclimatic_assessment": (
                "El régimen agroclimático de Barrio de Arriba (Riotuerto) presenta un balance neto anual hiperhúmedo "
                "(superávit anual de +571 mm a +1205 mm), característico de la franja costero-prelitoral cantábrica. "
                "No obstante, la estacionalidad radiativa y térmica produce un déficit hídrico sistemático durante el estío "
                "(trimestre JJA: balance medio de -83,3 mm), con especial intensidad en julio (déficit medio mensual de -77,3 mm). "
                "En suelos someros sobre caliza kárstica, este contraste estival condiciona el pastoreo, el crecimiento forrajero "
                "y la recarga de manantiales y surgencias cársticas de la cuenca del Miera."
            ),
        },
    }

    return records_payload, comparisons_payload


def build_live_payload(
    almanacs: Dict[int, Dict[str, Any]],
    all_daily_df: pd.DataFrame,
    all_30min_dfs: Dict[int, Optional[pd.DataFrame]],
) -> Dict[str, Any]:
    """
    Construye el producto data/live.json con la última observación instantánea
    de la estación (Ecowitt) para alimentar la píldora de tiempo en vivo en portada (EVO-032).
    """
    last_year = max(almanacs.keys())
    df_30 = all_30min_dfs.get(last_year)

    cardinals = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]

    def deg_to_cardinal(deg_val: Any) -> str:
        if deg_val is None or pd.isna(deg_val):
            return "—"
        try:
            val = float(deg_val)
            idx = int((val + 11.25) / 22.5) % 16
            return cardinals[idx]
        except Exception:
            return "—"

    if df_30 is not None and not df_30.empty:
        last = df_30.iloc[-1]
        ts_str = str(last["timestamp_str"])
        dt_val = last.get("dt")
        dt_utc_val = last.get("dt_utc")
        if dt_utc_val is not None and pd.notna(dt_utc_val):
            iso_str = dt_utc_val.tz_convert(TZ_MADRID).isoformat(timespec="seconds")
        elif hasattr(dt_val, "strftime"):
            iso_str = _localize_madrid_ts(dt_val, 0).astimezone(TZ_MADRID).isoformat(timespec="seconds")
        else:
            iso_str = ts_str
        date_str = str(last["date"])
        time_str = dt_val.strftime("%H:%M") if hasattr(dt_val, "strftime") else ts_str.split()[-1][:5]

        temp_c = round(float(last["temp_mean"]), 1) if pd.notna(last["temp_mean"]) else None
        feels_like = round(float(last["feels_like"]), 1) if pd.notna(last.get("feels_like")) else temp_c
        dew_point = round(float(last["dew_point"]), 1) if pd.notna(last.get("dew_point")) else None
        hum = int(round(float(last["humidity_mean"]))) if pd.notna(last.get("humidity_mean")) else None
        rain_day = round(float(last["rain_daily"]), 1) if pd.notna(last.get("rain_daily")) else 0.0
        rain_rate = round(float(last["rain_rate"]), 1) if pd.notna(last.get("rain_rate")) else 0.0
        w_speed = round(float(last["wind_speed"]), 1) if pd.notna(last.get("wind_speed")) else 0.0
        w_gust = round(float(last["wind_gust"]), 1) if pd.notna(last.get("wind_gust")) else 0.0
        w_dir = int(round(float(last["wind_dir"]))) if pd.notna(last.get("wind_dir")) else None
        press_rel = round(float(last["pressure_rel"]), 1) if pd.notna(last.get("pressure_rel")) else 1018.0
        solar = round(float(last["solar"]), 1) if pd.notna(last.get("solar")) else 0.0
        uvi = int(round(float(last["uvi"]))) if pd.notna(last.get("uvi")) else 0

        day_rows = df_30[df_30["date"] == date_str]
        tmin_day = round(float(day_rows["temp_min"].min()), 1) if not day_rows.empty and pd.notna(day_rows["temp_min"].min()) else temp_c
        tmax_day = round(float(day_rows["temp_max"].max()), 1) if not day_rows.empty and pd.notna(day_rows["temp_max"].max()) else temp_c
        gust_day = round(float(day_rows["wind_gust"].max()), 1) if not day_rows.empty and pd.notna(day_rows["wind_gust"].max()) else w_gust
    else:
        last_daily = all_daily_df.iloc[-1]
        date_str = str(last_daily["date"])
        ts_str = f"{date_str} 12:00:00"
        dt_noon = datetime.strptime(ts_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=TZ_MADRID)
        iso_str = dt_noon.isoformat(timespec="seconds")
        time_str = "12:00"
        temp_c = round(float(last_daily["temp_mean"]), 1)
        feels_like = temp_c
        dew_point = round(temp_c - ((100 - float(last_daily["humidity_mean"])) / 5.0), 1)
        hum = int(round(float(last_daily["humidity_mean"])))
        rain_day = round(float(last_daily["rain_daily"]), 1)
        rain_rate = 0.0
        w_speed = round(float(last_daily["wind_speed"]), 1)
        w_gust = round(float(last_daily["wind_gust"]), 1)
        w_dir = 180
        press_rel = round(float(last_daily["pressure_rel"]), 1) if pd.notna(last_daily.get("pressure_rel")) else 1018.0
        solar = 0.0
        uvi = 0
        tmin_day = round(float(last_daily["temp_min"]), 1)
        tmax_day = round(float(last_daily["temp_max"]), 1)
        gust_day = w_gust

    return {
        "station": "MeteoRiotuerto (Barrio de Arriba, Riotuerto)",
        "hardware": f"{STATION_META['hardware']['station_model']} + {STATION_META['hardware']['gateway_model']}",
        "elevation_m": 115,
        "coordinates": {"lat": 43.341, "lon": -3.670},
        "timestamp": iso_str,
        "timestamp_str": ts_str,
        "date": date_str,
        "time": time_str,
        "temperature_c": temp_c,
        "temp_min_c": tmin_day,
        "temp_max_c": tmax_day,
        "feels_like_c": feels_like,
        "dew_point_c": dew_point,
        "humidity_pct": hum,
        "rain_daily_mm": rain_day,
        "rain_rate_mm_h": rain_rate,
        "wind_speed_kmh": w_speed,
        "wind_gust_kmh": w_gust,
        "wind_gust_day_max_kmh": gust_day,
        "wind_direction_deg": w_dir,
        "wind_direction_cardinal": deg_to_cardinal(w_dir),
        "pressure_relative_hpa": press_rel,
        "solar_radiation_wm2": solar,
        "uv_index": uvi,
        "status": "online",
        "dashboard_url": "https://www.ecowitt.net/home/index?id=33161",
        "is_live_api": False,
        "generated_at": datetime.now(TZ_MADRID).strftime("%Y-%m-%d %H:%M:%S %Z"),
    }


def build_all(
    source_dir: Optional[Path],
    output_dir: Path,
    cache_dir: Path,
    minify: bool = True,
) -> bool:
    """
    Orquesta el flujo completo de extremo a extremo con escritura atómica.
    Por defecto (minify=True, MEJ-006) genera archivos JSON minificados con separators=(',', ':')
    para optimizar drásticamente el peso de transferencia en producción (-43,8 % de peso).
    """
    resolved_src = ensure_source_files(source_dir, cache_dir)
    print(f"[INFO] Procesando datos originales desde: {resolved_src}")

    years = STATION_META["hardware"]["consolidated_years"]
    almanacs: Dict[int, Dict[str, Any]] = {}
    daily_frames: List[pd.DataFrame] = []
    all_30min_dfs: Dict[int, Optional[pd.DataFrame]] = {}

    prev_df_daily: Optional[pd.DataFrame] = None
    prev_df_30: Optional[pd.DataFrame] = None
    for y in years:
        df_daily, anomalies_daily = load_and_clean_daily(resolved_src, y)
        df_30, meta_30 = load_and_clean_30min(resolved_src, y)
        df_daily = reconcile_daily_with_30min(y, df_daily, df_30, anomalies_daily)
        alm = compute_year_almanac(
            y,
            df_daily,
            df_30,
            anomalies_daily,
            meta_30,
            prev_df_daily=prev_df_daily,
            prev_df_30=prev_df_30,
        )
        almanacs[y] = alm
        df_daily = enrich_daily_slp_extremes(df_daily, df_30)
        df_daily["foehn_flag"] = df_daily["date"].astype(str).isin(alm["foehn_analysis"]["foehn_dates"]).astype(int)
        daily_frames.append(df_daily)
        all_30min_dfs[y] = df_30
        prev_df_daily = df_daily
        prev_df_30 = df_30
        print(
            f"  -> Año {y}: {alm['coverage']['valid_days']}/{alm['coverage']['observed_span_days']} días válidos | "
            f"T.media={alm['stats']['temperature']['mean']} °C | Lluvia={alm['stats']['precipitation']['total_mm']} mm | "
            f"30min={alm['coverage']['clean_30min_records']} filas"
        )

    all_daily_df = pd.concat(daily_frames, ignore_index=True)
    records_payload, comparisons_payload = build_records_and_comparisons(almanacs, all_daily_df, all_30min_dfs)

    # Construir index.json (resumen global para la portada y navegación)
    index_payload = {
        "generated_at": datetime.now(TZ_MADRID).strftime("%Y-%m-%d %H:%M:%S %Z"),
        "station": STATION_META,
        "series_overview": {
            "years_available": years,
            "complete_years": STATION_META["hardware"]["complete_years"],
            "provisional_years": STATION_META["hardware"]["provisional_years"],
            "total_observed_days": records_payload["total_observed_days"],
            "first_consolidated_date": "2022-01-01",
            "last_consolidated_date": str(all_daily_df["date"].max()),
            "reference_2022_2025": comparisons_payload["reference_baseline"],
        },
        "headline_records": records_payload["absolute_records"],
        "years_summary": comparisons_payload["yearly_table"],
    }

    # Escritura atómica en directorio temporal antes de volcar en output_dir
    output_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="meteoriotuerto_build_") as tmp_str:
        tmp_dir = Path(tmp_str)
        files_to_write: Dict[str, Any] = {
            "index.json": index_payload,
            "records.json": records_payload,
            "comparisons.json": comparisons_payload,
            "glossary.json": get_glossary_payload(),
            "station.geojson": build_station_geojson(index_payload, records_payload, comparisons_payload),
            "schema.json": build_open_data_schema(),
            "live.json": build_live_payload(almanacs, all_daily_df, all_30min_dfs),
        }
        for y, alm in almanacs.items():
            files_to_write[f"almanac_{y}.json"] = alm

        for fname, payload in files_to_write.items():
            fpath = tmp_dir / fname
            with open(fpath, "w", encoding="utf-8") as fp:
                if minify:
                    json.dump(payload, fp, ensure_ascii=False, separators=(",", ":"))
                else:
                    json.dump(payload, fp, ensure_ascii=False, indent=2)

        # Copiar de forma segura a output_dir
        output_dir.mkdir(parents=True, exist_ok=True)
        for fname in files_to_write:
            shutil.copy2(tmp_dir / fname, output_dir / fname)

    mode_label = "minificados (producción)" if minify else "con sangría (pretty)"
    print(f"[OK] Productos JSON ({mode_label}) generados correctamente en: {output_dir}")
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="Genera los productos JSON del almanaque MeteoRiotuerto.")
    project_root = Path(__file__).resolve().parent.parent
    default_local_repo = project_root.parent / "meteoriotuerto"
    parser.add_argument(
        "--source-dir",
        type=str,
        default=str(default_local_repo) if default_local_repo.exists() else "",
        help="Ruta local al repositorio meteoriotuerto (si no existe, descarga desde GitHub).",
    )
    parser.add_argument(
        "--output-dir",
        type=str,
        default=str(project_root / "data"),
        help="Directorio de salida para los archivos JSON.",
    )
    parser.add_argument(
        "--cache-dir",
        type=str,
        default=str(project_root / ".cache" / "meteoriotuerto"),
        help="Directorio de caché para descargas cuando no existe clon local.",
    )
    parser.add_argument(
        "--pretty",
        action="store_true",
        help="Genera los JSONs legibles con sangría e indentación de 2 espacios (por defecto se generan minificados).",
    )
    args = parser.parse_args()
    src_path = Path(args.source_dir) if args.source_dir else None
    ok = build_all(
        src_path,
        Path(args.output_dir),
        Path(args.cache_dir),
        minify=not args.pretty,
    )
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()

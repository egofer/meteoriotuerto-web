#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
===============================================================================
validate_data.py — Validación de integridad y coherencia de los JSONs generados
===============================================================================
Verifica que todos los archivos JSON en `data/` existan, sean sintácticamente
válidos, respeten los invariantes físicos y meteorológicos y coincidan con los
valores de referencia comprobados de la estación MeteoRiotuerto.
===============================================================================
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List


REQUIRED_FILES = [
    "index.json",
    "records.json",
    "comparisons.json",
    "glossary.json",
    "station.geojson",
    "schema.json",
    "live.json",
    "almanac_2022.json",
    "almanac_2023.json",
    "almanac_2024.json",
    "almanac_2025.json",
    "almanac_2026.json",
    "almanac_2027.json",
]

# Valores de referencia verificados empíricamente sobre los CSVs oficiales
REFERENCE_CHECKS = {
    2022: {"temp_mean": 14.7, "temp_max_abs": 39.4, "temp_min_abs": -2.1, "rain_total": 1604.8, "gust_max": 73.4},
    2023: {"temp_mean": 14.4, "temp_max_abs": 40.4, "temp_min_abs": -1.7, "rain_total": 2140.4, "gust_max": 73.4},
    2024: {"temp_mean": 14.3, "temp_max_abs": 42.1, "temp_min_abs": -3.1, "rain_total": 2047.9, "gust_max": 97.2},
    2025: {"temp_mean": 14.7, "temp_max_abs": 40.2, "temp_min_abs": -2.2, "rain_total": 1706.9, "gust_max": 86.4},
    2026: {"temp_mean": 15.0, "temp_max_abs": 41.3, "temp_min_abs": -1.4, "rain_total": 1937.4, "gust_max": 73.4},
    2027: {"temp_mean": 11.7, "temp_max_abs": 15.2, "temp_min_abs": 9.3, "rain_total": 0.0, "gust_max": 20.0},
}


def validate_directory(data_dir: Path) -> List[str]:
    errors: List[str] = []

    if not data_dir.exists():
        return [f"El directorio de datos no existe: {data_dir}"]

    loaded: Dict[str, Any] = {}
    for fname in REQUIRED_FILES:
        fpath = data_dir / fname
        if not fpath.exists():
            errors.append(f"Falta el archivo obligatorio: {fname}")
            continue
        if fpath.stat().st_size < 100:
            errors.append(f"El archivo {fname} está vacío o truncado ({fpath.stat().st_size} bytes)")
            continue
        try:
            with open(fpath, encoding="utf-8") as fp:
                loaded[fname] = json.load(fp)
        except Exception as exc:
            errors.append(f"Error de sintaxis JSON en {fname}: {exc}")

    if errors:
        return errors

    # 1. Validar index.json y records.json
    idx = loaded["index.json"]
    rec = loaded["records.json"]
    abs_rec = rec.get("absolute_records", {})
    if abs_rec.get("temp_max", {}).get("value") != 42.1:
        errors.append(f"Récord de temperatura máxima inesperado: {abs_rec.get('temp_max')}")
    if abs_rec.get("temp_min", {}).get("value") != -3.1:
        errors.append(f"Récord de temperatura mínima inesperado (¿contaminación por pico espurio?): {abs_rec.get('temp_min')}")
    if abs_rec.get("max_daily_rain", {}).get("value") != 125.9:
        errors.append(f"Récord de precipitación diaria inesperado: {abs_rec.get('max_daily_rain')}")
    if abs_rec.get("max_wind_gust", {}).get("value") != 97.2:
        errors.append(f"Récord de racha máxima inesperado: {abs_rec.get('max_wind_gust')}")

    # 2. Validar cada almanaque anual
    for year, expected in REFERENCE_CHECKS.items():
        alm = loaded[f"almanac_{year}.json"]
        st_t = alm["stats"]["temperature"]
        st_p = alm["stats"]["precipitation"]
        st_w = alm["stats"]["wind"]

        # Para años cerrados verificar coincidencia exacta; para año provisional en curso admitir evolución estacional coherente
        if year != 2027:
            if st_t["mean"] != expected["temp_mean"]:
                errors.append(f"[{year}] T. media {st_t['mean']} != {expected['temp_mean']}")
            if st_t["max_abs"] != expected["temp_max_abs"]:
                errors.append(f"[{year}] T. máx abs {st_t['max_abs']} != {expected['temp_max_abs']}")
            if st_t["min_abs"] != expected["temp_min_abs"]:
                errors.append(f"[{year}] T. mín abs {st_t['min_abs']} != {expected['temp_min_abs']}")
            if st_p["total_mm"] != expected["rain_total"]:
                errors.append(f"[{year}] Lluvia total {st_p['total_mm']} != {expected['rain_total']}")
            if st_w["max_gust_kmh"] != expected["gust_max"]:
                errors.append(f"[{year}] Racha máx {st_w['max_gust_kmh']} != {expected['gust_max']}")
        else:
            if not (-5.0 <= st_t["mean"] <= 25.0):
                errors.append(f"[{year}] T. media provisional fuera de rango físico [-5.0, 25.0]: {st_t['mean']}")
            if st_t["max_abs"] < st_t["min_abs"]:
                errors.append(f"[{year}] T. máx abs provisional {st_t['max_abs']} < T. mín abs {st_t['min_abs']}")
            if st_p["total_mm"] < 0.0:
                errors.append(f"[{year}] Lluvia total provisional negativa: {st_p['total_mm']}")
            if st_w["max_gust_kmh"] < 0.0:
                errors.append(f"[{year}] Racha máx provisional negativa: {st_w['max_gust_kmh']}")

        # Invariantes físicos en la serie diaria
        ds = alm["daily_series"]
        n_dates = len(ds["dates"])
        for key, arr in ds.items():
            if len(arr) != n_dates:
                errors.append(f"[{year}] Longitud desigual en serie diaria '{key}': {len(arr)} vs {n_dates}")

        for i, d_str in enumerate(ds["dates"]):
            tmin = ds["temp_min"][i]
            tmean = ds["temp_mean"][i]
            tmax = ds["temp_max"][i]
            if tmin is not None and tmax is not None and tmin > tmax:
                errors.append(f"[{year} {d_str}] Invariante térmico violado: Tmin ({tmin}) > Tmax ({tmax})")
            if tmean is not None and tmin is not None and tmax is not None:
                if not (tmin - 0.5 <= tmean <= tmax + 0.5):
                    errors.append(f"[{year} {d_str}] Tmean ({tmean}) fuera de rango [{tmin}, {tmax}]")
            rain = ds["rain_daily"][i]
            if rain is not None and rain < 0:
                errors.append(f"[{year} {d_str}] Lluvia negativa: {rain}")

            hmin = ds["humidity_min"][i]
            hmean = ds["humidity_mean"][i]
            hmax = ds["humidity_max"][i]
            for h_lbl, h_val in [("humidity_min", hmin), ("humidity_mean", hmean), ("humidity_max", hmax)]:
                if h_val is not None and not (-0.5 <= h_val <= 100.5):
                    errors.append(f"[{year} {d_str}] Humedad {h_lbl} fuera de rango [0, 100]: {h_val}")
            if hmin is not None and hmean is not None and hmin - 0.5 > hmean:
                errors.append(f"[{year} {d_str}] Invariante higrométrico violado: Hmin ({hmin}) > Hmean ({hmean})")
            if hmean is not None and hmax is not None and hmean > hmax + 0.5:
                errors.append(f"[{year} {d_str}] Invariante higrométrico violado: Hmean ({hmean}) > Hmax ({hmax})")
            if hmin is not None and hmax is not None and hmin - 0.5 > hmax:
                errors.append(f"[{year} {d_str}] Invariante higrométrico violado: Hmin ({hmin}) > Hmax ({hmax})")

            pmin = ds["pressure_rel_min"][i]
            pmean = ds["pressure_rel"][i]
            pmax = ds["pressure_rel_max"][i]
            if pmin is not None and not (950.0 <= pmin - 0.2):
                errors.append(f"[{year} {d_str}] Presión mínima fuera de rango físico (>=950 hPa): {pmin}")
            if pmax is not None and pmax > 1050.0:
                errors.append(f"[{year} {d_str}] Presión máxima fuera de rango físico (<=1050 hPa): {pmax}")
            if pmin is not None and pmean is not None and pmin - 0.2 > pmean:
                errors.append(f"[{year} {d_str}] Invariante barométrico violado: Pmin ({pmin}) > Pmean ({pmean})")
            if pmean is not None and pmax is not None and pmean > pmax + 0.2:
                errors.append(f"[{year} {d_str}] Invariante barométrico violado: Pmean ({pmean}) > Pmax ({pmax})")
            if pmin is not None and pmax is not None and pmin - 0.2 > pmax:
                errors.append(f"[{year} {d_str}] Invariante barométrico violado: Pmin ({pmin}) > Pmax ({pmax})")

        # Validar climatología estacional OMM (EVO-019 / EVO-C)
        seasons = alm.get("seasons", [])
        if len(seasons) != 4:
            errors.append(f"[{year}] almanac_{year}.json debe tener 4 estaciones canónicas, encontradas: {len(seasons)}")
        else:
            s_ids = [s.get("season_id") for s in seasons]
            if s_ids != ["winter", "spring", "summer", "autumn"]:
                errors.append(f"[{year}] Estaciones inesperadas en almanac_{year}.json: {s_ids}")

        # Validar episodios extremos (EVO-020 / EVO-D)
        alm_ee = alm.get("extreme_episodes")
        if not alm_ee or "counts" not in alm_ee or "episodes" not in alm_ee:
            errors.append(f"[{year}] almanac_{year}.json carece del objeto 'extreme_episodes' (EVO-D)")

        # Validar balance hídrico y evapotranspiración FAO-56 (EVO-022 / EVO-A)
        wb = alm.get("stats", {}).get("water_balance")
        if not wb:
            errors.append(f"[{year}] almanac_{year}.json carece de 'stats.water_balance' (EVO-A)")
        else:
            eto_tot = wb.get("eto_total_mm")
            wb_net = wb.get("water_balance_mm")
            if not alm.get("is_provisional"):
                if eto_tot is None or not (600.0 <= eto_tot <= 1400.0):
                    errors.append(f"[{year}] ET0 total fuera de rango físico razonable (600–1400 mm): {eto_tot}")
                if wb_net is None or wb_net < 300.0:
                    errors.append(f"[{year}] Balance hídrico neto anual inesperado en clima hiperhúmedo (<300 mm): {wb_net}")
            else:
                if eto_tot is None or not (0.0 <= eto_tot <= 1400.0):
                    errors.append(f"[{year}] ET0 total provisional fuera de rango físico (0–1400 mm): {eto_tot}")
                if wb_net is None:
                    errors.append(f"[{year}] Balance hídrico neto provisional ausente.")
            if "deficit_days" not in wb or "surplus_days" not in wb:
                errors.append(f"[{year}] Faltan deficit_days o surplus_days en water_balance")

        # Verificar presencia de series agroclimáticas en daily_series
        for req_ds_key in ["eto", "water_balance", "eto_accum", "water_balance_accum"]:
            if req_ds_key not in ds:
                errors.append(f"[{year}] Falta '{req_ds_key}' en daily_series (EVO-A)")

        wb_acc_vals = [v for v in ds.get("water_balance_accum", []) if v is not None]
        if not wb_acc_vals:
            errors.append(f"[{year}] 'daily_series.water_balance_accum' no contiene valores no nulos.")
        elif wb and wb.get("water_balance_mm") is not None and abs(wb_acc_vals[-1] - wb["water_balance_mm"]) > 0.5:
            errors.append(
                f"[{year}] Balance hídrico acumulado final ({wb_acc_vals[-1]}) difiere de "
                f"stats.water_balance.water_balance_mm ({wb['water_balance_mm']}) en > 0.5 mm"
            )

    comp = loaded.get("comparisons.json", {})
    sc = comp.get("seasonal_comparison", {})
    if not sc:
        errors.append("comparisons.json carece del objeto 'seasonal_comparison' (EVO-C).")
    else:
        if len(sc.get("table", [])) < 20:
            errors.append(f"Tabla estacional incompleta en comparisons.json: {len(sc.get('table', []))} < 20 filas.")
        if len(sc.get("baseline_reference_2022_2025", {})) != 4:
            errors.append("Referencia climática estacional incompleta en comparisons.json.")

    # Validar balance hídrico multianual en comparisons.json (EVO-022 / EVO-A)
    wbc = comp.get("water_balance_comparison", {})
    if not wbc:
        errors.append("comparisons.json carece del objeto 'water_balance_comparison' (EVO-A).")
    else:
        if "mean_annual_eto_mm" not in wbc or "mean_annual_water_balance_mm" not in wbc:
            errors.append("Faltan medias de balance hídrico en comparisons.json.")
        if len(wbc.get("years", {})) < 5:
            errors.append(f"Años insuficientes en water_balance_comparison: {len(wbc.get('years', {}))} < 5.")

    # Validar normales del primer quinquenio 2022–2026 (EVO-040)
    q5 = comp.get("quinquennium_2022_2026", {})
    if not q5:
        errors.append("comparisons.json carece del objeto 'quinquennium_2022_2026' (EVO-040).")
    else:
        m_normals = q5.get("monthly_normals", [])
        if len(m_normals) != 12:
            errors.append(f"Faltan meses en quinquennium_2022_2026: {len(m_normals)} != 12.")
        else:
            if [m.get("month") for m in m_normals] != list(range(1, 13)):
                errors.append("Los meses de quinquennium_2022_2026.monthly_normals no cubren 1..12 en orden.")
            for m_norm in m_normals:
                m_num = m_norm.get("month")
                for vy in m_norm.get("valid_years", []):
                    vy_alm = loaded.get(f"almanac_{vy}.json")
                    if not vy_alm:
                        errors.append(f"quinquennium_2022_2026 mes {m_num} referencia año inexistente: {vy}")
                        continue
                    m_matches = [m_obj for m_obj in vy_alm.get("monthly", []) if m_obj.get("month") == m_num]
                    if not m_matches:
                        errors.append(f"quinquennium_2022_2026 mes {m_num} ausente en almanac_{vy}.json")
                        continue
                    cal_d = m_matches[0].get("calendar_days", 0)
                    val_d = m_matches[0].get("valid_days", 0)
                    if cal_d <= 0 or (val_d / cal_d) < 0.80:
                        errors.append(
                            f"quinquennium_2022_2026 mes {m_num}: año {vy} incluido en valid_years "
                            f"con cobertura {val_d}/{cal_d} (< 80 %)"
                        )
        ann = q5.get("annual_summary", {})
        if "temp_mean" not in ann or "rain_total_mm" not in ann or "records_lustrum" not in ann:
            errors.append("annual_summary incompleto en quinquennium_2022_2026.")

    # Validar catálogo de episodios extremos en records.json (EVO-020 / EVO-D)
    rec = loaded.get("records.json", {})
    rec_ee = rec.get("extreme_episodes", {})
    if not rec_ee or "summary_kpis" not in rec_ee or "episodes" not in rec_ee:
        errors.append("records.json carece del catálogo 'extreme_episodes' (EVO-D).")
    else:
        if len(rec_ee.get("episodes", [])) < 80:
            errors.append(f"Catálogo de episodios extremos incompleto: {len(rec_ee.get('episodes', []))} < 80.")
        if len(rec_ee.get("counts_by_type", {})) != 5:
            errors.append("Faltan categorías en counts_by_type de extreme_episodes.")

    # 3. Validar glosario meteorológico y divulgativo (glossary.json)
    glo = loaded.get("glossary.json", {})
    categories = glo.get("categories", [])
    terms = glo.get("terms", [])
    if len(categories) < 6:
        errors.append(f"Número insuficiente de categorías en glosario: {len(categories)} < 6")
    if len(terms) < 30:
        errors.append(f"Número insuficiente de términos en glosario: {len(terms)} < 30")

    cat_ids = {c.get("id") for c in categories if isinstance(c, dict)}
    term_ids = set()
    for t in terms:
        t_id = t.get("id")
        if not t_id:
            errors.append(f"Término en glosario sin identificador: {t}")
            continue
        if t_id in term_ids:
            errors.append(f"Identificador de término duplicado en glosario: {t_id}")
        term_ids.add(t_id)

        c_id = t.get("category_id")
        if c_id not in cat_ids:
            errors.append(f"Categoría desconocida '{c_id}' en término '{t_id}'")

        for req_field in ["term", "short_definition", "full_definition", "riotuerto_context"]:
            if not t.get(req_field):
                errors.append(f"Campo obligatorio '{req_field}' vacío o ausente en término '{t_id}'")

    # Verificar que las referencias cruzadas see_also apunten a términos existentes
    for t in terms:
        for sa in t.get("see_also", []):
            if sa not in term_ids:
                errors.append(f"Término '{t.get('id')}' referencia a término inexistente en see_also: '{sa}'")

    # 4. Validar ficha GeoJSON (station.geojson) y esquema JSON Schema (schema.json) — EVO-010
    geojson = loaded.get("station.geojson", {})
    if geojson.get("type") != "FeatureCollection":
        errors.append(f"station.geojson debe ser FeatureCollection, encontrado: {geojson.get('type')}")
    g_features = geojson.get("features", [])
    if len(g_features) < 3:
        errors.append(f"station.geojson debe incluir al menos 3 entidades (estación + hitos), encontradas: {len(g_features)}")
    else:
        main_feat = g_features[0]
        coords = main_feat.get("geometry", {}).get("coordinates", [])
        if coords != [-3.67, 43.341, 115]:
            errors.append(f"Coordenadas GeoJSON inesperadas en estación principal: {coords}")
        props = main_feat.get("properties", {})
        if props.get("record_temp_max_c") != 42.1 or props.get("record_temp_min_c") != -3.1:
            errors.append("Atributos de récords en station.geojson no coinciden con los valores verificados.")

    schema_doc = loaded.get("schema.json", {})
    if "2020-12/schema" not in str(schema_doc.get("$schema", "")):
        errors.append("schema.json no declara JSON Schema Draft 2020-12.")
    if len(schema_doc.get("variables_dictionary", {})) < 15:
        errors.append("schema.json tiene un diccionario de variables incompleto.")
    if "$defs" not in schema_doc:
        errors.append("schema.json carece del bloque $defs de definiciones formales.")

    # 5. Validar producto de tiempo en vivo (live.json para EVO-032)
    if "live.json" in loaded:
        live = loaded["live.json"]
        for req_field in ["station", "timestamp", "temperature_c", "humidity_pct", "rain_daily_mm", "wind_speed_kmh", "status"]:
            if req_field not in live:
                errors.append(f"live.json carece del campo obligatorio: {req_field}")
        if live.get("status") != "online":
            errors.append(f"live.json status inesperado: {live.get('status')}")

    # 5. Salvaguarda de seguridad, privacidad doméstica e identificadores físicos en los JSONs
    forbidden_json_patterns = [
        ("Credencial o token expuesto", re.compile(r"(?:ghp_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|APPLICATION_KEY|API_KEY|PASSKEY)")),
        ("Dirección MAC de hardware expuesta", re.compile(r"\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b")),
        ("Dirección IP privada local expuesta", re.compile(r"\b(?:192\.168\.|10\.\d+\.|172\.(?:1[6-9]|2\d|3[01])\.)\d+\.\d+\b")),
        ("Ruta absoluta de usuario local expuesta", re.compile(r"/home/(?!index\b)[a-zA-Z0-9_-]+")),
        ("Coordenada doméstica de alta precisión (>3 decimales) expuesta", re.compile(r"43[.,]3409\d*|3[.,]6698\d*")),
        ("Variable de sensor interior doméstico expuesta", re.compile(r'"(?:interior|indoor|tempin|humidityin|dewpointin|feelslikein)"', re.IGNORECASE)),
    ]
    for fname in REQUIRED_FILES:
        raw_text = (data_dir / fname).read_text(encoding="utf-8")
        for label, pat in forbidden_json_patterns:
            if pat.search(raw_text):
                errors.append(f"[SEGURIDAD/PRIVACIDAD en {fname}] {label}")

    return errors


def main() -> None:
    parser = argparse.ArgumentParser(description="Valida la integridad de los productos JSON de MeteoRiotuerto.")
    parser.add_argument(
        "--data-dir",
        type=str,
        default=str(Path(__file__).resolve().parent.parent / "data"),
        help="Ruta al directorio data/.",
    )
    args = parser.parse_args()
    errs = validate_directory(Path(args.data_dir))
    if errs:
        print("[ERROR] Se detectaron fallos de validación en los datos:")
        for e in errs:
            print(f"  - {e}")
        sys.exit(1)
    print(f"[OK] Validación superada con éxito ({len(REQUIRED_FILES)} archivos JSON e invariantes verificados).")
    sys.exit(0)


if __name__ == "__main__":
    main()

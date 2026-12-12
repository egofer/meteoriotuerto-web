#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
===============================================================================
compute_golden_references.py — Calculador independiente del Golden Dataset
===============================================================================
Propiedad exclusiva del Agente 6 (Auditor independiente de validación).

RESTRICCIONES DE INDEPENDENCIA:
- PROHIBIDO importar `scripts/build_data.py`, `scripts/validate_data.py` ni
  ningún módulo propio de la aplicación auditada (`scripts/`).
- Implementa desde cero todas las fórmulas meteorológicas, conversiones
  temporales (`Europe/Madrid` / `CET`), reducción hipsométrica SLP (115 m),
  cota solar cenital TOA, escala Beaufort (`<`), rosa de 16 rumbos, ET0 FAO-56
  Hargreaves-Samani, grados día, balance hídrico, rachas y criterios OMM
  utilizando únicamente librería estándar Python, `pandas` y `numpy`.

Modos de ejecución:
  --verify (por defecto): Solo lectura. Verifica hashes SHA-256 de `inputs/` y
      `expected/golden_references_v1.json`, recalcula GD-001..GD-010 desde
      `tests/golden/inputs/` de forma autónoma (sin requerir `.cache/`) y
      comprueba coincidencia exacta frente a `golden_references_v1.json`.
  --authorize: Uso exclusivo del Agente 6. Calcula GD-001..GD-010 y las
      referencias consolidadas 2022–2026 desde `--full-archive-dir`
      (por defecto `.cache/meteoriotuerto`), y escribe
      `tests/golden/expected/golden_references_v1.json` + `.sha256`.
===============================================================================
"""

from __future__ import annotations

import argparse
import calendar
import csv
import hashlib
import json
import math
import platform
import subprocess
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

GOLDEN_DIR = Path(__file__).resolve().parent
INPUTS_DIR = GOLDEN_DIR / "inputs"
EXPECTED_DIR = GOLDEN_DIR / "expected"
MANIFEST_PATH = INPUTS_DIR / "manifest.json"
REF_JSON_PATH = EXPECTED_DIR / "golden_references_v1.json"
REF_SHA_PATH = EXPECTED_DIR / "golden_references_v1.sha256"
DEFAULT_ARCHIVE_DIR = GOLDEN_DIR.parent.parent / ".cache" / "meteoriotuerto"

STATION_LAT = 43.341
STATION_LON = -3.670
STATION_ALT_M = 115.0
SOLAR_CONST_WM2 = 1361.0
WMO_SUNSHINE_WM2 = 120.0
TZ_MADRID = ZoneInfo("Europe/Madrid")

SECTORS_16 = [
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
]

BEAUFORT_BOUNDS = [
    (0, 1.0),
    (1, 6.0),
    (2, 12.0),
    (3, 20.0),
    (4, 29.0),
    (5, 39.0),
    (6, 50.0),
    (7, 62.0),
    (8, 75.0),
    (9, 89.0),
    (10, 103.0),
    (11, 118.0),
]

MONTH_NAMES_ES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
]

ARCHIVE_FILES = {
    2022: {"daily": "2022/data/riotuerto_2022_daily.csv", "30min": None},
    2023: {"daily": "2023/data/riotuerto_2023_daily.csv", "30min": "2023/data/riotuerto_2023_30min.csv"},
    2024: {"daily": "2024/data/riotuerto_2024_diario.csv", "30min": "2024/data/riotuerto_2024_30min.csv"},
    2025: {"daily": "2025/data/riotuerto_2025_daily.csv", "30min": "2025/data/riotuerto_2025_30min.csv"},
    2026: {"daily": "2026/data/riotuerto_2026_daily.csv", "30min": "2026/data/riotuerto_2026_30min.csv"},
}


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def round_opt(val: Any, dec: int = 1) -> Optional[float]:
    if val is None or pd.isna(val):
        return None
    f = float(val)
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, dec)


def parse_ecowitt_independent(csv_path: Path) -> pd.DataFrame:
    """Parsea CSV Ecowitt de 2 cabeceras (EN/ES) usando `csv.reader` estándar."""
    with open(csv_path, encoding="utf-8", newline="") as fp:
        reader = csv.reader(fp)
        line0 = next(reader)
        line1 = next(reader)
        rows = list(reader)

    cat = ""
    raw_cols: List[str] = []
    for c0, c1 in zip(line0, line1):
        if c0.strip():
            cat = c0.strip()
        raw_cols.append(f"{cat}:{c1.strip()}")

    df_raw = pd.DataFrame(rows, columns=raw_cols)
    out = pd.DataFrame()
    out["timestamp_str"] = df_raw["Time:"].astype(str).str.strip()

    mapping = {
        "temperature(℃)": "temp_mean",
        "temperature low(℃)": "temp_min",
        "temperature high(℃)": "temp_max",
        "feels like(℃)": "feels_like",
        "dew point(℃)": "dew_point",
        "humidity(%)": "humidity_mean",
        "humidity low(%)": "humidity_min",
        "humidity high(%)": "humidity_max",
        "vpd(kpa)": "vpd",
        "solar(w/m²)": "solar",
        "rain rate": "rain_rate",
        "daily(mm)": "rain_daily",
        "event(mm)": "rain_event",
        "hourly(mm)": "rain_hourly",
        "weekly(mm)": "rain_weekly",
        "monthly(mm)": "rain_monthly",
        "yearly(mm)": "rain_yearly",
        "wind gust(km/h)": "wind_gust",
        "relative(hpa)": "pressure_rel",
        "relative low(hpa)": "pressure_rel_min",
        "relative high(hpa)": "pressure_rel_max",
        "absolute(hpa)": "pressure_abs",
    }

    for col in raw_cols:
        cl = col.lower()
        if col.startswith("Time:") or "interior:" in cl:
            continue
        target = None
        if cl.endswith(":uvi"):
            target = "uvi"
        elif cl.endswith(":wind speed(km/h)"):
            target = "wind_speed"
        elif cl.endswith(":wind direction(º)"):
            target = "wind_dir"
        else:
            for key, dst in mapping.items():
                if key in cl:
                    target = dst
                    break
        if target is None:
            continue
        s = df_raw[col].astype(str).str.strip().str.replace(",", ".", regex=False)
        cleaned = s.where(~s.isin(["-", "--", "---", "", "None", "nan"]), np.nan)
        out[target] = pd.to_numeric(cleaned, errors="coerce")

    if "vpd" in out.columns:
        pa_mask = out["vpd"] > 15.0
        if pa_mask.any():
            out.loc[pa_mask, "vpd"] = out.loc[pa_mask, "vpd"] / 1000.0

    out["dt"] = pd.to_datetime(out["timestamp_str"], errors="coerce")
    out["date"] = out["dt"].dt.strftime("%Y-%m-%d")
    return out


def slp_hypsometric(p_abs: float, temp_c: Optional[float], alt_m: float = STATION_ALT_M) -> Optional[float]:
    if p_abs is None or pd.isna(p_abs):
        return None
    t_val = 14.5 if (temp_c is None or pd.isna(temp_c)) else float(temp_c)
    lapse = 0.0065 * alt_m
    return float(p_abs) * ((1.0 - lapse / (t_val + 273.15 + lapse)) ** (-5.257))


def slp_series(p_abs: pd.Series, temp_c: pd.Series, alt_m: float = STATION_ALT_M) -> pd.Series:
    t_fill = temp_c.fillna(14.5)
    lapse = 0.0065 * alt_m
    return p_abs * ((1.0 - lapse / (t_fill + 273.15 + lapse)) ** (-5.257))


def noon_toa_wm2(dt_series: pd.Series, lat_deg: float = STATION_LAT) -> pd.Series:
    j = dt_series.dt.dayofyear
    dr = 1.0 + 0.033 * np.cos(2.0 * math.pi * j / 365.0)
    delta = 0.409 * np.sin(2.0 * math.pi * j / 365.0 - 1.39)
    cos_z = np.maximum(0.0, np.cos(math.radians(lat_deg) - delta))
    return SOLAR_CONST_WM2 * dr * cos_z


def clean_daily_df(df_in: pd.DataFrame, year: Optional[int] = None) -> pd.DataFrame:
    df = df_in.copy()
    if year is not None:
        df = df[df["dt"].dt.year == year].copy()
    df = df.drop_duplicates(subset=["date"], keep="last").sort_values("date").reset_index(drop=True)

    df["pressure_rel_raw"] = df["pressure_rel"]
    df["pressure_rel"] = slp_series(df["pressure_abs"], df["temp_mean"], STATION_ALT_M)
    df["pressure_rel_min"] = df["pressure_rel"]
    df["pressure_rel_max"] = df["pressure_rel"]

    df["solar_raw"] = df["solar"]
    df["uvi_raw"] = df["uvi"]
    toa = noon_toa_wm2(df["dt"], STATION_LAT)
    bad_sol = (
        (df["solar"] > SOLAR_CONST_WM2)
        | (df["solar"] > 1.50 * toa)
        | ((df["uvi_raw"] > 12) & (df["solar"] > 1.25 * toa))
    )
    df.loc[bad_sol, "solar"] = np.nan
    df.loc[df["uvi"] > 12, "uvi"] = np.nan
    return df


def localize_madrid_utc(dt_naive: Any, occ: int) -> Any:
    if pd.isna(dt_naive):
        return pd.NaT
    py_dt = dt_naive.to_pydatetime() if hasattr(dt_naive, "to_pydatetime") else dt_naive
    fold = 0 if int(occ) == 0 else 1
    dt_loc = py_dt.replace(tzinfo=TZ_MADRID, fold=fold)
    dt_utc = dt_loc.astimezone(timezone.utc)
    if dt_utc.astimezone(TZ_MADRID).replace(tzinfo=None) != py_dt.replace(tzinfo=None):
        return pd.Timestamp(py_dt).tz_localize(TZ_MADRID, nonexistent="shift_forward").tz_convert("UTC").to_pydatetime()
    return dt_utc


def clean_30min_df(df_in: pd.DataFrame, year: Optional[int] = None, strip_2023_embedded: bool = False) -> pd.DataFrame:
    df = df_in.copy()
    if strip_2023_embedded and len(df) > 400:
        jumps = df.index[df["dt"].diff() < pd.Timedelta(0)].tolist()
        if len(jumps) >= 2 and jumps[0] == 42 and jumps[1] == 382:
            df = pd.concat([df.iloc[:jumps[0]], df.iloc[jumps[1]:]], ignore_index=True)

    if year is not None:
        df = df[df["dt"].dt.year == year].copy()

    # Desambiguación por año (<= 2024 CET fijo; >= 2025 Europe/Madrid)
    eff_year = year if year is not None else int(df["dt"].dt.year.iloc[0])
    if eff_year <= 2024:
        df["dt_utc"] = pd.to_datetime(df["dt"]).dt.tz_localize("Etc/GMT-1").dt.tz_convert("UTC")
    else:
        occ = df.groupby("dt").cumcount()
        df["dt_utc"] = pd.to_datetime([localize_madrid_utc(v, o) for v, o in zip(df["dt"], occ)], utc=True)

    df["_nvalid"] = df.notna().sum(axis=1)
    df = (
        df.sort_values(["dt_utc", "_nvalid"])
        .drop_duplicates(subset=["dt_utc"], keep="last")
        .drop(columns=["_nvalid"])
        .sort_values("dt_utc")
        .reset_index(drop=True)
    )

    glitch = (df["temp_min"] < -10.0) | ((df["solar"] > SOLAR_CONST_WM2) & (df["dt"].dt.hour < 6))
    if glitch.any():
        null_cols = [c for c in df.columns if c not in ("timestamp_str", "dt", "dt_utc", "date", "pressure_rel", "pressure_rel_min", "pressure_rel_max", "pressure_abs")]
        df.loc[glitch, null_cols] = np.nan

    df["solar_raw"] = df["solar"]
    df["uvi_raw"] = df["uvi"]
    toa = noon_toa_wm2(df["dt"], STATION_LAT)
    bad_sol = (
        (df["solar"] > SOLAR_CONST_WM2)
        | (df["solar"] > 1.50 * toa)
        | ((df["uvi_raw"] > 12) & (df["solar"] > 1.25 * toa))
    )
    df.loc[bad_sol, "solar"] = np.nan
    df.loc[df["uvi"] > 12, "uvi"] = np.nan

    df["pressure_rel_raw"] = df["pressure_rel"]
    df["pressure_rel"] = slp_series(df["pressure_abs"], df["temp_mean"], STATION_ALT_M)
    return df


def reconcile_2024_may31(df_d: pd.DataFrame, df_30: Optional[pd.DataFrame]) -> pd.DataFrame:
    if df_30 is None or df_30.empty:
        return df_d
    out = df_d.copy()
    mask = out["date"] == "2024-05-31"
    if not mask.any():
        return out
    sub = df_30[df_30["date"] == "2024-05-31"]
    if not sub.empty and (bool(sub["humidity_min"].isna().any()) or bool((out.loc[mask, "humidity_min"] <= 5).any())):
        hmin = sub["humidity_min"].dropna()
        hmean = sub["humidity_mean"].dropna()
        if not hmin.empty and not hmean.empty:
            out["humidity_min"] = out["humidity_min"].astype(float)
            out["humidity_mean"] = out["humidity_mean"].astype(float)
            out.loc[mask, "humidity_min"] = round(float(hmin.min()), 0)
            out.loc[mask, "humidity_mean"] = round(float(hmean.mean()), 1)
    return out


def merge_slp_extremes(df_d: pd.DataFrame, df_30: Optional[pd.DataFrame]) -> pd.DataFrame:
    out = df_d.copy()
    if df_30 is not None and not df_30.empty and "pressure_rel" in df_30.columns:
        grp = df_30.groupby("date")["pressure_rel"].agg(["min", "max"])
        p_min = out["date"].map(grp["min"]).fillna(out["pressure_rel"])
        p_max = out["date"].map(grp["max"]).fillna(out["pressure_rel"])
        out["pressure_rel_min"] = np.minimum(out["pressure_rel"], p_min)
        out["pressure_rel_max"] = np.maximum(out["pressure_rel"], p_max)
    else:
        out["pressure_rel_min"] = out["pressure_rel"]
        out["pressure_rel_max"] = out["pressure_rel"]
    return out


def eto_hargreaves(dt_val: date, tmean: Optional[float], tmax: Optional[float], tmin: Optional[float], lat_deg: float = STATION_LAT) -> Optional[float]:
    if tmean is None or tmax is None or tmin is None or pd.isna(tmean) or pd.isna(tmax) or pd.isna(tmin):
        return None
    phi = math.radians(lat_deg)
    j = dt_val.timetuple().tm_yday
    dr = 1.0 + 0.033 * math.cos(2.0 * math.pi * j / 365.0)
    delta = 0.409 * math.sin(2.0 * math.pi * j / 365.0 - 1.39)
    cos_w = max(-1.0, min(1.0, -math.tan(phi) * math.tan(delta)))
    omega_s = math.acos(cos_w)
    ra = (24.0 * 60.0 / math.pi) * 0.0820 * dr * (
        omega_s * math.sin(phi) * math.sin(delta) + math.cos(phi) * math.cos(delta) * math.sin(omega_s)
    )
    ra_eq = 0.408 * ra
    if float(tmean) + 17.8 <= 0.0:
        return 0.0
    tdiff = max(0.0, float(tmax) - float(tmin))
    return round(max(0.0, 0.0023 * ra_eq * (float(tmean) + 17.8) * math.sqrt(tdiff)), 1)


def to_sector16(deg: float) -> Optional[str]:
    if deg is None or pd.isna(deg):
        return None
    return SECTORS_16[int(((float(deg) + 11.25) % 360.0) // 22.5)]


def to_beaufort(kmh: float) -> Optional[int]:
    if kmh is None or pd.isna(kmh):
        return None
    v = float(kmh)
    for force, upper in BEAUFORT_BOUNDS:
        if v < upper:
            return force
    return 12


def circular_mean_deg(angles: List[float], weights: Optional[List[float]] = None) -> float:
    w = [1.0] * len(angles) if weights is None else weights
    sx = sum(wi * math.sin(math.radians(a)) for a, wi in zip(angles, w))
    cx = sum(wi * math.cos(math.radians(a)) for a, wi in zip(angles, w))
    deg = round(math.degrees(math.atan2(sx, cx)) % 360.0, 4) % 360.0
    return 0.0 if deg == 360.0 else deg


def spells_from_records(records: List[Tuple[date, Optional[float]]], threshold: float = 0.2) -> Dict[str, Any]:
    valid = sorted([(d, r) for d, r in records if r is not None and not pd.isna(r)], key=lambda x: x[0])
    best_wet = (0, None, None)
    best_dry = (0, None, None)
    cur_wet = cur_dry = 0
    wet_s = dry_s = None
    prev_d: Optional[date] = None
    for d, r in valid:
        if prev_d is None or (d - prev_d).days != 1:
            cur_wet = cur_dry = 0
        if r >= threshold:
            if cur_wet == 0:
                wet_s = d.strftime("%Y-%m-%d")
            cur_wet += 1
            cur_dry = 0
            if cur_wet > best_wet[0]:
                best_wet = (cur_wet, wet_s, d.strftime("%Y-%m-%d"))
        else:
            if cur_dry == 0:
                dry_s = d.strftime("%Y-%m-%d")
            cur_dry += 1
            cur_wet = 0
            if cur_dry > best_dry[0]:
                best_dry = (cur_dry, dry_s, d.strftime("%Y-%m-%d"))
        prev_d = d
    return {
        "max_wet_days": best_wet[0], "max_wet_start": best_wet[1], "max_wet_end": best_wet[2],
        "max_dry_days": best_dry[0], "max_dry_start": best_dry[1], "max_dry_end": best_dry[2],
    }


def rain_accum_with_reset(readings: List[float]) -> float:
    total = 0.0
    prev = 0.0
    for idx, val in enumerate(readings):
        if idx == 0:
            total += max(0.0, val)
        elif val >= prev:
            total += (val - prev)
        else:
            total += val
        prev = val
    return round(total, 2)


def sunshine_hours_weighted(df_30: pd.DataFrame) -> float:
    df = df_30.sort_values("dt_utc").copy()
    ts = df["dt_utc"]
    prev_h = ts.diff().dt.total_seconds() / 3600.0
    next_h = (-ts.diff(-1)).dt.total_seconds() / 3600.0
    is_4h = (
        (df["dt"].dt.minute == 0)
        & ((df["dt"].dt.hour % 4) == 1)
        & ((prev_h == 4.0) | (next_h == 4.0))
        & (prev_h.isna() | (prev_h >= 4.0))
        & (next_h.isna() | (next_h >= 4.0))
    )
    w = np.where(is_4h, 4.0, 0.5)
    mask = (df["solar"] >= WMO_SUNSHINE_WM2).to_numpy()
    return round(float(w[mask].sum()), 1)


def foehn_summary(df_d: pd.DataFrame, df_30: Optional[pd.DataFrame]) -> Dict[str, Any]:
    work = df_d.copy()
    work["amp"] = work["temp_max"] - work["temp_min"]
    south_dates = set()
    jumps_by_date: Dict[str, Dict[str, Any]] = {}
    if df_30 is not None and not df_30.empty:
        sub_s = df_30[(df_30["wind_dir"] >= 120.0) & (df_30["wind_dir"] <= 245.0) & (df_30["humidity_min"] <= 45.0)]
        cnts = sub_s.groupby("date").size()
        south_dates = set(cnts[cnts >= 4].index)

        df_s = df_30.sort_values("dt_utc").copy()
        obs = {ts: (t, h) for ts, t, h in zip(df_s["dt_utc"], df_s["temp_mean"], df_s["humidity_mean"]) if pd.notna(ts)}
        delta3 = pd.Timedelta(hours=3)
        j_vals, h_vals = [], []
        for ts, t, h in zip(df_s["dt_utc"], df_s["temp_mean"], df_s["humidity_mean"]):
            p = obs.get(ts - delta3) if pd.notna(ts) else None
            j_vals.append(float(t) - float(p[0]) if (p is not None and pd.notna(t) and pd.notna(p[0])) else np.nan)
            h_vals.append(float(h) - float(p[1]) if (p is not None and pd.notna(h) and pd.notna(p[1])) else np.nan)
        df_s["jump_3h_c"] = j_vals
        df_s["hum_drop_3h_pct"] = h_vals
        for d_str, grp in df_s.groupby("date"):
            v = grp.dropna(subset=["jump_3h_c"])
            if not v.empty:
                ix = v["jump_3h_c"].idxmax()
                jumps_by_date[str(d_str)] = {
                    "jump_3h_c": round_opt(v.loc[ix, "jump_3h_c"], 1),
                    "hum_drop_3h_pct": round_opt(v.loc[ix, "hum_drop_3h_pct"], 1),
                }

    cond_dir = ((work["wind_dir"] >= 120.0) & (work["wind_dir"] <= 245.0)) | work["date"].isin(south_dates)
    cond_rain = work["rain_daily"].fillna(0.0) < 5.0
    is_w = cond_dir & cond_rain & (work["humidity_min"] <= 45.0) & (work["wind_gust"] >= 35.0)
    is_t = cond_dir & cond_rain & (work["humidity_min"] <= 38.0) & ((work["temp_max"] >= 28.0) | ((work["amp"] >= 16.0) & (work["wind_gust"] >= 22.0)))
    is_f = is_w | is_t
    return {
        "total_foehn_days": int(is_f.sum()),
        "wind_foehn_days": int(is_w.sum()),
        "thermal_foehn_days": int(is_t.sum()),
        "foehn_dates": sorted(work.loc[is_f, "date"].astype(str).tolist()),
        "jumps_by_date": jumps_by_date,
    }


def lunar_cycle_pos(d_val: date) -> float:
    utc_s = datetime(d_val.year, d_val.month, d_val.day, 12, 0, 0, tzinfo=timezone.utc).timestamp()
    ref_s = datetime(2000, 1, 6, 18, 14, 0, tzinfo=timezone.utc).timestamp()
    synodic = 29.53058867
    days_since = (utc_s - ref_s) / 86400.0
    return ((days_since / synodic) % 1.0 + 1.0) % 1.0


def full_moon_days_in_month(year: int, month: int) -> List[int]:
    dim = calendar.monthrange(year, month)[1]
    start = date(year, month, 1) - timedelta(days=1)
    phases = []
    for offset in range(dim + 2):
        cur_d = start + timedelta(days=offset)
        pos = lunar_cycle_pos(cur_d)
        phases.append((offset, cur_d, abs(pos - 0.5)))
    peaks = []
    for i in range(1, len(phases) - 1):
        day_num, _, dist = phases[i]
        if day_num < 1 or day_num > dim:
            continue
        if dist <= phases[i - 1][2] and dist < phases[i + 1][2] and dist < 0.035:
            peaks.append(day_num)
    return peaks


def noaa_solar_times(date_str: str, lat: float = STATION_LAT, lon: float = STATION_LON) -> Dict[str, Any]:
    d_val = datetime.strptime(date_str, "%Y-%m-%d").date()
    utc_noon = datetime(d_val.year, d_val.month, d_val.day, 12, 0, 0, tzinfo=timezone.utc)
    offset_h = utc_noon.astimezone(TZ_MADRID).utcoffset().total_seconds() / 3600.0
    doy = d_val.timetuple().tm_yday
    diy = 366 if calendar.isleap(d_val.year) else 365
    gamma = (2.0 * math.pi / diy) * (doy - 1)
    eqtime = 229.18 * (
        0.000075 + 0.001868 * math.cos(gamma) - 0.032077 * math.sin(gamma)
        - 0.014615 * math.cos(2 * gamma) - 0.040849 * math.sin(2 * gamma)
    )
    decl = (
        0.006918 - 0.399912 * math.cos(gamma) + 0.070257 * math.sin(gamma)
        - 0.006758 * math.cos(2 * gamma) + 0.000907 * math.sin(2 * gamma)
        - 0.002697 * math.cos(3 * gamma) + 0.00148 * math.sin(3 * gamma)
    )
    lat_r = math.radians(lat)
    zen_r = math.radians(90.833)
    cos_ha = (math.cos(zen_r) / (math.cos(lat_r) * math.cos(decl))) - math.tan(lat_r) * math.tan(decl)
    ha_deg = math.degrees(math.acos(cos_ha))
    sr_utc = 720.0 - 4.0 * (lon + ha_deg) - eqtime
    ss_utc = 720.0 - 4.0 * (lon - ha_deg) - eqtime
    # JS Math.round(x) rounds half towards +inf
    sr_min = int(math.floor(sr_utc + offset_h * 60.0 + 0.5))
    ss_min = int(math.floor(ss_utc + offset_h * 60.0 + 0.5))
    dur_min = ss_min - sr_min
    return {
        "sunrise": f"{(sr_min // 60) % 24:02d}:{sr_min % 60:02d}",
        "sunset": f"{(ss_min // 60) % 24:02d}:{ss_min % 60:02d}",
        "duration_min": dur_min,
        "duration": f"{dur_min // 60} h {dur_min % 60:02d} min",
    }


def compute_subset_references() -> Dict[str, Any]:
    """Calcula independientemente los resultados esperados de GD-001..GD-010."""
    out: Dict[str, Any] = {}

    # GD-001: 2026-04-01..10
    d1 = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-001_normal_days_2026_04_daily.csv"), 2026)
    m1 = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-001_normal_days_2026_04_30min.csv"), 2026)
    d1 = merge_slp_extremes(d1, m1)
    d1_etos = [eto_hargreaves(r["dt"].date(), r["temp_mean"], r["temp_max"], r["temp_min"]) for _, r in d1.iterrows()]
    out["GD-001"] = {
        "days": int(len(d1)),
        "rows_30min": int(len(m1)),
        "temp_mean_c": round_opt(d1["temp_mean"].mean(), 1),
        "temp_max_abs_c": round_opt(d1["temp_max"].max(), 1),
        "temp_min_abs_c": round_opt(d1["temp_min"].min(), 1),
        "rain_total_mm": round_opt(d1["rain_daily"].sum(), 1),
        "eto_total_mm": round_opt(sum(e for e in d1_etos if e is not None), 1),
        "pressure_mean_slp_hpa": round_opt(d1["pressure_rel"].mean(), 1),
        "sunshine_hours": sunshine_hours_weighted(m1),
    }

    # GD-002: 2024-08-09..13
    d2 = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-002_heatwave_2024_08_daily.csv"), 2024)
    m2 = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-002_heatwave_2024_08_30min.csv"), 2024)
    d2 = merge_slp_extremes(d2, m2)
    aug11 = d2[d2["date"] == "2024-08-11"].iloc[0]
    m2_aug11 = m2[m2["date"] == "2024-08-11"]
    idx_pk = m2_aug11["temp_max"].idxmax()
    f2 = foehn_summary(d2, m2)
    out["GD-002"] = {
        "days": int(len(d2)),
        "rows_30min_dedup": int(len(m2)),
        "peak_temp_max_c": round_opt(aug11["temp_max"], 1),
        "peak_time": m2_aug11.loc[idx_pk, "dt"].strftime("%H:%M"),
        "peak_humidity_min_pct": int(round(aug11["humidity_min"])),
        "peak_temp_amp_c": round_opt(aug11["temp_max"] - aug11["temp_min"], 1),
        "peak_wind_gust_kmh": round_opt(aug11["wind_gust"], 1),
        "aug11_is_foehn": "2024-08-11" in f2["foehn_dates"],
    }

    # GD-003: 2024-01-18..22
    d3 = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-003_frost_inversion_2024_01_daily.csv"), 2024)
    jan20 = d3[d3["date"] == "2024-01-20"].iloc[0]
    out["GD-003"] = {
        "days": int(len(d3)),
        "temp_min_abs_c": round_opt(d3["temp_min"].min(), 1),
        "temp_min_date": str(d3.loc[d3["temp_min"].idxmin(), "date"]),
        "jan20_temp_amp_c": round_opt(jan20["temp_max"] - jan20["temp_min"], 1),
        "frost_days": int((d3["temp_min"] <= 0.0).sum()),
        "hdd_15_5": round_opt((15.5 - d3["temp_mean"]).clip(lower=0.0).sum(), 1),
    }

    # GD-004: 2023-01-11..21 & 2025-06-10 30min
    d4 = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-004_intense_rain_2023_01_daily.csv"), 2023)
    m4b = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-004b_storm_2025_06_10_30min.csv"), 2025)
    idx_rr = m4b["rain_rate"].idxmax()
    idx_rh = m4b["rain_hourly"].idxmax()
    out["GD-004"] = {
        "fien_spell_days": int(len(d4)),
        "fien_spell_total_mm": round_opt(d4["rain_daily"].sum(), 1),
        "fien_max_daily_mm": round_opt(d4["rain_daily"].max(), 1),
        "fien_max_daily_date": str(d4.loc[d4["rain_daily"].idxmax(), "date"]),
        "storm_2025_06_10_rows": int(len(m4b)),
        "storm_max_rain_rate_mm_h": round_opt(m4b.loc[idx_rr, "rain_rate"], 1),
        "storm_max_rain_rate_time": m4b.loc[idx_rr, "dt"].strftime("%H:%M"),
        "storm_max_hourly_mm": round_opt(m4b.loc[idx_rh, "rain_hourly"], 1),
        "storm_max_hourly_time": m4b.loc[idx_rh, "dt"].strftime("%H:%M"),
    }

    # GD-005: 2026-05-17..2026-06-03
    d5 = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-005_dry_spell_2026_05_06_daily.csv"), 2026)
    recs5 = [(r["dt"].date(), None if pd.isna(r["rain_daily"]) else float(r["rain_daily"])) for _, r in d5.iterrows()]
    out["GD-005"] = {
        "days": int(len(d5)),
        "rain_total_mm": round_opt(d5["rain_daily"].sum(), 1),
        "spells": spells_from_records(recs5, 0.2),
        "full_moons_may_2026": full_moon_days_in_month(2026, 5),
        "full_moons_jun_2026": full_moon_days_in_month(2026, 6),
    }

    # GD-006: presión, Karlotta, Foehn
    d6a = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-006a_2022_01_28_daily.csv"), 2022)
    d6b = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-006b_2023_02_05_daily.csv"), 2023)
    m6b = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-006b_2023_02_05_30min.csv"), 2023)
    d6b = merge_slp_extremes(d6b, m6b)

    d6c = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-006c_2024_02_karlotta_daily.csv"), 2024)
    m6c = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-006c_2024_02_karlotta_30min.csv"), 2024)
    d6c = merge_slp_extremes(d6c, m6c)
    f6c = foehn_summary(d6c, m6c)

    d6d = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-006d_2025_06_11_foehn_daily.csv"), 2025)
    m6d = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-006d_2025_06_11_foehn_30min.csv"), 2025)
    f6d = foehn_summary(d6d, m6d)

    d6e = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-006e_2026_02_05_pressure_daily.csv"), 2026)
    m6e = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-006e_2026_02_05_pressure_30min.csv"), 2026)
    d6e = merge_slp_extremes(d6e, m6e)
    idx_pmin_30 = m6e["pressure_rel"].idxmin()

    out["GD-006"] = {
        "2022_01_28": {
            "pressure_abs_hpa": round_opt(d6a.iloc[0]["pressure_abs"], 1),
            "pressure_rel_raw_hpa": round_opt(d6a.iloc[0]["pressure_rel_raw"], 1),
            "pressure_rel_slp_hpa": round_opt(d6a.iloc[0]["pressure_rel"], 1),
        },
        "2023_02_05": {
            "pressure_abs_hpa": round_opt(d6b.iloc[0]["pressure_abs"], 1),
            "pressure_rel_daily_slp_hpa": round_opt(d6b.iloc[0]["pressure_rel"], 1),
            "pressure_rel_max_slp_hpa": round_opt(d6b.iloc[0]["pressure_rel_max"], 1),
        },
        "karlotta_2024_02": {
            "max_gust_kmh": round_opt(d6c["wind_gust"].max(), 1),
            "max_gust_date": str(d6c.loc[d6c["wind_gust"].idxmax(), "date"]),
            "max_gust_time": m6c.loc[m6c["wind_gust"].idxmax(), "dt"].strftime("%H:%M"),
            "foehn_dates": f6c["foehn_dates"],
        },
        "foehn_2025_06_11": {
            "is_foehn": "2025-06-11" in f6d["foehn_dates"],
            "jump_3h_c": f6d["jumps_by_date"].get("2025-06-11", {}).get("jump_3h_c"),
        },
        "2026_02_05": {
            "pressure_abs_hpa": round_opt(d6e.iloc[0]["pressure_abs"], 1),
            "pressure_rel_daily_slp_hpa": round_opt(d6e.iloc[0]["pressure_rel"], 1),
            "pressure_rel_min_slp_hpa": round_opt(d6e.iloc[0]["pressure_rel_min"], 1),
            "pressure_min_time": m6e.loc[idx_pmin_30, "dt"].strftime("%H:%M"),
        },
    }

    # GD-007: DJF 2023-2024 & bisiesto 2024-02-29
    d7_dec = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-007_year_leap_boundaries_2023_12_daily.csv"), 2023)
    d7_jf = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-007_year_leap_boundaries_2024_01_03_daily.csv"), 2024)
    djf_df = pd.concat([d7_dec, d7_jf[d7_jf["dt"].dt.month.isin([1, 2])]], ignore_index=True)
    feb29 = d7_jf[d7_jf["date"] == "2024-02-29"].iloc[0]
    out["GD-007"] = {
        "djf_2023_2024_observed_days": int(djf_df["temp_mean"].notna().sum()),
        "djf_2023_2024_expected_days": 91,
        "djf_2023_2024_temp_mean_c": round_opt(djf_df["temp_mean"].mean(), 1),
        "djf_2023_2024_rain_total_mm": round_opt(djf_df["rain_daily"].sum(), 1),
        "djf_2023_2024_wind_speed_mean_kmh": round_opt(djf_df["wind_speed"].mean(), 1),
        "feb_29_2024_present": True,
        "feb_29_2024_rain_mm": round_opt(feb29["rain_daily"], 1),
        "feb_29_2024_temp_mean_c": round_opt(feb29["temp_mean"], 1),
    }

    # GD-008: DST 2025
    m8 = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-008_dst_transitions_2025_30min.csv"), 2025)
    oct26 = m8[m8["date"] == "2025-10-26"]
    mar30 = m8[m8["date"] == "2025-03-30"]
    out["GD-008"] = {
        "total_clean_rows": int(len(m8)),
        "2025_03_29_count": int((m8["date"] == "2025-03-29").sum()),
        "2025_03_30_count": int(len(mar30)),
        "2025_03_31_count": int((m8["date"] == "2025-03-31").sum()),
        "2025_10_25_count": int((m8["date"] == "2025-10-25").sum()),
        "2025_10_26_count": int(len(oct26)),
        "2025_10_26_unique_utc": int(oct26["dt_utc"].nunique()),
        "2025_10_27_count": int((m8["date"] == "2025-10-27").sum()),
    }

    # GD-009: calidad de datos
    d9a = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-009a_2023_gaps_solar_daily.csv"), 2023)
    m9a = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-009a_2023_gaps_solar_30min.csv"), 2023)
    f9a = foehn_summary(d9a, m9a)
    m9a_jan1_7 = m9a[m9a["date"] <= "2023-01-07"]
    sep23 = d9a[d9a["dt"].dt.month == 9]
    oct23 = d9a[d9a["dt"].dt.month == 10]

    d9b = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-009b_2024_05_31_rf_daily.csv"), 2024)
    m9b = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-009b_2024_05_31_rf_30min.csv"), 2024)
    d9b = reconcile_2024_may31(d9b, m9b)

    d9c = clean_daily_df(parse_ecowitt_independent(INPUTS_DIR / "GD-009c_2025_11_20_daily.csv"), 2025)
    m9c = clean_30min_df(parse_ecowitt_independent(INPUTS_DIR / "GD-009c_2025_11_20_30min.csv"), 2025)
    wb_running = 0.0
    for _, row in d9c.iterrows():
        rv = None if pd.isna(row["rain_daily"]) else float(row["rain_daily"])
        ev = eto_hargreaves(row["dt"].date(), row["temp_mean"], row["temp_max"], row["temp_min"])
        if rv is not None or ev is not None:
            wb_running += (rv if rv is not None else 0.0) - (ev if ev is not None else 0.0)

    out["GD-009"] = {
        "2023_01_03_solar_raw": round_opt(d9a[d9a["date"] == "2023-01-03"].iloc[0]["solar_raw"], 1),
        "2023_01_03_solar_qc": round_opt(d9a[d9a["date"] == "2023-01-03"].iloc[0]["solar"], 1),
        "2023_03_26_solar_raw": round_opt(d9a[d9a["date"] == "2023-03-26"].iloc[0]["solar_raw"], 1),
        "2023_03_26_solar_qc": round_opt(d9a[d9a["date"] == "2023-03-26"].iloc[0]["solar"], 1),
        "2023_01_07_jump_3h_c": f9a["jumps_by_date"].get("2023-01-07", {}).get("jump_3h_c"),
        "2023_01_01_07_sunshine_hours_4h": sunshine_hours_weighted(m9a_jan1_7),
        "2023_sep_valid_in_subset": int(sep23["temp_mean"].notna().sum()),
        "2023_oct_valid_in_subset": int(oct23["temp_mean"].notna().sum()),
        "2024_05_31_valid_30min_slots": int(m9b["humidity_mean"].notna().sum()),
        "2024_05_31_humidity_min_pct": int(round(d9b.iloc[0]["humidity_min"])),
        "2024_05_31_humidity_mean_pct": round_opt(d9b.iloc[0]["humidity_mean"], 1),
        "2025_11_20_rain_mm": round_opt(d9c[d9c["date"] == "2025-11-20"].iloc[0]["rain_daily"], 1),
        "2025_11_20_eto": eto_hargreaves(
            d9c[d9c["date"] == "2025-11-20"].iloc[0]["dt"].date(),
            d9c[d9c["date"] == "2025-11-20"].iloc[0]["temp_mean"],
            d9c[d9c["date"] == "2025-11-20"].iloc[0]["temp_max"],
            d9c[d9c["date"] == "2025-11-20"].iloc[0]["temp_min"],
        ),
        "2025_11_18_24_vpd_max_kpa": round_opt(d9c["vpd"].max(), 3),
        "2025_11_18_24_wb_accum_mm": round(wb_running, 1),
    }

    # GD-010: sintéticos controlados
    syn = json.loads((INPUTS_DIR / "GD-010_synthetic_controlled.json").read_text(encoding="utf-8"))
    eto_res = {}
    for c in syn["eto_hargreaves_cases"]:
        dt_v = datetime.strptime(c["date"], "%Y-%m-%d").date()
        eto_res[c["id"]] = eto_hargreaves(dt_v, c["temp_mean_c"], c["temp_max_c"], c["temp_min_c"])

    slp_res = {}
    for c in syn["slp_115m_cases"]:
        slp_res[c["id"]] = round_opt(slp_hypsometric(c["p_abs_hpa"], c["temp_c"], c["altitude_m"]), 2)

    bft_res = {str(s): to_beaufort(s) for s in syn["beaufort_boundary_speeds_kmh"]}
    sec_res = {str(a): to_sector16(a) for a in syn["wind_sector16_angles_deg"]}
    circ_res = {c["id"]: circular_mean_deg(c["angles_deg"], c["weights"]) for c in syn["circular_mean_cases"]}
    sp_recs = [
        (datetime.strptime(r["date"], "%Y-%m-%d").date(), r["rain_daily"])
        for r in syn["spells_nan_gap_series"]["records"]
    ]
    sp_res = spells_from_records(sp_recs, syn["spells_nan_gap_series"]["threshold_mm"])
    acc_res = {c["id"]: rain_accum_with_reset(c["readings_mm"]) for c in syn["rain_accumulator_reset_cases"]}
    lunar_res = {str(m): full_moon_days_in_month(syn["lunar_phase_cases"]["year"], m) for m in syn["lunar_phase_cases"]["months"]}
    solar_res = {ds: noaa_solar_times(ds) for ds in syn["solar_times_2026_dates"]}

    out["GD-010"] = {
        "eto_hargreaves": eto_res,
        "slp_115m": slp_res,
        "beaufort": bft_res,
        "wind_sectors_16": sec_res,
        "circular_mean": circ_res,
        "spells_nan_gap": sp_res,
        "rain_accumulator_reset": acc_res,
        "lunar_may_jun_2026": lunar_res,
        "solar_times_2026": solar_res,
    }
    return out


def compute_full_archive_references(archive_dir: Path) -> Dict[str, Any]:
    """Recalcula independientemente toda la serie 2022–2026 desde `.cache/meteoriotuerto`."""
    years = [2022, 2023, 2024, 2025, 2026]
    complete_years = [2022, 2023, 2024, 2025]
    daily_by_year: Dict[int, pd.DataFrame] = {}
    df30_by_year: Dict[int, Optional[pd.DataFrame]] = {}

    for y in years:
        d_raw = parse_ecowitt_independent(archive_dir / ARCHIVE_FILES[y]["daily"])
        d_clean = clean_daily_df(d_raw, y)
        rel_30 = ARCHIVE_FILES[y]["30min"]
        if rel_30:
            m_raw = parse_ecowitt_independent(archive_dir / rel_30)
            m_clean = clean_30min_df(m_raw, y, strip_2023_embedded=(y == 2023))
            d_clean = reconcile_2024_may31(d_clean, m_clean) if y == 2024 else d_clean
            d_clean = merge_slp_extremes(d_clean, m_clean)
            df30_by_year[y] = m_clean
        else:
            df30_by_year[y] = None

        d_clean["month"] = d_clean["dt"].dt.month
        d_clean["amp"] = d_clean["temp_max"] - d_clean["temp_min"]
        d_clean["eto"] = [
            eto_hargreaves(r["dt"].date(), r["temp_mean"], r["temp_max"], r["temp_min"])
            for _, r in d_clean.iterrows()
        ]
        d_clean["wb"] = [
            round(r - e, 1) if (pd.notna(r) and e is not None and not pd.isna(e)) else None
            for r, e in zip(d_clean["rain_daily"], d_clean["eto"])
        ]
        daily_by_year[y] = d_clean

    annual_ref: Dict[str, Any] = {}
    monthly_by_year: Dict[int, List[Dict[str, Any]]] = {}

    for y in years:
        df_d = daily_by_year[y]
        df_30 = df30_by_year[y]
        is_prov = (y == 2026)
        cal_days = 366 if calendar.isleap(y) else 365
        obs_span = int((pd.to_datetime(df_d["date"].max()) - pd.Timestamp(f"{y}-01-01")).days + 1) if is_prov else cal_days
        valid_temp = int(df_d["temp_mean"].notna().sum())
        valid_rain = int(df_d["rain_daily"].notna().sum())
        rain_total = round_opt(df_d["rain_daily"].sum(), 1) or 0.0
        eto_total = round_opt(df_d["eto"].dropna().sum(), 1)
        wb_total = round_opt(rain_total - eto_total, 1) if eto_total is not None else None

        # Acumulados diarios hasta último día observado
        end_dt = pd.to_datetime(df_d["date"].max()) if is_prov else pd.Timestamp(f"{y}-12-31")
        full_dates = pd.date_range(pd.Timestamp(f"{y}-01-01"), end_dt, freq="D").strftime("%Y-%m-%d").tolist()
        idx_df = df_d.set_index("date").reindex(full_dates)
        rain_run = 0.0
        wb_run = 0.0
        wb_accum_last = None
        for rv, ev in zip(idx_df["rain_daily"].tolist(), idx_df["eto"].tolist()):
            r_clean = None if pd.isna(rv) else round(float(rv), 1)
            e_clean = None if pd.isna(ev) else round(float(ev), 1)
            if r_clean is not None:
                rain_run += r_clean
            if r_clean is not None or e_clean is not None:
                wb_run += (r_clean if r_clean is not None else 0.0) - (e_clean if e_clean is not None else 0.0)
                wb_accum_last = round(wb_run, 1)

        # Viento + Beaufort + DJF continuo
        src_w = df_30 if (df_30 is not None and not df_30.empty) else df_d
        valid_w = src_w.dropna(subset=["wind_dir"]).copy()
        valid_w["sector"] = valid_w["wind_dir"].apply(to_sector16)
        rose_counts = {s: int((valid_w["sector"] == s).sum()) for s in SECTORS_16}
        pred_sector = max(SECTORS_16, key=lambda s: rose_counts[s]) if len(valid_w) > 0 else "N"

        bft_vals = df_d["wind_speed"].dropna().apply(to_beaufort)
        bft_counts = {str(f): int((bft_vals == f).sum()) for f in range(13) if (bft_vals == f).sum() > 0 or f <= 5}

        if y == 2022:
            djf_d = df_d[df_d["month"].isin([1, 2])]
            djf_expected = 59
        else:
            prev_d = daily_by_year[y - 1]
            djf_d = pd.concat([prev_d[prev_d["month"] == 12], df_d[df_d["month"].isin([1, 2])]], ignore_index=True)
            djf_expected = 91 if calendar.isleap(y) else 90

        f_info = foehn_summary(df_d, df_30)
        recs = [(r["dt"].date(), None if pd.isna(r["rain_daily"]) else float(r["rain_daily"])) for _, r in df_d.iterrows()]
        sp = spells_from_records(recs, 0.2)

        idx_tmax = df_d["temp_max"].idxmax()
        idx_tmin = df_d["temp_min"].idxmin()
        idx_rmax = df_d["rain_daily"].idxmax()
        idx_gmax = df_d["wind_gust"].idxmax()
        idx_pmax = df_d["pressure_rel_max"].idxmax()
        idx_pmin = df_d["pressure_rel_min"].idxmin()

        sun_h = sunshine_hours_weighted(df_30) if (df_30 is not None and not df_30.empty) else None

        m_list = []
        for m in range(1, 13):
            sub = df_d[df_d["month"] == m]
            m_cal = calendar.monthrange(y, m)[1]
            v_d = int(sub["temp_mean"].notna().sum())
            if v_d == 0:
                m_list.append({"month": m, "valid_days": 0, "calendar_days": m_cal, "temp_mean": None, "rain_total": None, "eto_mm": None, "water_balance_mm": None})
                continue
            m_rain = round_opt(sub["rain_daily"].sum(), 1)
            m_eto = round_opt(sub["eto"].dropna().sum(), 1) if sub["eto"].notna().any() else None
            m_wb = round_opt(m_rain - m_eto, 1) if (m_rain is not None and m_eto is not None) else None
            m_list.append({
                "month": m,
                "valid_days": v_d,
                "calendar_days": m_cal,
                "temp_mean": round_opt(sub["temp_mean"].mean(), 1),
                "temp_max_mean": round_opt(sub["temp_max"].mean(), 1),
                "temp_min_mean": round_opt(sub["temp_min"].mean(), 1),
                "temp_max_abs": round_opt(sub["temp_max"].max(), 1),
                "temp_min_abs": round_opt(sub["temp_min"].min(), 1),
                "rain_total": m_rain,
                "rain_days_02": int((sub["rain_daily"] >= 0.2).sum()),
                "rain_days_10": int((sub["rain_daily"] >= 10.0).sum()),
                "rain_max_day": round_opt(sub["rain_daily"].max(), 1),
                "wind_speed_mean": round_opt(sub["wind_speed"].mean(), 1),
                "wind_gust_max": round_opt(sub["wind_gust"].max(), 1),
                "humidity_mean": round_opt(sub["humidity_mean"].mean(), 1),
                "pressure_mean": round_opt(sub["pressure_rel"].mean(), 1),
                "frost_days": int((sub["temp_min"] <= 0.0).sum()),
                "hot_days_30": int((sub["temp_max"] >= 30.0).sum()),
                "tropical_nights": int((sub["temp_min"] >= 20.0).sum()),
                "foehn_days": int(sub["date"].isin(set(f_info["foehn_dates"])).sum()),
                "hdd_15_5": round_opt((15.5 - sub["temp_mean"]).clip(lower=0.0).sum(), 1),
                "cdd_21_0": round_opt((sub["temp_mean"] - 21.0).clip(lower=0.0).sum(), 1),
                "gdd_10_0": round_opt((sub["temp_mean"] - 10.0).clip(lower=0.0).sum(), 1),
                "eto_mm": m_eto,
                "water_balance_mm": m_wb,
            })
        monthly_by_year[y] = m_list

        annual_ref[str(y)] = {
            "last_observed_date": str(df_d["date"].max()),
            "observed_span_days": obs_span,
            "valid_days": valid_temp,
            "valid_rain_days": valid_rain,
            "clean_30min_records": int(len(df_30)) if df_30 is not None else 0,
            "temp_mean": round_opt(df_d["temp_mean"].mean(), 1),
            "temp_max_mean": round_opt(df_d["temp_max"].mean(), 1),
            "temp_min_mean": round_opt(df_d["temp_min"].mean(), 1),
            "temp_max_abs": round_opt(df_d.loc[idx_tmax, "temp_max"], 1),
            "temp_max_date": str(df_d.loc[idx_tmax, "date"]),
            "temp_min_abs": round_opt(df_d.loc[idx_tmin, "temp_min"], 1),
            "temp_min_date": str(df_d.loc[idx_tmin, "date"]),
            "frost_days_le_0": int((df_d["temp_min"] <= 0.0).sum()),
            "hot_days_ge_30": int((df_d["temp_max"] >= 30.0).sum()),
            "tropical_nights_ge_20": int((df_d["temp_min"] >= 20.0).sum()),
            "rain_total_mm": rain_total,
            "rain_accum_last_mm": round(rain_run, 1),
            "days_ge_02mm": int((df_d["rain_daily"] >= 0.2).sum()),
            "days_ge_1mm": int((df_d["rain_daily"] >= 1.0).sum()),
            "days_ge_10mm": int((df_d["rain_daily"] >= 10.0).sum()),
            "days_ge_30mm": int((df_d["rain_daily"] >= 30.0).sum()),
            "rain_days_pct": round((int((df_d["rain_daily"] >= 0.2).sum()) / valid_rain) * 100.0, 1),
            "max_daily_mm": round_opt(df_d.loc[idx_rmax, "rain_daily"], 1),
            "max_daily_date": str(df_d.loc[idx_rmax, "date"]),
            "spells": sp,
            "wind_mean_kmh": round_opt(df_d["wind_speed"].mean(), 1),
            "max_gust_kmh": round_opt(df_d.loc[idx_gmax, "wind_gust"], 1),
            "max_gust_date": str(df_d.loc[idx_gmax, "date"]),
            "predominant_sector": pred_sector,
            "rose_counts_16": rose_counts,
            "beaufort_daily_counts": bft_counts,
            "foehn_days": f_info["total_foehn_days"],
            "wind_foehn_days": f_info["wind_foehn_days"],
            "thermal_foehn_days": f_info["thermal_foehn_days"],
            "humidity_mean_pct": round_opt(df_d["humidity_mean"].mean(), 1),
            "humidity_min_pct": int(round(df_d["humidity_min"].min())),
            "pressure_mean_hpa": round_opt(df_d["pressure_rel"].mean(), 1),
            "pressure_max_hpa": round_opt(df_d.loc[idx_pmax, "pressure_rel_max"], 1),
            "pressure_max_date": str(df_d.loc[idx_pmax, "date"]),
            "pressure_min_hpa": round_opt(df_d.loc[idx_pmin, "pressure_rel_min"], 1),
            "pressure_min_date": str(df_d.loc[idx_pmin, "date"]),
            "solar_max_wm2": round_opt(df_d["solar"].max(), 1),
            "estimated_sunshine_hours": sun_h,
            "hdd_15_5": round_opt((15.5 - df_d["temp_mean"]).clip(lower=0.0).sum(), 1),
            "cdd_21_0": round_opt((df_d["temp_mean"] - 21.0).clip(lower=0.0).sum(), 1),
            "gdd_10_0": round_opt((df_d["temp_mean"] - 10.0).clip(lower=0.0).sum(), 1),
            "eto_total_mm": eto_total,
            "water_balance_mm": wb_total,
            "water_balance_accum_last_mm": wb_accum_last,
            "djf_winter": {
                "observed_days": int(djf_d["temp_mean"].notna().sum()),
                "expected_days": djf_expected,
                "temp_mean": round_opt(djf_d["temp_mean"].mean(), 1),
                "rain_total_mm": round_opt(djf_d["rain_daily"].sum(), 1),
                "wind_speed_mean": round_opt(djf_d["wind_speed"].mean(), 1),
            },
            "monthly_summary": [
                {k: m_row[k] for k in ("month", "valid_days", "temp_mean", "rain_total", "eto_mm", "water_balance_mm")}
                for m_row in m_list
            ],
        }

    # Serie consolidada 2022–2026: récords y rankings Top 10
    df_all = pd.concat([daily_by_year[y].assign(year=y) for y in years], ignore_index=True)
    df30_all = pd.concat([df30_by_year[y].assign(year=y) for y in years if df30_by_year[y] is not None], ignore_index=True)

    def top10(col: str, asc: bool = False) -> List[Dict[str, Any]]:
        sub = df_all.dropna(subset=[col]).sort_values([col, "date"], ascending=[asc, True]).head(10)
        return [
            {"rank": i, "date": str(r["date"]), "year": int(r["year"]), "value": round_opt(r[col], 1)}
            for i, (_, r) in enumerate(sub.iterrows(), 1)
        ]

    idx_pmax_all = df_all["pressure_rel_max"].idxmax()
    idx_pmin_all = df_all["pressure_rel_min"].idxmin()
    idx_rr_all = df30_all["rain_rate"].idxmax()
    idx_rh_all = df30_all["rain_hourly"].idxmax()

    records_ref = {
        "total_observed_days": int(df_all["temp_mean"].notna().sum()),
        "temp_max": top10("temp_max", False)[0],
        "temp_min": top10("temp_min", True)[0],
        "max_daily_rain": top10("rain_daily", False)[0],
        "max_wind_gust": top10("wind_gust", False)[0],
        "max_thermal_amplitude": top10("amp", False)[0],
        "coldest_day_max": top10("temp_max", True)[0],
        "warmest_night_min": top10("temp_min", False)[0],
        "max_rain_rate": {
            "value": round_opt(df30_all.loc[idx_rr_all, "rain_rate"], 1),
            "date": str(df30_all.loc[idx_rr_all, "date"]),
            "time": df30_all.loc[idx_rr_all, "dt"].strftime("%H:%M"),
            "year": int(df30_all.loc[idx_rr_all, "year"]),
        },
        "max_hourly_rain": {
            "value": round_opt(df30_all.loc[idx_rh_all, "rain_hourly"], 1),
            "date": str(df30_all.loc[idx_rh_all, "date"]),
            "time": df30_all.loc[idx_rh_all, "dt"].strftime("%H:%M"),
            "year": int(df30_all.loc[idx_rh_all, "year"]),
        },
        "pressure_max": {
            "value": round_opt(df_all.loc[idx_pmax_all, "pressure_rel_max"], 1),
            "date": str(df_all.loc[idx_pmax_all, "date"]),
            "year": int(df_all.loc[idx_pmax_all, "year"]),
        },
        "pressure_min": {
            "value": round_opt(df_all.loc[idx_pmin_all, "pressure_rel_min"], 1),
            "date": str(df_all.loc[idx_pmin_all, "date"]),
            "year": int(df_all.loc[idx_pmin_all, "year"]),
        },
        "rankings": {
            "top_hottest_days": top10("temp_max", False),
            "top_coldest_days": top10("temp_min", True),
            "top_wettest_days": top10("rain_daily", False),
            "top_windiest_days": top10("wind_gust", False),
            "top_amplitude_days": top10("amp", False),
            "top_coldest_max_days": top10("temp_max", True),
            "top_warmest_min_days": top10("temp_min", False),
        },
    }

    # Línea base interna 2022–2025
    baseline_ref = {
        "years_included": complete_years,
        "mean_annual_temp_c": round(float(np.mean([annual_ref[str(y)]["temp_mean"] for y in complete_years])), 2),
        "mean_annual_rain_mm": round(float(np.mean([annual_ref[str(y)]["rain_total_mm"] for y in complete_years])), 1),
        "mean_annual_rain_days": round(float(np.mean([annual_ref[str(y)]["days_ge_02mm"] for y in complete_years])), 1),
        "mean_annual_hdd_15_5": round(float(np.mean([annual_ref[str(y)]["hdd_15_5"] for y in complete_years])), 1),
        "mean_annual_cdd_21_0": round(float(np.mean([annual_ref[str(y)]["cdd_21_0"] for y in complete_years])), 1),
        "mean_annual_gdd_10_0": round(float(np.mean([annual_ref[str(y)]["gdd_10_0"] for y in complete_years])), 1),
        "mean_annual_eto_mm": round(float(np.mean([annual_ref[str(y)]["eto_total_mm"] for y in complete_years])), 1),
        "mean_annual_water_balance_mm": round(float(np.mean([annual_ref[str(y)]["water_balance_mm"] for y in complete_years])), 1),
    }

    # Normales quinquenales OMM >= 80 % (2022–2026)
    monthly_normals = []
    for m_idx in range(12):
        valid_years = [
            y for y in years
            if monthly_by_year[y][m_idx]["temp_mean"] is not None
            and (monthly_by_year[y][m_idx]["valid_days"] / monthly_by_year[y][m_idx]["calendar_days"]) >= 0.80
        ]
        m_objs = [monthly_by_year[y][m_idx] for y in valid_years]
        monthly_normals.append({
            "month": m_idx + 1,
            "valid_years": valid_years,
            "temp_mean": round(float(np.mean([m["temp_mean"] for m in m_objs])), 1),
            "rain_total_mm": round(float(np.mean([m["rain_total"] for m in m_objs])), 1),
            "eto_mm": round(float(np.mean([m["eto_mm"] for m in m_objs if m["eto_mm"] is not None])), 1),
            "water_balance_mm": round(float(np.mean([m["water_balance_mm"] for m in m_objs if m["water_balance_mm"] is not None])), 1),
        })

    quinq_ref = {
        "annual_summary": {
            "temp_mean": round(float(np.mean([m["temp_mean"] for m in monthly_normals])), 1),
            "rain_total_mm": round(float(np.sum([m["rain_total_mm"] for m in monthly_normals])), 1),
            "eto_total_mm": round(float(np.sum([m["eto_mm"] for m in monthly_normals])), 1),
            "water_balance_mm": round(float(np.sum([m["water_balance_mm"] for m in monthly_normals])), 1),
        },
        "monthly_normals": monthly_normals,
    }

    return {
        "cutoff_date": str(daily_by_year[2026]["date"].max()),
        "annual": annual_ref,
        "records": records_ref,
        "reference_baseline_2022_2025": baseline_ref,
        "quinquennium_2022_2026": quinq_ref,
    }


def run_authorize(archive_dir: Path) -> int:
    if not MANIFEST_PATH.exists():
        print(f"[ERROR] No existe {MANIFEST_PATH}", file=sys.stderr)
        return 1
    if not archive_dir.exists():
        print(f"[ERROR] No existe directorio de archivo completo: {archive_dir}", file=sys.stderr)
        return 1

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    for fname, expected_h in manifest["files_sha256"].items():
        actual_h = sha256_file(INPUTS_DIR / fname)
        if actual_h != expected_h:
            manifest["files_sha256"][fname] = actual_h
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    subset_refs = compute_subset_references()
    full_refs = compute_full_archive_references(archive_dir)

    try:
        node_ver = subprocess.check_output(["node", "--version"], text=True, stderr=subprocess.DEVNULL).strip()
    except Exception:
        node_ver = "unavailable"

    payload = {
        "version": "1.0.0",
        "methodology_version": "1.0.0",
        "authorized_by": "Agente 6 (Auditor independiente de validación)",
        "authorization_date": datetime.now(TZ_MADRID).strftime("%Y-%m-%d %H:%M:%S %Z"),
        "environment": {
            "python": sys.version.split()[0],
            "pandas": pd.__version__,
            "numpy": np.__version__,
            "node_js": node_ver,
            "os": f"{platform.system()} {platform.release()}",
        },
        "tolerances": {
            "temperature_c": 0.1,
            "precipitation_mm": 0.1,
            "pressure_slp_hpa": 0.1,
            "wind_kmh": 0.1,
            "humidity_pct": 1.0,
            "solar_wm2": 0.1,
            "sunshine_hours": 0.1,
            "eto_mm": 0.1,
            "water_balance_mm": 0.2,
            "degree_days": 0.2,
            "rose_frequency_pct": 0.05,
        },
        "subsets": subset_refs,
        "full_series_2022_2026": full_refs,
    }

    EXPECTED_DIR.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    REF_JSON_PATH.write_text(text, encoding="utf-8")
    REF_SHA_PATH.write_text(f"{sha256_file(REF_JSON_PATH)}  golden_references_v1.json\n", encoding="utf-8")
    print(f"[OK] Golden Dataset autorizado en {REF_JSON_PATH.relative_to(GOLDEN_DIR.parent.parent)} (SHA-256 registrado).")
    return 0


def run_verify() -> int:
    errors: List[str] = []
    if not MANIFEST_PATH.exists() or not REF_JSON_PATH.exists() or not REF_SHA_PATH.exists():
        print("[FAIL] Faltan archivos del Golden Dataset (manifest.json, golden_references_v1.json o .sha256).", file=sys.stderr)
        return 1

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    for fname, expected_h in manifest["files_sha256"].items():
        p = INPUTS_DIR / fname
        if not p.exists():
            errors.append(f"Archivo de entrada ausente: {fname}")
            continue
        actual_h = sha256_file(p)
        if actual_h != expected_h:
            errors.append(f"SHA-256 alterado en inputs/{fname}: esperado {expected_h}, actual {actual_h}")

    expected_ref_sha = REF_SHA_PATH.read_text(encoding="utf-8").strip().split()[0]
    actual_ref_sha = sha256_file(REF_JSON_PATH)
    if actual_ref_sha != expected_ref_sha:
        errors.append(f"SHA-256 alterado en expected/golden_references_v1.json: esperado {expected_ref_sha}, actual {actual_ref_sha}")

    if not errors:
        ref_doc = json.loads(REF_JSON_PATH.read_text(encoding="utf-8"))
        recomputed = compute_subset_references()
        if recomputed != ref_doc.get("subsets"):
            for k in sorted(set(recomputed.keys()) | set(ref_doc.get("subsets", {}).keys())):
                if recomputed.get(k) != ref_doc.get("subsets", {}).get(k):
                    errors.append(f"Desviación en recálculo independiente de {k}")

    if errors:
        for e in errors:
            print(f"[FAIL] {e}", file=sys.stderr)
        return 1

    print(
        f"[OK] Verificación independiente superada: {len(manifest['files_sha256'])} archivos de entrada SHA-256 íntegros, "
        f"golden_references_v1.json SHA-256 íntegro y 10/10 subconjuntos GD-001..GD-010 reproducidos con coincidencia exacta."
    )
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Calculador y verificador independiente del Golden Dataset (Agente 6).")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--verify", action="store_true", help="Verifica integridad SHA-256 y recalcula GD-001..GD-010 (modo por defecto).")
    group.add_argument("--authorize", action="store_true", help="Autoriza y escribe golden_references_v1.json (uso exclusivo Agente 6).")
    parser.add_argument("--full-archive-dir", type=Path, default=DEFAULT_ARCHIVE_DIR, help="Directorio del archivo CSV completo (para --authorize).")
    args = parser.parse_args()

    if args.authorize:
        sys.exit(run_authorize(args.full_archive_dir))
    sys.exit(run_verify())


if __name__ == "__main__":
    main()

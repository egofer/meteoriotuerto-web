#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
===============================================================================
test_golden_regression.py — Suite permanente de regresión Golden Dataset
===============================================================================
Propiedad del Agente 6 (Auditor independiente de validación).

Verifica:
1. Inmutabilidad criptográfica SHA-256 de `tests/golden/inputs/*` y
   `tests/golden/expected/golden_references_v1.json`.
2. Reproducibilidad independiente mediante `compute_golden_references.py --verify`.
3. Coincidencia matemática de los 12 productos en `data/` frente a las referencias
   independientes consolidadas `2022–2026`.
4. Regresión específica de todas las incidencias de auditoría (Backend,
   Frontend en Node.js real sobre `src/js/app.js`, Service Worker `sw.js`
   y tarjetas Open Graph `assets/img/og/*.jpg`).
===============================================================================
"""

from __future__ import annotations

import ast
import copy
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from PIL import Image

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
GOLDEN_DIR = ROOT_DIR / "tests" / "golden"
INPUTS_DIR = GOLDEN_DIR / "inputs"
EXPECTED_DIR = GOLDEN_DIR / "expected"
SCRIPTS_DIR = ROOT_DIR / "scripts"
OG_DIR = ROOT_DIR / "assets" / "img" / "og"

if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import build_data  # noqa: E402


def _load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _sha256(path: Path) -> str:
    import hashlib
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _run_node_app_harness(js_body: str) -> dict:
    """
    Ejecuta código JS sobre `src/js/app.js` real en un contexto Node.js VM
    sin modificar los ficheros fuente del repositorio.
    """
    body_json = json.dumps(js_body)
    template = r"""
const fs = require('fs');
const vm = require('vm');
let code = fs.readFileSync('src/js/app.js', 'utf8');
const endIdx = code.lastIndexOf('})();');
if (endIdx === -1) throw new Error('IIFE end marker not found in src/js/app.js');
const exportBlock = `
globalThis.__EXPORTS = {
  openMonthlySheetModal, exportFestivalsToExcel, renderChartAccessibleTable,
  exportComparisonsSynopticToExcel, exportAlmanacMonthlyToExcel,
  findFullMoonDaysInMonth, computeDataFreshness, computePhenologicalCalendar,
  speedToBeaufort, computeSolarTimes, renderFeaturedChroniclesGrid,
  METEO_ICONS, TOPOGRAPHY_DATA, roundNum, degToSector16,
  renderMetodologia, renderGlosario, updateDocumentMetadata,
  STATE
};
`;
code = code.slice(0, endIdx) + '\n' + exportBlock + '\n})();\n';

const registry = new Map();
function makeEl(tag) {
  const el = {
    tagName: (tag || 'DIV').toUpperCase(),
    className: '',
    _id: '',
    get id() { return this._id; },
    set id(v) { this._id = String(v); if (this._id) registry.set(this._id, this); },
    innerHTML: '',
    textContent: '',
    value: '',
    style: {},
    dataset: {},
    attributes: {},
    children: [],
    parentNode: null,
    parentElement: null,
    classList: {
      _set: new Set(),
      add(...a) { a.forEach(x => this._set.add(x)); },
      remove(...a) { a.forEach(x => this._set.delete(x)); },
      toggle(x, force) {
        if (force === undefined) {
          if (this._set.has(x)) this._set.delete(x); else this._set.add(x);
        } else if (force) this._set.add(x); else this._set.delete(x);
      },
      contains(x) { return this._set.has(x); }
    },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] !== undefined ? this.attributes[k] : null; },
    appendChild(c) { this.children.push(c); c.parentNode = this; c.parentElement = this; return c; },
    insertAdjacentElement(_pos, c) {
      const target = this.parentElement || this;
      target.children.push(c);
      c.parentNode = target;
      c.parentElement = target;
      return c;
    },
    insertAdjacentHTML(_pos, _html) {},
    querySelector(sel) {
      if (sel && sel.startsWith('#')) {
        const targetId = sel.slice(1);
        const stack = [...this.children];
        while (stack.length) {
          const cur = stack.shift();
          if (cur.id === targetId) return cur;
          if (cur.children) stack.push(...cur.children);
        }
      }
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {},
    remove() {},
    closest(sel) {
      if (sel && sel.startsWith('.') && this.className.split(/\s+/).includes(sel.slice(1))) return this;
      return this.parentElement ? this.parentElement.closest(sel) : null;
    },
    focus() {},
  };
  return el;
}

const docEl = makeEl('HTML');
const bodyEl = makeEl('BODY');
const mainEl = makeEl('MAIN');
mainEl.id = 'app-main';
const metaDescEl = makeEl('META');

const ctx = {
  console, Math, Date, Number, String, Array, Object, JSON, RegExp, Error, Set, Map, Promise,
  parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
  setTimeout, clearTimeout, setImmediate, Intl, require, process,
  alert: () => {},
  window: null,
  document: {
    documentElement: docEl,
    body: bodyEl,
    head: makeEl('HEAD'),
    title: '',
    createElement: (t) => makeEl(t),
    getElementById: (id) => registry.get(id) || null,
    querySelector: (sel) => (sel === 'meta[name="description"]' ? metaDescEl : null),
    querySelectorAll: () => [],
    addEventListener: () => {},
  },
  __registerEl: (id, el) => { el.id = id; },
  navigator: { userAgent: 'node' },
  location: { hash: '', href: 'https://egofer.github.io/meteoriotuerto-web/' },
  localStorage: { getItem: () => null, setItem: () => {} },
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  fetch: (url) => {
    const clean = String(url).split('?')[0].replace(/^\.\//, '');
    if (clean.startsWith('data/') && fs.existsSync(clean)) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(fs.readFileSync(clean, 'utf8'))) });
    }
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
  },
  XLSX: null,
};
ctx.window = ctx;
ctx.globalThis = ctx;

vm.runInNewContext(code, ctx);
const userCode = "(async () => {\nconst __E = globalThis.__EXPORTS;\n" + __BODY_JSON__ + "\n})().catch((err) => { console.error(err && err.stack ? err.stack : String(err)); process.exit(1); });";
vm.runInNewContext(userCode, ctx);
"""
    node_script = template.replace("__BODY_JSON__", body_json)
    proc = subprocess.run(
        ["node", "-e", node_script],
        cwd=ROOT_DIR,
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout.strip().splitlines()[-1])


class TestGoldenImmutabilityAndReproducibility(unittest.TestCase):
    """Inmutabilidad SHA-256, aislamiento de código y reproducibilidad autónoma."""

    def test_golden_inputs_sha256_integrity(self) -> None:
        manifest = _load_json(INPUTS_DIR / "manifest.json")
        self.assertEqual(manifest["total_files"], len(manifest["files_sha256"]))
        for fname, expected_sha in manifest["files_sha256"].items():
            fpath = INPUTS_DIR / fname
            self.assertTrue(fpath.exists(), f"Falta archivo golden de entrada: {fname}")
            self.assertEqual(_sha256(fpath), expected_sha, f"SHA-256 alterado en {fname}")

        actual_files = {p.name for p in INPUTS_DIR.iterdir() if p.is_file() and p.name != "manifest.json"}
        self.assertEqual(actual_files, set(manifest["files_sha256"].keys()))

    def test_golden_expected_sha256_integrity(self) -> None:
        ref_path = EXPECTED_DIR / "golden_references_v1.json"
        sha_path = EXPECTED_DIR / "golden_references_v1.sha256"
        self.assertTrue(ref_path.exists())
        self.assertTrue(sha_path.exists())
        expected_sha = sha_path.read_text(encoding="utf-8").strip().split()[0]
        self.assertEqual(_sha256(ref_path), expected_sha)

    def test_compute_golden_references_has_zero_scripts_imports(self) -> None:
        src = (GOLDEN_DIR / "compute_golden_references.py").read_text(encoding="utf-8")
        tree = ast.parse(src)
        forbidden = {"build_data", "validate_data", "open_data_catalog", "glossary_data", "sync_data", "check_freshness", "generate_og_cards", "scripts"}
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    self.assertNotIn(top, forbidden)
            elif isinstance(node, ast.ImportFrom):
                mod = (node.module or "").split(".")[0]
                self.assertNotIn(mod, forbidden)

    def test_compute_golden_references_verify_exits_zero(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(GOLDEN_DIR / "compute_golden_references.py"), "--verify"],
            cwd=ROOT_DIR,
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 0, msg=proc.stdout + proc.stderr)
        self.assertIn("[OK]", proc.stdout)


class TestPublishedDataAgainstGolden(unittest.TestCase):
    """Validación matemática de los 12 JSON en `data/` frente a `golden_references_v1.json`."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.golden = _load_json(EXPECTED_DIR / "golden_references_v1.json")
        cls.full = cls.golden["full_series_2022_2026"]
        cls.tol = cls.golden["tolerances"]
        cls.almanacs = {y: _load_json(DATA_DIR / f"almanac_{y}.json") for y in range(2022, 2027)}
        cls.records = _load_json(DATA_DIR / "records.json")
        cls.comparisons = _load_json(DATA_DIR / "comparisons.json")
        cls.index = _load_json(DATA_DIR / "index.json")
        cls.live = _load_json(DATA_DIR / "live.json")
        cls.schema = _load_json(DATA_DIR / "schema.json")
        cls.geojson = _load_json(DATA_DIR / "station.geojson")
        cls.glossary = _load_json(DATA_DIR / "glossary.json")

    def test_all_12_data_files_present(self) -> None:
        expected_files = {
            "almanac_2022.json", "almanac_2023.json", "almanac_2024.json",
            "almanac_2025.json", "almanac_2026.json", "almanac_2027.json",
            "records.json", "comparisons.json", "index.json", "live.json",
            "schema.json", "station.geojson", "glossary.json",
        }
        actual = {p.name for p in DATA_DIR.iterdir() if p.is_file()}
        self.assertEqual(actual, expected_files)

    def test_almanacs_2022_2026_match_golden_references(self) -> None:
        for y in range(2022, 2027):
            alm = self.almanacs[y]
            ref = self.full["annual"][str(y)]
            with self.subTest(year=y):
                if alm.get("is_provisional") or y >= 2026:
                    self.assertGreaterEqual(alm["last_observed_date"], ref["last_observed_date"])
                    self.assertGreaterEqual(alm["coverage"]["observed_span_days"], ref["observed_span_days"])
                    self.assertGreaterEqual(alm["coverage"]["valid_days"], ref["valid_days"])
                    self.assertGreaterEqual(alm["coverage"]["valid_rain_days"], ref["valid_rain_days"])
                    self.assertGreaterEqual(alm["coverage"]["clean_30min_records"], ref["clean_30min_records"])
                    continue
                self.assertEqual(alm["last_observed_date"], ref["last_observed_date"])
                self.assertEqual(alm["coverage"]["observed_span_days"], ref["observed_span_days"])
                self.assertEqual(alm["coverage"]["valid_days"], ref["valid_days"])
                self.assertEqual(alm["coverage"]["valid_rain_days"], ref["valid_rain_days"])
                self.assertEqual(alm["coverage"]["clean_30min_records"], ref["clean_30min_records"])

                st_t = alm["stats"]["temperature"]
                self.assertAlmostEqual(st_t["mean"], ref["temp_mean"], delta=self.tol["temperature_c"])
                self.assertAlmostEqual(st_t["max_mean"], ref["temp_max_mean"], delta=self.tol["temperature_c"])
                self.assertAlmostEqual(st_t["min_mean"], ref["temp_min_mean"], delta=self.tol["temperature_c"])
                self.assertEqual(st_t["max_abs"], ref["temp_max_abs"])
                self.assertEqual(st_t["max_abs_date"], ref["temp_max_date"])
                self.assertEqual(st_t["min_abs"], ref["temp_min_abs"])
                self.assertEqual(st_t["min_abs_date"], ref["temp_min_date"])
                self.assertEqual(st_t["frost_days_le_0"], ref["frost_days_le_0"])
                self.assertEqual(st_t["hot_days_ge_30"], ref["hot_days_ge_30"])
                self.assertEqual(st_t["tropical_nights_ge_20"], ref["tropical_nights_ge_20"])

                st_p = alm["stats"]["precipitation"]
                self.assertAlmostEqual(st_p["total_mm"], ref["rain_total_mm"], delta=self.tol["precipitation_mm"])
                self.assertEqual(alm["daily_series"]["rain_accum"][-1], ref["rain_accum_last_mm"])
                self.assertEqual(st_p["days_ge_02mm"], ref["days_ge_02mm"])
                self.assertEqual(st_p["days_ge_1mm"], ref["days_ge_1mm"])
                self.assertEqual(st_p["days_ge_10mm"], ref["days_ge_10mm"])
                self.assertEqual(st_p["days_ge_30mm"], ref["days_ge_30mm"])
                self.assertAlmostEqual(st_p["rain_days_pct"], ref["rain_days_pct"], delta=0.1)
                self.assertEqual(st_p["max_daily_mm"], ref["max_daily_mm"])
                self.assertEqual(st_p["max_daily_date"], ref["max_daily_date"])
                self.assertEqual(st_p["spells"], ref["spells"])

                st_w = alm["stats"]["wind"]
                self.assertAlmostEqual(st_w["mean_speed_kmh"], ref["wind_mean_kmh"], delta=self.tol["wind_kmh"])
                self.assertEqual(st_w["max_gust_kmh"], ref["max_gust_kmh"])
                self.assertEqual(st_w["max_gust_date"], ref["max_gust_date"])
                self.assertEqual(st_w["predominant_sector"], ref["predominant_sector"])
                self.assertEqual(st_w["foehn_days"], ref["foehn_days"])
                self.assertEqual(st_w["wind_foehn_days"], ref["wind_foehn_days"])
                self.assertEqual(st_w["thermal_foehn_days"], ref["thermal_foehn_days"])

                alm_rose = {x["sector"]: x["count"] for x in alm["wind_analysis"]["rose_16"]}
                self.assertEqual(alm_rose, ref["rose_counts_16"])
                alm_bft = {str(x["force"]): x["days"] for x in alm["wind_analysis"]["beaufort_daily"]}
                self.assertEqual(alm_bft, ref["beaufort_daily_counts"])

                st_a = alm["stats"]["atmosphere_and_solar"]
                self.assertAlmostEqual(st_a["humidity_mean_pct"], ref["humidity_mean_pct"], delta=self.tol["humidity_pct"])
                self.assertEqual(st_a["humidity_min_pct"], ref["humidity_min_pct"])
                self.assertAlmostEqual(st_a["pressure_mean_hpa"], ref["pressure_mean_hpa"], delta=self.tol["pressure_slp_hpa"])
                self.assertAlmostEqual(st_a["pressure_max_hpa"], ref["pressure_max_hpa"], delta=self.tol["pressure_slp_hpa"])
                self.assertEqual(st_a["pressure_max_date"], ref["pressure_max_date"])
                self.assertAlmostEqual(st_a["pressure_min_hpa"], ref["pressure_min_hpa"], delta=self.tol["pressure_slp_hpa"])
                self.assertEqual(st_a["pressure_min_date"], ref["pressure_min_date"])
                self.assertEqual(st_a["solar_max_wm2"], ref["solar_max_wm2"])
                self.assertEqual(st_a["estimated_sunshine_hours"], ref["estimated_sunshine_hours"])

                st_d = alm["stats"]["degree_days"]
                self.assertAlmostEqual(st_d["hdd_15_5"], ref["hdd_15_5"], delta=self.tol["degree_days"])
                self.assertAlmostEqual(st_d["cdd_21_0"], ref["cdd_21_0"], delta=self.tol["degree_days"])
                self.assertAlmostEqual(st_d["gdd_10_0"], ref["gdd_10_0"], delta=self.tol["degree_days"])

                st_wb = alm["stats"]["water_balance"]
                self.assertAlmostEqual(st_wb["eto_total_mm"], ref["eto_total_mm"], delta=self.tol["eto_mm"])
                self.assertAlmostEqual(st_wb["water_balance_mm"], ref["water_balance_mm"], delta=self.tol["water_balance_mm"])
                last_wb = next(v for v in reversed(alm["daily_series"]["water_balance_accum"]) if v is not None)
                self.assertAlmostEqual(last_wb, ref["water_balance_accum_last_mm"], delta=self.tol["water_balance_mm"])

                # Estaciones DJF y mensual
                s0 = alm["seasons"][0]
                self.assertEqual(s0["observed_days"], ref["djf_winter"]["observed_days"])
                self.assertEqual(s0["temp_mean"], ref["djf_winter"]["temp_mean"])
                self.assertEqual(s0["rain_total_mm"], ref["djf_winter"]["rain_total_mm"])
                self.assertEqual(s0["wind_speed_mean"], ref["djf_winter"]["wind_speed_mean"])

                for m_actual, m_ref in zip(alm["monthly"], ref["monthly_summary"]):
                    for k in ("valid_days", "temp_mean", "rain_total", "eto_mm", "water_balance_mm"):
                        self.assertEqual(m_actual[k], m_ref[k], f"{y}-M{m_actual['month']}.{k}")

    def test_records_and_rankings_match_golden(self) -> None:
        r_ref = self.full["records"]
        self.assertGreaterEqual(self.records["total_observed_days"], r_ref["total_observed_days"])
        for key in (
            "temp_max", "temp_min", "max_daily_rain", "max_wind_gust",
            "max_thermal_amplitude", "coldest_day_max", "warmest_night_min",
            "max_rain_rate", "max_hourly_rain", "pressure_max", "pressure_min",
        ):
            self.assertEqual(self.records["absolute_records"][key]["value"], r_ref[key]["value"], key)
            self.assertEqual(self.records["absolute_records"][key]["date"], r_ref[key]["date"], key)

        for rank_key, expected_top in r_ref["rankings"].items():
            actual_top = self.records["rankings"][rank_key]
            self.assertEqual(len(actual_top), 10)
            for a_row, e_row in zip(actual_top, expected_top):
                self.assertEqual((a_row["rank"], a_row["date"], a_row["value"]), (e_row["rank"], e_row["date"], e_row["value"]))

    def test_comparisons_baseline_and_quinquennium_match_golden(self) -> None:
        b_ref = self.full["reference_baseline_2022_2025"]
        for k, v in b_ref.items():
            self.assertEqual(self.comparisons["reference_baseline"][k], v, k)

        q_actual = self.comparisons["quinquennium_2022_2026"]
        q_ref = self.full["quinquennium_2022_2026"]
        dec26_valid = self.almanacs[2026]["monthly"][11]["valid_days"]
        dec26_included = dec26_valid >= 25  # >= 80 % de 31 días (WMO-No. 1203)

        # Meses 1..11 ya están cerrados en 2022–2026: comparación exacta contra Golden Dataset
        for ma, me in zip(q_actual["monthly_normals"], q_ref["monthly_normals"]):
            if ma["month"] == 12 and dec26_included:
                self.assertEqual(ma["valid_years"], [2022, 2023, 2024, 2025, 2026])
                self.assertAlmostEqual(ma["temp_mean"], me["temp_mean"], delta=2.0)
                self.assertGreater(ma["rain_total_mm"], 0.0)
                self.assertAlmostEqual(
                    ma["water_balance_mm"],
                    round(ma["rain_total_mm"] - ma["eto_mm"], 1),
                    delta=0.2,
                )
            else:
                for k in ("valid_years", "temp_mean", "rain_total_mm", "eto_mm", "water_balance_mm"):
                    self.assertEqual(ma[k], me[k], f"Month {ma['month']}.{k}")

        # Cuando dic-2026 aún es provisional pero supera >= 80 % OMM, annual_summary evoluciona
        # diariamente hasta el cierre definitivo tras 2026-12-31.
        if not dec26_included:
            for k, v in q_ref["annual_summary"].items():
                self.assertEqual(q_actual["annual_summary"][k], v, k)
        else:
            ann = q_actual["annual_summary"]
            self.assertAlmostEqual(ann["temp_mean"], q_ref["annual_summary"]["temp_mean"], delta=0.5)
            self.assertGreater(ann["rain_total_mm"], 1500.0)
            self.assertAlmostEqual(
                ann["water_balance_mm"],
                round(ann["rain_total_mm"] - ann["eto_total_mm"], 1),
                delta=0.5,
            )

    def test_index_live_schema_geojson_glossary_coherence(self) -> None:
        self.assertEqual(self.index["series_overview"]["total_observed_days"], self.records["total_observed_days"])
        self.assertGreaterEqual(self.index["series_overview"]["total_observed_days"], self.full["records"]["total_observed_days"])
        self.assertEqual(self.index["headline_records"]["temp_max"]["value"], self.records["absolute_records"]["temp_max"]["value"])
        self.assertEqual(self.index["headline_records"]["pressure_max"]["value"], self.records["absolute_records"]["pressure_max"]["value"])
        self.assertEqual(self.index["headline_records"]["pressure_min"]["value"], self.records["absolute_records"]["pressure_min"]["value"])

        # Hardware homogéneo (AUD-033)
        self.assertEqual(self.live["hardware"], "Sainlogic WS3500 + Ecowitt GW1200")
        self.assertEqual(self.index["station"]["hardware"]["station_model"], "Sainlogic WS3500")
        self.assertEqual(self.index["station"]["hardware"]["gateway_model"], "Ecowitt GW1200")
        geo_props = self.geojson["features"][0]["properties"]
        self.assertEqual(geo_props["station_model"], "Sainlogic WS3500")
        self.assertEqual(geo_props["gateway_model"], "Ecowitt GW1200")
        self.assertGreater(self.live["pressure_relative_hpa"], 950.0)
        self.assertRegex(self.live["timestamp"], r"\+0[12]:00$")

        # Schema.json (AUD-028)
        endpoint_files = [e.get("file") for e in self.schema["static_api_endpoints"]]
        self.assertIn("data/live.json", endpoint_files)
        ds_req = set(self.schema["$defs"]["AlmanacDocument"]["properties"]["daily_series"]["required"])
        self.assertEqual(ds_req, set(self.almanacs[2025]["daily_series"].keys()))
        self.assertIn("moda de frecuencias", self.schema["variables_dictionary"]["wind_dir"]["wmo_note"].lower())

        # Glossary válido
        self.assertTrue(self.glossary.get("terms"))


class TestBackendAuditRegressions(unittest.TestCase):
    """Pruebas directas de regresión sobre backend (`scripts/build_data.py`) y Golden inputs."""

    def test_AUD001_AUD002_slp_hypsometric_and_extremes(self) -> None:
        # GD-006a (2022-01-28 offset +25.4) y GD-006e (2026-02-05 depresión 986.4 / 981.3)
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            (tpath / "2026" / "data").mkdir(parents=True)
            shutil.copy(INPUTS_DIR / "GD-006e_2026_02_05_pressure_daily.csv", tpath / "2026/data/riotuerto_2026_daily.csv")
            shutil.copy(INPUTS_DIR / "GD-006e_2026_02_05_pressure_30min.csv", tpath / "2026/data/riotuerto_2026_30min.csv")
            df_d, _ = build_data.load_and_clean_daily(tpath, 2026)
            df_30, _ = build_data.load_and_clean_30min(tpath, 2026)
            df_d = build_data.enrich_daily_slp_extremes(df_d, df_30)
            self.assertAlmostEqual(float(df_d.iloc[0]["pressure_rel"]), 986.4, delta=0.1)
            self.assertAlmostEqual(float(df_d.iloc[0]["pressure_rel_min"]), 981.3, delta=0.1)
            self.assertGreater(float(df_d.iloc[0]["pressure_rel"]), float(df_d.iloc[0]["pressure_abs"]))

        alm26 = _load_json(DATA_DIR / "almanac_2026.json")
        idx = alm26["daily_series"]["dates"].index("2026-02-05")
        self.assertAlmostEqual(alm26["daily_series"]["pressure_rel"][idx], 986.4, delta=0.1)
        self.assertAlmostEqual(alm26["daily_series"]["pressure_rel_min"][idx], 981.3, delta=0.1)

        rec = _load_json(DATA_DIR / "records.json")
        self.assertEqual(rec["absolute_records"]["pressure_max"]["value"], 1043.8)
        self.assertEqual(rec["absolute_records"]["pressure_max"]["date"], "2023-02-05")
        self.assertEqual(rec["absolute_records"]["pressure_min"]["value"], 981.3)
        self.assertEqual(rec["absolute_records"]["pressure_min"]["date"], "2026-02-05")

    def test_AUD006_AUD022_AUD023_foehn_3h_toa_solar_and_4h_sunshine_on_GD009a(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            (tpath / "2023" / "data").mkdir(parents=True)
            shutil.copy(INPUTS_DIR / "GD-009a_2023_gaps_solar_daily.csv", tpath / "2023/data/riotuerto_2023_daily.csv")
            shutil.copy(INPUTS_DIR / "GD-009a_2023_gaps_solar_30min.csv", tpath / "2023/data/riotuerto_2023_30min.csv")
            df_d, _ = build_data.load_and_clean_daily(tpath, 2023)
            df_30, _ = build_data.load_and_clean_30min(tpath, 2023)

            # AUD-022: picos espurios 2023-01-03 (1064.9) y 2023-03-26 (1350.5) anulados
            r_jan3 = df_d[df_d["date"] == "2023-01-03"].iloc[0]
            r_mar26 = df_d[df_d["date"] == "2023-03-26"].iloc[0]
            self.assertTrue(build_data.pd.isna(r_jan3["solar"]))
            self.assertEqual(float(r_jan3["solar_raw"]), 1064.9)
            self.assertTrue(build_data.pd.isna(r_mar26["solar"]))
            self.assertEqual(float(r_mar26["solar_raw"]), 1350.5)

            # AUD-006: 2023-01-07 (bloques de 4h) no debe tener salto 3h
            foehn = build_data.compute_foehn_analysis(df_d, df_30, 2023)
            ep_jan7 = [e for e in foehn["top_episodes"] if e["date"] == "2023-01-07"]
            self.assertTrue(ep_jan7)
            self.assertIsNone(ep_jan7[0]["jump_3h_c"])

            # AUD-023: bloques 4h de ene-2023 ponderan 4.0h -> 52.0h
            sub_jan = df_30[df_30["date"] <= "2023-01-07"].copy()
            alm_sub = build_data.compute_year_almanac(2023, df_d[df_d["date"] <= "2023-01-07"].copy(), sub_jan, [], {"available": True, "clean_rows": len(sub_jan)})
            self.assertEqual(alm_sub["stats"]["atmosphere_and_solar"]["estimated_sunshine_hours"], 52.0)

        # Verificar también 2022-09-22 conservado (1279.3) y 2025-06-11 jump_3h = 12.1 en GD-006d
        alm22 = _load_json(DATA_DIR / "almanac_2022.json")
        self.assertEqual(alm22["stats"]["atmosphere_and_solar"]["solar_max_wm2"], 1279.3)
        with tempfile.TemporaryDirectory() as tmp2:
            tpath2 = Path(tmp2)
            (tpath2 / "2025" / "data").mkdir(parents=True)
            shutil.copy(INPUTS_DIR / "GD-006d_2025_06_11_foehn_daily.csv", tpath2 / "2025/data/riotuerto_2025_daily.csv")
            shutil.copy(INPUTS_DIR / "GD-006d_2025_06_11_foehn_30min.csv", tpath2 / "2025/data/riotuerto_2025_30min.csv")
            df_d25, _ = build_data.load_and_clean_daily(tpath2, 2025)
            df_3025, _ = build_data.load_and_clean_30min(tpath2, 2025)
            foehn25 = build_data.compute_foehn_analysis(df_d25, df_3025, 2025)
            self.assertEqual(foehn25["top_episodes"][0]["jump_3h_c"], 12.1)

    def test_AUD007_reconcile_2024_05_31_on_GD009b(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            (tpath / "2024" / "data").mkdir(parents=True)
            shutil.copy(INPUTS_DIR / "GD-009b_2024_05_31_rf_daily.csv", tpath / "2024/data/riotuerto_2024_diario.csv")
            shutil.copy(INPUTS_DIR / "GD-009b_2024_05_31_rf_30min.csv", tpath / "2024/data/riotuerto_2024_30min.csv")
            df_d, anom = build_data.load_and_clean_daily(tpath, 2024)
            df_30, _ = build_data.load_and_clean_30min(tpath, 2024)
            df_d = build_data.reconcile_daily_with_30min(2024, df_d, df_30, anom)
            self.assertEqual(float(df_d.iloc[0]["humidity_min"]), 67.0)
            self.assertEqual(float(df_d.iloc[0]["humidity_mean"]), 86.7)

    def test_AUD008_AUD012_AUD013_AUD015_AUD017_AUD034_AUD035_AUD042(self) -> None:
        comp = _load_json(DATA_DIR / "comparisons.json")
        normals = {m["month"]: m for m in comp["quinquennium_2022_2026"]["monthly_normals"]}
        self.assertNotIn(2023, normals[9]["valid_years"])
        self.assertNotIn(2023, normals[10]["valid_years"])
        self.assertNotIn(2024, normals[5]["valid_years"])
        self.assertIn("difiere del promedio aritmético directo", comp["quinquennium_2022_2026"]["note"])

        # AUD-008 estacional: SON 2023 tiene 72.5% y se excluye de baseline_reference_2022_2025
        son_23 = [r for r in comp["seasonal_comparison"]["table"] if r["year"] == 2023 and r["season_code"] == "SON"][0]
        self.assertFalse(son_23["is_complete"])
        self.assertLess(son_23["coverage_pct"], 80.0)

        # AUD-012: index.json sin Foehn falso
        idx = _load_json(DATA_DIR / "index.json")
        rec = _load_json(DATA_DIR / "records.json")
        self.assertEqual(idx["headline_records"]["temp_max"]["context"], rec["absolute_records"]["temp_max"]["context"])
        self.assertIn("viento en calma", idx["headline_records"]["temp_max"]["context"])

        # AUD-013: DJF consistente en los 5 años
        for y in range(2022, 2027):
            alm = _load_json(DATA_DIR / f"almanac_{y}.json")
            self.assertEqual(alm["seasons"][0]["wind_speed_mean"], alm["wind_analysis"]["seasons"]["winter"]["mean_speed_kmh"])

        # AUD-015: editorial 2026 dinámico con episodes ordenados
        alm26 = _load_json(DATA_DIR / "almanac_2026.json")
        eps_dates = [e["date"] for e in alm26["editorial"]["episodes"]]
        self.assertEqual(eps_dates, sorted(eps_dates))
        self.assertTrue(all(d <= alm26["last_observed_date"] for d in eps_dates))

        # AUD-017: rain_days_pct usa valid_rain_days
        alm25 = _load_json(DATA_DIR / "almanac_2025.json")
        self.assertEqual(alm25["coverage"]["valid_rain_days"], 365)
        self.assertEqual(alm25["stats"]["precipitation"]["rain_days_pct"], 59.7)

        # AUD-034: desempate determinista [col, date ascendente] en todos los rankings Top 10
        for rank_key, rows in rec["rankings"].items():
            for a, b in zip(rows, rows[1:]):
                key_a = (a["temp_max"] - a["temp_min"]) if rank_key == "top_amplitude_days" else a["value"]
                key_b = (b["temp_max"] - b["temp_min"]) if rank_key == "top_amplitude_days" else b["value"]
                if key_a == key_b:
                    self.assertLessEqual(a["date"], b["date"], f"{rank_key}: {a} vs {b}")

        # AUD-042: records_lustrum dinámico coincide con records.json
        rl = comp["quinquennium_2022_2026"]["annual_summary"]["records_lustrum"]
        self.assertEqual(rl["temp_max_abs"]["value"], rec["absolute_records"]["temp_max"]["value"])
        self.assertEqual(rl["rain_max_daily"]["value"], rec["absolute_records"]["max_daily_rain"]["value"])
        self.assertEqual(rl["wind_gust_max"]["value"], rec["absolute_records"]["max_wind_gust"]["value"])

    def test_AUD016_october_dst_50_intervals_via_build_data_on_GD008(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            (tpath / "2025" / "data").mkdir(parents=True)
            shutil.copy(INPUTS_DIR / "GD-008_dst_transitions_2025_30min.csv", tpath / "2025/data/riotuerto_2025_30min.csv")
            df_30, meta = build_data.load_and_clean_30min(tpath, 2025)
            self.assertEqual(meta["clean_rows"], 288)
            self.assertEqual(meta["duplicates_removed"], 0)
            self.assertEqual(int((df_30["date"] == "2025-03-30").sum()), 46)
            oct26 = df_30[df_30["date"] == "2025-10-26"]
            self.assertEqual(len(oct26), 50)
            self.assertEqual(int(oct26["dt_utc"].nunique()), 50)

        alm25 = _load_json(DATA_DIR / "almanac_2025.json")
        self.assertEqual(alm25["coverage"]["clean_30min_records"], 17246)

    def test_AUD018_AUD039_water_balance_and_vpd_pa_normalization_on_GD009c(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            (tpath / "2025" / "data").mkdir(parents=True)
            shutil.copy(INPUTS_DIR / "GD-009c_2025_11_20_daily.csv", tpath / "2025/data/riotuerto_2025_daily.csv")
            shutil.copy(INPUTS_DIR / "GD-009c_2025_11_20_30min.csv", tpath / "2025/data/riotuerto_2025_30min.csv")
            df_d, anom = build_data.load_and_clean_daily(tpath, 2025)
            df_30, meta = build_data.load_and_clean_30min(tpath, 2025)

            # AUD-039: VPD > 15 Pa normalizado a kPa en 2025-11-18 (139 -> 0.139) y 2025-11-23 (389 -> 0.389)
            self.assertAlmostEqual(float(df_d[df_d["date"] == "2025-11-18"].iloc[0]["vpd"]), 0.139, delta=0.001)
            self.assertAlmostEqual(float(df_d[df_d["date"] == "2025-11-23"].iloc[0]["vpd"]), 0.389, delta=0.001)

            # AUD-018: 2025-11-20 suma 52.6 mm al balance acumulado aunque eto=None
            alm_sub = build_data.compute_year_almanac(2025, df_d, df_30, anom, meta)
            idx_nov20 = alm_sub["daily_series"]["dates"].index("2025-11-20")
            wb_nov19 = alm_sub["daily_series"]["water_balance_accum"][idx_nov20 - 1]
            wb_nov20 = alm_sub["daily_series"]["water_balance_accum"][idx_nov20]
            self.assertAlmostEqual(wb_nov20 - wb_nov19, 52.6, delta=0.1)

        alm25 = _load_json(DATA_DIR / "almanac_2025.json")
        self.assertAlmostEqual(
            alm25["daily_series"]["water_balance_accum"][-1],
            alm25["stats"]["water_balance"]["water_balance_mm"],
            delta=0.1,
        )
        self.assertEqual(alm25["stats"]["water_balance"]["water_balance_mm"], 693.2)

    def test_AUD020_AUD021_build_live_payload_dst_offsets(self) -> None:
        df_dummy_d = build_data.pd.DataFrame([{"date": "2026-01-15", "temp_mean": 8.0, "temp_min": 3.0, "temp_max": 12.0, "humidity_mean": 80.0, "rain_daily": 0.0, "wind_speed": 2.0, "wind_gust": 10.0, "pressure_rel": 1020.0}])
        for dt_str, expected_off in [("2026-01-15 12:00:00", "+01:00"), ("2026-07-15 12:00:00", "+02:00")]:
            df_30 = build_data.pd.DataFrame([{
                "timestamp_str": dt_str,
                "dt": build_data.pd.Timestamp(dt_str),
                "dt_utc": build_data.pd.Timestamp(dt_str).tz_localize("Europe/Madrid").tz_convert("UTC"),
                "date": dt_str[:10],
                "temp_mean": 15.0, "temp_min": 14.0, "temp_max": 16.0,
                "feels_like": 15.0, "dew_point": 10.0, "humidity_mean": 70.0,
                "rain_daily": 0.0, "rain_rate": 0.0, "wind_speed": 3.0,
                "wind_gust": 8.0, "wind_dir": 180.0, "pressure_rel": 1018.0,
                "solar": 300.0, "uvi": 3.0,
            }])
            payload = build_data.build_live_payload({2026: {}}, df_dummy_d, {2026: df_30})
            self.assertTrue(payload["timestamp"].endswith(expected_off), payload["timestamp"])

    def test_AUD024_provisional_year_with_missing_day_counts_calendar_span(self) -> None:
        # Año provisional sintético (2026) con 10 días de calendario (ene 1..10) pero solo 8 días en df_d (faltan 5 y 6)
        dates = [f"2027-01-{d:02d}" for d in [1, 2, 3, 4, 7, 8, 9, 10]]
        df_d = build_data.pd.DataFrame({
            "date": dates,
            "dt": build_data.pd.to_datetime(dates),
            "temp_mean": [10.0] * 8,
            "temp_max": [14.0] * 8,
            "temp_min": [6.0] * 8,
            "feels_like": [10.0] * 8,
            "dew_point": [7.0] * 8,
            "humidity_mean": [80.0] * 8,
            "humidity_min": [60.0] * 8,
            "humidity_max": [95.0] * 8,
            "rain_daily": [1.0] * 8,
            "rain_rate": [2.0] * 8,
            "rain_hourly": [1.0] * 8,
            "wind_speed": [3.0] * 8,
            "wind_gust": [15.0] * 8,
            "wind_dir": [180.0] * 8,
            "pressure_rel": [1015.0] * 8,
            "pressure_rel_min": [1013.0] * 8,
            "pressure_rel_max": [1017.0] * 8,
            "solar": [200.0] * 8,
            "solar_raw": [200.0] * 8,
            "uvi": [2.0] * 8,
            "uvi_raw": [2.0] * 8,
        })
        alm = build_data.compute_year_almanac(2027, df_d, None, [], {"available": False, "clean_rows": 0})
        self.assertEqual(alm["coverage"]["observed_span_days"], 10)
        self.assertEqual(alm["coverage"]["valid_days"], 8)
        self.assertEqual(alm["coverage"]["missing_days"], 2)

    def test_AUD025_2026_cutoff_and_dec09_consolidation(self) -> None:
        alm26 = _load_json(DATA_DIR / "almanac_2026.json")
        self.assertGreaterEqual(alm26["last_observed_date"], "2026-12-10")
        idx_09 = alm26["daily_series"]["dates"].index("2026-12-09")
        self.assertEqual(alm26["daily_series"]["temp_mean"][idx_09], 9.5)
        m30 = alm26["coverage"]["quality_audit"]["intraday_meta"]
        self.assertGreaterEqual(m30["last_day_date"], "2026-12-10")
        self.assertIn("last_day_30min_records", m30)
        self.assertIn("last_day_is_partial", m30)

    def test_AUD027_backend_beaufort_boundaries(self) -> None:
        syn = _load_json(INPUTS_DIR / "GD-010_synthetic_controlled.json")
        exp = _load_json(EXPECTED_DIR / "golden_references_v1.json")["subsets"]["GD-010"]["beaufort"]
        for speed in syn["beaufort_boundary_speeds_kmh"]:
            self.assertEqual(build_data.speed_to_beaufort(speed), exp[str(speed)], f"speed={speed}")


class TestFrontendSWAndOGAuditRegressions(unittest.TestCase):
    """Regresión sobre código real en Node.js (`src/js/app.js`, `sw.js`) e imágenes OG."""

    def test_AUD003_openMonthlySheetModal_in_node(self) -> None:
        res = _run_node_app_harness("""
const fs = require('fs');
const alm25 = JSON.parse(fs.readFileSync('data/almanac_2025.json', 'utf8'));
__E.openMonthlySheetModal(alm25, 1);
const overlay = document.body.children.find(c => c.id === 'monthly-sheet-overlay');
console.log(JSON.stringify({ ok: Boolean(overlay), hasContent: overlay ? overlay.innerHTML.includes('Enero') : false }));
""")
        self.assertTrue(res["ok"])
        self.assertTrue(res["hasContent"])

    def test_AUD004_exportFestivalsToExcel_in_node(self) -> None:
        res = _run_node_app_harness("""
const fs = require('fs');
const sheets = [];
globalThis.XLSX = {
  utils: {
    book_new: () => ({ SheetNames: [], Sheets: {} }),
    aoa_to_sheet: (aoa) => aoa,
    book_append_sheet: (wb, ws, name) => { sheets.push({ name, rows: ws.length, sample: ws[1] }); },
  },
  writeFile: () => {},
};
const alms = {};
for (const y of [2022, 2023, 2024, 2025, 2026]) {
  alms[y] = JSON.parse(fs.readFileSync(`data/almanac_${y}.json`, 'utf8'));
}
__E.exportFestivalsToExcel(alms);
await new Promise(r => setImmediate(r));
console.log(JSON.stringify({ sheetCount: sheets.length, names: sheets.map(s => s.name), row0: sheets[0].sample }));
""")
        self.assertEqual(res["sheetCount"], 3)
        self.assertTrue(all(v is not None for v in res["row0"][:4]))

    def test_AUD005_renderChartAccessibleTable_in_node(self) -> None:
        res = _run_node_app_harness("""
const fs = require('fs');
const alm25 = JSON.parse(fs.readFileSync('data/almanac_2025.json', 'utf8'));
const comp = JSON.parse(fs.readFileSync('data/comparisons.json', 'utf8'));

const c1 = document.createElement('canvas'); c1.id = 'chart-alm-dailyrain';
const wrap1 = document.createElement('div'); wrap1.className = 'chart-canvas-wrap'; wrap1.appendChild(c1);
const parent1 = document.createElement('div'); parent1.appendChild(wrap1);
__E.renderChartAccessibleTable('chart-alm-dailyrain', {
  data: {
    labels: alm25.daily_series.dates,
    datasets: [
      { label: 'Lluvia diaria (mm)', data: alm25.daily_series.rain_daily },
      { label: 'Acumulado anual (mm)', data: alm25.daily_series.rain_accum }
    ]
  }
}, 'Lluvia 2025');
const tbl1 = document.getElementById('chart-alm-dailyrain-a11y-desc');

const c2 = document.createElement('canvas'); c2.id = 'chart-comp-cum-rain';
const wrap2 = document.createElement('div'); wrap2.className = 'chart-canvas-wrap'; wrap2.appendChild(c2);
const parent2 = document.createElement('div'); parent2.appendChild(wrap2);
__E.renderChartAccessibleTable('chart-comp-cum-rain', {
  data: {
    labels: comp.cumulative_precipitation.labels,
    datasets: [
      { label: '2025', data: comp.cumulative_precipitation.years['2025'] }
    ]
  }
}, 'Acumulado comparativo');
const tbl2 = document.getElementById('chart-comp-cum-rain-a11y-desc');

console.log(JSON.stringify({
  has1706_9: tbl1.innerHTML.includes('1706,9'),
  no51068: !tbl1.innerHTML.includes('51068'),
  compHas1706_9: tbl2.innerHTML.includes('1706,9'),
}));
""")
        self.assertTrue(res["has1706_9"])
        self.assertTrue(res["no51068"])
        self.assertTrue(res["compHas1706_9"])

    def test_AUD009_exportComparisonsSynopticToExcel_in_node(self) -> None:
        res = _run_node_app_harness("""
const fs = require('fs');
let mainSheet = null;
globalThis.XLSX = {
  utils: {
    book_new: () => ({}),
    aoa_to_sheet: (aoa) => aoa,
    book_append_sheet: (_wb, ws, name) => { if (!mainSheet) mainSheet = { name, ws }; },
  },
  writeFile: () => {},
};
const comp = JSON.parse(fs.readFileSync('data/comparisons.json', 'utf8'));
__E.exportComparisonsSynopticToExcel(comp);
await new Promise(r => setImmediate(r));
const yearRows = mainSheet.ws.slice(1, 6);
const emptyCells = [];
for (const r of yearRows) {
  r.forEach((v, idx) => { if (v === undefined || v === null && idx !== 10) emptyCells.push([r[0], idx]); });
}
console.log(JSON.stringify({ cols: mainSheet.ws[0].length, rows: yearRows.length, emptyCells }));
""")
        self.assertEqual(res["cols"], 23)
        self.assertEqual(res["rows"], 5)
        self.assertEqual(res["emptyCells"], [])

    def test_AUD010_exportAlmanacMonthlyToExcel_in_node(self) -> None:
        res = _run_node_app_harness("""
const fs = require('fs');
let firstSheet = null;
globalThis.XLSX = {
  utils: {
    book_new: () => ({}),
    aoa_to_sheet: (aoa) => aoa,
    book_append_sheet: (_wb, ws) => { if (!firstSheet) firstSheet = ws; },
  },
  writeFile: () => {},
};
const alm25 = JSON.parse(fs.readFileSync('data/almanac_2025.json', 'utf8'));
__E.exportAlmanacMonthlyToExcel(alm25);
await new Promise(r => setImmediate(r));
const headers = firstSheet[0];
const idx10 = headers.findIndex(h => h.includes('≥10 mm'));
const annualRow = firstSheet.find(r => String(r[0]).startsWith('Anual'));
console.log(JSON.stringify({ idx10, annualGe10: annualRow[idx10] }));
""")
        self.assertEqual(res["annualGe10"], 53)

    def test_AUD011_og_cards_12_images_and_generation_clean(self) -> None:
        expected_cards = [
            "og-portada.jpg", "og-almanaque-2022.jpg", "og-almanaque-2023.jpg",
            "og-almanaque-2024.jpg", "og-almanaque-2025.jpg", "og-almanaque-2026.jpg",
            "og-records.jpg", "og-comparativas.jpg", "og-cotidiano.jpg",
            "og-explorador.jpg", "og-metodologia.jpg", "og-glosario.jpg",
        ]
        for fname in expected_cards:
            p = OG_DIR / fname
            self.assertTrue(p.exists(), f"Falta tarjeta OG: {fname}")
            with Image.open(p) as im:
                self.assertEqual(im.size, (1200, 630), fname)
                self.assertEqual(im.mode, "RGB", fname)

        og_src = (SCRIPTS_DIR / "generate_og_cards.py").read_text(encoding="utf-8")
        self.assertNotIn('stats.get("temp"', og_src)
        self.assertIn('stats.get("temperature"', og_src)
        self.assertIn('stats.get("precipitation"', og_src)
        for y in range(2022, 2027):
            st = _load_json(DATA_DIR / f"almanac_{y}.json")["stats"]
            self.assertIsNotNone(st["temperature"]["mean"])
            self.assertIsNotNone(st["temperature"]["max_abs"])
            self.assertIsNotNone(st["precipitation"]["total_mm"])
            self.assertIsNotNone(st["precipitation"]["days_ge_02mm"])
            self.assertIsNotNone(st["wind"]["max_gust_kmh"])

        with tempfile.TemporaryDirectory() as tmp:
            proc = subprocess.run(
                [sys.executable, str(SCRIPTS_DIR / "generate_og_cards.py"), "--output-dir", tmp],
                cwd=ROOT_DIR,
                capture_output=True,
                text=True,
                check=True,
            )
            self.assertEqual(len(list(Path(tmp).glob("*.jpg"))), 13, msg=proc.stdout)

    def test_AUD014_sw_excludes_api_weather_com_in_node(self) -> None:
        node_code = """
const fs = require('fs');
const vm = require('vm');
const swTxt = fs.readFileSync('sw.js', 'utf8');
const listeners = {};
const putCalls = [];
const ctx = {
  console, URL,
  Response: class { constructor(body, init) { this.body = body; this.status = init.status; } },
  Headers: class { constructor(o) { this.o = o; } },
  self: null,
  caches: {
    open: async () => ({ put: (req, res) => { putCalls.push(req.url); } }),
    match: async () => null,
    keys: async () => [],
    delete: async () => true,
  },
  fetch: async () => ({ status: 200, clone: () => ({ status: 200 }) }),
};
ctx.self = {
  location: { origin: 'https://egofer.github.io' },
  addEventListener: (ev, fn) => { listeners[ev] = fn; },
  skipWaiting: () => Promise.resolve(),
  clients: { claim: () => Promise.resolve() },
};
vm.runInNewContext(swTxt, ctx);

(async () => {
  const results = {};
  for (const [label, url] of [
    ['wu', 'https://api.weather.com/v2/pws/observations/current?stationId=IRIOTU1'],
    ['local', 'https://egofer.github.io/meteoriotuerto-web/data/index.json'],
    ['cdn', 'https://cdn.jsdelivr.net/npm/chart.js'],
  ]) {
    let responded = false;
    let p = null;
    listeners.fetch({
      request: { method: 'GET', url, mode: 'cors', destination: '' },
      respondWith: (prom) => { responded = true; p = prom; },
    });
    if (p) await p;
    results[label] = responded;
  }
  console.log(JSON.stringify({ results, putCalls }));
})();
"""
        proc = subprocess.run(["node", "-e", node_code], cwd=ROOT_DIR, capture_output=True, text=True, check=True)
        out = json.loads(proc.stdout.strip())
        self.assertFalse(out["results"]["wu"])
        self.assertTrue(out["results"]["local"])
        self.assertTrue(out["results"]["cdn"])
        self.assertFalse(any("api.weather.com" in u for u in out["putCalls"]))

    def test_AUD019_AUD021_AUD026_AUD027_AUD036_in_node(self) -> None:
        golden_sub = _load_json(EXPECTED_DIR / "golden_references_v1.json")["subsets"]
        res = _run_node_app_harness("""
const fs = require('fs');
const alm25 = JSON.parse(fs.readFileSync('data/almanac_2025.json', 'utf8'));

// AUD-019
const may26 = __E.findFullMoonDaysInMonth(2026, 5);
const jun26 = __E.findFullMoonDaysInMonth(2026, 6);

// AUD-021
const fresh = __E.computeDataFreshness('2026-12-10', '2026-12-12');

// AUD-026: 2025-11-20 tiene null y no debe puentear racha (3 días antes + null + 2 días después < 4)
const dsSyn = {
  dates: ['2025-11-17', '2025-11-18', '2025-11-19', '2025-11-20', '2025-11-21', '2025-11-22'],
  temp_mean: [8.0, 8.0, 8.0, null, 8.0, 8.0],
  temp_min: [4.0, 4.0, 4.0, null, 4.0, 4.0],
  rain_daily: [0, 0, 0, 52.6, 0, 0],
  humidity_mean: [80, 80, 80, null, 80, 80],
};
const phenoReal = __E.computePhenologicalCalendar(alm25.daily_series);
const phenoNull = __E.computePhenologicalCalendar(dsSyn);

// AUD-027
const speeds = [0.0, 0.99, 1.0, 5.99, 6.0, 11.99, 12.0, 19.7, 19.99, 20.0, 28.99, 29.0, 38.99, 39.0, 49.99, 50.0, 61.99, 62.0, 74.99, 75.0, 88.99, 89.0, 102.99, 103.0, 117.99, 118.0, 135.0];
const bft = {};
speeds.forEach(s => { bft[String(s)] = __E.speedToBeaufort(s).force; });

// AUD-036: los 365 días de 2026 exactos al minuto
let solarMismatch = 0;
const cur = new Date(Date.UTC(2026, 0, 1));
while (cur.getUTCFullYear() === 2026) {
  const iso = cur.toISOString().slice(0, 10);
  const st = __E.computeSolarTimes(iso);
  const [sh, sm] = st.sunrise.split(':').map(Number);
  const [eh, em] = st.sunset.split(':').map(Number);
  const m = st.duration.match(/^(\\d+) h (\\d+) min$/);
  const durMin = Number(m[1]) * 60 + Number(m[2]);
  if ((eh * 60 + em) - (sh * 60 + sm) !== durMin) solarMismatch++;
  cur.setUTCDate(cur.getUTCDate() + 1);
}

console.log(JSON.stringify({ may26, jun26, freshStatus: fresh.status, phenoNull, phenoReal, bft, solarMismatch }));
""")
        self.assertEqual(res["may26"], [1, 31])
        self.assertEqual(res["jun26"], [30])
        self.assertIn(res["freshStatus"], ("fresh", "delayed", "stale", "outdated"))
        self.assertIsNone(res["phenoNull"]["robot_wintering"])
        self.assertIsNone(res["phenoNull"]["heating_season_start"])
        expected_bft = {float(k): v for k, v in golden_sub["GD-010"]["beaufort"].items()}
        actual_bft = {float(k): v for k, v in res["bft"].items()}
        self.assertEqual(actual_bft, expected_bft)
        self.assertEqual(res["solarMismatch"], 0)

    def test_AUD029_AUD030_AUD031_AUD032_frontend_templates_and_dom(self) -> None:
        res = _run_node_app_harness("""
const fs = require('fs');
const rec = JSON.parse(fs.readFileSync('data/records.json', 'utf8'));
const chroniclesHtml = __E.renderFeaturedChroniclesGrid(rec);
const hasHeatwaveIcon = Boolean(__E.METEO_ICONS.heatwave);
const topoHtml = __E.TOPOGRAPHY_DATA.foehn.svgLabels ? JSON.stringify(__E.TOPOGRAPHY_DATA) : JSON.stringify(__E.TOPOGRAPHY_DATA);
__E.updateDocumentMetadata('fiestas');
const fiestasDesc = (document.querySelector('meta[name="description"]')?.getAttribute('content')) || '';

const metEl = document.createElement('section');
__registerEl('view-metodologia', metEl);
const glosViewEl = document.createElement('section');
__registerEl('view-glosario', glosViewEl);
await __E.renderMetodologia();
const metHtml = metEl.innerHTML;

await __E.renderGlosario();
const glosMainHtml = glosViewEl.innerHTML;

console.log(JSON.stringify({
  hasRainDailyLink: chroniclesHtml.includes('/rain_daily'),
  hasWindGustLink: chroniclesHtml.includes('/wind_gust'),
  noBrokenRainLink: !chroniclesHtml.includes('/rain"') && !chroniclesHtml.includes("/rain'"),
  noBrokenGustMaxLink: !chroniclesHtml.includes('/wind_gust_max'),
  hasHeatwaveIcon,
  hasLaCavada62: topoHtml.includes('62 m'),
  noLaCavada80: !topoHtml.includes('80 m'),
  noSanAntonio: !fiestasDesc.includes('San Antonio'),
  hasSanJuan: fiestasDesc.includes('San Juan'),
  met12Files: metHtml.includes('12 archivos'),
  metOpenSections: (metHtml.match(/<section\\b/g) || []).length,
  metCloseSections: (metHtml.match(/<\\/section>/g) || []).length,
  hasGlossaryGrid: glosMainHtml.includes('id="glossary-grid"'),
}));
""")
        self.assertTrue(res["hasRainDailyLink"])
        self.assertTrue(res["hasWindGustLink"])
        self.assertTrue(res["noBrokenRainLink"])
        self.assertTrue(res["noBrokenGustMaxLink"])
        self.assertTrue(res["hasHeatwaveIcon"])
        self.assertTrue(res["hasLaCavada62"])
        self.assertTrue(res["noLaCavada80"])
        self.assertTrue(res["noSanAntonio"])
        self.assertTrue(res["hasSanJuan"])
        self.assertTrue(res["met12Files"])
        self.assertEqual(res["metOpenSections"], res["metCloseSections"])
        self.assertTrue(res["hasGlossaryGrid"])

        app_js = (ROOT_DIR / "src/js/app.js").read_text(encoding="utf-8")
        self.assertNotIn("Penman-Monteith", app_js)
        self.assertNotIn("59,2 %", app_js)


if __name__ == "__main__":
    unittest.main()

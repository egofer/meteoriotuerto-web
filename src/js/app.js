/**
 * ============================================================================
 * MeteoRiotuerto — Almanaque meteorológico y climatológico digital (app.js)
 * ============================================================================
 * Controlador de vistas, carga progresiva de productos JSON, formateo español,
 * gráficos interactivos con Chart.js y exportación de datos.
 * ============================================================================
 */

'use strict';

(function () {
  /* ------------------------------------------------------------------------
   * Estado en memoria y caché de productos JSON
   * ------------------------------------------------------------------------ */
  const STATE = {
    theme: document.documentElement.getAttribute('data-theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
    route: 'portada',
    selectedYear: 2025,
    onThisDay: null, // { month: 1..12, day: 1..31 }
    calendarMode: 'rain', // 'rain' | 'temp'
    windRoseMode: 'polar', // 'polar' | 'bar'
    windRoseFilter: 'annual', // 'annual' | 'winter' | 'spring' | 'summer' | 'autumn' | '1'..'12'
    include2026InComparisons: false,
    recordsRankingKey: 'top_hottest_days',
    explorer: {
      variable: 'temp_mean',
      variable2: 'none', // EVO-036: 'none' | variable key secundaria para modo dual
      chartMode: 'single', // EVO-036: 'single' | 'multiannual' | 'dual'
      yearFilter: 'all',
      dateFrom: '2022-01-01',
      dateTo: '',
      aggregation: 'daily', // 'daily' | 'monthly'
      episodeFilter: 'all',
      searchQuery: '',
      page: 1,
      pageSize: 30,
    },
    glossary: {
      categoryFilter: 'all',
      searchQuery: '',
    },
    headToHead: {
      mode: 'yearly', // 'yearly' | 'monthly'
      yearA: 2023,
      monthA: 8,
      yearB: 2025,
      monthB: 8,
    },
    seasonal: {
      seasonFilter: 'all', // 'all' | 'winter' | 'spring' | 'summer' | 'autumn'
      metric: 'temp', // 'temp' | 'rain' | 'extremes' | 'foehn'
    },
    episodes: {
      filterType: 'all', // 'all' | 'heatwave' | 'coldwave' | 'wet_spell' | 'dry_spell' | 'foehn_spell'
      yearFilter: 'all', // 'all' | '2022' | '2023' | '2024' | '2025' | '2026'
      searchQuery: '',
      viewMode: 'table', // 'table' | 'cards'
    },
    cotidianoTab: 'labores',
    cotidianoYear: 2025,
    festivalSelectedId: 'san_juan',
    liveWeather: null,
    liveWeatherLastFetch: 0,
    cache: {
      index: null,
      records: null,
      comparisons: null,
      glossary: null,
      almanacs: {}, // { 2022: {...}, ... }
    },
    charts: {}, // Instancias activas de Chart.js
  };

  const MONTH_NAMES_ES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
  ];
  const MONTH_FULL_ES = MONTH_NAMES_ES;
  const MONTH_SHORT_ES = [
    'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
    'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
  ];

  // EVO-044 / EVO-047: Mapeo canónico de numeración de volúmenes de archivo histórico
  const YEAR_TOMES = {
    2022: 'TOMO I',
    2023: 'TOMO II',
    2024: 'TOMO III',
    2025: 'TOMO IV',
    2026: 'TOMO V',
    2027: 'TOMO VI',
  };

  function getAvailableYears() {
    return STATE.cache.index?.series_overview?.years_available || [2022, 2023, 2024, 2025, 2026, 2027];
  }

  function isProvisionalYear(year) {
    const prov = STATE.cache.index?.series_overview?.provisional_years || [2027];
    return prov.includes(Number(year));
  }

  const EXPLORER_VARIABLES = {
    temp_mean: { label: 'Temperatura media diaria', unit: '°C', dec: 1, color: '#1b4332', type: 'line', agg: 'mean' },
    temp_max: { label: 'Temperatura máxima diaria', unit: '°C', dec: 1, color: '#c2410c', type: 'line', agg: 'max' },
    temp_min: { label: 'Temperatura mínima diaria', unit: '°C', dec: 1, color: '#0e7490', type: 'line', agg: 'min' },
    temp_amp: { label: 'Amplitud térmica diaria', unit: '°C', dec: 1, color: '#b45309', type: 'line', agg: 'mean' },
    rain_daily: { label: 'Precipitación diaria', unit: 'mm', dec: 1, color: '#0369a1', type: 'bar', agg: 'sum' },
    wind_gust: { label: 'Racha máxima de viento', unit: 'km/h', dec: 1, color: '#0f766e', type: 'line', agg: 'max' },
    wind_speed: { label: 'Velocidad media del viento', unit: 'km/h', dec: 1, color: '#2d6a4f', type: 'line', agg: 'mean' },
    humidity_mean: { label: 'Humedad relativa media', unit: '%', dec: 1, color: '#0284c7', type: 'line', agg: 'mean' },
    pressure_rel: { label: 'Presión atmosférica media', unit: 'hPa', dec: 1, color: '#475569', type: 'line', agg: 'mean' },
    solar_max: { label: 'Radiación solar máxima diaria', unit: 'W/m²', dec: 1, color: '#d97706', type: 'line', agg: 'max' },
  };

  /* ------------------------------------------------------------------------
   * Utilidades de formato numérico y fechas en español
   * ------------------------------------------------------------------------ */
  function roundNum(val, dec = 1) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) {
      return null;
    }
    return Number(Number(val).toFixed(dec));
  }

  function fmtNum(val, decimals = 1, suffix = '') {
    if (val === null || val === undefined || Number.isNaN(Number(val))) {
      return '—';
    }
    const formatted = Number(val).toLocaleString('es-ES', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    return suffix ? `${formatted} ${suffix}` : formatted;
  }

  function fmtSignNum(val, decimals = 1, suffix = '') {
    if (val === null || val === undefined || Number.isNaN(Number(val))) {
      return '—';
    }
    const num = Number(val);
    const sign = num > 0 ? '+' : '';
    return sign + fmtNum(num, decimals, suffix);
  }

  function fmtDateES(isoDate, longFormat = true) {
    if (!isoDate || typeof isoDate !== 'string') return '—';
    const parts = isoDate.slice(0, 10).split('-');
    if (parts.length !== 3) return isoDate;
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    if (!longFormat) {
      return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
    }
    return `${d} de ${MONTH_NAMES_ES[m - 1].toLowerCase()} de ${y}`;
  }

  function fmtDateShortMonth(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return '—';
    const parts = isoDate.slice(0, 10).split('-');
    if (parts.length !== 3) return isoDate;
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    return `${d} ${MONTH_SHORT_ES[m - 1].toLowerCase()}.`;
  }

  function fmtDateLinkES(isoDate, longFormat = true, useShortMonth = false) {
    if (!isoDate || typeof isoDate !== 'string') return '—';
    const cleanIso = isoDate.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanIso)) return escapeHtml(isoDate);
    const label = useShortMonth ? fmtDateShortMonth(cleanIso) : fmtDateES(cleanIso, longFormat);
    return `<a href="#dia/${cleanIso}" class="date-link" title="Consultar todos los datos del ${fmtDateES(cleanIso)}">${label}</a>`;
  }

  /* ------------------------------------------------------------------------
   * EVO-039: Sensor de frescura y telemetría de consolidación de datos
   * ------------------------------------------------------------------------ */
  function computeDataFreshness(lastConsolidatedDate, generatedAt) {
    if (!lastConsolidatedDate || typeof lastConsolidatedDate !== 'string') {
      return {
        status: 'unknown',
        badgeText: 'Cierre no disponible',
        badgeClass: 'freshness-unknown',
        dotText: '?',
        label: 'Sin fecha de consolidación registrada.',
        daysDelay: 0,
      };
    }
    const parts = lastConsolidatedDate.slice(0, 10).split('-');
    if (parts.length !== 3) {
      return {
        status: 'unknown',
        badgeText: lastConsolidatedDate,
        badgeClass: 'freshness-unknown',
        dotText: '?',
        label: 'Fecha no estandarizada.',
        daysDelay: 0,
      };
    }
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10) - 1;
    const d = parseInt(parts[2], 10);
    const lastDate = new Date(Date.UTC(y, m, d));
    const madridToday = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
    const [ny, nm, nd] = madridToday.split('-').map(Number);
    const nowUTC = new Date(Date.UTC(ny, nm - 1, nd));
    const diffMs = nowUTC.getTime() - lastDate.getTime();
    const diffDays = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));

    const dateShort = fmtDateES(lastConsolidatedDate, false);

    if (diffDays <= 2) {
      return {
        status: 'fresh',
        badgeText: `Consolidado: ${dateShort} · Al día`,
        badgeClass: 'freshness-fresh',
        dotText: '●',
        label: `Datos consolidados al día con cierre ${dateShort} (${diffDays} día${diffDays === 1 ? '' : 's'} de antigüedad).`,
        daysDelay: diffDays,
        lastConsolidatedDate,
        generatedAt: generatedAt || '',
      };
    }
    if (diffDays <= 4) {
      return {
        status: 'delayed',
        badgeText: `Consolidado: ${dateShort} · Demora ${diffDays}d`,
        badgeClass: 'freshness-delayed',
        dotText: '●',
        label: `Sincronización demorada: último cierre ${dateShort} (${diffDays} días pendientes de consolidación).`,
        daysDelay: diffDays,
        lastConsolidatedDate,
        generatedAt: generatedAt || '',
      };
    }
    return {
      status: 'stale',
      badgeText: `Consolidado: ${dateShort} · Retraso ${diffDays}d`,
      badgeClass: 'freshness-stale',
      dotText: '●',
      label: `Retención en la transmisión o mantenimiento: último cierre ${dateShort} (${diffDays} días de desfase).`,
      daysDelay: diffDays,
      lastConsolidatedDate,
      generatedAt: generatedAt || '',
    };
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function degToSector(deg) {
    if (deg === null || deg === undefined || Number.isNaN(Number(deg))) return '—';
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
    const idx = Math.round(((Number(deg) % 360) + 360) % 360 / 45) % 8;
    return dirs[idx];
  }

  /* ------------------------------------------------------------------------
   * EVO-045: Sistema de iconografía y viñetas meteorológicas tradicionales en SVG
   * Glifos vectoriales monocolor con estética clásica de grabado/plumilla (currentColor)
   * ------------------------------------------------------------------------ */
  const METEO_ICONS = {
    'sun': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
    'moon-new': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>',
    'moon-waxing-crescent': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18 5 9 0 0 0 0-18z" style="fill:currentColor;fill-opacity:0.85;stroke:none"/></svg>',
    'moon-first-quarter': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" style="fill:currentColor;fill-opacity:0.85;stroke:none"/></svg>',
    'moon-waxing-gibbous': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18 5 9 0 0 1 0-18z" style="fill:currentColor;fill-opacity:0.85;stroke:none"/></svg>',
    'moon-full': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" style="fill:currentColor;fill-opacity:0.85"/></svg>',
    'moon-waning-gibbous': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18 5 9 0 0 0 0-18z" style="fill:currentColor;fill-opacity:0.85;stroke:none"/></svg>',
    'moon-last-quarter': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" style="fill:currentColor;fill-opacity:0.85;stroke:none"/></svg>',
    'moon-waning-crescent': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18 5 9 0 0 1 0-18z" style="fill:currentColor;fill-opacity:0.85;stroke:none"/></svg>',
    'sun-cloud': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v2M4.93 4.93l1.41 1.41M2 12h2M17.66 6.34l1.41-1.41"/><path d="M15.5 8a4 4 0 0 0-3.8 2.7"/><path d="M6 19a4 4 0 0 1-.7-7.94 5.5 5.5 0 0 1 10.4-1.56A4.5 4.5 0 0 1 19.5 14H6z"/></svg>',
    'cloud': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 19a4 4 0 0 1-.7-7.94 5.5 5.5 0 0 1 10.4-1.56A4.5 4.5 0 0 1 19.5 14H6z"/></svg>',
    'rain-light': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16a4 4 0 0 1-.7-7.94 5.5 5.5 0 0 1 10.4-1.56A4.5 4.5 0 0 1 19.5 11H6z"/><path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/></svg>',
    'rain-heavy': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15a4 4 0 0 1-.7-7.94 5.5 5.5 0 0 1 10.4-1.56A4.5 4.5 0 0 1 19.5 10H6z"/><path d="M8 17v5M12 17v5M16 17v5M10 19v4M14 19v4"/></svg>',
    'storm': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14a4 4 0 0 1-.7-7.94 5.5 5.5 0 0 1 10.4-1.56A4.5 4.5 0 0 1 19.5 9H6z"/><path d="M13 13l-3 4h4l-2 5 6-7h-4l2-2z"/></svg>',
    'wind': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h12a3 3 0 0 0 0-6 3 3 0 0 0-3 3M2 13h17a3 3 0 0 1 0 6 3 3 0 0 1-3-3M5 18h9a2.5 2.5 0 0 0 0-5"/></svg>',
    'wind-foehn': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V3M12 3l-4 5M12 3l4 5M4 14c2-2 4-2 6 0s4 2 6 0 4-2 6 0M4 18c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/></svg>',
    'frost': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M4.93 19.07l14.14-14.14M12 6l-2-2m4 0l-2 2M12 18l-2 2m4 0l-2-2M6 12l-2-2m0 4l2-2M18 12l2-2m0 4l-2-2"/></svg>',
    'heat': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M12 1v3M12 20v3M1 12h3M20 12h3M4.22 4.22l2.12 2.12M17.66 17.66l2.12 2.12M4.22 19.78l2.12-2.12M17.66 6.34l2.12-2.12"/></svg>',
    'heatwave': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M12 1v3M12 20v3M1 12h3M20 12h3M4.22 4.22l2.12 2.12M17.66 17.66l2.12 2.12M4.22 19.78l2.12-2.12M17.66 6.34l2.12-2.12"/></svg>',
    'cold': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>',
    'thermometer': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 14.76V5a2 2 0 0 0-4 0v9.76a4 4 0 1 0 4 0zM12 9v5"/></svg>',
    'droplet': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>',
    'rain-gauge': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v3l-3 4v10a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V10L6 6V3zM10 13h4M10 16h3"/></svg>',
    'wind-vane': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V9M12 4V2M7 14h10M12 10l5-4-5-4v3H7v2h5v3zM8 17l4 4 4-4"/></svg>',
    'barometer': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v2M7 12h2M17 12h-2M12 12l3-3"/><circle cx="12" cy="12" r="1.5"/></svg>',
    'flood-river': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 7c3 0 3 2.5 6 2.5s3-2.5 6-2.5 3 2.5 6 2.5M2 12c3 0 3 2.5 6 2.5s3-2.5 6-2.5 3 2.5 6 2.5M2 17c3 0 3 2.5 6 2.5s3-2.5 6-2.5 3 2.5 6 2.5"/></svg>',
    'almanac-book': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 19.5A2.5 2.5 0 0 0 6.5 22H20V2H6.5A2.5 2.5 0 0 0 4 4.5v15zM8 6h8M8 10h5"/></svg>',
    'calendar-otd': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></svg>',
    'trophy-record': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v4a6 6 0 0 1-12 0V4zM6 6H3a2 2 0 0 0 0 4h3M18 6h3a2 2 0 0 1 0 4h-3M12 14v4M8 22h8M10 18h4"/></svg>',
    'refresh': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16M16 16h5v5"/></svg>',
    'fleuron': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 3 3 5 6 6-3 1-5 3-6 6-1-3-3-5-6-6 3-1 5-3 6-6zM12 14c.5 2 1.5 3 3.5 3.5-2 .5-3 1.5-3.5 3.5-.5-2-1.5-3-3.5-3.5 2-.5 3-1.5 3.5-3.5z"/></svg>',
    'leaf': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10zM2 21c0-3 1.85-5.36 5.08-6"/></svg>',
    'sprout': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 20h10M12 20v-8M12 12c0-4 3-6 7-6-1 4-3 6-7 6zM12 15c0-3-2-5-5-5 1 3 2 5 5 5z"/></svg>',
    'download': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>',
    'search': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>',
    'alert': '<svg class="{CLASS}" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01"/></svg>',
  };

  function getMeteoIcon(name, options = {}) {
    const cls = options.className || 'meteo-icon';
    const svgTpl = METEO_ICONS[name] || METEO_ICONS['cloud'];
    return svgTpl.replace('{CLASS}', cls);
  }

  /* ------------------------------------------------------------------------
   * Catálogo y cálculo del calendario fenológico y agroclimático de Riotuerto
   * ------------------------------------------------------------------------ */
  const PHENOLOGY_EVENTS = [
    {
      key: 'robot_start',
      icon: '🤖',
      name: 'Puesta en marcha del robot cortacésped',
      subtitle: 'Reactivación del crecimiento vegetal',
      criteria: '5 días consecutivos con T. med. ≥ 10,0 °C (cero vegetativo) desde el 1 de marzo',
      typicalDate: '7 de marzo',
      refDayOfYear: 66,
    },
    {
      key: 'boiler_acs_mode',
      icon: '♨️',
      name: 'Paso de caldera a modo solo ACS (fin calefacción regular)',
      subtitle: 'Cese de la demanda térmica continuada en viviendas',
      criteria: '5 días consecutivos con HDD < 2,0 (T. med. ≥ 13,5 °C) entre abril y mayo',
      typicalDate: '28 de abril',
      refDayOfYear: 118,
    },
    {
      key: 'fungal_alert',
      icon: '🍅',
      name: 'Alerta de primer sulfatado preventivo en huerta',
      subtitle: 'Riesgo fúngico de mildiu y oídio tras calor y lluvia',
      criteria: 'Primer episodio en mayo/junio con T. med. ≥ 13,0 °C, lluvia ≥ 5 mm y HR ≥ 80 %',
      typicalDate: '9 de mayo',
      refDayOfYear: 129,
    },
    {
      key: 'first_hay_cut',
      icon: '🚜',
      name: 'Primer corte de hierba / forraje para ensilado',
      subtitle: 'Ventana de siega y oreo de praderas',
      criteria: 'Acumulación de ≥ 200 GDD (base 10 °C) desde marzo + ventana seca ≥ 3 días (< 1 mm)',
      typicalDate: '18 de mayo',
      refDayOfYear: 138,
    },
    {
      key: 'mushroom_flush',
      icon: '🍄',
      name: 'Primera eclosión de setas de otoño en el monte',
      subtitle: 'Fructificación de boletus, cantarelas y senderuelas',
      criteria: 'Lluvia en 7 días ≥ 35 mm seguida de 5 días templados (11–18 °C) a partir de septiembre',
      typicalDate: '29 de septiembre',
      refDayOfYear: 272,
    },
    {
      key: 'heating_season_start',
      icon: '🔥',
      name: 'Arranque regular de caldera en otoño',
      subtitle: 'Inicio de la temporada de calefacción doméstica',
      criteria: 'Primer episodio otoñal con 4 días consecutivos con HDD ≥ 4,0 (T. med. < 11,5 °C)',
      typicalDate: '18 de noviembre',
      refDayOfYear: 322,
    },
    {
      key: 'robot_wintering',
      icon: '❄️',
      name: 'Retirada e invernada a resguardo de robots cortacésped',
      subtitle: 'Letargo invernal y protección contra heladas y barro',
      criteria: '4 días seguidos con T. med. < 10,0 °C o primera helada nocturna (T. mín. ≤ 0 °C)',
      typicalDate: '30 de noviembre',
      refDayOfYear: 334,
    },
  ];

  function computePhenologicalCalendar(ds) {
    if (!ds || !ds.dates) return {};
    const dates = ds.dates;
    const tmed = ds.temp_mean;
    const tmin = ds.temp_min;
    const rain = ds.rain_daily;
    const hum = ds.humidity_mean;
    const n = dates.length;

    let robot_start = null;
    let streak = 0;
    for (let i = 0; i < n; i++) {
      const m = parseInt(dates[i].slice(5, 7), 10);
      if (m >= 3 && m <= 6 && tmed[i] !== null && tmed[i] !== undefined) {
        if (tmed[i] >= 10.0) {
          streak++;
          if (streak === 5 && !robot_start) robot_start = dates[i - 4];
        } else {
          streak = 0;
        }
      } else {
        streak = 0;
      }
    }

    let robot_end = null;
    streak = 0;
    for (let i = 0; i < n; i++) {
      const m = parseInt(dates[i].slice(5, 7), 10);
      if (m >= 10 && tmed[i] !== null && tmed[i] !== undefined) {
        if (tmed[i] < 10.0 || (tmin[i] !== null && tmin[i] <= 0.0)) {
          streak++;
          if (streak === 4 && !robot_end) robot_end = dates[i - 3];
        } else {
          streak = 0;
        }
      } else {
        streak = 0;
      }
    }

    let caldera_acs = null;
    streak = 0;
    for (let i = 0; i < n; i++) {
      const m = parseInt(dates[i].slice(5, 7), 10);
      const day = parseInt(dates[i].slice(8, 10), 10);
      if ((m > 4 || (m === 4 && day >= 15)) && m <= 6 && tmed[i] !== null && tmed[i] !== undefined) {
        const hdd = Math.max(0, 15.5 - tmed[i]);
        if (hdd < 2.0) {
          streak++;
          if (streak === 5 && !caldera_acs) caldera_acs = dates[i - 4];
        } else {
          streak = 0;
        }
      } else {
        streak = 0;
      }
    }

    let caldera_start = null;
    streak = 0;
    for (let i = 0; i < n; i++) {
      const m = parseInt(dates[i].slice(5, 7), 10);
      const day = parseInt(dates[i].slice(8, 10), 10);
      if ((m > 9 || (m === 9 && day >= 15)) && tmed[i] !== null && tmed[i] !== undefined) {
        const hdd = Math.max(0, 15.5 - tmed[i]);
        if (hdd >= 4.0) {
          streak++;
          if (streak === 4 && !caldera_start) caldera_start = dates[i - 3];
        } else {
          streak = 0;
        }
      } else {
        streak = 0;
      }
    }

    let gdd_cum = 0;
    let siega_date = null;
    for (let i = 0; i < n; i++) {
      const m = parseInt(dates[i].slice(5, 7), 10);
      if (m >= 3 && tmed[i] !== null && tmed[i] !== undefined) {
        gdd_cum += Math.max(0, tmed[i] - 10.0);
        if (gdd_cum >= 200.0 && !siega_date) {
          if (i + 2 < n && (rain[i] || 0) < 1.0 && (rain[i + 1] || 0) < 1.0 && (rain[i + 2] || 0) < 1.0) {
            siega_date = dates[i];
          }
        }
      }
    }

    let sulfato_date = null;
    for (let i = 0; i < n; i++) {
      const m = parseInt(dates[i].slice(5, 7), 10);
      if ((m === 5 || m === 6) && tmed[i] !== null && tmed[i] !== undefined) {
        if (tmed[i] >= 13.0 && (rain[i] || 0) >= 5.0 && (hum[i] || 0) >= 80) {
          sulfato_date = dates[i];
          break;
        }
      }
    }

    let setas_date = null;
    for (let i = 6; i < n; i++) {
      const m = parseInt(dates[i].slice(5, 7), 10);
      if ((m === 9 || m === 10 || m === 11) && !setas_date) {
        let r7 = 0;
        for (let k = i - 6; k <= i; k++) r7 += (rain[k] || 0);
        if (r7 >= 35.0 && i + 5 < n) {
          let ok = true;
          for (let k = i + 1; k <= i + 5; k++) {
            if (tmed[k] === null || tmed[k] < 11.0 || tmed[k] > 18.0) ok = false;
          }
          if (ok) setas_date = dates[i + 5];
        }
      }
    }

    return {
      robot_start,
      first_hay_cut: siega_date,
      fungal_alert: sulfato_date,
      boiler_acs_mode: caldera_acs,
      mushroom_flush: setas_date,
      heating_season_start: caldera_start,
      robot_wintering: robot_end,
    };
  }

  /* ------------------------------------------------------------------------
   * Carga de datos JSON con caché
   * ------------------------------------------------------------------------ */
  async function fetchJson(filename) {
    const res = await fetch(`./data/${filename}`);
    if (!res.ok) {
      throw new Error(`No se pudo cargar ./data/${filename} (HTTP ${res.status})`);
    }
    return res.json();
  }

  async function ensureIndexLoaded() {
    if (!STATE.cache.index) {
      STATE.cache.index = await fetchJson('index.json');
    }
    return STATE.cache.index;
  }

  async function ensureRecordsLoaded() {
    if (!STATE.cache.records) {
      STATE.cache.records = await fetchJson('records.json');
    }
    return STATE.cache.records;
  }

  async function ensureComparisonsLoaded() {
    if (!STATE.cache.comparisons) {
      STATE.cache.comparisons = await fetchJson('comparisons.json');
    }
    return STATE.cache.comparisons;
  }

  async function ensureGlossaryLoaded() {
    if (!STATE.cache.glossary) {
      STATE.cache.glossary = await fetchJson('glossary.json');
    }
    return STATE.cache.glossary;
  }

  async function ensureAlmanacLoaded(year) {
    const y = Number(year);
    if (!STATE.cache.almanacs[y]) {
      STATE.cache.almanacs[y] = await fetchJson(`almanac_${y}.json`);
    }
    return STATE.cache.almanacs[y];
  }

  async function ensureAllAlmanacsLoaded() {
    const idx = await ensureIndexLoaded();
    const years = idx.series_overview.years_available;
    await Promise.all(years.map((y) => ensureAlmanacLoaded(y)));
    return STATE.cache.almanacs;
  }

  /* ------------------------------------------------------------------------
   * EVO-034: Datos meteorológicos en tiempo real desde Weather Underground (PWS IRIOTU1)
   * ------------------------------------------------------------------------ */
  const WU_STATION_ID = 'IRIOTU1';
  const WU_PUBLIC_TOKEN = 'ff90f212a6984a7390f212a698ea73cc';

  function degToSector16(deg) {
    if (deg === null || deg === undefined || isNaN(deg)) return '—';
    const sectors = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    const idx = Math.floor(((Number(deg) + 11.25) % 360) / 22.5);
    return sectors[idx] || '—';
  }

  async function fetchWeatherUndergroundLive() {
    const currentUrl = `https://api.weather.com/v2/pws/observations/current?apiKey=${WU_PUBLIC_TOKEN}&stationId=${WU_STATION_ID}&numericPrecision=decimal&format=json&units=m`;
    const all1DayUrl = `https://api.weather.com/v2/pws/observations/all/1day?apiKey=${WU_PUBLIC_TOKEN}&stationId=${WU_STATION_ID}&numericPrecision=decimal&format=json&units=m`;
    const summaryUrl = `https://api.weather.com/v2/pws/dailysummary/1day?apiKey=${WU_PUBLIC_TOKEN}&stationId=${WU_STATION_ID}&numericPrecision=decimal&format=json&units=m`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);

    try {
      const [respCurrent, respSummary] = await Promise.allSettled([
        fetch(currentUrl, { signal: controller.signal }),
        fetch(summaryUrl, { signal: controller.signal }),
      ]);

      let obs = null;
      if (respCurrent.status === 'fulfilled' && respCurrent.value.ok && respCurrent.value.status !== 204) {
        try {
          const jsonCurrent = await respCurrent.value.json();
          obs = jsonCurrent?.observations?.[0] || null;
        } catch (_) {}
      }

      // Si observations/current devuelve HTTP 204 (pausa breve de envío >1h), usar la última lectura del día
      if (!obs || !obs.metric) {
        const respAll = await fetch(all1DayUrl, { signal: controller.signal });
        if (respAll.ok && respAll.status !== 204) {
          const jsonAll = await respAll.json();
          const list = jsonAll?.observations;
          if (Array.isArray(list) && list.length > 0) {
            obs = list[list.length - 1];
          }
        }
      }
      clearTimeout(timeoutId);

      if (!obs || !obs.metric) {
        throw new Error('Sin observaciones recientes en Weather Underground');
      }

      let summaryData = null;
      if (respSummary.status === 'fulfilled' && respSummary.value.ok && respSummary.value.status !== 204) {
        try {
          const jsonSummary = await respSummary.value.json();
          summaryData = jsonSummary?.summaries?.[0];
        } catch (_) {}
      }

      const m = obs.metric;
      const sm = summaryData?.metric || {};
      const pick = (...vals) => {
        for (const v of vals) {
          if (v !== undefined && v !== null) return v;
        }
        return null;
      };

      const deg = pick(obs.winddir, obs.winddirAvg);
      const degNum = deg !== null ? Number(deg) : null;
      const cardinal = degNum !== null ? degToSector16(degNum) : '—';
      const cardinalName = SECTOR_NAMES_ES[cardinal] ? ` (${SECTOR_NAMES_ES[cardinal]})` : '';

      const localTimeStr = obs.obsTimeLocal || '';
      const [datePart, timePart] = localTimeStr.includes(' ') ? localTimeStr.split(' ') : ['', ''];

      const tempVal = pick(m.temp, m.tempAvg);
      const heatIdx = pick(m.heatIndex, m.heatindexAvg);
      const windChill = pick(m.windChill, m.windchillAvg);
      const feelsVal = (heatIdx !== null && heatIdx !== tempVal) ? heatIdx : (windChill !== null ? windChill : tempVal);
      const humVal = pick(obs.humidity, obs.humidityAvg !== undefined ? Math.round(obs.humidityAvg) : null);
      const gustVal = pick(m.windGust, m.windgustHigh);
      const solarVal = pick(obs.solarRadiation, obs.solarRadiationHigh);
      const uvVal = pick(obs.uv, obs.uvHigh);

      // Consolidar extremos del día con la lectura en vivo para evitar desfases con dailysummary/1day
      const minNum = (...vals) => {
        const nums = vals.filter((v) => v !== null && v !== undefined && !isNaN(Number(v))).map(Number);
        return nums.length ? Math.min(...nums) : null;
      };
      const maxNum = (...vals) => {
        const nums = vals.filter((v) => v !== null && v !== undefined && !isNaN(Number(v))).map(Number);
        return nums.length ? Math.max(...nums) : null;
      };

      return {
        source: 'Weather Underground (PWS IRIOTU1)',
        source_type: 'live_api',
        station_id: WU_STATION_ID,
        neighborhood: obs.neighborhood || 'Barrio de Arriba (Riotuerto)',
        timestamp: obs.epoch ? obs.epoch * 1000 : Date.now(),
        timestamp_str: localTimeStr,
        date: datePart,
        time: timePart ? timePart.substring(0, 5) : '',
        temperature_c: tempVal,
        feels_like_c: feelsVal,
        dew_point_c: pick(m.dewpt, m.dewptAvg),
        temp_min_c: minNum(sm.tempLow, tempVal),
        temp_max_c: maxNum(sm.tempHigh, tempVal),
        humidity_pct: humVal,
        humidity_min_pct: minNum(summaryData?.humidityLow, humVal),
        humidity_max_pct: maxNum(summaryData?.humidityHigh, humVal),
        rain_daily_mm: pick(m.precipTotal, sm.precipTotal) ?? 0,
        rain_rate_mm_h: pick(m.precipRate) ?? 0,
        wind_speed_kmh: pick(m.windSpeed, m.windspeedAvg),
        wind_gust_kmh: gustVal,
        wind_gust_day_max_kmh: maxNum(sm.windgustHigh, gustVal),
        wind_direction_deg: degNum,
        wind_direction_cardinal: cardinal,
        wind_direction_name: cardinalName,
        pressure_relative_hpa: pick(m.pressure, m.pressureMax),
        pressure_trend_hpa: pick(sm.pressureTrend, m.pressureTrend),
        solar_radiation_wm2: solarVal,
        solar_radiation_max_wm2: maxNum(summaryData?.solarRadiationHigh, solarVal),
        uv_index: uvVal,
        uv_max_index: maxNum(summaryData?.uvHigh, uvVal),
        dashboard_url: 'https://www.wunderground.com/dashboard/pws/IRIOTU1',
      };
    } catch (err) {
      clearTimeout(timeoutId);
      throw err;
    }
  }

  async function ensureLiveWeatherLoaded(forceRefresh = false) {
    const now = Date.now();
    // Cache de 30 segundos para evitar llamadas redundantes
    if (!forceRefresh && STATE.liveWeather && (now - STATE.liveWeatherLastFetch < 30000)) {
      return STATE.liveWeather;
    }

    // Nivel 1: Consulta directa en tiempo real a Weather Underground (PWS IRIOTU1)
    try {
      const wuLive = await fetchWeatherUndergroundLive();
      STATE.liveWeather = wuLive;
      STATE.liveWeatherLastFetch = now;
      updateTopLiveBadge(wuLive);
      return STATE.liveWeather;
    } catch (err) {
      console.warn('Weather Underground no disponible o sin conexión. Recurriendo a snapshot local data/live.json:', err);
    }

    // Nivel 2: Contingencia mediante snapshot estático local data/live.json
    try {
      const snap = await fetchJson(`live.json?_=${now}`);
      snap.source_type = 'fallback_json';
      snap.source = snap.source || 'Estación Barrio de Arriba (archivo estático)';
      STATE.liveWeather = snap;
      STATE.liveWeatherLastFetch = now;
      updateTopLiveBadge(snap);
      return STATE.liveWeather;
    } catch (e) {
      console.warn('No se pudo cargar live.json, recurriendo a último registro en memoria:', e);
      if (STATE.liveWeather) {
        updateTopLiveBadge(STATE.liveWeather);
        return STATE.liveWeather;
      }
      throw e;
    }
  }

  function speedToBeaufort(kmh) {
    if (kmh === null || kmh === undefined || isNaN(kmh)) return null;
    const v = Number(kmh);
    if (v < 1.0) return { force: 0, label: 'Calma' };
    if (v < 6.0) return { force: 1, label: 'Ventolina' };
    if (v < 12.0) return { force: 2, label: 'Flojito' };
    if (v < 20.0) return { force: 3, label: 'Flojo' };
    if (v < 29.0) return { force: 4, label: 'Bonancible' };
    if (v < 39.0) return { force: 5, label: 'Fresquito' };
    if (v < 50.0) return { force: 6, label: 'Fresco' };
    if (v < 62.0) return { force: 7, label: 'Frescachón' };
    if (v < 75.0) return { force: 8, label: 'Temporal' };
    if (v < 89.0) return { force: 9, label: 'Temporal fuerte' };
    if (v < 103.0) return { force: 10, label: 'Temporal duro' };
    if (v < 118.0) return { force: 11, label: 'Temporal muy duro' };
    return { force: 12, label: 'Huracán' };
  }

  function classifyUvIndex(uvi) {
    if (uvi === null || uvi === undefined || isNaN(uvi)) return '';
    const v = Number(uvi);
    if (v <= 2) return 'Bajo';
    if (v <= 5) return 'Moderado';
    if (v <= 7) return 'Alto';
    if (v <= 10) return 'Muy alto';
    return 'Extremo';
  }

  function formatRelativeTime(epochOrIso) {
    if (!epochOrIso) return '';
    let timeMs = 0;
    if (typeof epochOrIso === 'number') {
      timeMs = epochOrIso > 1e11 ? epochOrIso : epochOrIso * 1000;
    } else {
      timeMs = Date.parse(epochOrIso);
    }
    if (isNaN(timeMs)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - timeMs) / 1000));
    if (diffSec < 45) return 'hace instantes';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin === 1) return 'hace 1 min';
    if (diffMin < 60) return `hace ${diffMin} min`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours === 1) return 'hace 1 h';
    if (diffHours < 24) return `hace ${diffHours} h`;
    const diffDays = Math.floor(diffHours / 24);
    return `hace ${diffDays} día${diffDays > 1 ? 's' : ''}`;
  }

  function evaluateLiveDiagnostic(live) {
    if (!live) return '';
    const t = Number(live.temperature_c);
    const hum = Number(live.humidity_pct);
    const rainRate = Number(live.rain_rate_mm_h) || 0;
    const rainTotal = Number(live.rain_daily_mm) || 0;
    const gust = Number(live.wind_gust_day_max_kmh || live.wind_gust_kmh) || 0;
    const dir = Number(live.wind_direction_deg);
    const uvi = Number(live.uv_index) || 0;

    if (rainRate > 60.0) return `${getMeteoIcon('rain-heavy')} <strong>Lluvia torrencial (&gt; 60 mm/h):</strong> precipitación extrema en curso en Barrio de Arriba.`;
    if (rainRate > 30.0) return `${getMeteoIcon('rain-heavy')} <strong>Lluvia muy fuerte (30–60 mm/h):</strong> aguacero intenso en el fondo del valle del Covadal.`;
    if (rainRate > 15.0) return `${getMeteoIcon('rain-heavy')} <strong>Lluvia fuerte (15–30 mm/h):</strong> precipitación intensa en Barrio de Arriba.`;
    if (rainRate >= 2.0) return `${getMeteoIcon('rain-light')} <strong>Lluvia moderada (2–15 mm/h):</strong> precipitación continua en el valle del Covadal.`;
    if (rainRate > 0.5) return `${getMeteoIcon('rain-light')} <strong>Lluvia débil (&lt; 2 mm/h):</strong> precipitación ligera en curso en Barrio de Arriba.`;
    if (rainRate >= 0.1) return `${getMeteoIcon('droplet')} <strong>Orvallo (0,1–0,5 mm/h):</strong> llovizna muy fina en curso en el valle del Covadal.`;
    if (rainTotal >= 10.0 && rainRate === 0) return `${getMeteoIcon('rain-light')} <strong>Jornada lluviosa abundante:</strong> acumulado igual o superior a 10 mm registrado a lo largo del día.`;

    if (dir >= 135 && dir <= 225 && (gust >= 30 || (t >= 18 && hum <= 65))) {
      return `${getMeteoIcon('wind-foehn')} <strong>Dinámica de Viento Sur (Efecto Foehn):</strong> flujo descendente de la cordillera con aire seco, racheado y calentamiento adiabático en Riotuerto.`;
    }

    if (gust >= 50) return `${getMeteoIcon('wind')} <strong>Régimen de viento fuerte o racheado:</strong> precaución en pastizales altos y arboledas del valle.`;
    if (t >= 30) return `${getMeteoIcon('heat')} <strong>Calor estival acusado:</strong> temperaturas elevadas en el valle del Covadal.`;
    if (t <= 2) return `${getMeteoIcon('frost')} <strong>Ambiente gélido:</strong> temperaturas muy bajas con probable escarcha o helada en cotas sombrías.`;
    if (uvi >= 6) return `${getMeteoIcon('sun')} <strong>Radiación solar intensa:</strong> cielos mayormente despejados con índice ultravioleta elevado.`;

    return `${getMeteoIcon('sun-cloud')} <strong>Condiciones estables y templadas:</strong> régimen atmosférico característico del prelitoral cantábrico.`;
  }

  function updateTopLiveBadge(live) {
    const el = document.getElementById('top-live-weather-text');
    if (!el || !live || live.temperature_c === null) return;
    const t = fmtNum(live.temperature_c, 1);
    const hum = live.humidity_pct !== null ? `${fmtNum(live.humidity_pct, 0)} %` : '';
    el.innerHTML = `Barrio de Arriba: <strong>${t} °C</strong>${hum ? ` · ${hum} HR` : ''} ↗`;
  }

  /* ------------------------------------------------------------------------
   * Gestión de instancias de Chart.js y paleta dinámica según tema
   * ------------------------------------------------------------------------ */
  function chartPalette() {
    const isDark = STATE.theme === 'dark';
    return {
      text: isDark ? '#d8e6e0' : '#263530',
      muted: isDark ? '#849c93' : '#5c6e68',
      grid: isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(22, 33, 29, 0.09)',
      forest: isDark ? '#52b788' : '#1b4332',
      forestFill: isDark ? 'rgba(82, 183, 136, 0.2)' : 'rgba(27, 67, 50, 0.14)',
      rain: isDark ? '#38bdf8' : '#0284c7',
      rainBar: isDark ? 'rgba(56, 189, 248, 0.68)' : 'rgba(3, 105, 161, 0.72)',
      heat: isDark ? '#fb923c' : '#dc2626',
      cold: isDark ? '#22d3ee' : '#0284c7',
      ampBand: isDark ? 'rgba(251, 146, 60, 0.22)' : 'rgba(234, 88, 12, 0.20)',
      wind: isDark ? '#2dd4bf' : '#0f766e',
      solar: isDark ? '#fbbf24' : '#d97706',
    };
  }

  function destroyChartsInPrefix(prefix) {
    Object.keys(STATE.charts).forEach((key) => {
      if (!prefix || key.startsWith(prefix)) {
        if (STATE.charts[key]) {
          STATE.charts[key].destroy();
        }
        delete STATE.charts[key];
      }
    });
  }

  /* MEJ-010: Detección de preferencia de movimiento reducido (WCAG 2.2 AAA / A) */
  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function getScrollBehavior() {
    return prefersReducedMotion() ? 'auto' : 'smooth';
  }

  function createChart(key, canvasId, config) {
    if (!window.Chart) return null;
    if (STATE.charts[key]) {
      STATE.charts[key].destroy();
    }
    const el = document.getElementById(canvasId);
    if (!el) return null;

    // MEJ-010: Desactivar animaciones en Chart.js cuando el usuario prefiere movimiento reducido
    if (prefersReducedMotion() && config) {
      config.options = config.options || {};
      config.options.animation = false;
    }

    STATE.charts[key] = new window.Chart(el, config);

    // EVO-038: Accesibilidad universal WCAG 2.1 / 2.2 AA (role="img", aria-label, aria-describedby y tabla alternativa)
    try {
      el.setAttribute('role', 'img');
      const detectedTitle = getChartTitleForCanvas(el, canvasId);
      el.setAttribute('aria-label', detectedTitle);
      el.setAttribute('aria-describedby', `${canvasId}-a11y-desc`);
      renderChartAccessibleTable(canvasId, config, detectedTitle);
      renderChartPlateFooter(canvasId);
    } catch (err) {
      console.warn('Error al generar tabla accesible para gráfico ' + canvasId, err);
    }

    return STATE.charts[key];
  }

  /* ------------------------------------------------------------------------
   * EVO-038: Accesibilidad universal WCAG 2.1 / 2.2 AA para gráficos Chart.js
   * Generación automática de tablas textuales alternativas vinculadas
   * ------------------------------------------------------------------------ */
  function getChartTitleForCanvas(el, canvasId) {
    if (!el) return 'Gráfico meteorológico';
    const panel = el.closest('.chart-panel') || el.closest('.section-block') || el.parentElement;
    if (panel) {
      const tEl = panel.querySelector('.chart-panel-title') || panel.querySelector('h3, h4');
      if (tEl && tEl.textContent.trim()) {
        return tEl.textContent.trim().replace(/\s+/g, ' ');
      }
    }
    const existing = el.getAttribute('aria-label');
    return existing || 'Gráfico meteorológico';
  }

  function extractChartPointValue(val) {
    if (val === null || val === undefined) return null;
    if (typeof val === 'number') return isNaN(val) ? null : val;
    if (typeof val === 'object' && val !== null) {
      if (typeof val.y === 'number') return isNaN(val.y) ? null : val.y;
      if (typeof val.value === 'number') return isNaN(val.value) ? null : val.value;
    }
    const n = parseFloat(val);
    return isNaN(n) ? null : n;
  }

  function getMonthIndexFromChartLabel(label) {
    if (!label) return -1;
    const s = String(label).toLowerCase();
    const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    for (let m = 0; m < 12; m++) {
      if (s.includes(months[m])) return m;
    }
    const mMatch = s.match(/(?:^|\D)(0[1-9]|1[0-2])(?:\D|$)/);
    if (mMatch) {
      const val = parseInt(mMatch[1], 10);
      if (val >= 1 && val <= 12) return val - 1;
    }
    return -1;
  }

  function renderChartAccessibleTable(canvasId, config, title) {
    const canvasEl = document.getElementById(canvasId);
    if (!canvasEl) return;

    const wrap = canvasEl.closest('.chart-canvas-wrap') || canvasEl.parentElement;
    if (!wrap) return;

    const descId = `${canvasId}-a11y-desc`;
    let detailsEl = document.getElementById(descId);
    if (!detailsEl) {
      detailsEl = document.createElement('details');
      detailsEl.className = 'chart-a11y-details';
      detailsEl.id = descId;
      wrap.insertAdjacentElement('afterend', detailsEl);
    }

    const safeTitle = escapeHtml(title || 'Gráfico meteorológico');
    const rawLabels = config?.data?.labels || [];
    const rawDatasets = config?.data?.datasets || [];
    const validDatasets = rawDatasets.filter(
      (ds) => ds && ds.data && (!ds.label || !String(ds.label).startsWith('__hidden'))
    );

    if (rawLabels.length === 0 || validDatasets.length === 0) {
      detailsEl.innerHTML = `
        <summary class="chart-a11y-summary">
          <span class="chart-a11y-summary-main">
            <span class="chart-a11y-summary-icon" aria-hidden="true">📊</span>
            <span class="chart-a11y-summary-title">Tabla accesible de datos: ${safeTitle}</span>
          </span>
          <span class="chart-a11y-summary-badge">0 registros</span>
        </summary>
        <div class="chart-a11y-content">
          <p class="chart-a11y-intro">Alternativa accesible para ${safeTitle}. No hay series de datos tabulares disponibles en este momento.</p>
        </div>
      `;
      return;
    }

    // Distinción entre series cortas (<= 40 puntos) y series de alta frecuencia (> 40 puntos)
    if (rawLabels.length <= 40) {
      const headersHtml = validDatasets
        .map((ds) => `<th scope="col" class="num">${escapeHtml(ds.label || 'Serie')}</th>`)
        .join('');

      const rowsHtml = rawLabels
        .map((lbl, idx) => {
          const cells = validDatasets
            .map((ds) => {
              const val = extractChartPointValue(ds.data[idx]);
              return `<td class="num">${val !== null ? fmtNum(val, 1) : '—'}</td>`;
            })
            .join('');
          return `<tr><th scope="row">${escapeHtml(String(lbl))}</th>${cells}</tr>`;
        })
        .join('');

      detailsEl.innerHTML = `
        <summary class="chart-a11y-summary">
          <span class="chart-a11y-summary-main">
            <span class="chart-a11y-summary-icon" aria-hidden="true">📊</span>
            <span class="chart-a11y-summary-title">Ver tabla accesible de datos: ${safeTitle}</span>
          </span>
          <span class="chart-a11y-summary-badge">${rawLabels.length} filas</span>
        </summary>
        <div class="chart-a11y-content">
          <p class="chart-a11y-intro">
            Alternativa textual accesible (WCAG 2.2 AA) al gráfico interactivo «${safeTitle}».
            Muestra ${rawLabels.length} registros y ${validDatasets.length} series de datos para lectores de pantalla.
          </p>
          <div class="table-responsive">
            <table class="data-table chart-a11y-table">
              <caption class="table-caption">Tabla accesible de datos: ${safeTitle}</caption>
              <thead>
                <tr>
                  <th scope="col">Periodo / Etiqueta</th>
                  ${headersHtml}
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      const getDatasetAggType = (ds) => {
        if (
          ds?.a11yAgg === 'cum_last' ||
          /acumulad|rain_accum/i.test(ds?.label || '') ||
          canvasId === 'chart-comp-cum-rain'
        ) {
          return 'cum_last';
        }
        if (
          ds?.a11yAgg === 'sum' ||
          /(?:precipit|lluvia|gdd|hdd|cdd|balance neto|\beto\b|\bet[0₀](?=\s|$|\())/i.test(ds?.label || '')
        ) {
          return 'sum';
        }
        return 'mean';
      };

      // Series de alta frecuencia (> 40 puntos): Resumen estadístico + desglose mensual agregado
      const stats = validDatasets.map((ds) => {
        const vals = ds.data.map(extractChartPointValue).filter((v) => v !== null && !isNaN(v));
        const count = vals.length;
        const min = count > 0 ? Math.min(...vals) : null;
        const max = count > 0 ? Math.max(...vals) : null;
        const sum = count > 0 ? vals.reduce((a, b) => a + b, 0) : null;
        const mean = count > 0 ? sum / count : null;
        const lastVal = count > 0 ? vals[count - 1] : null;
        const aggType = getDatasetAggType(ds);
        return {
          label: ds.label || 'Serie',
          count,
          min,
          mean,
          max,
          sum,
          lastVal,
          aggType,
        };
      });

      const statsRowsHtml = stats
        .map((st) => {
          let endCell = '—';
          if (st.aggType === 'sum') {
            endCell = st.sum !== null ? fmtNum(st.sum, 1) : '—';
          } else if (st.aggType === 'cum_last') {
            endCell = st.lastVal !== null ? fmtNum(st.lastVal, 1) : '—';
          }
          return `
            <tr>
              <th scope="row">${escapeHtml(st.label)}</th>
              <td class="num">${st.count}</td>
              <td class="num">${st.min !== null ? fmtNum(st.min, 1) : '—'}</td>
              <td class="num">${st.mean !== null ? fmtNum(st.mean, 1) : '—'}</td>
              <td class="num">${st.max !== null ? fmtNum(st.max, 1) : '—'}</td>
              <td class="num">${endCell}</td>
            </tr>
          `;
        })
        .join('');

      // Agregación mensual
      const monthNames = [
        'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
        'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
      ];
      const monthlyBuckets = Array.from({ length: 12 }, () =>
        validDatasets.map(() => [])
      );

      let mappedPoints = 0;
      rawLabels.forEach((lbl, idx) => {
        const mIdx = getMonthIndexFromChartLabel(lbl);
        if (mIdx >= 0 && mIdx < 12) {
          mappedPoints++;
          validDatasets.forEach((ds, dsIdx) => {
            const v = extractChartPointValue(ds.data[idx]);
            if (v !== null && !isNaN(v)) {
              monthlyBuckets[mIdx][dsIdx].push(v);
            }
          });
        }
      });

      // Si no se mapearon meses (ej. índices abstractos), particionar en 12 tramos proporcionales
      if (mappedPoints === 0) {
        const chunkSize = Math.ceil(rawLabels.length / 12);
        for (let b = 0; b < 12; b++) {
          const start = b * chunkSize;
          const end = Math.min(start + chunkSize, rawLabels.length);
          for (let i = start; i < end; i++) {
            validDatasets.forEach((ds, dsIdx) => {
              const v = extractChartPointValue(ds.data[i]);
              if (v !== null && !isNaN(v)) {
                monthlyBuckets[b][dsIdx].push(v);
              }
            });
          }
        }
      }

      const monthlyHeadersHtml = validDatasets
        .map((ds) => `<th scope="col" class="num">${escapeHtml(ds.label || 'Serie')}</th>`)
        .join('');

      const monthlyRowsHtml = monthNames
        .map((mName, mIdx) => {
          const cells = validDatasets
            .map((ds, dsIdx) => {
              const arr = monthlyBuckets[mIdx][dsIdx];
              if (!arr || arr.length === 0) return '<td class="num">—</td>';
              const aggType = getDatasetAggType(ds);
              let val;
              if (aggType === 'cum_last') {
                val = arr[arr.length - 1];
              } else if (aggType === 'sum') {
                val = arr.reduce((a, b) => a + b, 0);
              } else {
                val = arr.reduce((a, b) => a + b, 0) / arr.length;
              }
              return `<td class="num">${fmtNum(val, 1)}</td>`;
            })
            .join('');
          return `<tr><th scope="row">${escapeHtml(mName)}</th>${cells}</tr>`;
        })
        .join('');

      detailsEl.innerHTML = `
        <summary class="chart-a11y-summary">
          <span class="chart-a11y-summary-main">
            <span class="chart-a11y-summary-icon" aria-hidden="true">📊</span>
            <span class="chart-a11y-summary-title">Ver resumen estadístico y agregación mensual: ${safeTitle}</span>
          </span>
          <span class="chart-a11y-summary-badge">${rawLabels.length} observaciones</span>
        </summary>
        <div class="chart-a11y-content">
          <p class="chart-a11y-intro">
            Alternativa textual accesible (WCAG 2.2 AA) para la serie continua de alta frecuencia «${safeTitle}» (${rawLabels.length} observaciones diarias).
            Incluye resumen estadístico descriptivo global y tabla de agregación mensual estructurada.
          </p>
          <div class="table-responsive" style="margin-bottom:14px">
            <table class="data-table chart-a11y-table chart-a11y-summary-table">
              <caption class="table-caption">Resumen estadístico accesible: ${safeTitle}</caption>
              <thead>
                <tr>
                  <th scope="col">Serie / Variable</th>
                  <th scope="col" class="num">Nº registros</th>
                  <th scope="col" class="num">Mínimo</th>
                  <th scope="col" class="num">Media</th>
                  <th scope="col" class="num">Máximo</th>
                  <th scope="col" class="num">Acumulado / Cierre</th>
                </tr>
              </thead>
              <tbody>
                ${statsRowsHtml}
              </tbody>
            </table>
          </div>
          <div class="table-responsive">
            <table class="data-table chart-a11y-table chart-a11y-monthly-table">
              <caption class="table-caption">Desglose mensual agregado: ${safeTitle}</caption>
              <thead>
                <tr>
                  <th scope="col">Mes / Periodo</th>
                  ${monthlyHeadersHtml}
                </tr>
              </thead>
              <tbody>
                ${monthlyRowsHtml}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }
  }

  /* ------------------------------------------------------------------------
   * EVO-046: Encuadre de «lámina de atlas» para gráficos interactivos
   * Inyección automática de membrete tipográfico y pie documental en láminas
   * ------------------------------------------------------------------------ */
  function renderChartPlateFooter(canvasId) {
    const canvasEl = document.getElementById(canvasId);
    if (!canvasEl) return;
    const panel = canvasEl.closest('.chart-panel') || canvasEl.closest('.chart-plate-wrap');
    if (!panel) return;

    panel.classList.add('chart-plate-wrap');

    // Inyectar membrete de lámina si no existe en la cabecera
    const header = panel.querySelector('.chart-panel-header');
    if (header && !header.querySelector('.chart-plate-kicker')) {
      const kicker = document.createElement('div');
      kicker.className = 'chart-plate-kicker';
      kicker.innerHTML = `${getMeteoIcon('sun-cloud', { className: 'meteo-icon-sm' })} LÁMINA CLIMATOLÓGICA · SERIE INSTRUMENTAL (115 M)`;
      header.insertBefore(kicker, header.firstChild);
    }

    // Inyectar pie documental de lámina si no existe
    const footerId = `${canvasId}-plate-footer`;
    if (!document.getElementById(footerId)) {
      const footerEl = document.createElement('div');
      footerEl.className = 'chart-plate-footer';
      footerEl.id = footerId;
      footerEl.setAttribute('aria-hidden', 'true');
      footerEl.innerHTML = `
        <span class="chart-plate-source">Serie instrumental continua · Barrio de Arriba (Riotuerto, 115 m)</span>
        <span class="chart-plate-valid">WMO-No. 8 · Control de calidad OMM</span>
      `.trim();
      panel.appendChild(footerEl);
    }
  }

  /* ------------------------------------------------------------------------
   * EVO-035: Exportación de gráficos interactivos a imagen PNG con membrete oficial
   * ------------------------------------------------------------------------ */
  function renderChartExportBtn(canvasId, title) {
    const safeTitle = escapeHtml(title || '');
    return `
      <button type="button" class="btn-chart-export" data-export-canvas="${canvasId}" data-export-title="${safeTitle}" title="Descargar imagen PNG con membrete de MeteoRiotuerto y licencia CC BY 4.0" aria-label="Descargar gráfico ${safeTitle} en formato PNG">
        <svg class="chart-export-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
          <circle cx="8.5" cy="8.5" r="1.5"></circle>
          <polyline points="21 15 16 10 5 21"></polyline>
        </svg>
        <span class="chart-export-text">Guardar PNG</span>
      </button>
    `.trim();
  }

  async function exportChartWithLetterhead(canvasOrId, customTitle, customSubtitle) {
    const srcCanvas = typeof canvasOrId === 'string' ? document.getElementById(canvasOrId) : canvasOrId;
    if (!srcCanvas || !srcCanvas.width || !srcCanvas.height) {
      console.warn('Canvas no encontrado o no inicializado:', canvasOrId);
      return;
    }

    // 1. Obtener títulos del panel si no se especificaron
    const panel = srcCanvas.closest('.chart-panel') || srcCanvas.closest('.section-block') || srcCanvas.parentElement;
    let chartTitle = customTitle;
    if (!chartTitle && panel) {
      const tEl = panel.querySelector('.chart-panel-title') || panel.querySelector('h3, h4');
      if (tEl) chartTitle = tEl.textContent.trim();
    }
    if (!chartTitle) chartTitle = 'Gráfico meteorológico';

    let chartSub = customSubtitle;
    if (!chartSub && panel) {
      const sEl = panel.querySelector('.chart-panel-subtitle') || panel.querySelector('.chart-panel-sub, p');
      if (sEl) chartSub = sEl.textContent.trim();
    }

    // 2. Colores y tema coherente con el modo activo
    const isDark = STATE.theme === 'dark';
    const bg = isDark ? '#0e1714' : '#ffffff';
    const border = isDark ? '#1e2d27' : '#e2e8f0';
    const brandColor = isDark ? '#52b788' : '#1b4332';
    const titleColor = isDark ? '#f1f5f9' : '#0f172a';
    const subtitleColor = isDark ? '#94a3b8' : '#475569';
    const dividerColor = isDark ? 'rgba(255, 255, 255, 0.12)' : '#e2e8f0';
    const footerColor = isDark ? '#94a3b8' : '#64748b';

    // 3. Dimensiones y resolución optimizada (mínimo 1400px para nitidez de impresión y retina)
    const minWidth = 1400;
    const srcW = srcCanvas.width;
    const srcH = srcCanvas.height;
    const scale = Math.max(1, minWidth / srcW);
    const targetW = Math.round(srcW * scale);
    const targetH = Math.round(srcH * scale);

    const padX = Math.round(targetW * 0.04);
    const exportWidth = targetW + (padX * 2);

    // Alturas proporcionales
    const headerH = Math.round(exportWidth * 0.095);
    const footerH = Math.round(exportWidth * 0.045);
    const exportHeight = headerH + targetH + footerH;

    // 4. Crear canvas en memoria
    const outCanvas = document.createElement('canvas');
    outCanvas.width = exportWidth;
    outCanvas.height = exportHeight;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return;

    // Fondo y marco
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, exportWidth, exportHeight);

    ctx.strokeStyle = border;
    ctx.lineWidth = Math.max(1, Math.round(exportWidth * 0.001));
    ctx.strokeRect(0, 0, exportWidth, exportHeight);

    const fontStack = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

    // Membrete: Fila superior (Marca y localización)
    const brandSize = Math.round(exportWidth * 0.016);
    const metaSize = Math.round(exportWidth * 0.0105);

    ctx.fillStyle = brandColor;
    ctx.font = 'bold ' + brandSize + 'px ' + fontStack;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const brandY = Math.round(headerH * 0.22);
    ctx.fillText('🌲 METEORIOTUERTO', padX, brandY);

    const brandW = ctx.measureText('🌲 METEORIOTUERTO').width;
    ctx.fillStyle = subtitleColor;
    ctx.font = '500 ' + metaSize + 'px ' + fontStack;
    ctx.fillText(' · Anuario Meteorológico', padX + brandW + 8, brandY);

    ctx.textAlign = 'right';
    ctx.fillText('Barrio de Arriba · Riotuerto (Cantabria) · 43,341° N, 3,670° O · 115 m', exportWidth - padX, brandY);

    // Línea divisoria cabecera
    const div1Y = Math.round(headerH * 0.42);
    ctx.strokeStyle = dividerColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, div1Y);
    ctx.lineTo(exportWidth - padX, div1Y);
    ctx.stroke();

    // Título del gráfico
    const titleSize = Math.round(exportWidth * 0.020);
    ctx.textAlign = 'left';
    ctx.fillStyle = titleColor;
    ctx.font = 'bold ' + titleSize + 'px ' + fontStack;
    const titleY = Math.round(headerH * 0.65);
    ctx.fillText(chartTitle, padX, titleY);

    // Subtítulo del gráfico
    if (chartSub) {
      const subSize = Math.round(exportWidth * 0.011);
      ctx.fillStyle = subtitleColor;
      ctx.font = 'normal ' + subSize + 'px ' + fontStack;
      let displaySub = chartSub;
      const maxSubW = exportWidth - (padX * 2);
      while (ctx.measureText(displaySub).width > maxSubW && displaySub.length > 5) {
        displaySub = displaySub.slice(0, -4) + '...';
      }
      ctx.fillText(displaySub, padX, Math.round(headerH * 0.88));
    }

    // Dibujar el lienzo de Chart.js
    ctx.drawImage(srcCanvas, padX, headerH, targetW, targetH);

    // Pie de página: Línea divisoria
    const footDivY = exportHeight - footerH + Math.round(footerH * 0.2);
    ctx.beginPath();
    ctx.moveTo(padX, footDivY);
    ctx.lineTo(exportWidth - padX, footDivY);
    ctx.stroke();

    // Pie de página: Metadatos y licencia
    const footSize = Math.round(exportWidth * 0.0095);
    ctx.font = 'normal ' + footSize + 'px ' + fontStack;
    ctx.fillStyle = footerColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const footTextY = footDivY + Math.round(footerH * 0.45);
    ctx.fillText('Fuente: Estación Meteorológica Barrio de Arriba · https://egofer.github.io/meteoriotuerto-web/', padX, footTextY);

    const nowStr = new Date().toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
    ctx.textAlign = 'right';
    ctx.fillText('Licencia CC BY 4.0 · ' + nowStr, exportWidth - padX, footTextY);

    // 5. Descargar archivo PNG
    const safeTitle = chartTitle
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const filename = `meteoriotuerto-${safeTitle || 'grafico'}.png`;

    if (outCanvas.toBlob) {
      outCanvas.toBlob((blob) => {
        if (!blob) {
          downloadDataUrl(outCanvas.toDataURL('image/png'), filename);
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      }, 'image/png');
    } else {
      downloadDataUrl(outCanvas.toDataURL('image/png'), filename);
    }
  }

  function downloadDataUrl(dataUrl, filename) {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  /* ------------------------------------------------------------------------
   * Generador único de las 4 grandes crónicas (Portada y #records) alimentado
   * directamente desde data/records.json -> featured_chronicles
   * ------------------------------------------------------------------------ */
  function renderFeaturedChroniclesGrid(recordsData, headingTag = 'h3') {
    const fc = recordsData?.featured_chronicles || {};
    const fien = fc.fien_2023 || { rain_24h_mm: 125.9, max_gust_kmh: 51.5, month_rain_mm: 509.8, spell_rain_mm: 352.3 };
    const heat = fc.heat_2024 || { temp_max_c: 42.1, temp_max_time: '14:30', humidity_min_pct: 28, wind_gust_kmh: 21.9, wind_dir_deg: 278, temp_amp_c: 23.7 };
    const karl = fc.karlotta_2024 || { wind_gust_kmh: 97.2, wind_gust_time: '16:00', wind_speed_mean_kmh: 20.2, wind_dir_deg: 218, temp_max_c: 18.0 };
    const storm = fc.storm_2025 || { rain_rate_mm_h: 145.2, rain_rate_time: '20:30', rain_daily_mm: 44.5, temp_max_c: 26.2 };

    const H = headingTag === 'h4' ? 'h4' : 'h3';
    const heatSector = degToSector16(heat.wind_dir_deg);
    const karlSector = degToSector16(karl.wind_dir_deg);

    return `
        <div class="featured-episodes-grid">
          <!-- Reportaje principal destacado: Borrasca Fien (2023) -->
          <article class="episode-featured-card episode-card-lead episode-card-rain">
            <div class="episode-lead-main">
              <div class="episode-card-header">
                <div class="episode-badge-wrap">
                  <span class="episode-lead-pill">GRAN CRÓNICA DEL ARCHIVO</span>
                  <span class="episode-badge episode-badge-wet_spell">${getMeteoIcon('rain-heavy', { className: 'meteo-icon-badge' })} Récord de precipitación</span>
                  <span class="episode-tag">Temporal invernal del noroeste</span>
                </div>
                <span class="episode-date mono">16–18 ene. 2023</span>
              </div>
              <${H} class="episode-title episode-title-lead">
                Borrasca Fien: ${fmtNum(fien.rain_24h_mm, 1)} mm en 24 h y el mes más lluvioso del registro histórico
              </${H}>
              <p class="episode-narrative episode-lead-narrative">
                <span class="drop-cap">D</span>urante la tercera semana de enero de 2023, una sucesión de frentes atlánticos de componente oeste-noroeste encontró en el relieve del valle del Covadal una barrera de retención orográfica. La estación registró ${fmtNum(fien.rain_24h_mm, 1)} mm en una sola jornada el 16 de enero y ${fmtNum(fien.spell_rain_mm, 1)} mm acumulados durante la racha lluviosa del 11 al 21 de enero.
              </p>
              <div class="episode-card-footer">
                <a href="#almanaque/2023" class="episode-link-primary">Crónica completa en el Anuario 2023 →</a>
                <div class="episode-links-secondary">
                  <a href="#almanaque/2023/mes-01" class="episode-link-subtle">${getMeteoIcon('calendar-otd', { className: 'meteo-icon-sm' })} Ver enero 2023</a>
                  <span class="episode-link-divider" aria-hidden="true">·</span>
                  <a href="#records/episodio/wet-2023-01-11" class="episode-link-subtle">${getMeteoIcon('storm', { className: 'meteo-icon-sm' })} Episodio extremo ↗</a>
                  <span class="episode-link-divider" aria-hidden="true">·</span>
                  <a href="#explorador/2023-01-14/2023-01-20/rain_daily" class="episode-link-subtle" title="Ver registros brutos de lluvia en el Explorador">🔍 Datos en Explorador</a>
                </div>
              </div>
            </div>
            <div class="episode-lead-sidebar">
              <div class="episode-kpis-strip episode-kpis-lead">
                <div class="episode-kpi">
                  <span class="kpi-label">Lluvia en 24 h</span>
                  <strong class="kpi-val val-rain">${fmtNum(fien.rain_24h_mm, 1)} mm</strong>
                  <span class="kpi-sub">16 de enero (récord absoluto)</span>
                </div>
                <div class="episode-kpi">
                  <span class="kpi-label">Racha máx. (16–18 ene.)</span>
                  <strong class="kpi-val">${fmtNum(fien.max_gust_kmh, 1)} km/h</strong>
                  <span class="kpi-sub">17 de enero (WNW)</span>
                </div>
                <div class="episode-kpi">
                  <span class="kpi-label">Mes de enero</span>
                  <strong class="kpi-val val-rain">${fmtNum(fien.month_rain_mm, 1)} mm</strong>
                  <span class="kpi-sub">Mes récord de la serie</span>
                </div>
              </div>
              <div class="episode-lead-note">
                <span class="lead-note-icon" aria-hidden="true">${getMeteoIcon('flood-river')}</span>
                <p>
                  <strong>Impacto en el registro:</strong> Acumulado mensual equivalente a más de un cuarto de la lluvia de un año completo, marcando el techo histórico de pluviosidad mensual observado en Barrio de Arriba.
                </p>
              </div>
            </div>
          </article>

          <!-- Episodio 2: Techo térmico histórico (2024) -->
          <article class="episode-featured-card episode-card-secondary episode-card-heat">
            <div class="episode-card-header">
              <div class="episode-badge-wrap">
                <span class="episode-badge episode-badge-heatwave">${getMeteoIcon('heat', { className: 'meteo-icon-badge' })} Récord histórico térmico</span>
                <span class="episode-tag">Calor extremo en calma</span>
              </div>
              <span class="episode-date mono">11 ago. 2024</span>
            </div>
            <div class="episode-card-body">
              <${H} class="episode-title">
                ${fmtNum(heat.temp_max_c, 1)} °C en Barrio de Arriba: el pico térmico de la serie meteorológica
              </${H}>
              <div class="episode-kpis-strip">
                <div class="episode-kpi">
                  <span class="kpi-label">Temperatura máx.</span>
                  <strong class="kpi-val val-heat">${fmtNum(heat.temp_max_c, 1)} °C</strong>
                  <span class="kpi-sub">${escapeHtml(heat.temp_max_time)} h</span>
                </div>
                <div class="episode-kpi">
                  <span class="kpi-label">Humedad mín.</span>
                  <strong class="kpi-val">${fmtNum(heat.humidity_min_pct, 0)} %</strong>
                  <span class="kpi-sub">Amplitud ${fmtNum(heat.temp_amp_c, 1)} °C</span>
                </div>
                <div class="episode-kpi">
                  <span class="kpi-label">Racha máx. día</span>
                  <strong class="kpi-val">${fmtNum(heat.wind_gust_kmh, 1)} km/h</strong>
                  <span class="kpi-sub">Media ${heatSector} (${fmtNum(heat.wind_dir_deg, 0)}°)</span>
                </div>
              </div>
              <p class="episode-narrative">
                Jornada de calor acusado con viento muy flojo de componente oeste durante las horas centrales (curva continua por encima de 40 °C entre las 14:00 y las 16:00 h). A las 18:00 h, la entrada súbita de aire marítimo del NNW (caída de 12,0 °C en menos de dos horas y +2,5 hPa, coincidente con aviso de galerna vespertina en la costa) cerró el episodio.
              </p>
            </div>
            <div class="episode-card-footer">
              <a href="#almanaque/2024" class="episode-link-primary">Crónica en Anuario 2024 →</a>
              <div class="episode-links-secondary">
                <a href="#almanaque/2024/mes-08" class="episode-link-subtle">${getMeteoIcon('calendar-otd', { className: 'meteo-icon-sm' })} Ver agosto 2024</a>
                <span class="episode-link-divider" aria-hidden="true">·</span>
                <a href="#records/rankings/top_hottest_days" class="episode-link-subtle">${getMeteoIcon('heat', { className: 'meteo-icon-sm' })} Top 10 calor ↗</a>
                <span class="episode-link-divider" aria-hidden="true">·</span>
                <a href="#explorador/2024-08-09/2024-08-13/temp_max" class="episode-link-subtle" title="Ver serie de temperaturas en el Explorador">🔍 Datos</a>
              </div>
            </div>
          </article>

          <!-- Episodio 3: Vendaval de la borrasca Karlotta (2024) -->
          <article class="episode-featured-card episode-card-secondary episode-card-wind">
            <div class="episode-card-header">
              <div class="episode-badge-wrap">
                <span class="episode-badge episode-badge-foehn_spell">${getMeteoIcon('wind', { className: 'meteo-icon-badge' })} Techo eólico histórico</span>
                <span class="episode-tag">Vendaval atlántico de sur</span>
              </div>
              <span class="episode-date mono">8 feb. 2024</span>
            </div>
            <div class="episode-card-body">
              <${H} class="episode-title">
                Borrasca Karlotta: vendaval de ${fmtNum(karl.wind_gust_kmh, 1)} km/h encajonado en el valle del Covadal
              </${H}>
              <div class="episode-kpis-strip">
                <div class="episode-kpi">
                  <span class="kpi-label">Racha máx. eólica</span>
                  <strong class="kpi-val val-wind">${fmtNum(karl.wind_gust_kmh, 1)} km/h</strong>
                  <span class="kpi-sub">${escapeHtml(karl.wind_gust_time)} h (récord)</span>
                </div>
                <div class="episode-kpi">
                  <span class="kpi-label">Viento medio día</span>
                  <strong class="kpi-val">${fmtNum(karl.wind_speed_mean_kmh, 1)} km/h</strong>
                  <span class="kpi-sub">Máx. ${fmtNum(karl.temp_max_c, 1)} °C</span>
                </div>
                <div class="episode-kpi">
                  <span class="kpi-label">Sector medio</span>
                  <strong class="kpi-val">${karlSector} (${fmtNum(karl.wind_dir_deg, 0)}°)</strong>
                  <span class="kpi-sub">Desde Alisas</span>
                </div>
              </div>
              <p class="episode-narrative">
                El paso de la borrasca Karlotta canalizó un intenso flujo de componente suroeste sobre el valle del Covadal, registrando la racha máxima absoluta de toda la serie instrumental en Barrio de Arriba.
              </p>
            </div>
            <div class="episode-card-footer">
              <a href="#almanaque/2024" class="episode-link-primary">Crónica en Anuario 2024 →</a>
              <div class="episode-links-secondary">
                <a href="#almanaque/2024/mes-02" class="episode-link-subtle">${getMeteoIcon('calendar-otd', { className: 'meteo-icon-sm' })} Ver febrero 2024</a>
                <span class="episode-link-divider" aria-hidden="true">·</span>
                <a href="#records/rankings/top_windiest_days" class="episode-link-subtle">${getMeteoIcon('wind', { className: 'meteo-icon-sm' })} Top 10 eólico ↗</a>
                <span class="episode-link-divider" aria-hidden="true">·</span>
                <a href="#explorador/2024-02-06/2024-02-10/wind_gust" class="episode-link-subtle" title="Ver rachas de viento en el Explorador">🔍 Datos</a>
              </div>
            </div>
          </article>

          <!-- Episodio 4: Tormenta torrencial convectiva (2025) -->
          <article class="episode-featured-card episode-card-secondary episode-card-storm">
            <div class="episode-card-header">
              <div class="episode-badge-wrap">
                <span class="episode-badge episode-badge-coldwave">${getMeteoIcon('storm', { className: 'meteo-icon-badge' })} Diluvio torrencial estival</span>
                <span class="episode-tag">Convección vespertina</span>
              </div>
              <span class="episode-date mono">10 jun. 2025</span>
            </div>
            <div class="episode-card-body">
              <${H} class="episode-title">
                Descarga torrencial récord: tasa instantánea de ${fmtNum(storm.rain_rate_mm_h, 1)} mm/h y ${fmtNum(storm.rain_daily_mm, 1)} mm diarios
              </${H}>
              <div class="episode-kpis-strip">
                <div class="episode-kpi">
                  <span class="kpi-label">Tasa instantánea</span>
                  <strong class="kpi-val val-rain">${fmtNum(storm.rain_rate_mm_h, 1)} mm/h</strong>
                  <span class="kpi-sub">${escapeHtml(storm.rain_rate_time)} h (récord)</span>
                </div>
                <div class="episode-kpi">
                  <span class="kpi-label">Total jornada</span>
                  <strong class="kpi-val val-rain">${fmtNum(storm.rain_daily_mm, 1)} mm</strong>
                  <span class="kpi-sub">10 de junio</span>
                </div>
                <div class="episode-kpi">
                  <span class="kpi-label">T. máxima previa</span>
                  <strong class="kpi-val">${fmtNum(storm.temp_max_c, 1)} °C</strong>
                  <span class="kpi-sub">Tarde cálida</span>
                </div>
              </div>
              <p class="episode-narrative">
                Tras una tarde cálida que alcanzó los ${fmtNum(storm.temp_max_c, 1)} °C, una intensa célula convectiva vespertina descargó sobre Barrio de Arriba con la mayor intensidad instantánea registrada por el pluviómetro en toda la serie.
              </p>
            </div>
            <div class="episode-card-footer">
              <a href="#almanaque/2025" class="episode-link-primary">Crónica en Anuario 2025 →</a>
              <div class="episode-links-secondary">
                <a href="#almanaque/2025/mes-06" class="episode-link-subtle">${getMeteoIcon('calendar-otd', { className: 'meteo-icon-sm' })} Ver junio 2025</a>
                <span class="episode-link-divider" aria-hidden="true">·</span>
                <a href="#records/absolutos" class="episode-link-subtle">${getMeteoIcon('storm', { className: 'meteo-icon-sm' })} Récords ↗</a>
                <span class="episode-link-divider" aria-hidden="true">·</span>
                <a href="#explorador/2025-06-08/2025-06-12/rain_daily" class="episode-link-subtle" title="Ver datos de precipitación en el Explorador">🔍 Datos</a>
              </div>
            </div>
          </article>
        </div>`;
  }

  /* ------------------------------------------------------------------------
   * VISTA 1: PORTADA DEL ALMANAQUE
   * ------------------------------------------------------------------------ */
  async function renderPortada() {
    // MEJ-002: Carga ágil y desacoplada de la Portada.
    // Solo se descargan metadatos globales (index.json), catálogo de récords (records.json) y tiempo en directo.
    // Los almanaques anuales (~1 MB) y comparativas se descargan bajo demanda de forma diferida.
    const [idx, recordsData, liveData] = await Promise.all([
      ensureIndexLoaded(),
      ensureRecordsLoaded(),
      ensureLiveWeatherLoaded().catch(() => null),
    ]);

    const container = document.getElementById('view-portada');
    const overview = idx.series_overview;
    const ref = overview.reference_2022_2025;
    const rec = idx.headline_records;
    const yearsSummary = [...idx.years_summary].sort((a, b) => b.year - a.year);

    // EVO-029 & EVO-044: Titulares sinópticos de autor y efemérides destacadas por tomo anual
    const lastConsDate = overview.last_consolidated_date || '2027-01-01';
    const lastConsMonthIdx = parseInt(lastConsDate.split('-')[1], 10) - 1;
    const lastConsMonthName = (MONTH_NAMES_ES[lastConsMonthIdx] || 'Enero').toLowerCase();
    const y2027Summary = yearsSummary.find((item) => item.year === 2027);
    const y2027Days = y2027Summary?.valid_days ?? 1;
    const y2027Rain = fmtNum(y2027Summary?.rain_total_mm ?? 0.0, 1);

    const YEAR_EDITORIAL_HEADLINES = {
      2022: 'Año cálido y seco con estío prolongado y marcadas suradas otoñales',
      2023: 'Grandes contrastes: el temporal Fien (509,8 mm en enero) y acusada sequía estival',
      2024: 'Récord absoluto de calor (42,1 °C) y temporales atlánticos de viento sur',
      2025: 'Pluviosidad abundante y gran regularidad estacional en el valle',
      2026: 'Año cálido, muy lluvioso en marzo y otoño, y eclipse solar total en agosto',
      2027: `Avance provisional del año en curso (registro consolidado hasta ${lastConsMonthName})`,
    };

    const YEAR_EDITORIAL_HIGHLIGHTS = {
      2022: 'Mes más húmedo: Noviembre (261,1 mm) · 35 días de Surada / Foehn · Racha máx.: 73,4 km/h',
      2023: 'Temporal Fien: 125,9 mm en 24 h y enero récord (509,8 mm) · Máxima de 40,4 °C en agosto',
      2024: 'Récord histórico de 42,1 °C (11 ago.) · Vendaval Karlotta de 97,2 km/h · 2.047,9 mm anuales',
      2025: 'Descarga torrencial récord de 145,2 mm/h en junio · 1.706,9 mm anuales con 218 días de lluvia',
      2026: '365/365 días · 1.937,4 mm anuales · Máx. 41,3 °C (24 jun.) · Eclipse solar total (12 ago.)',
      2027: `${y2027Days} día${y2027Days === 1 ? '' : 's'} observado${y2027Days === 1 ? '' : 's'} hasta ${lastConsMonthName} · ${y2027Rain} mm acumulados`,
    };

    // EVO-044 / EVO-047: Utiliza el mapeo canónico YEAR_TOMES definido a nivel de módulo
    const almanacCardsHtml = yearsSummary.map((y) => {
      const headline = YEAR_EDITORIAL_HEADLINES[y.year] || y.character;
      const highlight = YEAR_EDITORIAL_HIGHLIGHTS[y.year] || `Mes más húmedo: ${escapeHtml(y.wettest_month)} (${fmtNum(y.wettest_month_mm, 1)} mm)`;
      const tomeLabel = YEAR_TOMES[y.year] || `TOMO ${y.year}`;
      const badgeHtml = y.is_provisional
        ? `<span class="badge badge-provisional">Avance en curso</span>`
        : `<span class="badge badge-complete">Tomo consolidado</span>`;

      return `
        <a href="#almanaque/${y.year}" class="almanac-card almanac-tome-card tome-year-${y.year}" aria-label="Abrir almanaque meteorológico de ${y.year}">
          <div class="almanac-tome-spine" aria-hidden="true"></div>
          <div class="almanac-tome-content">
            <div class="almanac-card-top">
              <div class="almanac-tome-meta">
                <span class="almanac-tome-vol">${tomeLabel}</span>
                <span class="almanac-year-num">${y.year}</span>
              </div>
              ${badgeHtml}
            </div>
            <div class="almanac-character">
              <em>${escapeHtml(headline)}</em>
            </div>
            <p class="almanac-headline">
              ${escapeHtml(highlight)}
            </p>
            <div class="almanac-mini-stats">
              <div class="almanac-stat-item">
                <span>Precipitación</span>
                <strong>${fmtNum(y.rain_total_mm, 1)} mm</strong>
                <small>${fmtNum(y.rain_days_02, 0)} días de lluvia</small>
              </div>
              <div class="almanac-stat-item">
                <span>Temperatura</span>
                <strong>${fmtNum(y.temp_mean, 1)} °C</strong>
                <small>${fmtNum(y.temp_min_abs, 1)} / ${fmtNum(y.temp_max_abs, 1)} °C</small>
              </div>
              <div class="almanac-stat-item">
                <span>Techo eólico</span>
                <strong>${fmtNum(y.wind_gust_max_kmh, 1)} km/h</strong>
                <small>${fmtDateES(y.wind_gust_max_date, false)}</small>
              </div>
              <div class="almanac-stat-item">
                <span>Surada (Foehn)</span>
                <strong>${y.foehn_days !== undefined ? fmtNum(y.foehn_days, 0) + ' días' : '—'}</strong>
                <small>Flujo catabático</small>
              </div>
            </div>
            <div class="almanac-card-cta">
              <span>Abrir volumen de ${y.year}</span>
              <span aria-hidden="true">→</span>
            </div>
          </div>
        </a>
      `;
    }).join('');

    // EVO-041: Selector pasivo de estación astronómica para la cartela del frontispicio
    const nowDt = new Date();
    const curMonth = nowDt.getMonth() + 1;
    const curDay = nowDt.getDate();
    const curMd = curMonth * 100 + curDay;
    let seasonInfo;
    if (curMd >= 321 && curMd < 621) {
      seasonInfo = { name: 'Primavera', icon: getMeteoIcon('sprout', { className: 'meteo-icon-badge' }), subtitle: 'Floración y primeras siegas' };
    } else if (curMd >= 621 && curMd < 923) {
      seasonInfo = { name: 'Verano', icon: getMeteoIcon('sun', { className: 'meteo-icon-badge' }), subtitle: 'Estío cantábrico y tormentas orográficas' };
    } else if (curMd >= 923 && curMd < 1221) {
      seasonInfo = { name: 'Otoño', icon: getMeteoIcon('leaf', { className: 'meteo-icon-badge' }), subtitle: 'Régimen de suradas y temporales atlánticos' };
    } else {
      seasonInfo = { name: 'Invierno', icon: getMeteoIcon('frost', { className: 'meteo-icon-badge' }), subtitle: 'Inversiones en vaguada y temporales del NO' };
    }

    container.innerHTML = `
      <!-- Bloque editorial de bienvenida: Frontispicio del Valle del Covadal (EVO-026 / EVO-041) -->
      <article class="editorial-hero frontispiece-hero">
        <div class="frontispiece-header-row">
          <div class="editorial-kicker">NOTARIO DEL CLIMA DE RIOTUERTO · ARCHIVO HISTÓRICO Y MEMORIA ATMOSFÉRICA LOCAL</div>
          <span class="frontispiece-season-badge" title="Estación astronómica actual en Riotuerto">
            <span class="season-badge-dot" aria-hidden="true">${seasonInfo.icon}</span>
            <span>${seasonInfo.name} en el valle · ${seasonInfo.subtitle}</span>
          </span>
        </div>

        <h2 id="portada-heading" class="editorial-title">
          MeteoRiotuerto: la memoria meteorológica y climatológica de Riotuerto
        </h2>

        <div class="frontispiece-layout">
          <div class="frontispiece-main-col">
            <p class="editorial-lead">
              <span class="drop-cap">M</span><strong>eteoRiotuerto</strong> documenta, analiza y custodia el registro continuo obtenido por una
              <strong>estación meteorológica automática particular</strong> instalada en <strong>Barrio de Arriba (municipio de Riotuerto, Cantabria)</strong>, sin vinculación con redes oficiales como AEMET.
              Concebido con la vocación y cercanía de los almanaques tradicionales, transforma sus lecturas
              en crónicas sinópticas, efemérides y memoria climática local al servicio del vecindario, investigadores y aficionados a la meteorología.
            </p>

            <!-- Pastilla de localización geográfica sintética -->
            <div class="hero-geo-pill mono" aria-label="Emplazamiento de la estación">
              <span>📍 Barrio de Arriba · Riotuerto (Cantabria)</span>
              <span class="geo-divider" aria-hidden="true">·</span>
              <span><a href="${idx.station.links.openstreetmap || 'https://www.openstreetmap.org/?mlat=43.341&mlon=-3.670#map=15/43.341/-3.670'}" target="_blank" rel="noopener noreferrer" style="text-decoration:underline" title="Ver coordenadas en OpenStreetMap">43.341° N, 3.670° W</a></span>
              <span class="geo-divider" aria-hidden="true">·</span>
              <span>115 m s. n. m.</span>
            </div>

            <!-- Fila de accesos directos principales -->
            <div class="hero-actions">
              <a href="#almanaque/2025" class="btn btn-primary hero-btn" data-scroll-to="sec-almanaques-title">
                <span>${getMeteoIcon('almanac-book')} Explorar anuarios</span>
                <span aria-hidden="true">↓</span>
              </a>
              <a href="#sec-featured-episodes" class="btn btn-secondary hero-btn" data-scroll-to="sec-featured-episodes">
                <span>${getMeteoIcon('storm')} Grandes acontecimientos</span>
                <span aria-hidden="true">↓</span>
              </a>
              <a href="${idx.station.links.weathercloud || 'https://app.weathercloud.net/d6619283754'}" target="_blank" rel="noopener noreferrer" class="hero-btn-live" title="Consultar lecturas instantáneas en Weathercloud">
                <span class="pulse-dot" aria-hidden="true"></span>
                <span>Tiempo actual en vivo (Weathercloud) ↗</span>
              </a>
            </div>
          </div>

          <!-- Lámina fotográfica documental del valle del Covadal (EVO-041) -->
          <figure class="frontispiece-plate" aria-label="Fotografía panorámica del Valle del Covadal">
            <div class="plate-image-wrap">
              <picture>
                <source srcset="./assets/img/valle-covadal-barrio-de-arriba.webp" type="image/webp">
                <img src="./assets/img/valle-covadal-barrio-de-arriba.jpg" alt="Panorámica de Barrio de Arriba y el valle del río Covadal en Riotuerto (Cantabria, 115 m s. n. m.)" class="frontispiece-img" width="1600" height="900" loading="eager" fetchpriority="high">
              </picture>
              <span class="plate-tag">BARRIO DE ARRIBA · 115 M</span>
            </div>
            <figcaption class="plate-caption">
              <strong>El valle del río Covadal desde Barrio de Arriba:</strong> panorámica del núcleo rural y las praderías cántabras (115 m s. n. m.) con las estribaciones hacia la divisoria montañosa. Fotografía de Jesús Gómez Fernández (<a href="https://commons.wikimedia.org/wiki/File:Barrio_de_Arriba-Riotuerto_01.jpg" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline" title="Ver archivo en Wikimedia Commons">Wikimedia Commons, CC BY-SA 4.0</a>).
            </figcaption>
          </figure>
        </div>
      </article>

      <!-- EVO-042: «La gaceta del día»: Integración armónica de la observación actual y la memoria histórica -->
      <section id="sec-daily-gazette" class="section-block daily-gazette-section" aria-labelledby="gazette-heading">
        <div class="gazette-header">
          <div class="gazette-masthead">
            <span class="gazette-badge">NOTICIA Y MEMORIA</span>
            <span class="gazette-kicker">EDICIÓN DIARIA DE METEORIOTUERTO · BARRIO DE ARRIBA (115 M)</span>
          </div>
          <h2 id="gazette-heading" class="gazette-title">
            La gaceta del día: el tiempo hoy y en la memoria del archivo
          </h2>
          <p class="gazette-subtitle">
            Cotejo simultáneo entre las condiciones meteorológicas vivas en Barrio de Arriba y el registro histórico documentado en esta misma fecha a lo largo de la serie instrumental (2022–2027).
          </p>
        </div>

        <div class="daily-gazette-grid">
          <!-- Columna A: Observación actual en directo -->
          <div class="gazette-col gazette-col-live">
            <div id="sec-live-weather" class="live-weather-card" aria-labelledby="live-weather-heading">
              <!-- Renderizado dinámico por renderLiveWeatherWidget() -->
            </div>
          </div>

          <!-- Columna B: Memoria del día («Tal día como hoy») -->
          <div class="gazette-col gazette-col-otd">
            <div class="section-block on-this-day-section" id="sec-on-this-day" aria-labelledby="sec-otd-title" style="margin-bottom: 0;">
              <div id="on-this-day-widget"></div>
            </div>
          </div>
        </div>
      </section>

      <!-- Síntesis cuantitativa del archivo (Indicadores generales en primer plano) -->
      <div class="kpi-grid" aria-label="Indicadores generales del archivo">
        <div class="kpi-card accent-forest">
          <div class="kpi-label">Cobertura consolidada</div>
          <div class="kpi-value">${fmtNum(overview.total_observed_days, 0)} <span class="kpi-unit">días</span></div>
          <div class="kpi-meta">6 anuarios (2022–2026 completos + 2027 en curso)</div>
        </div>
        <div class="kpi-card accent-rain">
          <div class="kpi-label">Precipitación media (2022–2025)</div>
          <div class="kpi-value">${fmtNum(ref.mean_annual_rain_mm, 1)} <span class="kpi-unit">mm/año</span></div>
          <div class="kpi-meta">Promedio de ${fmtNum(ref.mean_annual_rain_days, 0)} días de lluvia apreciable (≥0,2 mm) al año</div>
        </div>
        <div class="kpi-card accent-heat">
          <div class="kpi-label">Temperatura media (2022–2025)</div>
          <div class="kpi-value">${fmtNum(ref.mean_annual_temp_c, 1)} <span class="kpi-unit">°C</span></div>
          <div class="kpi-meta">Amplitud extrema observada entre ${fmtNum(rec.temp_min.value, 1)} °C y ${fmtNum(rec.temp_max.value, 1)} °C</div>
        </div>
        <div class="kpi-card accent-wind">
          <div class="kpi-label">Techo de racha eólica</div>
          <div class="kpi-value">${fmtNum(rec.max_wind_gust.value, 1)} <span class="kpi-unit">km/h</span></div>
          <div class="kpi-meta">Registrado el ${fmtDateLinkES(rec.max_wind_gust.date, false)} (borrasca Karlotta)</div>
        </div>
      </div>

      <div class="meteo-vignette" aria-hidden="true">${getMeteoIcon('fleuron', { className: 'meteo-icon-vignette' })}</div>

      <!-- EVO-044: Biblioteca de Anuarios (Colección de Almanaques Anuales) -->
      <section class="section-block almanac-library-section" aria-labelledby="sec-almanaques-title">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">BIBLIOTECA DOCUMENTAL DE METEORIOTUERTO · SERIE INSTRUMENTAL (2022–2027)</div>
            <h2 id="sec-almanaques-title" class="section-title">Biblioteca de anuarios meteorológicos</h2>
            <p class="section-subtitle">Cinco volúmenes de archivo: crónicas sinópticas, climogramas diarios, balances hídricos y registros continuos de Barrio de Arriba</p>
          </div>
          <a href="#comparativas" class="btn">Comparar todos los años →</a>
        </div>
        <div class="almanac-cards-grid almanac-library-grid">
          ${almanacCardsHtml}
        </div>
      </section>

      <div class="meteo-vignette" aria-hidden="true">${getMeteoIcon('fleuron', { className: 'meteo-icon-vignette' })}</div>

      <!-- EVO-043: Crónica de Grandes Acontecimientos (plegable en portada para reducir altura en móvil) -->
      <section class="section-block" id="sec-featured-episodes" aria-labelledby="sec-featured-episodes-title">
        <details class="portada-drawer" id="drawer-featured-episodes">
          <summary class="portada-drawer-summary">
            <div>
              <div class="editorial-kicker">MEMORIA CLIMÁTICA DEL MUNICIPIO</div>
              <h2 id="sec-featured-episodes-title" class="section-title">Acontecimientos meteorológicos que marcaron Riotuerto</h2>
              <p class="section-subtitle">4 episodios destacados (Fien 2023, calor 2024, Karlotta 2024 y tormenta 2025) · Pulse para desplegar</p>
            </div>
            <span class="portada-drawer-toggle">Desplegar crónicas</span>
          </summary>
          <div class="portada-drawer-body">
            <div style="display:flex; justify-content:flex-end; margin-bottom:14px;">
              <a href="#records" class="btn">Explorar catálogo de ${recordsData?.extreme_episodes?.total_episodes_count || recordsData?.extreme_episodes?.episodes?.length || 92} episodios extremos →</a>
            </div>
            ${renderFeaturedChroniclesGrid(recordsData, 'h3')}
          </div>
        </details>
      </section>

      <!-- Selección de récords absolutos destacados (plegable en portada) -->
      <section class="section-block" aria-labelledby="sec-records-portada">
        <details class="portada-drawer" id="drawer-records-portada">
          <summary class="portada-drawer-summary">
            <div>
              <h2 id="sec-records-portada" class="section-title">Hitos y extremos registrados (2022–2027)</h2>
              <p class="section-subtitle">Máx. ${fmtNum(rec.temp_max.value, 1)} °C · Mín. ${fmtNum(rec.temp_min.value, 1)} °C · Lluvia 24 h: ${fmtNum(rec.max_daily_rain.value, 1)} mm · Intensidad: ${fmtNum(rec.max_rain_rate.value, 1)} mm/h</p>
            </div>
            <span class="portada-drawer-toggle">Ver fichas</span>
          </summary>
          <div class="portada-drawer-body">
            <div style="display:flex; justify-content:flex-end; margin-bottom:14px;">
              <a href="#records" class="btn">Ver todos los récords y rankings Top 10 →</a>
            </div>
            <div class="kpi-grid">
              <div class="kpi-card accent-heat kpi-record-ink">
                <div class="kpi-label">${escapeHtml(rec.temp_max.label)}</div>
                <div class="kpi-value">${fmtNum(rec.temp_max.value, 1)} <span class="kpi-unit">°C</span></div>
                <div class="kpi-meta"><strong>${fmtDateLinkES(rec.temp_max.date)}</strong> (${rec.temp_max.time} h) · Calor extremo · 28 % HR</div>
              </div>
              <div class="kpi-card accent-cold kpi-record-ink">
                <div class="kpi-label">${escapeHtml(rec.temp_min.label)}</div>
                <div class="kpi-value">${fmtNum(rec.temp_min.value, 1)} <span class="kpi-unit">°C</span></div>
                <div class="kpi-meta"><strong>${fmtDateLinkES(rec.temp_min.date)}</strong> (${rec.temp_min.time} h) · Inversión térmica</div>
              </div>
              <div class="kpi-card accent-rain kpi-record-ink">
                <div class="kpi-label">${escapeHtml(rec.max_daily_rain.label)}</div>
                <div class="kpi-value">${fmtNum(rec.max_daily_rain.value, 1)} <span class="kpi-unit">mm</span></div>
                <div class="kpi-meta"><strong>${fmtDateLinkES(rec.max_daily_rain.date)}</strong> · Borrasca Fien (enero de 509,8 mm)</div>
              </div>
              <div class="kpi-card accent-rain kpi-record-ink">
                <div class="kpi-label">Intensidad máxima de lluvia</div>
                <div class="kpi-value">${fmtNum(rec.max_rain_rate.value, 1)} <span class="kpi-unit">mm/h</span></div>
                <div class="kpi-meta"><strong>${fmtDateLinkES(rec.max_rain_rate.date)}</strong> (${rec.max_rain_rate.time} h) · 44,2 mm en 1 h</div>
              </div>
            </div>
          </div>
        </details>
      </section>

      <!-- Accesos directos compactos al resto del archivo -->
      <section class="section-block portada-directory-grid" aria-labelledby="sec-analisis-archive-title">
        <div class="portada-directory-card">
          <span class="guide-badge">Riotuerto cotidiano</span>
          <h3>Labores del campo, el hogar y fiestas locales</h3>
          <p>Calderas (HDD), siega de praderas (GDD), avisos de mildiu, setas y memoria meteorológica de las 8 fiestas del municipio.</p>
          <div class="portada-directory-actions">
            <a href="#cotidiano" class="btn btn-primary">Abrir cotidiano →</a>
            <a href="#cotidiano/fiestas" class="btn btn-secondary">Fiestas</a>
          </div>
        </div>
        <div class="portada-directory-card">
          <span class="guide-badge">Archivo y análisis</span>
          <h3 id="sec-analisis-archive-title">Comparativas, explorador y metodología</h3>
          <p>Comparador cara a cara, normales del quinquenio, consulta diaria desde 2022 y descargas en formatos abiertos (CSV, JSON, GeoJSON).</p>
          <div class="portada-directory-actions">
            <a href="#comparativas" class="btn btn-primary">Comparativas →</a>
            <a href="#explorador" class="btn btn-secondary">Explorador</a>
            <a href="#metodologia" class="btn btn-secondary">Metodología</a>
          </div>
        </div>
      </section>
    `;

    // Renderizar píldora de tiempo actual en directo (EVO-032 y EVO-034)
    if (liveData) {
      renderLiveWeatherWidget(liveData, ref);
      updateTopLiveBadge(liveData);
    }

    // Temporizador de refresco en segundo plano (EVO-034: cada 60s si la pestaña está activa)
    if (!STATE.liveRefreshTimer) {
      STATE.liveRefreshTimer = setInterval(async () => {
        if (document.visibilityState === 'visible' && STATE.route === 'portada') {
          try {
            const fresh = await ensureLiveWeatherLoaded(true);
            const freshRef = STATE.cache.index?.series_overview?.reference_2022_2025;
            renderLiveWeatherWidget(fresh, freshRef);
            updateTopLiveBadge(fresh);
          } catch (_) {}
        }
      }, 60000);
    }

    // Renderizar bloque «Un día como hoy en MeteoRiotuerto» de forma diferida (EVO-004, EVO-028, MEJ-002)
    renderOnThisDayWidget(idx, recordsData);
  }

  /* ------------------------------------------------------------------------
   * Cálculo astronómico de orto y ocaso solar (ecuación NOAA) para Barrio de Arriba
   * ------------------------------------------------------------------------ */
  function computeSolarTimes(dateStr, lat = 43.341, lon = -3.670) {
    try {
      const targetStr = (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr))
        ? dateStr
        : new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
      const [y, m, d] = targetStr.split('-').map(Number);
      if (!y || !m || !d) return null;

      const utcNoon = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      const madridStr = utcNoon.toLocaleString('en-US', { timeZone: 'Europe/Madrid', hour12: false });
      const madridDate = new Date(`${madridStr} UTC`);
      const tzOffsetHours = (madridDate - utcNoon) / 3600000;

      const startOfYear = Date.UTC(y, 0, 0);
      const doy = Math.floor((Date.UTC(y, m - 1, d) - startOfYear) / 86400000);
      const daysInYear = ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 366 : 365;

      const gamma = ((2 * Math.PI) / daysInYear) * (doy - 1);
      const eqtime = 229.18 * (
        0.000075 +
        0.001868 * Math.cos(gamma) -
        0.032077 * Math.sin(gamma) -
        0.014615 * Math.cos(2 * gamma) -
        0.040849 * Math.sin(2 * gamma)
      );
      const decl = (
        0.006918 -
        0.399912 * Math.cos(gamma) +
        0.070257 * Math.sin(gamma) -
        0.006758 * Math.cos(2 * gamma) +
        0.000907 * Math.sin(2 * gamma) -
        0.002697 * Math.cos(3 * gamma) +
        0.00148 * Math.sin(3 * gamma)
      );

      const latRad = (lat * Math.PI) / 180;
      const zenithRad = (90.833 * Math.PI) / 180;
      const cosHa = (Math.cos(zenithRad) / (Math.cos(latRad) * Math.cos(decl))) - Math.tan(latRad) * Math.tan(decl);
      if (cosHa < -1 || cosHa > 1) return null;

      const haDeg = (Math.acos(cosHa) * 180) / Math.PI;
      const sunriseUtcMin = 720 - 4 * (lon + haDeg) - eqtime;
      const sunsetUtcMin = 720 - 4 * (lon - haDeg) - eqtime;

      const sunriseLocalMin = Math.round(sunriseUtcMin + tzOffsetHours * 60);
      const sunsetLocalMin = Math.round(sunsetUtcMin + tzOffsetHours * 60);

      const fmtLocalMin = (localMin) => {
        const wrapped = ((localMin % 1440) + 1440) % 1440;
        const hh = String(Math.floor(wrapped / 60)).padStart(2, '0');
        const mm = String(wrapped % 60).padStart(2, '0');
        return `${hh}:${mm}`;
      };

      const dayLenMin = sunsetLocalMin - sunriseLocalMin;
      const dh = Math.floor(dayLenMin / 60);
      const dm = dayLenMin % 60;

      return {
        sunrise: fmtLocalMin(sunriseLocalMin),
        sunset: fmtLocalMin(sunsetLocalMin),
        duration: `${dh} h ${String(dm).padStart(2, '0')} min`,
      };
    } catch (_err) {
      return null;
    }
  }

  /* ------------------------------------------------------------------------
   * Cálculo astronómico de fase lunar (ciclo sinódico) para Barrio de Arriba
   * ------------------------------------------------------------------------ */
  function computeLunarPhase(dateStr) {
    try {
      const targetStr = (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr))
        ? dateStr
        : new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
      const [y, m, d] = targetStr.split('-').map(Number);
      if (!y || !m || !d) return null;

      const utcMs = Date.UTC(y, m - 1, d, 12, 0, 0);
      const refNewMoonMs = Date.UTC(2000, 0, 6, 18, 14, 0);
      const synodicMonth = 29.53058867;
      const daysSince = (utcMs - refNewMoonMs) / 86400000;
      const cyclePos = (((daysSince / synodicMonth) % 1) + 1) % 1;
      const illumination = Math.round(((1 - Math.cos(cyclePos * 2 * Math.PI)) / 2) * 100);

      let name;
      let iconKey;
      if (cyclePos < 0.033 || cyclePos >= 0.967) {
        name = 'Luna nueva';
        iconKey = 'moon-new';
      } else if (cyclePos < 0.217) {
        name = 'Luna creciente';
        iconKey = 'moon-waxing-crescent';
      } else if (cyclePos < 0.283) {
        name = 'Cuarto creciente';
        iconKey = 'moon-first-quarter';
      } else if (cyclePos < 0.467) {
        name = 'Gibosa creciente';
        iconKey = 'moon-waxing-gibbous';
      } else if (cyclePos < 0.533) {
        name = 'Luna llena';
        iconKey = 'moon-full';
      } else if (cyclePos < 0.717) {
        name = 'Gibosa menguante';
        iconKey = 'moon-waning-gibbous';
      } else if (cyclePos < 0.783) {
        name = 'Cuarto menguante';
        iconKey = 'moon-last-quarter';
      } else {
        name = 'Luna menguante';
        iconKey = 'moon-waning-crescent';
      }

      return { name, illumination, iconKey, cyclePos };
    } catch (_err) {
      return null;
    }
  }

  /* Nombres tradicionales de las lunas llenas por mes en el hemisferio norte */
  const FULL_MOON_NAMES_NORTH = [
    '',
    'Luna del Lobo',
    'Luna de Nieve',
    'Luna del Gusano',
    'Luna Rosa',
    'Luna de las Flores',
    'Luna de Fresa',
    'Luna del Ciervo',
    'Luna del Esturión',
    'Luna de la Cosecha',
    'Luna del Cazador',
    'Luna del Castor',
    'Luna Fría',
  ];

  function getFullMoonName(monthNum) {
    return FULL_MOON_NAMES_NORTH[Number(monthNum)] || '';
  }

  function findFullMoonDaysInMonth(year, monthNum) {
    const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
    const phases = [];
    for (let d = 0; d <= daysInMonth + 1; d += 1) {
      const iso = new Date(Date.UTC(year, monthNum - 1, d)).toISOString().slice(0, 10);
      const lp = computeLunarPhase(iso);
      if (lp) {
        phases.push({ day: d, iso, dist: Math.abs(lp.cyclePos - 0.5) });
      }
    }
    const peaks = [];
    for (let i = 1; i <= phases.length - 2; i += 1) {
      const cur = phases[i];
      if (cur.day < 1 || cur.day > daysInMonth) continue;
      const prev = phases[i - 1];
      const next = phases[i + 1];
      const isLocalMin = cur.dist <= prev.dist && cur.dist < next.dist;
      if (isLocalMin && cur.dist < 0.035) {
        peaks.push(cur.day);
      }
    }
    return peaks;
  }

  /* Episodios contrastados de galerna y transiciones bruscas del noroeste (serie semihoraria 2023–2026) */
  const GALERNA_AND_SHIFT_EVENTS = [
    {
      date: '2023-05-03',
      time: '19:30',
      category: 'galerna',
      categoryLabel: 'Galerna litoral · aviso AEMET',
      shortNote: 'Galerna NW (aviso amarillo)',
      tempDrop: '31,0 → 20,4 °C (−10,6 °C)',
      humJump: '39 → 59 % (+20 %)',
      presJump: '+5,9 hPa',
      gustShift: '29,5 km/h · 192° → 322°',
      context: 'Aviso amarillo por galerna en el litoral cántabro desde las 20:00 h tras una tarde de surada.',
    },
    {
      date: '2024-08-11',
      time: '18:00',
      category: 'galerna',
      categoryLabel: 'Galerna litoral · aviso AEMET',
      shortNote: 'Galerna NW vespertina',
      tempDrop: '41,2 → 29,2 °C (−12,0 °C)',
      humJump: '35 → 64 % (+29 %)',
      presJump: '+2,5 hPa',
      gustShift: '18,3 km/h · 260° → 340°',
      context: 'Entrada marítima fresca tras el pico récord de 42,1 °C, con advertencia de galerna vespertina en costa.',
    },
    {
      date: '2024-10-09',
      time: '15:00',
      category: 'galerna',
      categoryLabel: 'Galerna litoral · aviso AEMET',
      shortNote: 'Galerna NW · borrasca Kirk',
      tempDrop: '25,8 → 15,3 °C (−10,5 °C)',
      humJump: '63 → 95 % (+32 %)',
      presJump: '+9,4 hPa',
      gustShift: '48,0 km/h · 302° → 319°',
      context: 'Aviso naranja por galerna y fenómenos costeros asociado a los restos del huracán Kirk.',
    },
    {
      date: '2026-05-22',
      time: '20:30–22:00',
      category: 'galerna',
      categoryLabel: 'Galerna litoral · aviso AEMET',
      shortNote: 'Galerna NW (aviso amarillo)',
      tempDrop: '34,2 → 21,0 °C (−7,5 °C en 2 h)',
      humJump: '48 → 69 % (+21 %)',
      presJump: '+4,9 hPa',
      gustShift: '20,1 km/h · NE → 334°',
      context: 'Aviso amarillo por galerna en el litoral de Cantabria tras una tarde de 35,9 °C en el valle.',
    },
    {
      date: '2023-09-04',
      time: '16:30',
      category: 'other',
      categoryLabel: 'Tormenta / DANA',
      shortNote: 'Tormenta intensa (DANA)',
      tempDrop: '30,0 → 23,5 °C (−6,5 °C)',
      humJump: '50 → 81 % (+31 %)',
      presJump: '+1,3 hPa',
      gustShift: '34,9 km/h · 17° → 256°',
      context: 'Episodio tormentoso ligado a una DANA con intensidad punta de 84,0 mm/h en Barrio de Arriba.',
    },
    {
      date: '2024-04-06',
      time: '07:00',
      category: 'other',
      categoryLabel: 'Frente atlántico (Kathleen)',
      shortNote: 'Frente brusco (Kathleen)',
      tempDrop: '28,4 → 16,3 °C (−12,1 °C)',
      humJump: '21 → 73 % (+52 %)',
      presJump: '+5,3 hPa',
      gustShift: '20,1 km/h · 190° → 349°',
      context: 'Ruptura brusca de surada nocturna por frente asociado a la borrasca Kathleen (avisos de viento y costa).',
    },
    {
      date: '2026-07-12',
      time: '16:00',
      category: 'other',
      categoryLabel: 'Tormenta convectiva',
      shortNote: 'Tormenta (aviso naranja)',
      tempDrop: '34,6 → 28,0 °C (−6,6 °C)',
      humJump: '49 → 77 % (+28 %)',
      presJump: '+0,9 hPa',
      gustShift: '18,3 km/h · 231° → 321°',
      context: 'Irrupción convectiva con aviso naranja por tormentas en Cantabria, sin tipificación de galerna litoral.',
    },
  ];
  const NOTABLE_SHIFTS_BY_DATE = Object.fromEntries(
    GALERNA_AND_SHIFT_EVENTS.map((ev) => [ev.date, ev.shortNote])
  );

  /* ------------------------------------------------------------------------
   * Hoja del mes imprimible (1 línea por día, resumen y notas en A4 vertical)
   * ------------------------------------------------------------------------ */
  function closeMonthlySheetModal() {
    const existing = document.getElementById('monthly-sheet-overlay');
    if (existing) existing.remove();
    document.body.classList.remove('print-mode-monthly-sheet');
  }

  function openMonthlySheetModal(alm, monthNum) {
    if (!alm || !alm.daily_series || !alm.monthly) return;
    const mNum = Number(monthNum);
    const mObj = alm.monthly.find((m) => Number(m.month) === mNum);
    if (!mObj || mObj.valid_days === 0) return;

    closeMonthlySheetModal();

    const ds = alm.daily_series;
    const prefix = `${alm.year}-${String(mNum).padStart(2, '0')}-`;
    const fullMoonDays = findFullMoonDaysInMonth(alm.year, mNum);
    const fullMoonName = getFullMoonName(mNum);
    const weekdaysShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

    const rows = [];
    for (let i = 0; i < (ds.dates || []).length; i += 1) {
      const iso = ds.dates[i];
      if (!iso || !iso.startsWith(prefix)) continue;
      const dayNum = Number(iso.slice(8, 10));
      const dObj = new Date(`${iso}T12:00:00`);
      const wd = weekdaysShort[dObj.getDay()] || '';
      const tmin = ds.temp_min?.[i];
      const tmean = ds.temp_mean?.[i];
      const tmax = ds.temp_max?.[i];
      const rain = ds.rain_daily?.[i];
      const gust = ds.wind_gust?.[i];
      const wdir = ds.wind_dir?.[i];
      const hum = ds.humidity_mean?.[i];
      const pres = ds.pressure_rel?.[i];
      const foehn = ds.foehn_flag?.[i] === 1;

      const notes = [];
      if (tmean === null || tmean === undefined) {
        notes.push('Sin registro');
      } else {
        if (tmin !== null && tmin <= 0) notes.push('Helada');
        if (tmax !== null && tmax >= 30) notes.push('Calor ≥30 °C');
        if (tmin !== null && tmin >= 20) notes.push('Noche tropical');
        if (foehn) notes.push('Surada/Foehn');
        if (rain !== null && rain >= 30) notes.push('Lluvia ≥30 mm');
      }
      if (NOTABLE_SHIFTS_BY_DATE[iso]) {
        notes.push(NOTABLE_SHIFTS_BY_DATE[iso]);
      }
      if (fullMoonDays.includes(dayNum)) {
        notes.push(`Luna llena (${fullMoonName})`);
      }

      const isMaxT = tmax !== null && mObj.temp_max_date === iso;
      const isMinT = tmin !== null && mObj.temp_min_date === iso;
      const isMaxR = rain !== null && rain > 0 && mObj.rain_max_date === iso;
      const isMaxG = gust !== null && mObj.wind_gust_date === iso;

      const sector = (wdir !== null && wdir !== undefined) ? degToSector16(wdir) : '';

      rows.push(`
        <tr class="${tmean === null || tmean === undefined ? 'ms-row-missing' : ''}">
          <td class="mono ms-col-day"><strong>${String(dayNum).padStart(2, '0')}</strong> <span class="ms-wd">${wd}</span></td>
          <td class="num ${isMinT ? 'ms-record-ink' : ''}">${tmin !== null && tmin !== undefined ? fmtNum(tmin, 1) : '—'}</td>
          <td class="num">${tmean !== null && tmean !== undefined ? fmtNum(tmean, 1) : '—'}</td>
          <td class="num ${isMaxT ? 'ms-record-ink' : ''}">${tmax !== null && tmax !== undefined ? fmtNum(tmax, 1) : '—'}</td>
          <td class="num ${isMaxR ? 'ms-record-ink' : ''}">${rain !== null && rain !== undefined ? (rain > 0 ? fmtNum(rain, 1) : '0,0') : '—'}</td>
          <td class="num ${isMaxG ? 'ms-record-ink' : ''}">${gust !== null && gust !== undefined ? `${fmtNum(gust, 1)}${sector ? ` <small>${sector}</small>` : ''}` : '—'}</td>
          <td class="num">${hum !== null && hum !== undefined ? fmtNum(hum, 0) : '—'}</td>
          <td class="num">${pres !== null && pres !== undefined ? fmtNum(pres, 1) : '—'}</td>
          <td class="ms-col-notes">${escapeHtml(notes.join(' · ') || '—')}</td>
        </tr>
      `);
    }

    const availableMonths = alm.monthly.filter((m) => m.valid_days > 0).map((m) => Number(m.month));
    const curPos = availableMonths.indexOf(mNum);
    const prevM = curPos > 0 ? availableMonths[curPos - 1] : null;
    const nextM = curPos >= 0 && curPos < availableMonths.length - 1 ? availableMonths[curPos + 1] : null;

    const fullMoonSummary = fullMoonDays.length
      ? `Luna llena: día ${fullMoonDays.join(' y ')} (${fullMoonName} · denom. tradicional hemisferio norte).`
      : '';

    const overlay = document.createElement('div');
    overlay.id = 'monthly-sheet-overlay';
    overlay.className = 'monthly-sheet-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'monthly-sheet-title');

    overlay.innerHTML = `
      <div class="monthly-sheet-toolbar" role="toolbar" aria-label="Acciones de la hoja mensual">
        <div class="monthly-sheet-nav-group">
          ${prevM ? `<button type="button" class="btn btn-secondary" data-ms-month="${prevM}">← ${MONTH_NAMES_ES[prevM - 1]}</button>` : ''}
          ${nextM ? `<button type="button" class="btn btn-secondary" data-ms-month="${nextM}">${MONTH_NAMES_ES[nextM - 1]} →</button>` : ''}
        </div>
        <div class="monthly-sheet-nav-group">
          <button type="button" id="btn-print-monthly-sheet" class="btn btn-primary">Imprimir hoja (A4)</button>
          <button type="button" id="btn-close-monthly-sheet" class="btn btn-secondary" aria-label="Cerrar hoja mensual">Cerrar ✕</button>
        </div>
      </div>

      <article class="monthly-sheet-paper">
        <header class="monthly-sheet-header">
          <div class="monthly-sheet-kicker">METEORIOTUERTO · HOJA MENSUAL DE OBSERVACIÓN · ESTACIÓN PARTICULAR</div>
          <div class="monthly-sheet-title-row">
            <h2 id="monthly-sheet-title">${escapeHtml(mObj.name)} de ${alm.year}</h2>
            <span class="monthly-sheet-loc">Barrio de Arriba (Riotuerto, Cantabria · 115 m s. n. m.)</span>
          </div>
        </header>

        <div class="table-responsive">
          <table class="monthly-sheet-table">
            <caption class="table-caption">Registro diario de ${escapeHtml(mObj.name)} de ${alm.year} en Barrio de Arriba (Riotuerto)</caption>
            <thead>
              <tr>
                <th scope="col">Día</th>
                <th scope="col" class="num">T. mín (°C)</th>
                <th scope="col" class="num">T. med (°C)</th>
                <th scope="col" class="num">T. máx (°C)</th>
                <th scope="col" class="num">Lluvia (mm)</th>
                <th scope="col" class="num">Racha (km/h)</th>
                <th scope="col" class="num">HR (%)</th>
                <th scope="col" class="num">Pres. (hPa)</th>
                <th scope="col">Notas del día</th>
              </tr>
            </thead>
            <tbody>
              ${rows.join('')}
            </tbody>
          </table>
        </div>

        <footer class="monthly-sheet-summary">
          <div class="monthly-sheet-kpis">
            <span><strong>T. media:</strong> ${fmtNum(mObj.temp_mean, 1)} °C</span>
            <span><strong>Máx. abs.:</strong> <span class="ms-record-ink">${fmtNum(mObj.temp_max_abs, 1)} °C</span> (${fmtDateShortMonth(mObj.temp_max_date)})</span>
            <span><strong>Mín. abs.:</strong> <span class="ms-record-ink">${fmtNum(mObj.temp_min_abs, 1)} °C</span> (${fmtDateShortMonth(mObj.temp_min_date)})</span>
            <span><strong>Lluvia total:</strong> ${fmtNum(mObj.rain_total, 1)} mm (${mObj.rain_days_02} d ≥0,2 mm)</span>
            <span><strong>Máx. 24 h:</strong> <span class="ms-record-ink">${fmtNum(mObj.rain_max_day, 1)} mm</span> (${fmtDateShortMonth(mObj.rain_max_date)})</span>
            <span><strong>Racha máx.:</strong> <span class="ms-record-ink">${fmtNum(mObj.wind_gust_max, 1)} km/h</span> (${fmtDateShortMonth(mObj.wind_gust_date)})</span>
            <span><strong>Heladas / Suradas:</strong> ${mObj.frost_days ?? 0} d / ${mObj.foehn_days ?? 0} d</span>
            <span><strong>Cobertura:</strong> ${mObj.valid_days}/${mObj.calendar_days} días</span>
          </div>
          ${fullMoonSummary ? `<p class="monthly-sheet-note">${escapeHtml(fullMoonSummary)}</p>` : ''}
          <p class="monthly-sheet-foot">Archivo particular MeteoRiotuerto (sin vinculación con AEMET) · Licencia CC BY 4.0 · egofer.github.io/meteoriotuerto-web</p>
        </footer>
      </article>
    `;

    document.body.appendChild(overlay);

    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) closeMonthlySheetModal();
    });
    overlay.querySelector('#btn-close-monthly-sheet')?.addEventListener('click', closeMonthlySheetModal);
    overlay.querySelectorAll('[data-ms-month]').forEach((b) => {
      b.addEventListener('click', () => openMonthlySheetModal(alm, Number(b.dataset.msMonth)));
    });
    overlay.querySelector('#btn-print-monthly-sheet')?.addEventListener('click', () => {
      document.body.classList.add('print-mode-monthly-sheet');
      const cleanup = () => {
        document.body.classList.remove('print-mode-monthly-sheet');
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      setTimeout(() => window.print(), 80);
    });
  }

  /* ------------------------------------------------------------------------
   * EVO-034: Renderizado del widget de tiempo actual en directo (Weather Underground + Ecowitt)
   * ------------------------------------------------------------------------ */
  function renderLiveWeatherWidget(live, ref) {
    const wrap = document.getElementById('sec-live-weather');
    if (!wrap || !live) return;

    const isLive = live.source_type === 'live_api';
    const badgeText = isLive
      ? `Tiempo real · Weather Underground (${live.station_id || 'IRIOTU1'})`
      : 'Sin señal en directo · Último dato consolidado';
    const badgeClass = isLive ? 'live-badge' : 'live-badge badge-offline';
    const liveTime = live.time || (live.timestamp_str ? (live.timestamp_str.includes(' ') ? live.timestamp_str.split(' ')[1].substring(0, 5) : live.timestamp_str) : '—');
    const liveDate = live.date || (live.timestamp_str ? (live.timestamp_str.includes(' ') ? live.timestamp_str.split(' ')[0] : '') : '');

    // Contraste climatológico con la referencia histórica del mes en curso
    let contrastHtml = '';
    if (ref && ref.monthly_mean_temp_c && liveDate) {
      const parts = liveDate.split('-');
      const mIdx = parts.length > 1 ? parseInt(parts[1], 10) - 1 : 9;
      const mName = MONTH_NAMES_ES[mIdx] || '';
      const refMonthTemp = ref.monthly_mean_temp_c[mIdx];
      const refMonthRain = ref.monthly_mean_rain_mm[mIdx];

      if (refMonthTemp !== undefined && live.temperature_c !== null) {
        const todayRangeNote = (live.temp_min_c !== null && live.temp_max_c !== null)
          ? `Rango térmico observado hoy: <strong>${fmtNum(live.temp_min_c, 1)} °C</strong> a <strong>${fmtNum(live.temp_max_c, 1)} °C</strong>. `
          : '';
        contrastHtml = `
          <div class="live-climatology-contrast" role="note">
            <span aria-hidden="true">${getMeteoIcon('almanac-book', { className: 'meteo-icon-sm' })}</span>
            <div>
              <strong>Referencia climatológica de ${mName.toLowerCase()}:</strong>
              ${todayRangeNote}La temperatura media diaria histórica de ${mName.toLowerCase()} en Barrio de Arriba (2022–2025) es de <strong>${fmtNum(refMonthTemp, 1)} °C</strong> y la precipitación media mensual de <strong>${fmtNum(refMonthRain, 1)} mm</strong> (hoy acumulados: <strong>${fmtNum(live.rain_daily_mm, 1)} mm</strong>).
            </div>
          </div>
        `;
      }
    }

    // Subtítulos dinámicos enriquecidos con extremos del día
    const relTime = formatRelativeTime(live.timestamp || live.timestamp_str);
    const synopticPillHtml = evaluateLiveDiagnostic(live);
    const bft = speedToBeaufort(live.wind_speed_kmh);
    const uvCat = classifyUvIndex(live.uv_index);

    const tempExtremesStr = (live.temp_min_c !== null && live.temp_max_c !== null)
      ? `Mín: <strong>${fmtNum(live.temp_min_c, 1)} °C</strong> · Máx: <strong>${fmtNum(live.temp_max_c, 1)} °C</strong>`
      : 'Extremo térmico en consolidación';

    const humRangeStr = (live.humidity_min_pct !== null && live.humidity_max_pct !== null)
      ? `Rango hoy: <strong>${fmtNum(live.humidity_min_pct, 0)} %</strong> – <strong>${fmtNum(live.humidity_max_pct, 0)} %</strong>`
      : 'Condensación sobre pastos y follaje';

    const windRachaStr = live.wind_gust_day_max_kmh !== null
      ? `Racha máx hoy: <strong>${fmtNum(live.wind_gust_day_max_kmh, 1)} km/h</strong>`
      : (live.wind_gust_kmh ? `Racha: <strong>${fmtNum(live.wind_gust_kmh, 1)} km/h</strong>` : 'Racha del momento');

    const windDirStr = live.wind_direction_deg !== null
      ? `Rumbo: <strong>${live.wind_direction_deg}° (${live.wind_direction_cardinal})</strong>${live.wind_direction_name || ''}`
      : 'Rumbo: —';

    const baroTrendStr = live.pressure_trend_hpa !== null
      ? `Tendencia: <strong>${live.pressure_trend_hpa >= 0 ? '+' : ''}${fmtNum(live.pressure_trend_hpa, 2)} hPa / 3 h</strong>`
      : 'Presión relativa a nivel del mar';

    const solarTimes = computeSolarTimes(liveDate);
    const solarHtml = solarTimes
      ? `<span class="live-solar-times">${getMeteoIcon('sun', { className: 'meteo-icon-sm' })} Orto: <strong>${solarTimes.sunrise} h</strong> · Ocaso: <strong>${solarTimes.sunset} h</strong> <span class="live-solar-dur">(${solarTimes.duration} de luz)</span></span>`
      : '';

    const lunarPhase = computeLunarPhase(liveDate);
    const liveMonthNum = liveDate ? Number(liveDate.split('-')[1]) : (new Date().getMonth() + 1);
    const fullMoonTag = (lunarPhase && lunarPhase.iconKey === 'moon-full' && getFullMoonName(liveMonthNum))
      ? ` <span class="live-solar-dur" title="Denominación tradicional de almanaque del hemisferio norte">· ${getFullMoonName(liveMonthNum)}</span>`
      : '';
    const lunarHtml = lunarPhase
      ? `<span class="live-lunar-phase">${getMeteoIcon(lunarPhase.iconKey, { className: 'meteo-icon-sm' })} Fase lunar: <strong>${lunarPhase.name}</strong>${fullMoonTag} <span class="live-solar-dur">(${lunarPhase.illumination} % iluminada)</span></span>`
      : '';

    wrap.innerHTML = `
      <div class="live-weather-header">
        <div class="live-weather-title-wrap">
          <span class="${badgeClass}">
            <span class="live-pulse-dot" aria-hidden="true"></span>
            <span>${badgeText}</span>
          </span>
          <h3 id="live-weather-heading" class="live-weather-title">Tiempo actual en Barrio de Arriba</h3>
          ${isLive
            ? `<span class="live-weather-time">Observación del <strong>${fmtDateES(liveDate, false)}</strong> a las <strong>${escapeHtml(liveTime)} h</strong>${relTime ? ` <em class="live-rel-time">(${relTime})</em>` : ''}</span>`
            : `<span class="live-weather-time">Sin observaciones recientes en directo</span>`}
          ${solarHtml}
          ${lunarHtml}
        </div>
        <div class="live-weather-actions">
          <button type="button" id="btn-live-refresh" class="btn-live-action" title="Actualizar lectura instantánea desde Weather Underground">
            <span class="spin-icon" aria-hidden="true">${getMeteoIcon('refresh')}</span>
            <span>Actualizar</span>
          </button>
          <a href="${escapeHtml(live.wunderground_url || 'https://www.wunderground.com/dashboard/pws/IRIOTU1')}" target="_blank" rel="noopener noreferrer" class="btn-live-action" title="Abrir estación IRIOTU1 en Weather Underground">
            <span aria-hidden="true">↗</span>
            <span>Wunderground</span>
          </a>
          <a href="https://www.ecowitt.net/home/index?id=33161" target="_blank" rel="noopener noreferrer" class="btn-live-action" title="Abrir monitor completo en Ecowitt.net">
            <span aria-hidden="true">↗</span>
            <span>Ecowitt.net</span>
          </a>
        </div>
      </div>

      ${!isLive ? `
      <div class="live-fallback-notice" role="alert">
        <span aria-hidden="true">${getMeteoIcon('alert', { className: 'meteo-icon-sm' })}</span>
        <div>
          <strong>Incidencia en el enlace en directo:</strong>
          Weather Underground (<code>${escapeHtml(live.station_id || 'IRIOTU1')}</code>) no está devolviendo observaciones recientes en este momento. Para evitar confusiones, no se muestran lecturas actuales.${liveDate ? ` Puede consultar la última jornada consolidada en el archivo: <a href="#dia/${escapeHtml(liveDate)}" class="date-link">${fmtDateES(liveDate, false)}</a>.` : ''}
        </div>
      </div>` : `
      ${synopticPillHtml ? `<div class="live-synoptic-pill" role="status">${synopticPillHtml}</div>` : ''}

      <div class="live-kpi-grid" aria-label="Condiciones meteorológicas actuales">
        <div class="live-kpi-card">
          <div class="live-kpi-card-header">
            <span>${getMeteoIcon('thermometer', { className: 'meteo-icon-kpi' })} Temperatura</span>
            <span class="live-kpi-unit">Extremos del día</span>
          </div>
          <div class="live-kpi-main-val">
            ${live.temperature_c !== null ? fmtNum(live.temperature_c, 1) : '—'} <span class="live-kpi-unit">°C</span>
          </div>
          <div class="live-kpi-subdetail">
            Sensación: <strong>${live.feels_like_c !== null ? fmtNum(live.feels_like_c, 1) : '—'} °C</strong><br>
            ${tempExtremesStr}
          </div>
        </div>

        <div class="live-kpi-card">
          <div class="live-kpi-card-header">
            <span>${getMeteoIcon('droplet', { className: 'meteo-icon-kpi' })} Humedad relativa</span>
            <span class="live-kpi-unit">Higrometría</span>
          </div>
          <div class="live-kpi-main-val">
            ${live.humidity_pct !== null ? fmtNum(live.humidity_pct, 0) : '—'} <span class="live-kpi-unit">%</span>
          </div>
          <div class="live-kpi-subdetail">
            Punto de rocío: <strong>${live.dew_point_c !== null ? fmtNum(live.dew_point_c, 1) : '—'} °C</strong><br>
            ${humRangeStr}
          </div>
        </div>

        <div class="live-kpi-card">
          <div class="live-kpi-card-header">
            <span>${getMeteoIcon('rain-gauge', { className: 'meteo-icon-kpi' })} Precipitación hoy</span>
            <span class="live-kpi-unit">Pluviometría</span>
          </div>
          <div class="live-kpi-main-val">
            ${live.rain_daily_mm !== null ? fmtNum(live.rain_daily_mm, 1) : '0,0'} <span class="live-kpi-unit">mm</span>
          </div>
          <div class="live-kpi-subdetail">
            Intensidad actual: <strong>${live.rain_rate_mm_h !== null ? fmtNum(live.rain_rate_mm_h, 1) : '0,0'} mm/h</strong><br>
            Acumulador balancín calibrado WH40
          </div>
        </div>

        <div class="live-kpi-card">
          <div class="live-kpi-card-header">
            <span>${getMeteoIcon('wind-vane', { className: 'meteo-icon-kpi' })} Viento y racha</span>
            <span class="live-kpi-unit">Anemometría</span>
          </div>
          <div class="live-kpi-main-val">
            ${live.wind_speed_kmh !== null ? fmtNum(live.wind_speed_kmh, 1) : '0,0'} <span class="live-kpi-unit">km/h</span>
          </div>
          <div class="live-kpi-subdetail">
            ${bft ? `<strong>Fuerza ${bft.force} Beaufort</strong> (${bft.label})<br>` : ''}
            ${windRachaStr}<br>
            ${windDirStr}
          </div>
        </div>

        <div class="live-kpi-card">
          <div class="live-kpi-card-header">
            <span>${getMeteoIcon('barometer', { className: 'meteo-icon-kpi' })} Barometría y Sol</span>
            <span class="live-kpi-unit">Atmósfera</span>
          </div>
          <div class="live-kpi-main-val">
            ${live.pressure_relative_hpa !== null ? fmtNum(live.pressure_relative_hpa, 1) : '—'} <span class="live-kpi-unit">hPa</span>
          </div>
          <div class="live-kpi-subdetail">
            Radiación: <strong>${live.solar_radiation_wm2 !== null ? fmtNum(live.solar_radiation_wm2, 0) : '0'} W/m²</strong> · UV: <strong>${live.uv_index !== null ? `${fmtNum(live.uv_index, 0)}${uvCat ? ` (${uvCat})` : ''}` : '0'}</strong><br>
            ${baroTrendStr}
          </div>
        </div>
      </div>

      ${contrastHtml}`}
    `;

    // Conectar evento de actualización inmediata
    const refreshBtn = document.getElementById('btn-live-refresh');
    refreshBtn?.addEventListener('click', async () => {
      refreshBtn.classList.add('btn-refreshing');
      try {
        const fresh = await ensureLiveWeatherLoaded(true);
        renderLiveWeatherWidget(fresh, ref);
      } catch (err) {
        console.error('Error actualizando tiempo en vivo:', err);
      } finally {
        refreshBtn.classList.remove('btn-refreshing');
      }
    });
  }

  /* ------------------------------------------------------------------------
   * EVO-028: Evaluador algorítmico del titular divulgativo para «Tal día como hoy»
   * Prioriza en orden:
   *  1. Récord absoluto de la serie registrado en la fecha (MM-DD)
   *  2. Coincidencia con pico o ventana de episodio extremo catalogado
   *  3. Anomalía acusada del día (lluvia ≥25mm, calor ≥27°C, viento ≥60km/h, helada ≤1°C, oscilación)
   *  4. Veredicto descriptivo apacible y representativo (fallback meteorológico)
   * ------------------------------------------------------------------------ */
  function evaluateOnThisDayHeadline(month, day, dayLabel, validEntries, recordsData) {
    if (!validEntries || validEntries.length === 0) {
      return {
        boxClass: 'verdict-mild',
        badgeClass: 'badge-mild',
        badgeIcon: 'ℹ️',
        badgeText: 'Sin registros consolidados',
        levelLabel: 'Información del archivo',
        title: `Sin observaciones disponibles para el ${dayLabel}`,
        description: 'No constan observaciones validadas en esta fecha. Seleccione cualquier otro día del calendario mediante el selector superior.',
        linkHtml: '',
      };
    }

    const mmdd = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    // NIVEL 1: Récord absoluto de la serie en esta fecha
    if (recordsData && recordsData.absolute_records) {
      const absRecs = recordsData.absolute_records;
      for (const [k, r] of Object.entries(absRecs)) {
        if (r && r.date && r.date.endsWith(`-${mmdd}`)) {
          const recTitle = `Efeméride destacada: Récord absoluto de ${r.label || k} (${fmtNum(r.value, 1)} ${r.unit || ''})`;
          const recDesc = r.context || `El ${dayLabel} de ${r.year} la estación registró el valor extremo histórico de ${fmtNum(r.value, 1)} ${r.unit || ''} en Barrio de Arriba.`;
          return {
            boxClass: 'verdict-record',
            badgeClass: 'badge-record',
            badgeIcon: getMeteoIcon('trophy-record'),
            badgeText: 'Récord histórico de la serie',
            highlightYear: r.year,
            levelLabel: 'Récord absoluto',
            title: recTitle,
            description: recDesc,
            linkHtml: `<a href="#almanaque/${r.year}">Consultar crónica sinóptica del año ${r.year} →</a> · <a href="#records">Ver todos los récords ↗</a>`,
          };
        }
      }
    }

    // NIVEL 2: Coincidencia con episodio extremo catalogado
    if (recordsData && recordsData.extreme_episodes && recordsData.extreme_episodes.episodes) {
      const episodes = recordsData.extreme_episodes.episodes;
      for (const ep of episodes) {
        if (ep.peak_date && ep.peak_date.endsWith(`-${mmdd}`)) {
          return {
            boxClass: 'verdict-extreme',
            badgeClass: 'badge-extreme',
            badgeIcon: ep.type_icon || getMeteoIcon('storm'),
            badgeText: ep.type_label || 'Episodio extremo',
            highlightYear: ep.year,
            levelLabel: 'Pico de episodio catalogado',
            title: `Pico álgido de ${ep.type_label?.toLowerCase() || 'episodio'}: ${ep.summary || ''}`,
            description: `El ${dayLabel} de ${ep.year} registró el momento culminante de este episodio extremo en el valle, alcanzando ${fmtNum(ep.peak_value, 1)} ${ep.peak_value_unit || ''}.`,
            linkHtml: `<a href="#almanaque/${ep.year}">Ver crónica anual de ${ep.year} →</a> · <a href="#records">Explorar catálogo de ${episodes.length} extremos ↗</a>`,
          };
        }
      }
    }

    // NIVEL 3: Anomalías acusadas del día observadas en los datos
    let maxRain = null;
    let maxTemp = null;
    let lowestMaxTemp = null;
    let minTemp = null;
    let maxGust = null;

    validEntries.forEach((e) => {
      if (!maxRain || e.rain > maxRain.rain) maxRain = e;
      if (!maxTemp || e.tmax > maxTemp.tmax) maxTemp = e;
      if (!lowestMaxTemp || e.tmax < lowestMaxTemp.tmax) lowestMaxTemp = e;
      if (!minTemp || e.tmin < minTemp.tmin) minTemp = e;
      if (!maxGust || (e.gust || 0) > (maxGust.gust || 0)) maxGust = e;
    });

    if (maxRain && maxRain.rain >= 25) {
      return {
        boxClass: 'verdict-anomaly',
        badgeClass: 'badge-anomaly',
        badgeIcon: getMeteoIcon('rain-heavy'),
        badgeText: 'Jornada de temporal de lluvia',
        highlightYear: maxRain.year,
        levelLabel: 'Anomalía pluviométrica',
        title: `Temporal lluvioso en ${maxRain.year}: se acumularon ${fmtNum(maxRain.rain, 1)} mm en 24 horas`,
        description: `Con una racha máxima de viento de ${fmtNum(maxRain.gust, 1)} km/h (${maxRain.sector}), el ${dayLabel} de ${maxRain.year} fue con diferencia el más húmedo del registro reciente en Barrio de Arriba.`,
        linkHtml: `<a href="#almanaque/${maxRain.year}">Abrir anuario de ${maxRain.year} →</a>`,
      };
    }

    if (maxTemp && maxTemp.tmax >= 27) {
      return {
        boxClass: 'verdict-anomaly',
        badgeClass: 'badge-anomaly',
        badgeIcon: getMeteoIcon('heat'),
        badgeText: 'Surada / Temperatura anómala',
        highlightYear: maxTemp.year,
        levelLabel: 'Anomalía térmica cálida',
        title: `Calor anómalo en ${maxTemp.year}: se alcanzaron ${fmtNum(maxTemp.tmax, 1)} °C`,
        description: `Un flujo marcado de componente sur (${maxTemp.sector}) desde la divisoria de Alisas elevó la temperatura y redujo la humedad relativa en el fondo del valle.`,
        linkHtml: `<a href="#almanaque/${maxTemp.year}">Abrir anuario de ${maxTemp.year} →</a>`,
      };
    }

    if (maxGust && maxGust.gust >= 60) {
      return {
        boxClass: 'verdict-anomaly',
        badgeClass: 'badge-anomaly',
        badgeIcon: getMeteoIcon('wind'),
        badgeText: 'Vendaval destacado en el valle',
        highlightYear: maxGust.year,
        levelLabel: 'Racha eólica notable',
        title: `Fuerte vendaval en ${maxGust.year}: racha máxima registrada de ${fmtNum(maxGust.gust, 1)} km/h`,
        description: `Viento fuerte de componente ${maxGust.sector} canalizado por el relieve del Covadal hacia La Cavada.`,
        linkHtml: `<a href="#almanaque/${maxGust.year}">Abrir anuario de ${maxGust.year} →</a>`,
      };
    }

    if (minTemp && minTemp.tmin <= 1.0) {
      return {
        boxClass: 'verdict-anomaly',
        badgeClass: 'badge-anomaly',
        badgeIcon: getMeteoIcon('frost'),
        badgeText: 'Madrugada gélida / Helada',
        highlightYear: minTemp.year,
        levelLabel: 'Helada en el valle',
        title: `Madrugada gélida en ${minTemp.year}: el termómetro bajó hasta los ${fmtNum(minTemp.tmin, 1)} °C`,
        description: `Inversión térmica nocturna bajo cielo despejado que provocó escarcha y temperaturas mínimas bajo cero o al borde del punto de congelación en Barrio de Arriba.`,
        linkHtml: `<a href="#almanaque/${minTemp.year}">Abrir anuario de ${minTemp.year} →</a>`,
      };
    }

    if (maxTemp && lowestMaxTemp && maxTemp.year !== lowestMaxTemp.year && (maxTemp.tmax - lowestMaxTemp.tmax) >= 8) {
      const maxSpread = maxTemp.tmax - lowestMaxTemp.tmax;
      return {
        boxClass: 'verdict-anomaly',
        badgeClass: 'badge-anomaly',
        badgeIcon: getMeteoIcon('thermometer'),
        badgeText: 'Marcado contraste interanual',
        levelLabel: 'Variabilidad climática reciente',
        title: `Contraste de máximas entre años: de ${fmtNum(lowestMaxTemp.tmax, 1)} °C en ${lowestMaxTemp.year} a ${fmtNum(maxTemp.tmax, 1)} °C en ${maxTemp.year}`,
        description: `Una diferencia de ${fmtNum(maxSpread, 1)} °C entre la temperatura máxima más fresca y la más cálida registradas en esta misma fecha refleja la acusada variabilidad sinóptica del valle en Riotuerto.`,
        linkHtml: `<a href="#comparativas">Comparar todos los años en detalle →</a>`,
      };
    }

    // NIVEL 4: Día meteorológicamente apacible y típico (Fallback descriptivo)
    const validCount = validEntries.length;
    const meanTempAll = validEntries.reduce((acc, e) => acc + e.tmean, 0) / validCount;
    const rainyYearsCount = validEntries.filter((e) => e.rain >= 0.2).length;

    if (rainyYearsCount >= Math.ceil(validCount * 0.6)) {
      return {
        boxClass: 'verdict-mild',
        badgeClass: 'badge-mild',
        badgeIcon: getMeteoIcon('rain-light'),
        badgeText: 'Fecha frecuentemente lluviosa',
        levelLabel: 'Comportamiento habitual',
        title: `Jornada típicamente húmeda: ha llovido en ${rainyYearsCount} de los ${validCount} años observados`,
        description: `En esta fecha predominan las precipitaciones moderadas o lloviznas en el valle, con una temperatura media típica de ${fmtNum(meanTempAll, 1)} °C, sin que consten temporales destructivos.`,
        linkHtml: `<a href="#comparativas">Ver comparativa pluviométrica interanual →</a>`,
      };
    }

    return {
      boxClass: 'verdict-mild',
      badgeClass: 'badge-mild',
      badgeIcon: getMeteoIcon('sun-cloud'),
      badgeText: 'Jornada apacible en el histórico',
      levelLabel: 'Comportamiento habitual',
      title: `Valores suaves y estables: un ${dayLabel} habitualmente tranquilo en el valle`,
      description: `Sin registros de temporales de viento, precipitaciones torrenciales ni picos de calor extremo entre 2022 y 2026. Temperatura media habitual de ${fmtNum(meanTempAll, 1)} °C y predominio de ambiente templado.`,
      linkHtml: `<a href="#comparativas">Ver comparativas entre años →</a>`,
    };
  }

  async function renderOnThisDayWidget(idx, recordsData = STATE.cache.records) {
    const wrap = document.getElementById('on-this-day-widget');
    if (!wrap) return;

    // MEJ-002: Si los almanaques anuales no están en memoria, mostrar estado de carga mientras se descargan
    const years = [...idx.series_overview.years_available].sort((a, b) => a - b);
    const hasAllAlmanacs = STATE.cache.almanacs && years.every((y) => !!STATE.cache.almanacs[y]);

    if (!hasAllAlmanacs) {
      wrap.innerHTML = `
        <div class="otd-panel" style="min-height: 180px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 36px 16px;">
          <div class="spinner" aria-hidden="true"></div>
          <p style="color: var(--txt-secondary); margin: 0; font-size: 0.95rem;">
            Cargando efemérides diarias de la serie histórica…
          </p>
        </div>
      `;
      await ensureAllAlmanacsLoaded();
      // Si el usuario navegó a otra vista o el contenedor fue desmontado mientras se descargaba, abortar
      if (!document.getElementById('on-this-day-widget') || STATE.route !== 'portada') return;
    }

    const almanacs = STATE.cache.almanacs || {};

    const now = new Date();
    const todayMonth = now.getMonth() + 1;
    const todayDay = now.getDate();

    if (!STATE.onThisDay) {
      STATE.onThisDay = { month: todayMonth, day: todayDay };
    }

    const maxDaysPerMonth = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let { month, day } = STATE.onThisDay;
    if (month < 1 || month > 12) month = todayMonth;
    const maxDay = maxDaysPerMonth[month - 1];
    if (day < 1) day = 1;
    if (day > maxDay) day = maxDay;
    STATE.onThisDay = { month, day };

    const isToday = month === todayMonth && day === todayDay;
    const mmdd = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dayLabel = `${day} de ${MONTH_NAMES_ES[month - 1].toLowerCase()}`;
    const lastObsDate = idx.series_overview.last_consolidated_date || idx.series_overview.last_observation_date || '2026-12-31';

    // Extraer registros diarios para cada año en la fecha MM-DD
    const yearEntries = years.map((y) => {
      const alm = almanacs[y];
      const ds = alm?.daily_series;
      const isoTarget = `${y}-${mmdd}`;
      const pos = ds ? ds.dates.indexOf(isoTarget) : -1;

      if (pos === -1 || ds.temp_mean[pos] === null || ds.temp_mean[pos] === undefined) {
        let missingReason = 'Sin registro disponible en esta fecha.';
        const isLeapYear = (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
        if (mmdd === '02-29' && !isLeapYear) {
          missingReason = `Año no bisiesto (febrero de ${y} tuvo 28 días).`;
        } else if (y === 2023 && isoTarget >= '2023-09-22' && isoTarget <= '2023-10-12') {
          missingReason = 'Laguna instrumental documentada por parada de la estación (22 sep.–12 oct. 2023).';
        } else if (y === 2023) {
          missingReason = 'Jornada puntual sin registro válido en la serie diaria de 2023.';
        } else if (isoTarget > lastObsDate) {
          missingReason = `Fecha aún no alcanzada en el año en curso (cierre actual: ${fmtDateES(lastObsDate, false)}).`;
        }
        return { year: y, hasData: false, missingReason, isoDate: isoTarget };
      }

      const tmean = ds.temp_mean[pos];
      const tmax = ds.temp_max[pos];
      const tmin = ds.temp_min[pos];
      const tamp = ds.temp_amp[pos];
      const rain = ds.rain_daily[pos] ?? 0;
      const rainRate = ds.rain_rate[pos] ?? 0;
      const gust = ds.wind_gust[pos];
      const wdir = ds.wind_dir[pos];
      const hum = ds.humidity_mean[pos];
      const press = ds.pressure_rel[pos];

      // Clasificación sinóptica rápida del día (EVO-045: Glifos vectoriales SVG)
      let badgeIconName = 'sun-cloud';
      let badgeLabel = 'Seco y templado';
      let badgeClass = 'otd-badge-mild';
      if (rain >= 60) {
        badgeIconName = 'rain-heavy';
        badgeLabel = 'Lluvia torrencial';
        badgeClass = 'otd-badge-heavy-rain';
      } else if (rain >= 30) {
        badgeIconName = 'rain-heavy';
        badgeLabel = 'Lluvia muy fuerte';
        badgeClass = 'otd-badge-heavy-rain';
      } else if (rain >= 10) {
        badgeIconName = 'rain-heavy';
        badgeLabel = 'Lluvia abundante';
        badgeClass = 'otd-badge-heavy-rain';
      } else if (rain >= 2) {
        badgeIconName = 'rain-light';
        badgeLabel = 'Lluvia moderada';
        badgeClass = 'otd-badge-rain';
      } else if (rain > 0.5) {
        badgeIconName = 'droplet';
        badgeLabel = 'Lluvia débil';
        badgeClass = 'otd-badge-light-rain';
      } else if (tmax >= 28) {
        badgeIconName = 'wind-foehn';
        badgeLabel = 'Muy cálido / Surada';
        badgeClass = 'otd-badge-hot';
      } else if (tmin <= 0) {
        badgeIconName = 'frost';
        badgeLabel = 'Helada nocturna';
        badgeClass = 'otd-badge-frost';
      } else if (gust >= 50) {
        badgeIconName = 'wind';
        badgeLabel = 'Racha fuerte';
        badgeClass = 'otd-badge-wind';
      } else if (tmax >= 23) {
        badgeIconName = 'sun';
        badgeLabel = 'Cálido y seco';
        badgeClass = 'otd-badge-warm';
      } else if (tmean <= 8) {
        badgeIconName = 'cold';
        badgeLabel = 'Frío y seco';
        badgeClass = 'otd-badge-cold';
      }

      const badgeText = `${getMeteoIcon(badgeIconName, { className: 'meteo-icon-badge' })} ${badgeLabel}`;

      return {
        year: y,
        hasData: true,
        isoDate: isoTarget,
        tmean,
        tmax,
        tmin,
        tamp,
        rain,
        rainRate,
        gust,
        sector: degToSector(wdir),
        hum,
        press,
        badgeText,
        badgeClass,
      };
    });

    const validEntries = yearEntries.filter((e) => e.hasData);
    const validCount = validEntries.length;

    // EVO-028: Evaluación algorítmica del veredicto del día
    const verdict = evaluateOnThisDayHeadline(month, day, dayLabel, validEntries, recordsData);

    // Estadísticas interanuales del día seleccionado
    const meanTempAll = validCount > 0
      ? validEntries.reduce((acc, e) => acc + e.tmean, 0) / validCount
      : null;

    let maxTempEntry = null;
    let minTempEntry = null;
    let maxRainEntry = null;
    let rainyYearsCount = 0;

    validEntries.forEach((e) => {
      if (!maxTempEntry || e.tmax > maxTempEntry.tmax) maxTempEntry = e;
      if (!minTempEntry || e.tmin < minTempEntry.tmin) minTempEntry = e;
      if (!maxRainEntry || e.rain > maxRainEntry.rain) maxRainEntry = e;
      if (e.rain >= 0.2) rainyYearsCount += 1;
    });

    const monthOptionsHtml = MONTH_NAMES_ES.map((mName, idxM) => {
      const mVal = idxM + 1;
      return `<option value="${mVal}" ${mVal === month ? 'selected' : ''}>${mName}</option>`;
    }).join('');

    const dayOptionsHtml = Array.from({ length: maxDay }, (_, idxD) => {
      const dVal = idxD + 1;
      return `<option value="${dVal}" ${dVal === day ? 'selected' : ''}>${dVal}</option>`;
    }).join('');

    const yearCardsHtml = yearEntries.map((e) => {
      if (!e.hasData) {
        return `
          <div class="otd-year-card otd-year-missing">
            <div class="otd-year-header">
              <a href="#almanaque/${e.year}" class="otd-year-num">${e.year}</a>
              <span class="otd-badge otd-badge-missing">Sin dato</span>
            </div>
            <p class="otd-missing-text">${escapeHtml(e.missingReason)}</p>
            <div class="otd-year-footer">
              <a href="#almanaque/${e.year}">Abrir almanaque ${e.year} →</a>
            </div>
          </div>
        `;
      }

      const isFeaturedYear = verdict.highlightYear && Number(e.year) === Number(verdict.highlightYear);

      return `
        <div class="otd-year-card${isFeaturedYear ? ` otd-year-featured ${verdict.boxClass}` : ''}">
          <div class="otd-year-header">
            <div class="otd-year-title-group">
              <a href="#almanaque/${e.year}" class="otd-year-num" title="Abrir almanaque de ${e.year}">${e.year}</a>
              ${isFeaturedYear ? '<span class="otd-year-featured-pill">★ Hito</span>' : ''}
            </div>
            <span class="otd-badge ${e.badgeClass}">${e.badgeText}</span>
          </div>
          <div class="otd-temp-hero">
            <div class="otd-temp-main">
              <span class="otd-temp-label">T. media</span>
              <strong class="otd-temp-val">${fmtNum(e.tmean, 1)} °C</strong>
            </div>
            <div class="otd-temp-ext">
              <span class="val-cold" title="Temperatura mínima">↓ ${fmtNum(e.tmin, 1)}°</span>
              <span class="val-heat" title="Temperatura máxima">↑ ${fmtNum(e.tmax, 1)}°</span>
            </div>
          </div>
          <dl class="otd-metrics-list">
            <div>
              <dt>Precipitación</dt>
              <dd class="${e.rain >= 0.2 ? 'val-rain' : ''}">${fmtNum(e.rain, 1)} mm</dd>
            </div>
            <div>
              <dt>Racha máx.</dt>
              <dd>${fmtNum(e.gust, 1)} km/h (${e.sector})</dd>
            </div>
            <div>
              <dt>Amplitud / Hum.</dt>
              <dd>Δ ${fmtNum(e.tamp, 1)} °C · ${fmtNum(e.hum, 0)} %</dd>
            </div>
            <div>
              <dt>Presión media</dt>
              <dd>${fmtNum(e.press, 1)} hPa</dd>
            </div>
          </dl>
          <div class="otd-year-footer">
            <a href="#almanaque/${e.year}">Ver almanaque ${e.year} →</a>
            <a href="#explorador/${e.isoDate}/${e.isoDate}" class="otd-exp-link" title="Consultar las observaciones de este día en el Explorador">🔍 Datos del día ↗</a>
          </div>
        </div>
      `;
    }).join('');

    wrap.innerHTML = `
      <div class="otd-panel">
        <div class="otd-header">
          <div>
            <div class="otd-kicker">
              <span>EFEMÉRIDE DIARIA INTERANUAL (2022–2026)</span>
              <span class="otd-status-pill ${isToday ? 'is-today' : ''}">
                ${isToday ? 'Efeméride de hoy' : 'Fecha seleccionada'}
              </span>
            </div>
            <h2 id="sec-otd-title" class="section-title" style="margin-top:4px">
              Un día como hoy en MeteoRiotuerto: <span class="otd-highlight-date">${dayLabel}</span>
            </h2>
            <p class="section-subtitle">
              Comparativa directa de las condiciones registradas cada <strong>${dayLabel}</strong> en Barrio de Arriba.
              Puede consultar cualquier otra fecha del calendario mediante el selector.
            </p>
          </div>
          <div class="otd-controls" aria-label="Selector de fecha para consultar efeméride diaria">
            <button type="button" class="btn btn-sm" id="btn-otd-prev" title="Día anterior">← Día ant.</button>
            <div class="otd-select-group">
              <label for="sel-otd-day" class="sr-only">Día</label>
              <select id="sel-otd-day" class="otd-select" aria-label="Día del mes">${dayOptionsHtml}</select>
              <label for="sel-otd-month" class="sr-only">Mes</label>
              <select id="sel-otd-month" class="otd-select" aria-label="Mes del año">${monthOptionsHtml}</select>
            </div>
            <button type="button" class="btn btn-sm" id="btn-otd-next" title="Día siguiente">Día sig. →</button>
            <button type="button" class="btn btn-sm ${isToday ? '' : 'btn-primary'}" id="btn-otd-today" ${isToday ? 'disabled' : ''}>Hoy</button>
          </div>
        </div>

        <!-- Tarjeta cabecera con el veredicto y titular del día (EVO-028 y EVO-031) -->
        <div class="otd-verdict-box ${verdict.boxClass}">
          <div class="otd-verdict-header">
            <div class="otd-verdict-badge-group">
              <span class="otd-verdict-badge ${verdict.badgeClass}">
                <span>${verdict.badgeIcon}</span>
                <span>${verdict.badgeText}</span>
              </span>
              ${verdict.highlightYear ? `<span class="otd-year-pill" aria-label="Año de la efeméride: ${verdict.highlightYear}">${verdict.highlightYear}</span>` : ''}
            </div>
            <span class="otd-verdict-level-tag">${verdict.levelLabel}</span>
          </div>
          <h3 class="otd-verdict-title">${verdict.title}</h3>
          <p class="otd-verdict-desc">${verdict.description}</p>
          <div class="otd-verdict-actions" style="display:flex; flex-wrap:wrap; gap:8px; margin-top:10px;">
            ${verdict.linkHtml ? `<span class="otd-verdict-link">${verdict.linkHtml}</span>` : ''}
            <a href="#explorador?from=2022-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}&to=2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}" class="btn btn-sm btn-subtle" title="Buscar registros de este día en la serie histórica en el Explorador">🔍 Explorar este día en la serie histórica ↗</a>
          </div>
        </div>

        <div class="otd-summary-strip">
          <div class="otd-sum-item">
            <span class="otd-sum-label">Promedio térmico del ${dayLabel}</span>
            <strong class="otd-sum-val">${meanTempAll !== null ? fmtNum(meanTempAll, 1) + ' °C' : '—'}</strong>
            <span class="otd-sum-meta">Media de ${validCount} de ${years.length} años con dato</span>
          </div>
          <div class="otd-sum-item">
            <span class="otd-sum-label">Techo térmico en esta fecha</span>
            <strong class="otd-sum-val val-heat">${maxTempEntry ? fmtNum(maxTempEntry.tmax, 1) + ' °C' : '—'}</strong>
            <span class="otd-sum-meta">${maxTempEntry ? `Registrado en ${maxTempEntry.year} (mín. ese día: ${fmtNum(maxTempEntry.tmin, 1)} °C)` : 'Sin datos'}</span>
          </div>
          <div class="otd-sum-item">
            <span class="otd-sum-label">Suelo térmico en esta fecha</span>
            <strong class="otd-sum-val val-cold">${minTempEntry ? fmtNum(minTempEntry.tmin, 1) + ' °C' : '—'}</strong>
            <span class="otd-sum-meta">${minTempEntry ? `Registrado en ${minTempEntry.year} (máx. ese día: ${fmtNum(minTempEntry.tmax, 1)} °C)` : 'Sin datos'}</span>
          </div>
          <div class="otd-sum-item">
            <span class="otd-sum-label">Frecuencia de lluvia el ${dayLabel}</span>
            <strong class="otd-sum-val val-rain">${validCount > 0 ? `${rainyYearsCount} de ${validCount} años` : '—'}</strong>
            <span class="otd-sum-meta">${maxRainEntry && maxRainEntry.rain > 0 ? `Máximo: ${fmtNum(maxRainEntry.rain, 1)} mm en ${maxRainEntry.year}` : 'Sin lluvia registrada en esta fecha'}</span>
          </div>
        </div>

        <div class="otd-years-grid">
          ${yearCardsHtml}
        </div>
      </div>
    `;

    // Eventos de cambio de fecha en el bloque «Un día como hoy»
    const shiftDay = (delta) => {
      // Usamos el año bisiesto 2024 como calendario canónico de 366 días
      const refDate = new Date(Date.UTC(2024, month - 1, day + delta));
      STATE.onThisDay = {
        month: refDate.getUTCMonth() + 1,
        day: refDate.getUTCDate(),
      };
      renderOnThisDayWidget(idx, recordsData);
    };

    document.getElementById('btn-otd-prev')?.addEventListener('click', () => shiftDay(-1));
    document.getElementById('btn-otd-next')?.addEventListener('click', () => shiftDay(1));
    document.getElementById('btn-otd-today')?.addEventListener('click', () => {
      const current = new Date();
      STATE.onThisDay = { month: current.getMonth() + 1, day: current.getDate() };
      renderOnThisDayWidget(idx, recordsData);
    });
    document.getElementById('sel-otd-month')?.addEventListener('change', (ev) => {
      const newMonth = parseInt(ev.target.value, 10);
      const maxD = maxDaysPerMonth[newMonth - 1];
      STATE.onThisDay = { month: newMonth, day: Math.min(day, maxD) };
      renderOnThisDayWidget(idx, recordsData);
    });
    document.getElementById('sel-otd-day')?.addEventListener('change', (ev) => {
      const newDay = parseInt(ev.target.value, 10);
      STATE.onThisDay = { month, day: newDay };
      renderOnThisDayWidget(idx, recordsData);
    });
  }

  /* ------------------------------------------------------------------------
   * VISTA 2: ALMANAQUE ANUAL (Plantilla reutilizable 2022–2026)
   * ------------------------------------------------------------------------ */
  function getSeasonColor(sId) {
    switch (sId) {
      case 'winter': return '#0284c7';
      case 'spring': return '#10b981';
      case 'summer': return '#ea580c';
      case 'autumn': return '#d97706';
      default: return '#64748b';
    }
  }

  function renderAlmanacSeasonsHtml(alm) {
    const seasons = alm.seasons || [];
    if (!seasons.length) return '';

    const cardsHtml = seasons.map((s) => {
      const anomTStr = s.temp_anomaly !== null && s.temp_anomaly !== undefined ? fmtSignNum(s.temp_anomaly, 2, '°C') : '—';
      const anomRStr = s.rain_anomaly_pct !== null && s.rain_anomaly_pct !== undefined ? fmtSignNum(s.rain_anomaly_pct, 1, '%') : (s.is_provisional ? '<span class="badge badge-provisional">Prov.</span>' : '—');

      let keyIndHtml = '';
      if (s.season_id === 'winter') {
        keyIndHtml = `
          <div class="seasonal-indicator-row"><span>Días de helada (&le;0 °C):</span> <span class="seasonal-indicator-val">${s.frost_days} días</span></div>
          <div class="seasonal-indicator-row"><span>Demanda calefacción:</span> <span class="seasonal-indicator-val">${fmtNum(s.hdd_15_5, 1)} HDD</span></div>
          <div class="seasonal-indicator-row"><span>Lluvia máx. 24 h:</span> <span class="seasonal-indicator-val">${fmtNum(s.max_daily_rain_mm, 1)} mm</span></div>
        `;
      } else if (s.season_id === 'spring') {
        keyIndHtml = `
          <div class="seasonal-indicator-row"><span>Crecimiento vegetal:</span> <span class="seasonal-indicator-val">${fmtNum(s.gdd_10_0, 1)} GDD</span></div>
          <div class="seasonal-indicator-row"><span>Días de lluvia (&ge;0,2 mm):</span> <span class="seasonal-indicator-val">${s.rain_days_02} días</span></div>
          <div class="seasonal-indicator-row"><span>Días cálidos (&ge;25 °C):</span> <span class="seasonal-indicator-val">${s.warm_days_25} días</span></div>
        `;
      } else if (s.season_id === 'summer') {
        keyIndHtml = `
          <div class="seasonal-indicator-row"><span>Días de calor (&ge;30 °C):</span> <span class="seasonal-indicator-val" style="color:var(--accent-heat)">${s.hot_days_30} días</span></div>
          <div class="seasonal-indicator-row"><span>Noches tropicales (&ge;20 °C):</span> <span class="seasonal-indicator-val">${s.tropical_nights} noches</span></div>
          <div class="seasonal-indicator-row"><span>Racha máx. viento:</span> <span class="seasonal-indicator-val">${fmtNum(s.wind_gust_max_kmh, 1)} km/h</span></div>
        `;
      } else {
        keyIndHtml = `
          <div class="seasonal-indicator-row"><span>Días Foehn (surada):</span> <span class="seasonal-indicator-val" style="color:var(--accent-heat)">${s.foehn_days} días</span></div>
          <div class="seasonal-indicator-row"><span>Lluvia abundante (&ge;10 mm):</span> <span class="seasonal-indicator-val">${s.rain_days_10} días</span></div>
          <div class="seasonal-indicator-row"><span>Lluvia máx. 24 h:</span> <span class="seasonal-indicator-val">${fmtNum(s.max_daily_rain_mm, 1)} mm</span></div>
        `;
      }

      return `
        <div class="seasonal-card season-${s.season_id}">
          <div class="seasonal-card-header">
            <div class="seasonal-card-title-wrap">
              <span class="seasonal-card-icon">${s.season_icon}</span>
              <div>
                <h4 class="seasonal-card-name">${escapeHtml(s.season_name)}</h4>
                <div class="seasonal-card-months">${escapeHtml(s.months_label)}</div>
              </div>
            </div>
            <span class="seasonal-card-code">${s.season_code}</span>
          </div>

          <div class="seasonal-card-main-stats">
            <div class="seasonal-stat-item">
              <span class="seasonal-stat-lbl">T. Media</span>
              <span class="seasonal-stat-val">${fmtNum(s.temp_mean, 1)} °C</span>
              <span class="seasonal-stat-sub">Anom: ${anomTStr}</span>
            </div>
            <div class="seasonal-stat-item">
              <span class="seasonal-stat-lbl">Lluvia Total</span>
              <span class="seasonal-stat-val" style="color:var(--accent-rain)">${fmtNum(s.rain_total_mm, 1)} mm</span>
              <span class="seasonal-stat-sub">Anom: ${anomRStr}</span>
            </div>
          </div>

          <div class="seasonal-indicators-list">
            <div class="seasonal-indicator-row">
              <span>Extremos térmicos:</span>
              <span class="seasonal-indicator-val">${fmtNum(s.temp_max_abs, 1)} / ${fmtNum(s.temp_min_abs, 1)} °C</span>
            </div>
            ${keyIndHtml}
          </div>
          ${s.notes ? `<div style="font-size:0.75rem; color:var(--txt-muted); font-style:italic">${escapeHtml(s.notes)}</div>` : ''}
        </div>
      `;
    }).join('');

    return `
      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">${getMeteoIcon('calendar-otd', { className: 'meteo-icon-sm' })} Balance por trimestres canónicos OMM (${alm.year})</h3>
            <p class="section-subtitle">
              Síntesis de las 4 estaciones climatológicas estándar: Invierno (DJF), Primavera (MAM), Verano (JJA) y Otoño (SON)
            </p>
          </div>
        </div>
        <div class="seasonal-cards-grid">
          ${cardsHtml}
        </div>
      </section>
    `;
  }

  function renderAlmanacExtremeEpisodesHtml(alm) {
    const ee = alm.extreme_episodes;
    if (!ee) return '';
    const counts = ee.counts || {};
    const maxDur = ee.max_durations || {};
    const episodes = ee.episodes || [];

    const chips = [
      {
        icon: '🔥',
        label: 'Olas de calor',
        count: counts.heatwaves || 0,
        sub: maxDur.heatwave_days ? `máx. ${maxDur.heatwave_days} d.` : 'ninguna'
      },
      {
        icon: '❄️',
        label: 'Olas de frío',
        count: counts.coldwaves || 0,
        sub: maxDur.coldwave_days ? `máx. ${maxDur.coldwave_days} d.` : 'ninguna'
      },
      {
        icon: '🌧️',
        label: 'Rachas lluvia (≥7 d.)',
        count: counts.wet_spells || 0,
        sub: maxDur.wet_spell_days ? `máx. ${maxDur.wet_spell_days} d.` : 'ninguna'
      },
      {
        icon: '☀️',
        label: 'Rachas secas (≥7 d.)',
        count: counts.dry_spells || 0,
        sub: maxDur.dry_spell_days ? `máx. ${maxDur.dry_spell_days} d.` : 'ninguna'
      },
      {
        icon: '💨',
        label: 'Suradas (≥2 d.)',
        count: counts.foehn_spells || 0,
        sub: maxDur.foehn_spell_days ? `máx. ${maxDur.foehn_spell_days} d.` : 'ninguna'
      }
    ];

    const chipsHtml = chips.map((c) => `
      <div class="almanac-episode-chip">
        <span>${c.icon}</span>
        <span><strong>${c.count}</strong> ${escapeHtml(c.label)}</span>
        <span style="font-size:0.75rem; color:var(--txt-muted); margin-left:2px">(${escapeHtml(c.sub)})</span>
      </div>
    `).join('');

    const recentItems = episodes.slice(0, 4).map((e) => `
      <li style="font-size:0.83rem; color:var(--txt-secondary); margin-bottom:4px">
        <span class="episode-badge episode-badge-${e.type}" style="padding:1px 6px; font-size:0.72rem; margin-right:5px">
          ${e.type_icon} ${escapeHtml(e.type_label)}
        </span>
        <strong>${fmtDateLinkES(e.start_date, false)} al ${fmtDateLinkES(e.end_date, false)}</strong> (${e.duration_days} días):
        <span>${escapeHtml(e.summary)}</span>
      </li>
    `).join('');

    return `
      <div class="almanac-episodes-box">
        <div class="almanac-episodes-header">
          <h4 class="almanac-episodes-title">${getMeteoIcon('storm', { className: 'meteo-icon-sm' })} Episodios climáticos extremos observados en ${alm.year}</h4>
          <a href="#records" class="btn btn-secondary" style="font-size:0.78rem; padding:4px 10px">
            Ver catálogo completo histórico →
          </a>
        </div>
        <div class="almanac-episodes-chips">
          ${chipsHtml}
        </div>
        ${recentItems ? `
          <ul style="margin: 12px 0 0 0; padding-left: 18px; list-style-type: disc">
            ${recentItems}
          </ul>
        ` : ''}
      </div>
    `;
  }

  function renderAlmanacWaterBalanceHtml(alm) {
    const wb = alm.stats?.water_balance;
    if (!wb) return '';

    const netVal = wb.water_balance_mm;
    const isSurplus = netVal >= 0;
    const netFormatted = `${isSurplus ? '+' : ''}${fmtNum(netVal, 1)} mm`;

    const totalDays = (wb.deficit_days || 0) + (wb.surplus_days || 0);
    const defPct = totalDays > 0 ? Math.round((wb.deficit_days / totalDays) * 100) : 0;
    const surPct = 100 - defPct;

    const summerDef = wb.summer_deficit_mm;
    const summerFmt = summerDef !== null && summerDef !== undefined ? `${summerDef > 0 ? '+' : ''}${fmtNum(summerDef, 1)} mm` : '—';

    return `
      <section class="section-block water-balance-section" aria-labelledby="wb-title-${alm.year}">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">RÉGIMEN AGROCLIMÁTICO Y DEMANDA EVAPORATIVA</div>
            <h3 id="wb-title-${alm.year}" class="section-title">${getMeteoIcon('rain-gauge', { className: 'meteo-icon-sm' })} Balance hídrico y Evapotranspiración de referencia (ET₀) · ${alm.year}</h3>
            <p class="section-subtitle">
              Demanda atmosférica según formulación FAO-56 Hargreaves-Samani (Lat. 43,341° N) y balance neto del suelo (P &minus; ET₀)
            </p>
          </div>
          <div>
            <span class="badge" style="background:var(--accent-forest-soft); color:var(--accent-forest); font-weight:700">
              FAO-56 Hargreaves-Samani
            </span>
          </div>
        </div>

        <div class="water-balance-kpis-grid">
          <div class="wb-kpi-card wb-eto">
            <div class="wb-kpi-header">
              <span class="wb-kpi-title">Evapotranspiración ET₀</span>
              <span class="wb-kpi-icon">☀️</span>
            </div>
            <div class="wb-kpi-val neutral">${fmtNum(wb.eto_total_mm, 1)} mm</div>
            <div class="wb-kpi-sub">Demanda evaporativa de referencia acumulada anual</div>
          </div>

          <div class="wb-kpi-card ${isSurplus ? 'wb-surplus' : 'wb-deficit'}">
            <div class="wb-kpi-header">
              <span class="wb-kpi-title">Balance neto (P &minus; ET₀)</span>
              <span class="wb-kpi-icon">${isSurplus ? '💧' : '⚠️'}</span>
            </div>
            <div class="wb-kpi-val ${isSurplus ? 'surplus' : 'deficit'}">${netFormatted}</div>
            <div class="wb-kpi-sub">${isSurplus ? 'Superávit hídrico cantábrico para recarga del valle' : 'Déficit hídrico global acumulado'}</div>
          </div>

          <div class="wb-kpi-card wb-deficit">
            <div class="wb-kpi-header">
              <span class="wb-kpi-title">Balance estival (JJA)</span>
              <span class="wb-kpi-icon">🌾</span>
            </div>
            <div class="wb-kpi-val deficit">${summerFmt}</div>
            <div class="wb-kpi-sub">Déficit estival (Jun–Ago): estrés en praderas sobre sustrato kárstico</div>
          </div>

          <div class="wb-kpi-card wb-ratio">
            <div class="wb-kpi-header">
              <span class="wb-kpi-title">Días déficit vs recarga</span>
              <span class="wb-kpi-icon">⚖️</span>
            </div>
            <div class="wb-kpi-val" style="font-size:1.35rem">
              <span style="color:#ea580c">${wb.deficit_days} d.</span> / <span style="color:#059669">${wb.surplus_days} d.</span>
            </div>
            <div class="wb-days-bar-container">
              <div class="wb-days-bar" title="Días con P < ET₀ (${defPct} %) vs P ≥ ET₀ (${surPct} %)">
                <div class="wb-bar-deficit" style="width:${defPct}%"></div>
                <div class="wb-bar-surplus" style="width:${surPct}%"></div>
              </div>
              <div class="wb-days-legend">
                <span>Déficit (${defPct} %)</span>
                <span>Recarga (${surPct} %)</span>
              </div>
            </div>
          </div>

          <div class="wb-kpi-card wb-neutral">
            <div class="wb-kpi-header">
              <span class="wb-kpi-title">Meses extremos de balance</span>
              <span class="wb-kpi-icon">📊</span>
            </div>
            <div style="font-size:0.88rem; margin-top:4px">
              <div style="margin-bottom:6px">
                <span style="color:var(--txt-muted)">Mayor déficit:</span><br>
                <strong style="color:#ea580c">${escapeHtml(wb.driest_balance_month || '—')} (${fmtNum(wb.driest_balance_month_mm, 1)} mm)</strong>
              </div>
              <div>
                <span style="color:var(--txt-muted)">Mayor recarga:</span><br>
                <strong style="color:#059669">${escapeHtml(wb.wettest_balance_month || '—')} (+${fmtNum(wb.wettest_balance_month_mm, 1)} mm)</strong>
              </div>
            </div>
          </div>
        </div>

        <div class="chart-panel" style="margin-bottom:24px">
          <div class="chart-panel-header">
            <div>
              <h4 class="chart-panel-title">Distribución mensual: Precipitación vs Evapotranspiración ET₀ (${alm.year})</h4>
              <p class="chart-panel-subtitle">
                Aporte pluviométrico (barras azules) frente a la demanda evapotranspirativa de referencia (barras naranjas) y balance neto mensual P &minus; ET₀ (línea verde/roja)
              </p>
            </div>
            ${renderChartExportBtn('chart-alm-waterbalance', `Balance hídrico mensual ${alm.year}`)}
          </div>
          <div class="chart-canvas-wrap" style="height:350px">
            <canvas id="chart-alm-waterbalance" role="img" aria-label="Distribución mensual: Precipitación vs Evapotranspiración ET₀" aria-describedby="chart-alm-waterbalance-a11y-desc"></canvas>
          </div>
        </div>

        <div class="wb-assessment-callout">
          <h4>🌱 Interpretación agroclimática de Riotuerto</h4>
          <p>
            A pesar del marcado superávit anual (${netFormatted}) propio del clima oceánico hiperhúmedo de la comarca de Trasmiera,
            el valle de Riotuerto experimenta una acusada estacionalidad hídrica: en el trimestre estival (JJA) la evapotranspiración de referencia
            supera habitualmente a las precipitaciones estivales, agotando la reserva útil de los suelos someros desarrollados sobre el macizo calizo.
            Este contraste condiciona los ritmos del pastoreo, el agostamiento de praderas y la oscilación de caudales en las surgencias kársticas del Miera y Covadal.
          </p>
        </div>
      </section>
    `;
  }

  /* ------------------------------------------------------------------------
   * ACT-10 (Parte 1): Comparativa Year-to-Date (a igual fecha acumulada)
   * ------------------------------------------------------------------------ */
  function computeYearToDateComparison(alm, allAlmanacs) {
    if (!alm || !alm.is_provisional || !alm.last_observed_date) return null;
    const mmdd = alm.last_observed_date.slice(5); // 'MM-DD'
    const [mStr, dStr] = mmdd.split('-');
    const cutoffMonthIdx = parseInt(mStr, 10) - 1;
    const cutoffDay = parseInt(dStr, 10);
    const cutoffLabel = `${cutoffDay} de ${(MONTH_NAMES_ES[cutoffMonthIdx] || '').toLowerCase()}`;

    const years = getAvailableYears().slice().sort((a, b) => a - b);
    const rows = [];

    years.forEach((y) => {
      const yAlm = allAlmanacs[y];
      const ds = yAlm?.daily_series;
      if (!ds || !Array.isArray(ds.dates)) return;

      const limitIso = `${y}-${mmdd}`;
      let validDays = 0;
      let tSum = 0;
      let tMaxAbs = -Infinity;
      let tMaxDate = null;
      let tMinAbs = Infinity;
      let tMinDate = null;
      let rainSum = 0;
      let rainDays02 = 0;
      let hotDays30 = 0;
      let frostDays = 0;
      let foehnDays = 0;
      let maxGust = 0;

      for (let i = 0; i < ds.dates.length; i += 1) {
        const dIso = ds.dates[i];
        if (dIso > limitIso) continue;
        const tm = ds.temp_mean?.[i];
        const tx = ds.temp_max?.[i];
        const tn = ds.temp_min?.[i];
        const rn = ds.rain_daily?.[i];
        const wg = ds.wind_gust?.[i];
        const ff = ds.foehn_flag?.[i];

        if (tm !== null && tm !== undefined) {
          validDays += 1;
          tSum += tm;
        }
        if (tx !== null && tx !== undefined) {
          if (tx > tMaxAbs) {
            tMaxAbs = tx;
            tMaxDate = dIso;
          }
          if (tx >= 30.0) hotDays30 += 1;
        }
        if (tn !== null && tn !== undefined) {
          if (tn < tMinAbs) {
            tMinAbs = tn;
            tMinDate = dIso;
          }
          if (tn <= 0.0) frostDays += 1;
        }
        if (rn !== null && rn !== undefined) {
          rainSum += rn;
          if (rn >= 0.2) rainDays02 += 1;
        }
        if (wg !== null && wg !== undefined && wg > maxGust) {
          maxGust = wg;
        }
        if (ff === 1) foehnDays += 1;
      }

      rows.push({
        year: y,
        isProvisional: isProvisionalYear(y),
        validDays,
        tempMean: validDays > 0 ? Number((tSum / validDays).toFixed(1)) : null,
        tempMaxAbs: tMaxAbs > -Infinity ? Number(tMaxAbs.toFixed(1)) : null,
        tempMaxDate: tMaxDate,
        tempMinAbs: tMinAbs < Infinity ? Number(tMinAbs.toFixed(1)) : null,
        tempMinDate: tMinDate,
        rainTotal: Number(rainSum.toFixed(1)),
        rainDays02,
        hotDays30,
        frostDays,
        foehnDays,
        maxGust: Number(maxGust.toFixed(1)),
      });
    });

    const refRows = rows.filter((r) => !r.isProvisional && r.validDays > 0);
    const curRow = rows.find((r) => r.year === alm.year);
    if (!curRow || refRows.length === 0) return null;

    const avg = (arr) => arr.reduce((acc, v) => acc + v, 0) / arr.length;
    const refTempMean = Number(avg(refRows.map((r) => r.tempMean)).toFixed(2));
    const refRainTotal = Number(avg(refRows.map((r) => r.rainTotal)).toFixed(1));
    const refRainDays02 = Number(avg(refRows.map((r) => r.rainDays02)).toFixed(1));
    const refHotDays30 = Number(avg(refRows.map((r) => r.hotDays30)).toFixed(1));
    const refFrostDays = Number(avg(refRows.map((r) => r.frostDays)).toFixed(1));
    const refFoehnDays = Number(avg(refRows.map((r) => r.foehnDays)).toFixed(1));

    const tempAnomC = Number((curRow.tempMean - refTempMean).toFixed(2));
    const rainAnomMm = Number((curRow.rainTotal - refRainTotal).toFixed(1));
    const rainAnomPct = refRainTotal > 0 ? Number(((rainAnomMm / refRainTotal) * 100).toFixed(1)) : 0;

    return {
      mmdd,
      cutoffLabel,
      rows,
      curRow,
      refYearsLabel: `${refRows[0].year}–${refRows[refRows.length - 1].year}`,
      ref: {
        tempMean: refTempMean,
        rainTotal: refRainTotal,
        rainDays02: refRainDays02,
        hotDays30: refHotDays30,
        frostDays: refFrostDays,
        foehnDays: refFoehnDays,
      },
      anomalies: {
        tempAnomC,
        rainAnomMm,
        rainAnomPct,
        rainDaysDiff: Number((curRow.rainDays02 - refRainDays02).toFixed(1)),
        hotDaysDiff: Number((curRow.hotDays30 - refHotDays30).toFixed(1)),
      },
    };
  }

  function renderYearToDateComparisonHtml(alm, allAlmanacs) {
    const ytd = computeYearToDateComparison(alm, allAlmanacs);
    if (!ytd) return '';

    const { cutoffLabel, rows, curRow, ref, refYearsLabel, anomalies } = ytd;
    const tSign = anomalies.tempAnomC >= 0 ? '+' : '';
    const rSign = anomalies.rainAnomMm >= 0 ? '+' : '';
    const rPctSign = anomalies.rainAnomPct >= 0 ? '+' : '';

    const tableRowsHtml = rows.map((r) => {
      const isCur = r.year === alm.year;
      const rowStyle = isCur ? 'style="background:var(--accent-forest-soft);font-weight:600"' : '';
      return `
        <tr ${rowStyle}>
          <th scope="row"><strong>${r.year}</strong>${r.isProvisional ? ' <span class="badge badge-provisional">En curso</span>' : ''}</th>
          <td class="num">${r.validDays} d</td>
          <td class="num"><strong>${fmtNum(r.tempMean, 1)} °C</strong></td>
          <td class="num" style="color:var(--accent-heat)">${fmtNum(r.tempMaxAbs, 1)} °C <small>(${fmtDateLinkES(r.tempMaxDate, false, true)})</small></td>
          <td class="num" style="color:var(--accent-cold)">${fmtNum(r.tempMinAbs, 1)} °C <small>(${fmtDateLinkES(r.tempMinDate, false, true)})</small></td>
          <td class="num" style="color:var(--accent-rain)"><strong>${fmtNum(r.rainTotal, 1)} mm</strong></td>
          <td class="num">${r.rainDays02}</td>
          <td class="num">${r.hotDays30}</td>
          <td class="num">${r.frostDays}</td>
          <td class="num">${r.foehnDays}</td>
          <td class="num">${fmtNum(r.maxGust, 1)} km/h</td>
        </tr>
      `;
    }).join('');

    return `
      <section id="sec-ytd-comparison" class="section-block ytd-comparison-section">
        <div class="section-header">
          <div>
            <span class="editorial-kicker">HOMOGENEIDAD TEMPORAL · COMPARATIVA A IGUAL FECHA ACUMULADA (YTD)</span>
            <h3 class="section-title">¿Cómo va ${alm.year} respecto al mismo periodo (1 de enero – ${escapeHtml(cutoffLabel)}) de años anteriores?</h3>
            <p class="section-subtitle">
              Para evitar el sesgo de comparar un año en curso contra ejercicios de 12 meses cerrados, esta tabla acota todos los años
              exactamente al tramo <strong>1 de enero – ${escapeHtml(cutoffLabel)}</strong>.
            </p>
          </div>
        </div>

        <div class="kpi-grid" style="margin-bottom:18px">
          <div class="kpi-card accent-forest">
            <div class="kpi-label">T. media YTD (1 ene – ${escapeHtml(cutoffLabel)})</div>
            <div class="kpi-value">${fmtNum(curRow.tempMean, 1)} <span class="kpi-unit">°C</span></div>
            <div class="kpi-meta">Media ${refYearsLabel} a igual fecha: ${fmtNum(ref.tempMean, 2)} °C (<strong>${tSign}${fmtNum(anomalies.tempAnomC, 2)} °C</strong>)</div>
          </div>
          <div class="kpi-card accent-rain">
            <div class="kpi-label">Lluvia acumulada a igual fecha</div>
            <div class="kpi-value">${fmtNum(curRow.rainTotal, 1)} <span class="kpi-unit">mm</span></div>
            <div class="kpi-meta">Media ${refYearsLabel} a igual fecha: ${fmtNum(ref.rainTotal, 1)} mm (<strong>${rSign}${fmtNum(anomalies.rainAnomMm, 1)} mm · ${rPctSign}${fmtNum(anomalies.rainAnomPct, 1)} %</strong>)</div>
          </div>
          <div class="kpi-card accent-wind">
            <div class="kpi-label">Días de lluvia (≥0,2 mm) a igual fecha</div>
            <div class="kpi-value">${curRow.rainDays02} <span class="kpi-unit">días</span></div>
            <div class="kpi-meta">Promedio ${refYearsLabel} hasta el ${escapeHtml(cutoffLabel)}: ${fmtNum(ref.rainDays02, 1)} días</div>
          </div>
          <div class="kpi-card accent-heat">
            <div class="kpi-label">Calor (≥30 °C) y Suradas a igual fecha</div>
            <div class="kpi-value">${curRow.hotDays30} <span class="kpi-unit">d ≥30 °C</span></div>
            <div class="kpi-meta">Media ${refYearsLabel}: ${fmtNum(ref.hotDays30, 1)} d ≥30 °C · Suradas/Foehn: <strong>${curRow.foehnDays} d</strong> (ref.: ${fmtNum(ref.foehnDays, 1)} d)</div>
          </div>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Comparativa interanual a igual fecha acumulada (1 de enero – ${escapeHtml(cutoffLabel)}) en Barrio de Arriba</caption>
            <thead>
              <tr>
                <th scope="col">Año</th>
                <th scope="col" class="num">Días obs.</th>
                <th scope="col" class="num">T. media</th>
                <th scope="col" class="num">T. máx. abs.</th>
                <th scope="col" class="num">T. mín. abs.</th>
                <th scope="col" class="num">Lluvia acum.</th>
                <th scope="col" class="num">Días ≥0,2 mm</th>
                <th scope="col" class="num">Días ≥30 °C</th>
                <th scope="col" class="num">Heladas ≤0 °C</th>
                <th scope="col" class="num">Surada / Foehn</th>
                <th scope="col" class="num">Racha máx.</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Media ref. YTD (${refYearsLabel})</th>
                <td class="num">—</td>
                <td class="num">${fmtNum(ref.tempMean, 2)} °C</td>
                <td class="num">—</td>
                <td class="num">—</td>
                <td class="num">${fmtNum(ref.rainTotal, 1)} mm</td>
                <td class="num">${fmtNum(ref.rainDays02, 1)}</td>
                <td class="num">${fmtNum(ref.hotDays30, 1)}</td>
                <td class="num">${fmtNum(ref.frostDays, 1)}</td>
                <td class="num">${fmtNum(ref.foehnDays, 1)}</td>
                <td class="num">—</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    `;
  }

  /* ------------------------------------------------------------------------
   * ACT-10 (Parte 2): Ficha resumen «Anuario en una lámina» (1 pág. A4 y PNG)
   * ------------------------------------------------------------------------ */
  function renderAlmanacBroadsheetHtml(alm, idx) {
    const stT = alm.stats.temperature;
    const stP = alm.stats.precipitation;
    const stW = alm.stats.wind;
    const stA = alm.stats.atmosphere_and_solar;
    const dd = alm.stats.degree_days || { hdd_15_5: 0, cdd_21_0: 0, gdd_10_0: 0 };
    const cov = alm.coverage;
    const ed = alm.editorial || {};
    const tomeLabel = YEAR_TOMES[alm.year] || `TOMO ${alm.year}`;
    const hydroBannerHtml = (() => {
      if (!alm.is_provisional) return '';
      const hData = computeHydrologicalYears({ ...STATE.cache.almanacs, [alm.year]: alm });
      const curH = hData.currentHydro;
      if (!curH) return '';
      return `
        <div class="callout callout-info" style="margin-bottom:14px">
          <strong>Año hidrológico en curso (${curH.label}, desde el 1 de octubre):</strong>
          <strong>${fmtNum(curH.rainTotal, 1)} mm</strong> acumulados en ${curH.validDays} días (${curH.rainDays02} días con lluvia ≥ 0,2 mm${curH.maxDailyRain !== null ? ` · máx. 24 h: <a href="#dia/${curH.maxDailyDate}">${fmtNum(curH.maxDailyRain, 1)} mm</a>` : ''}).
          <a href="#comparativas" style="margin-left:6px;white-space:nowrap">Ver comparativa hidrológica →</a>
        </div>
      `;
    })();

    const monthCompactRows = (alm.monthly || []).map((m) => {
      if (!m || m.valid_days === 0) {
        return `
          <tr>
            <th scope="row">${escapeHtml(m?.name || '—')}</th>
            <td class="num" colspan="8" style="text-align:center;color:var(--txt-muted)">Sin registros consolidados</td>
          </tr>
        `;
      }
      return `
        <tr>
          <th scope="row"><strong>${escapeHtml(m.name)}</strong></th>
          <td class="num">${fmtNum(m.temp_mean, 1)} °C</td>
          <td class="num">${fmtNum(m.temp_max_abs, 1)} °C</td>
          <td class="num">${fmtNum(m.temp_min_abs, 1)} °C</td>
          <td class="num"><strong>${fmtNum(m.rain_total, 1)} mm</strong></td>
          <td class="num">${fmtNum(m.rain_days_02, 0)} d</td>
          <td class="num">${fmtNum(m.wind_gust_max, 1)} km/h</td>
          <td class="num">${fmtNum(m.foehn_days ?? 0, 0)} d</td>
          <td class="num">${fmtNum(m.hdd_15_5, 0)} / ${fmtNum(m.gdd_10_0, 0)}</td>
        </tr>
      `;
    }).join('');

    const compactEpisodes = (ed.episodes || []).slice(0, 5).map((ep) => `
      <div class="broadsheet-ep-card">
        <div class="broadsheet-ep-top">
          <span class="mono">${fmtDateES(ep.date, false)}</span>
          <strong>${escapeHtml(ep.value)}</strong>
        </div>
        <div class="broadsheet-ep-title">${escapeHtml(ep.title)}</div>
      </div>
    `).join('');

    return `
      <section id="sec-almanac-broadsheet" class="section-block almanac-broadsheet-section">
        <details id="broadsheet-preview-details" class="broadsheet-details">
          <summary class="broadsheet-summary">
            <div>
              <span class="editorial-kicker" style="margin:0">PLIEGO SINÓPTICO DE COLECCIÓN · ${tomeLabel}</span>
              <h3 class="section-title" style="margin:2px 0 0 0;font-size:1.15rem">Anuario ${alm.year} en una lámina (Ficha resumen de 1 página A4 / PNG)</h3>
            </div>
            <div class="btn-group">
              <button type="button" id="btn-print-broadsheet-inline" class="btn btn-sm btn-print" title="Imprimir únicamente esta lámina resumen en 1 página A4">Imprimir lámina (1 pág.)</button>
              <button type="button" id="btn-dl-broadsheet-png-inline" class="btn btn-sm btn-primary" title="Descargar lámina resumen en imagen PNG de alta resolución">🖼️ Descargar PNG</button>
            </div>
          </summary>

          <div id="almanac-broadsheet-sheet" class="broadsheet-sheet">
            <header class="broadsheet-header">
              <div>
                <div class="broadsheet-kicker">METEORIOTUERTO · ${tomeLabel} · ARCHIVO CLIMATOLÓGICO DE BARRIO DE ARRIBA (RIOTUERTO, CANTABRIA)</div>
                <h3 class="broadsheet-title">Lámina sinóptica anual ${alm.year} — ${escapeHtml(ed.character || '')}</h3>
                <p class="broadsheet-sub">Coordenadas: 43.341° N, 3.670° W · Altitud: 115 m s. n. m. · Estación: ${escapeHtml(idx.station.hardware.station_model)} · Cobertura: ${cov.valid_days}/${cov.observed_span_days} días (${fmtNum(cov.coverage_pct, 1)} %)</p>
              </div>
              <div class="broadsheet-year-badge">${alm.year}</div>
            </header>

            <p class="broadsheet-lead"><strong>${escapeHtml(ed.headline || '')}.</strong> ${escapeHtml(ed.synoptic_summary || '')}</p>

            <div class="broadsheet-kpi-strip">
              <div class="broadsheet-kpi">
                <span class="broadsheet-kpi-lbl">T. Media anual</span>
                <strong class="broadsheet-kpi-val">${fmtNum(stT.mean, 1)} °C</strong>
                <small>Máx. med: ${fmtNum(stT.max_mean, 1)} · Mín. med: ${fmtNum(stT.min_mean, 1)}</small>
              </div>
              <div class="broadsheet-kpi">
                <span class="broadsheet-kpi-lbl">T. Máxima abs.</span>
                <strong class="broadsheet-kpi-val" style="color:var(--accent-heat)">${fmtNum(stT.max_abs, 1)} °C</strong>
                <small>${fmtDateShortMonth(stT.max_abs_date)} · ${stT.hot_days_ge_30} d ≥30 °C</small>
              </div>
              <div class="broadsheet-kpi">
                <span class="broadsheet-kpi-lbl">T. Mínima abs.</span>
                <strong class="broadsheet-kpi-val" style="color:var(--accent-cold)">${fmtNum(stT.min_abs, 1)} °C</strong>
                <small>${fmtDateShortMonth(stT.min_abs_date)} · ${stT.frost_days_le_0} heladas</small>
              </div>
              <div class="broadsheet-kpi">
                <span class="broadsheet-kpi-lbl">Precipitación</span>
                <strong class="broadsheet-kpi-val" style="color:var(--accent-rain)">${fmtNum(stP.total_mm, 1)} mm</strong>
                <small>${stP.days_ge_02mm} d lluvia · Máx: ${fmtNum(stP.max_daily_mm, 1)} mm</small>
              </div>
              <div class="broadsheet-kpi">
                <span class="broadsheet-kpi-lbl">Techo eólico</span>
                <strong class="broadsheet-kpi-val">${fmtNum(stW.max_gust_kmh, 1)} km/h</strong>
                <small>${fmtDateShortMonth(stW.max_gust_date)} · ${stW.days_gust_ge_40} d ≥40 km/h</small>
              </div>
              <div class="broadsheet-kpi">
                <span class="broadsheet-kpi-lbl">Suradas y Sol</span>
                <strong class="broadsheet-kpi-val">${stW.foehn_days ?? 0} d Foehn</strong>
                <small>${stA.estimated_sunshine_hours !== null ? `${fmtNum(stA.estimated_sunshine_hours, 0)} h sol` : `HR med: ${fmtNum(stA.humidity_mean_pct, 1)} %`}</small>
              </div>
            </div>

            <div class="table-responsive">
              <table class="data-table broadsheet-table">
                <caption class="table-caption">Cuadro sinóptico mensual de la lámina resumen anual ${alm.year} en Barrio de Arriba</caption>
                <thead>
                  <tr>
                    <th scope="col">Mes</th>
                    <th scope="col" class="num">T. media</th>
                    <th scope="col" class="num">T. máx. abs.</th>
                    <th scope="col" class="num">T. mín. abs.</th>
                    <th scope="col" class="num">Lluvia</th>
                    <th scope="col" class="num">Días lluvia</th>
                    <th scope="col" class="num">Racha máx.</th>
                    <th scope="col" class="num">Foehn</th>
                    <th scope="col" class="num">HDD / GDD</th>
                  </tr>
                </thead>
                <tbody>
                  ${monthCompactRows}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total / Media ${alm.year}</th>
                    <td class="num">${fmtNum(stT.mean, 1)} °C</td>
                    <td class="num">${fmtNum(stT.max_abs, 1)} °C</td>
                    <td class="num">${fmtNum(stT.min_abs, 1)} °C</td>
                    <td class="num">${fmtNum(stP.total_mm, 1)} mm</td>
                    <td class="num">${stP.days_ge_02mm} d</td>
                    <td class="num">${fmtNum(stW.max_gust_kmh, 1)} km/h</td>
                    <td class="num">${stW.foehn_days ?? 0} d</td>
                    <td class="num">${fmtNum(dd.hdd_15_5, 0)} / ${fmtNum(dd.gdd_10_0, 0)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div class="broadsheet-episodes-grid">
              ${compactEpisodes}
            </div>

            <footer class="broadsheet-footer">
              <span><strong>MeteoRiotuerto</strong> · Notario del clima del valle del Covadal · Licencia Creative Commons CC BY 4.0</span>
              <span class="mono">https://egofer.github.io/meteoriotuerto-web/#almanaque/${alm.year}</span>
            </footer>
          </div>
        </details>
      </section>
    `;
  }

  function exportAlmanacBroadsheetPNG(alm, idx) {
    const W = 1400;
    const H = 1760;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const stT = alm.stats.temperature;
    const stP = alm.stats.precipitation;
    const stW = alm.stats.wind;
    const stA = alm.stats.atmosphere_and_solar;
    const dd = alm.stats.degree_days || { hdd_15_5: 0, gdd_10_0: 0 };
    const cov = alm.coverage;
    const ed = alm.editorial || {};
    const tomeLabel = YEAR_TOMES[alm.year] || `TOMO ${alm.year}`;
    const hydroBannerHtml = (() => {
      if (!alm.is_provisional) return '';
      const hData = computeHydrologicalYears({ ...STATE.cache.almanacs, [alm.year]: alm });
      const curH = hData.currentHydro;
      if (!curH) return '';
      return `
        <div class="callout callout-info" style="margin-bottom:14px">
          <strong>Año hidrológico en curso (${curH.label}, desde el 1 de octubre):</strong>
          <strong>${fmtNum(curH.rainTotal, 1)} mm</strong> acumulados en ${curH.validDays} días (${curH.rainDays02} días con lluvia ≥ 0,2 mm${curH.maxDailyRain !== null ? ` · máx. 24 h: <a href="#dia/${curH.maxDailyDate}">${fmtNum(curH.maxDailyRain, 1)} mm</a>` : ''}).
          <a href="#comparativas" style="margin-left:6px;white-space:nowrap">Ver comparativa hidrológica →</a>
        </div>
      `;
    })();

    // Fondo pergamino editorial
    ctx.fillStyle = '#f6f4ee';
    ctx.fillRect(0, 0, W, H);

    // Marco exterior doble
    ctx.strokeStyle = '#1b4332';
    ctx.lineWidth = 4;
    ctx.strokeRect(28, 28, W - 56, H - 56);
    ctx.strokeStyle = '#b8b19f';
    ctx.lineWidth = 1;
    ctx.strokeRect(36, 36, W - 72, H - 72);

    // Cabecera institucional verde bosque
    ctx.fillStyle = '#132a21';
    ctx.fillRect(52, 52, W - 104, 150);

    ctx.fillStyle = '#a7f3d0';
    ctx.font = '700 15px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`METEORIOTUERTO · ${tomeLabel} · ARCHIVO CLIMATOLÓGICO DE BARRIO DE ARRIBA (RIOTUERTO, CANTABRIA)`, 80, 92);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 36px "Newsreader", Georgia, serif';
    ctx.fillText(`Anuario Meteorológico Anual ${alm.year} — Lámina Resumen`, 80, 140);

    ctx.fillStyle = '#d8e6e0';
    ctx.font = '500 16px "JetBrains Mono", monospace';
    ctx.fillText(
      `43.341° N, 3.670° W · 115 m s. n. m. · Cobertura: ${cov.valid_days}/${cov.observed_span_days} días (${fmtNum(cov.coverage_pct, 1)} %) · ${alm.is_provisional ? 'Avance provisional' : 'Anuario consolidado'}`,
      80,
      176
    );

    // Titular sinóptico
    ctx.fillStyle = '#16211d';
    ctx.font = '700 22px "Newsreader", Georgia, serif';
    const headlineText = (ed.headline || `Síntesis climatológica de ${alm.year}`).slice(0, 115);
    ctx.fillText(headlineText, 60, 244);

    ctx.fillStyle = '#394843';
    ctx.font = '400 16px "Plus Jakarta Sans", sans-serif';
    const summaryText = (ed.synoptic_summary || '').slice(0, 145) + ((ed.synoptic_summary || '').length > 145 ? '…' : '');
    ctx.fillText(summaryText, 60, 274);

    // 6 tarjetas KPI
    const kpis = [
      { lbl: 'T. MEDIA ANUAL', val: `${fmtNum(stT.mean, 1)} °C`, sub: `Máx. med: ${fmtNum(stT.max_mean, 1)} · Mín: ${fmtNum(stT.min_mean, 1)}`, col: '#1b4332' },
      { lbl: 'MÁXIMA ABSOLUTA', val: `${fmtNum(stT.max_abs, 1)} °C`, sub: `${fmtDateShortMonth(stT.max_abs_date)} · ${stT.hot_days_ge_30} d ≥30 °C`, col: '#c2410c' },
      { lbl: 'MÍNIMA ABSOLUTA', val: `${fmtNum(stT.min_abs, 1)} °C`, sub: `${fmtDateShortMonth(stT.min_abs_date)} · ${stT.frost_days_le_0} heladas`, col: '#0e7490' },
      { lbl: 'PRECIPITACIÓN', val: `${fmtNum(stP.total_mm, 1)} mm`, sub: `${stP.days_ge_02mm} d lluvia · Máx: ${fmtNum(stP.max_daily_mm, 1)} mm`, col: '#0369a1' },
      { lbl: 'RACHA MÁXIMA', val: `${fmtNum(stW.max_gust_kmh, 1)} km/h`, sub: `${fmtDateShortMonth(stW.max_gust_date)} · ${stW.days_gust_ge_40} d ≥40 km/h`, col: '#0f766e' },
      { lbl: 'SURADAS Y SOL', val: `${stW.foehn_days ?? 0} d Foehn`, sub: stA.estimated_sunshine_hours !== null ? `${fmtNum(stA.estimated_sunshine_hours, 0)} h sol est.` : `HR med: ${fmtNum(stA.humidity_mean_pct, 1)}%`, col: '#b45309' },
    ];

    const cardW = 204;
    const cardGap = 12;
    kpis.forEach((k, idxK) => {
      const x = 56 + idxK * (cardW + cardGap);
      const y = 304;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x, y, cardW, 118);
      ctx.fillStyle = k.col;
      ctx.fillRect(x, y, cardW, 5);
      ctx.strokeStyle = '#d8d3c4';
      ctx.strokeRect(x, y, cardW, 118);

      ctx.fillStyle = '#5c6e68';
      ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(k.lbl, x + 12, y + 28);

      ctx.fillStyle = k.col;
      ctx.font = '700 26px "JetBrains Mono", monospace';
      ctx.fillText(k.val, x + 12, y + 68);

      ctx.fillStyle = '#394843';
      ctx.font = '400 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(k.sub, x + 12, y + 98);
    });

    // Tabla mensual (12 meses)
    const tblX = 56;
    const tblY = 456;
    const tblW = W - 112;
    ctx.fillStyle = '#16211d';
    ctx.font = '700 20px "Newsreader", Georgia, serif';
    ctx.fillText(`Cuadro sinóptico mensual de ${alm.year}`, tblX, tblY - 12);

    const cols = [
      { name: 'MES', x: tblX + 14, align: 'left' },
      { name: 'T. MEDIA', x: tblX + 260, align: 'right' },
      { name: 'T. MÁX. ABS.', x: tblX + 410, align: 'right' },
      { name: 'T. MÍN. ABS.', x: tblX + 560, align: 'right' },
      { name: 'LLUVIA (MM)', x: tblX + 725, align: 'right' },
      { name: 'DÍAS LLUVIA', x: tblX + 875, align: 'right' },
      { name: 'RACHA MÁX.', x: tblX + 1025, align: 'right' },
      { name: 'FOEHN', x: tblX + 1140, align: 'right' },
      { name: 'HDD / GDD', x: tblX + 1270, align: 'right' },
    ];

    ctx.fillStyle = '#eeeadd';
    ctx.fillRect(tblX, tblY, tblW, 38);
    ctx.strokeStyle = '#1b4332';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tblX, tblY);
    ctx.lineTo(tblX + tblW, tblY);
    ctx.moveTo(tblX, tblY + 38);
    ctx.lineTo(tblX + tblW, tblY + 38);
    ctx.stroke();

    ctx.fillStyle = '#16211d';
    ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
    cols.forEach((c) => {
      ctx.textAlign = c.align;
      ctx.fillText(c.name, c.x, tblY + 24);
    });

    const rowH = 48;
    (alm.monthly || []).forEach((m, i) => {
      const ry = tblY + 38 + i * rowH;
      ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#fbfaf6';
      ctx.fillRect(tblX, ry, tblW, rowH);
      ctx.strokeStyle = '#d8d3c4';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tblX, ry + rowH);
      ctx.lineTo(tblX + tblW, ry + rowH);
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#16211d';
      ctx.font = '700 15px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(m.name, cols[0].x, ry + 30);

      if (!m || m.valid_days === 0) {
        ctx.fillStyle = '#5c6e68';
        ctx.font = '400 14px "Plus Jakarta Sans", sans-serif';
        ctx.fillText('Mes aún no observado o sin registros consolidados', cols[1].x, ry + 30);
        return;
      }

      const vals = [
        `${fmtNum(m.temp_mean, 1)} °C`,
        `${fmtNum(m.temp_max_abs, 1)} °C`,
        `${fmtNum(m.temp_min_abs, 1)} °C`,
        `${fmtNum(m.rain_total, 1)} mm`,
        `${fmtNum(m.rain_days_02, 0)} d`,
        `${fmtNum(m.wind_gust_max, 1)} km/h`,
        `${fmtNum(m.foehn_days ?? 0, 0)} d`,
        `${fmtNum(m.hdd_15_5, 0)} / ${fmtNum(m.gdd_10_0, 0)}`,
      ];
      ctx.font = '500 15px "JetBrains Mono", monospace';
      vals.forEach((v, idxV) => {
        ctx.textAlign = 'right';
        ctx.fillStyle = idxV === 3 ? '#0369a1' : idxV === 1 ? '#c2410c' : idxV === 2 ? '#0e7490' : '#16211d';
        ctx.fillText(v, cols[idxV + 1].x, ry + 30);
      });
    });

    // Fila resumen anual
    const footY = tblY + 38 + 12 * rowH;
    ctx.fillStyle = '#e3efe9';
    ctx.fillRect(tblX, footY, tblW, 44);
    ctx.strokeStyle = '#1b4332';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tblX, footY);
    ctx.lineTo(tblX + tblW, footY);
    ctx.moveTo(tblX, footY + 44);
    ctx.lineTo(tblX + tblW, footY + 44);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#132a21';
    ctx.font = '700 15px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`TOTAL / MEDIA ${alm.year}`, cols[0].x, footY + 28);

    const footVals = [
      `${fmtNum(stT.mean, 1)} °C`,
      `${fmtNum(stT.max_abs, 1)} °C`,
      `${fmtNum(stT.min_abs, 1)} °C`,
      `${fmtNum(stP.total_mm, 1)} mm`,
      `${stP.days_ge_02mm} d`,
      `${fmtNum(stW.max_gust_kmh, 1)} km/h`,
      `${stW.foehn_days ?? 0} d`,
      `${fmtNum(dd.hdd_15_5, 0)} / ${fmtNum(dd.gdd_10_0, 0)}`,
    ];
    ctx.font = '700 15px "JetBrains Mono", monospace';
    footVals.forEach((v, idxV) => {
      ctx.textAlign = 'right';
      ctx.fillText(v, cols[idxV + 1].x, footY + 28);
    });

    // Hitos del año
    ctx.textAlign = 'left';
    const epY = footY + 86;
    ctx.fillStyle = '#16211d';
    ctx.font = '700 20px "Newsreader", Georgia, serif';
    ctx.fillText(`Efemérides e hitos destacados de ${alm.year}`, tblX, epY - 14);

    const eps = (ed.episodes || []).slice(0, 5);
    const epW = 246;
    const epGap = 14;
    eps.forEach((ep, idxE) => {
      const ex = tblX + idxE * (epW + epGap);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(ex, epY, epW, 118);
      ctx.strokeStyle = '#b8b19f';
      ctx.lineWidth = 1;
      ctx.strokeRect(ex, epY, epW, 118);

      ctx.fillStyle = '#1b4332';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillText(`${fmtDateES(ep.date, false)} · ${ep.value}`, ex + 12, epY + 26);

      ctx.fillStyle = '#16211d';
      ctx.font = '700 14px "Plus Jakarta Sans", sans-serif';
      ctx.fillText((ep.title || '').slice(0, 28), ex + 12, epY + 54);

      ctx.fillStyle = '#5c6e68';
      ctx.font = '400 12px "Plus Jakarta Sans", sans-serif';
      const d1 = (ep.description || '').slice(0, 34);
      const d2 = (ep.description || '').slice(34, 68);
      ctx.fillText(d1, ex + 12, epY + 80);
      if (d2) ctx.fillText(d2 + ((ep.description || '').length > 68 ? '…' : ''), ex + 12, epY + 98);
    });

    // Pie de lámina CC BY 4.0
    ctx.fillStyle = '#132a21';
    ctx.fillRect(52, H - 96, W - 104, 44);
    ctx.fillStyle = '#e9f2ee';
    ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('MeteoRiotuerto — Archivo climatológico de Barrio de Arriba (Riotuerto, Cantabria) · Licencia CC BY 4.0', 76, H - 68);
    ctx.textAlign = 'right';
    ctx.font = '500 14px "JetBrains Mono", monospace';
    ctx.fillText(`https://egofer.github.io/meteoriotuerto-web/#almanaque/${alm.year}`, W - 76, H - 68);

    downloadDataUrl(canvas.toDataURL('image/png'), `meteoriotuerto_lamina_anual_${alm.year}.png`);
  }

  /* ------------------------------------------------------------------------
   * Huella instrumental intradiaria de eclipses solares en Cantabria (2025 y 2026)
   * ------------------------------------------------------------------------ */
  function renderAlmanacEclipseSectionHtml(alm) {
    const ec = alm.eclipse_observation;
    if (!ec || !Array.isArray(ec.intraday_30min) || ec.intraday_30min.length === 0) {
      return '';
    }

    const t = ec.timings || {};
    const timingChips = [
      t.first_contact ? `<span class="badge">1.er contacto: ${escapeHtml(t.first_contact)}</span>` : '',
      t.totality_window ? `<span class="badge" style="background:var(--accent-solar-soft);color:var(--accent-solar)">Totalidad: ${escapeHtml(t.totality_window)}</span>` : '',
      t.maximum ? `<span class="badge" style="background:var(--accent-heat-soft);color:var(--accent-heat)">Máximo: ${escapeHtml(t.maximum)}</span>` : '',
      t.last_contact ? `<span class="badge">Fin: ${escapeHtml(t.last_contact)}</span>` : '',
      t.magnitude ? `<span class="badge">Magnitud: ${escapeHtml(t.magnitude)}</span>` : '',
    ].filter(Boolean).join(' ');

    const highlightsHtml = (ec.highlights || []).map((h) => `
      <div class="eclipse-highlight-box">
        <span class="eclipse-highlight-lbl">${escapeHtml(h.label)}</span>
        <strong class="eclipse-highlight-val">${escapeHtml(h.value)}</strong>
        <small class="eclipse-highlight-sub">${escapeHtml(h.sub)}</small>
      </div>
    `).join('');

    const rowsHtml = ec.intraday_30min.map((r) => {
      const rowCls = r.is_peak ? 'class="eclipse-row-peak"' : '';
      return `
        <tr ${rowCls}>
          <th scope="row" class="mono"><strong>${escapeHtml(r.time)}</strong></th>
          <td>${escapeHtml(r.phase || '—')}${r.is_peak ? ' <span class="badge" style="background:var(--accent-solar-soft);color:var(--accent-solar)">Fase central</span>' : ''}</td>
          <td class="num" style="color:var(--accent-solar)"><strong>${fmtNum(r.solar_wm2, 1)} W/m²</strong></td>
          <td class="num">${r.uvi ?? 0}</td>
          <td class="num"><strong>${fmtNum(r.temp_mean_c, 1)} °C</strong></td>
          <td class="num">${fmtNum(r.temp_min_c, 1)} – ${fmtNum(r.temp_max_c, 1)} °C</td>
          <td class="num">${fmtNum(r.humidity_pct, 0)} %</td>
          <td class="num">${fmtNum(r.wind_speed_kmh, 1)} / ${fmtNum(r.wind_gust_kmh, 1)} km/h</td>
        </tr>
      `;
    }).join('');

    return `
      <section id="sec-almanac-eclipse" class="section-block eclipse-observation-section">
        <div class="section-header">
          <div>
            <span class="editorial-kicker">EFEMÉRIDE ASTRONÓMICA Y RESPUESTA ATMOSFÉRICA · SERIE SEMIHORARIA (${escapeHtml(ec.timezone_label || 'Europe/Madrid')})</span>
            <h3 class="section-title">${getMeteoIcon('moon-new', { className: 'meteo-icon-sm' })} ${escapeHtml(ec.title)} en Barrio de Arriba</h3>
            <p class="section-subtitle">${escapeHtml(ec.eclipse_type)} · Fecha observada: ${fmtDateES(ec.date)}</p>
          </div>
        </div>

        <div class="eclipse-observation-card">
          <div class="eclipse-timings-bar">${timingChips}</div>
          <p class="eclipse-summary-p">${escapeHtml(ec.physical_summary)}</p>
          <div class="eclipse-highlights-grid">
            ${highlightsHtml}
          </div>
          <div class="callout callout-info" style="margin:14px 0 18px 0">
            <strong>Contexto físico y control de calidad:</strong> ${escapeHtml(ec.methodological_note)}
          </div>

          <div class="table-responsive">
            <table class="data-table">
              <caption class="table-caption">Evolución semihoraria (30 min) registrada en Barrio de Arriba durante el ${escapeHtml(ec.title.toLowerCase())}</caption>
              <thead>
                <tr>
                  <th scope="col">Hora (${escapeHtml(ec.timezone_label)})</th>
                  <th scope="col">Fase del fenómeno</th>
                  <th scope="col" class="num">Irradiancia</th>
                  <th scope="col" class="num">Índice UV</th>
                  <th scope="col" class="num">T. media</th>
                  <th scope="col" class="num">Rango T. (30m)</th>
                  <th scope="col" class="num">Humedad</th>
                  <th scope="col" class="num">Viento / Racha</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    `;
  }

  async function renderAlmanaque(year, anchor = '') {
    const [idx, alm] = await Promise.all([
      ensureIndexLoaded(),
      ensureAlmanacLoaded(year),
    ]);
    if (alm.is_provisional) {
      await ensureAllAlmanacsLoaded();
    }

    STATE.selectedYear = alm.year;
    const container = document.getElementById('view-almanaque');
    const yearsAvailable = idx.series_overview.years_available;
    const stT = alm.stats.temperature;
    const stP = alm.stats.precipitation;
    const stW = alm.stats.wind;
    const stA = alm.stats.atmosphere_and_solar;
    const dd = alm.stats.degree_days || { hdd_15_5: 0, cdd_21_0: 0, gdd_10_0: 0 };
    const cov = alm.coverage;
    const ed = alm.editorial || {};

    const validMonths = (alm.monthly || []).filter((m) => m.valid_days > 0);
    const maxHddMonthObj = validMonths.reduce((prev, curr) => (curr.hdd_15_5 || 0) > (prev?.hdd_15_5 || 0) ? curr : prev, null);
    const maxHddStr = maxHddMonthObj && maxHddMonthObj.hdd_15_5 > 0 ? `${maxHddMonthObj.name} (${fmtNum(maxHddMonthObj.hdd_15_5, 1)} HDD)` : '—';

    const maxCddMonthObj = validMonths.reduce((prev, curr) => (curr.cdd_21_0 || 0) > (prev?.cdd_21_0 || 0) ? curr : prev, null);
    const maxCddStr = maxCddMonthObj && maxCddMonthObj.cdd_21_0 > 0 ? `${maxCddMonthObj.name} (${fmtNum(maxCddMonthObj.cdd_21_0, 1)} CDD)` : 'Sin demanda apreciable';

    const maxGddMonthObj = validMonths.reduce((prev, curr) => (curr.gdd_10_0 || 0) > (prev?.gdd_10_0 || 0) ? curr : prev, null);
    const maxGddStr = maxGddMonthObj && maxGddMonthObj.gdd_10_0 > 0 ? `${maxGddMonthObj.name} (${fmtNum(maxGddMonthObj.gdd_10_0, 1)} GDD)` : '—';

    // EVO-007: Percentiles térmicos y bandas de confort
    const tp = alm.stats.thermal_percentiles || {
      temp_mean: { P05: 0, P10: 0, P25: 0, P50: 0, P75: 0, P90: 0, P95: 0 },
      temp_max: { P05: 0, P10: 0, P25: 0, P50: 0, P75: 0, P90: 0, P95: 0 },
      temp_min: { P05: 0, P10: 0, P25: 0, P50: 0, P75: 0, P90: 0, P95: 0 },
    };
    const tBands = alm.stats.thermal_comfort_bands || [];
    const comfortDays = tBands
      .filter((b) => b.key === 'comfort_mild' || b.key === 'pleasant_warm')
      .reduce((sum, b) => sum + b.days, 0);
    const comfortPct = tBands
      .filter((b) => b.key === 'comfort_mild' || b.key === 'pleasant_warm')
      .reduce((sum, b) => sum + b.pct, 0);

    const thermalBarHtml = tBands.map((b) => {
      const showPct = b.pct >= 5.5 ? `${fmtNum(b.pct, 1)} %` : '';
      return `<div class="thermal-bar-segment" style="width:${b.pct}%;background-color:${b.color}" title="${escapeHtml(b.name)} (${b.range}): ${b.days} días (${fmtNum(b.pct, 1)} %)">${showPct}</div>`;
    }).join('');

    const thermalCardsHtml = tBands.map((b) => `
      <div class="thermal-band-card" style="border-top-color:${b.color}">
        <div class="thermal-band-icon" aria-hidden="true">${b.icon}</div>
        <div class="thermal-band-body">
          <h4 class="thermal-band-name">${escapeHtml(b.name)}</h4>
          <span class="thermal-band-range">${escapeHtml(b.range)}</span>
          <div class="thermal-band-count">
            <strong>${b.days}</strong> <span class="unit">d</span>
            <span class="thermal-band-pct">(${fmtNum(b.pct, 1)} %)</span>
          </div>
        </div>
      </div>
    `).join('');

    const curIdx = yearsAvailable.indexOf(alm.year);
    const prevYear = curIdx > 0 ? yearsAvailable[curIdx - 1] : null;
    const nextYear = curIdx >= 0 && curIdx < yearsAvailable.length - 1 ? yearsAvailable[curIdx + 1] : null;
    const prevSum = prevYear ? (idx.years_summary || []).find((s) => s.year === prevYear) : null;
    const nextSum = nextYear ? (idx.years_summary || []).find((s) => s.year === nextYear) : null;

    const prevBtnHtml = prevYear
      ? `<a href="#almanaque/${prevYear}" class="year-step-btn" title="Ir al almanaque de ${prevYear} (Atajo: Alt + ←)" aria-label="Año anterior ${prevYear}">← ${prevYear}</a>`
      : `<span class="year-step-btn disabled" aria-disabled="true" title="Primer año disponible de la serie">← Inicio</span>`;

    const nextBtnHtml = nextYear
      ? `<a href="#almanaque/${nextYear}" class="year-step-btn" title="Ir al almanaque de ${nextYear} (Atajo: Alt + →)" aria-label="Año siguiente ${nextYear}">${isProvisionalYear(nextYear) ? `${nextYear} (Prov.)` : nextYear} →</a>`
      : `<span class="year-step-btn disabled" aria-disabled="true" title="Último año disponible de la serie">Actual →</span>`;

    const pillsHtml = yearsAvailable.map((y) => {
      const isAct = y === alm.year ? 'active' : '';
      const label = isProvisionalYear(y) ? `${y} (Prov.)` : String(y);
      return `<a href="#almanaque/${y}" class="year-pill ${isAct}">${label}</a>`;
    }).join('');

    // Avisos específicos de cobertura o provisionalidad
    const banners = [];
    if (alm.is_provisional) {
      banners.push(`
        <div class="callout callout-warning">
          <strong>Aviso de datos parciales y provisionales (${alm.year}):</strong>
          El año ${alm.year} se encuentra actualmente en curso. Todas las estadísticas, acumulados y gráficos corresponden
          al periodo observado hasta el <strong>${fmtDateES(alm.last_observed_date)}</strong> (${cov.valid_days} días) y tienen
          carácter provisional hasta el cierre del año natural el 31 de diciembre.
        </div>
      `);
      if (alm.year === 2026) {
        banners.push(`
          <div class="callout callout-forest">
            <strong>✨ Cierre del Primer Quinquenio de Observaciones (2022–2026):</strong>
            Con los datos de 2026, la estación de Barrio de Arriba completa su primer lustro histórico.
            Consulte la serie de referencia y <a href="#comparativas" style="text-decoration:underline; font-weight:700">normales climáticas provisionales del Quinquenio (WMO-No. 1203)</a> en la sección de comparativas.
          </div>
        `);
      }
    }
    if (cov.missing_days > 0) {
      banners.push(`
        <div class="callout callout-info">
          <strong>Nota de cobertura instrumental (${cov.valid_days} de ${cov.observed_span_days} días con datos · ${fmtNum(cov.coverage_pct, 1)} %):</strong>
          ${escapeHtml(ed.data_note || `Se registran ${cov.missing_days} días sin observación en este año.`)}
        </div>
      `);
    } else if (ed.data_note) {
      banners.push(`
        <div class="callout callout-forest">
          <strong>Cobertura de la serie ${alm.year}:</strong> ${escapeHtml(ed.data_note)}
        </div>
      `);
    }

    // Episodios destacados del año
    const episodesHtml = (ed.episodes || []).map((ep) => `
      <article class="episode-item episode-type-${escapeHtml(ep.type)}">
        <div class="episode-header">
          <span class="episode-date">${fmtDateLinkES(ep.date, false)}</span>
          <span class="episode-val">${escapeHtml(ep.value)}</span>
        </div>
        <h4 class="episode-title">${escapeHtml(ep.title)}</h4>
        <p class="episode-desc">${escapeHtml(ep.description)}</p>
      </article>
    `).join('');

    // Filas de la tabla mensual
    const monthlyRowsHtml = alm.monthly.map((m) => {
      if (m.valid_days === 0) {
        return `
          <tr>
            <td><strong>${m.name}</strong></td>
            <td class="num" colspan="15" style="text-align:center;color:var(--txt-muted)">Mes aún no observado o sin registros</td>
          </tr>
        `;
      }
      const incTag = m.valid_days < m.calendar_days
        ? ` <span title="${m.valid_days} de ${m.calendar_days} días observados" style="color:var(--accent-solar);font-size:0.75rem">(${m.valid_days}/${m.calendar_days} d)</span>`
        : '';
      return `
        <tr id="mes-${alm.year}-${String(m.month).padStart(2, '0')}" class="almanac-month-row">
          <td><strong>${m.name}</strong>${incTag}</td>
          <td class="num"><strong>${fmtNum(m.temp_mean, 1)}</strong></td>
          <td class="num">${fmtNum(m.temp_max_mean, 1)}</td>
          <td class="num">${fmtNum(m.temp_min_mean, 1)}</td>
          <td class="num" style="color:var(--accent-heat)">${fmtNum(m.temp_max_abs, 1)} <small>(${fmtDateLinkES(m.temp_max_date, false, true)})</small></td>
          <td class="num" style="color:var(--accent-cold)">${fmtNum(m.temp_min_abs, 1)} <small>(${fmtDateLinkES(m.temp_min_date, false, true)})</small></td>
          <td class="num" style="color:var(--accent-rain)"><strong>${fmtNum(m.rain_total, 1)}</strong></td>
          <td class="num">${fmtNum(m.rain_days_02, 0)}</td>
          <td class="num">${fmtNum(m.rain_max_day, 1)} <small>(${fmtDateLinkES(m.rain_max_date, false, true)})</small></td>
          <td class="num">${fmtNum(m.wind_gust_max, 1)}</td>
          <td class="num">${fmtNum(m.foehn_days ?? 0, 0)}</td>
          <td class="num">${m.hdd_15_5 !== null && m.hdd_15_5 !== undefined ? fmtNum(m.hdd_15_5, 1) : '—'}</td>
          <td class="num">${m.cdd_21_0 !== null && m.cdd_21_0 !== undefined ? fmtNum(m.cdd_21_0, 1) : '—'}</td>
          <td class="num">${m.gdd_10_0 !== null && m.gdd_10_0 !== undefined ? fmtNum(m.gdd_10_0, 1) : '—'}</td>
          <td class="num">${fmtNum(m.humidity_mean, 1)} %</td>
          <td class="num"><button type="button" class="btn-month-sheet" data-open-month-sheet="${m.month}" title="Abrir hoja mensual imprimible de ${m.name} ${alm.year}">Hoja</button></td>
        </tr>
      `;
    }).join('');

    const foehn = alm.foehn_analysis || {
      total_foehn_days: 0,
      wind_foehn_days: 0,
      thermal_foehn_days: 0,
      top_episodes: [],
      criteria_summary: '',
    };
    const foehnRowsHtml = (foehn.top_episodes || []).map((ep) => {
      const jumpStr = ep.jump_3h_c !== null && ep.jump_3h_c !== undefined
        ? `${fmtSignNum(ep.jump_3h_c, 1, '°C')} / ${fmtSignNum(ep.hum_drop_3h_pct, 0, '%')}`
        : '— (serie diaria)';
      return `
        <tr>
          <td><strong>${fmtDateES(ep.date, false)}</strong></td>
          <td><span class="badge" style="background:var(--accent-heat-soft);color:var(--accent-heat)">${escapeHtml(ep.subtype)}</span></td>
          <td class="num" style="color:var(--accent-heat)"><strong>${fmtNum(ep.temp_max, 1)} °C</strong></td>
          <td class="num">${fmtNum(ep.temp_min, 1)} °C</td>
          <td class="num">${fmtNum(ep.temp_amp, 1)} °C</td>
          <td class="num"><strong>${fmtNum(ep.humidity_min, 0)} %</strong></td>
          <td class="num"><strong>${fmtNum(ep.wind_gust, 1)} km/h</strong></td>
          <td class="num">${escapeHtml(ep.sector)} (${fmtNum(ep.wind_dir, 0)}°)</td>
          <td class="num mono">${jumpStr}</td>
        </tr>
      `;
    }).join('');

    const tomeLabel = YEAR_TOMES[alm.year] || `TOMO ${alm.year}`;
    const hydroBannerHtml = (() => {
      if (!alm.is_provisional) return '';
      const hData = computeHydrologicalYears({ ...STATE.cache.almanacs, [alm.year]: alm });
      const curH = hData.currentHydro;
      if (!curH) return '';
      return `
        <div class="callout callout-info" style="margin-bottom:14px">
          <strong>Año hidrológico en curso (${curH.label}, desde el 1 de octubre):</strong>
          <strong>${fmtNum(curH.rainTotal, 1)} mm</strong> acumulados en ${curH.validDays} días (${curH.rainDays02} días con lluvia ≥ 0,2 mm${curH.maxDailyRain !== null ? ` · máx. 24 h: <a href="#dia/${curH.maxDailyDate}">${fmtNum(curH.maxDailyRain, 1)} mm</a>` : ''}).
          <a href="#comparativas" style="margin-left:6px;white-space:nowrap">Ver comparativa hidrológica →</a>
        </div>
      `;
    })();

    container.innerHTML = `
      <!-- Cabecera editorial del anuario (EVO-047) -->
      <header class="editorial-masthead" aria-label="Cabecera editorial del anuario">
        <div class="editorial-masthead-kicker">
          ${getMeteoIcon('fleuron')} METEORIOTUERTO · ${tomeLabel} (${alm.year}) · SERIE INSTRUMENTAL DE BARRIO DE ARRIBA (115 M)
        </div>
        <h1 class="editorial-masthead-title">Anuario meteorológico ${alm.year}</h1>
        <p class="editorial-masthead-meta">
          Registro climatológico local de la estación MeteoRiotuerto · Cobertura: ${cov.valid_days}/${cov.observed_span_days} días (${fmtNum(cov.coverage_pct, 1)} %) · ${alm.is_provisional ? 'Avance provisional en curso' : 'Tomo consolidado'}
        </p>
      </header>

      <!-- Cabecera exclusiva para edición impresa / PDF A4 (EVO-003) -->
      <header class="print-only-header" aria-hidden="true">
        <div>
          <div class="print-kicker">ARCHIVO CLIMATOLÓGICO MUNICIPAL · NOTARIO DEL CLIMA DE RIOTUERTO</div>
          <h1 class="print-title">MeteoRiotuerto — Anuario meteorológico ${alm.year}</h1>
          <div class="print-sub">Estación automática (${escapeHtml(idx.station.hardware.station_model)}) · Barrio de Arriba, Riotuerto (Cantabria) · 43.341° N, 3.670° W · 115 m s. n. m.</div>
        </div>
        <div class="print-stamp">
          <div><strong>Año ${alm.year}</strong> (${alm.is_provisional ? 'Provisional' : 'Consolidado'})</div>
          <div>Cobertura: ${cov.valid_days}/${cov.observed_span_days} días (${fmtNum(cov.coverage_pct, 1)} %)</div>
        </div>
      </header>

      <!-- Selector de edición anual -->
      <div class="year-switcher-bar" role="navigation" aria-label="Selector de año del anuario">
        <div>
          <span class="editorial-kicker" style="margin:0">EDICIÓN ANUAL DEL ANUARIO</span>
          <h2 id="almanaque-heading" class="section-title" style="margin:0">
            Anuario meteorológico ${alm.year} · Barrio de Arriba, Riotuerto
          </h2>
        </div>
        <div class="year-pills">
          ${prevBtnHtml}
          <span class="year-pills-sep" aria-hidden="true"></span>
          ${pillsHtml}
          <span class="year-pills-sep" aria-hidden="true"></span>
          ${nextBtnHtml}
          <span class="year-pills-sep" aria-hidden="true"></span>
          <button type="button" id="btn-print-broadsheet" class="btn btn-print" title="Imprimir ficha resumen del anuario en una sola lámina A4">Lámina 1 pág.</button>
          <button type="button" id="btn-download-broadsheet-png" class="btn btn-subtle" title="Descargar lámina resumen anual en imagen PNG de alta resolución">Lámina PNG</button>
          <button type="button" id="btn-print-almanac-top" class="btn btn-print" title="Imprimir o guardar como informe PDF completo en formato A4">Imprimir / PDF</button>
        </div>
      </div>

      <div class="callouts-stack">
        ${banners.join('')}
        ${hydroBannerHtml}
      </div>

      <!-- Cabecera sinóptica y crónica del año -->
      <article class="editorial-hero">
        <div class="editorial-kicker">CARÁCTER SINÓPTICO: ${escapeHtml((ed.character || '').toUpperCase())}</div>
        <h3 class="editorial-title">${escapeHtml(ed.headline || `Síntesis climatológica del año ${alm.year}`)}</h3>
        <p class="editorial-lead">${escapeHtml(ed.synoptic_summary || '')}</p>
      </article>

      <div class="chronicle-grid">
        <div class="chronicle-card">
          <h3>${getMeteoIcon('thermometer')} Comportamiento térmico</h3>
          <p>${escapeHtml(ed.thermal_notes || '')}</p>
        </div>
        <div class="chronicle-card">
          <h3>${getMeteoIcon('rain-gauge')} Régimen pluviométrico</h3>
          <p>${escapeHtml(ed.rain_notes || '')}</p>
        </div>
        <div class="chronicle-card">
          <h3>${getMeteoIcon('wind-vane')} Dinámica eólica y atmosférica</h3>
          <p>${escapeHtml(ed.wind_notes || '')}</p>
        </div>
      </div>

      <!-- Indicadores principales del año -->
      <div class="kpi-grid">
        <div class="kpi-card accent-forest">
          <div class="kpi-label">Temperatura media anual</div>
          <div class="kpi-value">${fmtNum(stT.mean, 1)} <span class="kpi-unit">°C</span></div>
          <div class="kpi-meta">Media de máx.: ${fmtNum(stT.max_mean, 1)} °C · Media de mín.: ${fmtNum(stT.min_mean, 1)} °C</div>
        </div>
        <div class="kpi-card accent-heat">
          <div class="kpi-label">Máxima absoluta del año</div>
          <div class="kpi-value">${fmtNum(stT.max_abs, 1)} <span class="kpi-unit">°C</span></div>
          <div class="kpi-meta"><a href="#dia/${stT.max_abs_date}">${fmtDateES(stT.max_abs_date)}</a>${stT.max_abs_time ? ` a las ${stT.max_abs_time} h` : ''} · ${stT.hot_days_ge_30} días ≥30 °C</div>
        </div>
        <div class="kpi-card accent-cold">
          <div class="kpi-label">Mínima absoluta del año</div>
          <div class="kpi-value">${fmtNum(stT.min_abs, 1)} <span class="kpi-unit">°C</span></div>
          <div class="kpi-meta"><a href="#dia/${stT.min_abs_date}">${fmtDateES(stT.min_abs_date)}</a>${stT.min_abs_time ? ` a las ${stT.min_abs_time} h` : ''} · ${stT.frost_days_le_0} días de helada (≤0 °C)</div>
        </div>
        <div class="kpi-card accent-rain">
          <div class="kpi-label">Precipitación total acumulada</div>
          <div class="kpi-value">${fmtNum(stP.total_mm, 1)} <span class="kpi-unit">mm</span></div>
          <div class="kpi-meta">${stP.days_ge_02mm} días de lluvia (${fmtNum(stP.rain_days_pct, 1)} %) · Máx. 24 h: <a href="#dia/${stP.max_daily_date}">${fmtNum(stP.max_daily_mm, 1)} mm (${fmtDateShortMonth(stP.max_daily_date)})</a></div>
        </div>
        <div class="kpi-card accent-wind">
          <div class="kpi-label">Racha máxima de viento</div>
          <div class="kpi-value">${fmtNum(stW.max_gust_kmh, 1)} <span class="kpi-unit">km/h</span></div>
          <div class="kpi-meta"><a href="#dia/${stW.max_gust_date}">${fmtDateES(stW.max_gust_date)}</a>${stW.max_gust_time ? ` (${stW.max_gust_time} h)` : ''} · ${stW.days_gust_ge_40} días ≥40 km/h</div>
        </div>
        <div class="kpi-card accent-solar">
          <div class="kpi-label">Radiación e insolación</div>
          <div class="kpi-value">${stA.estimated_sunshine_hours !== null ? `${fmtNum(stA.estimated_sunshine_hours, 0)} <span class="kpi-unit">h sol</span>` : `${fmtNum(stA.solar_max_wm2 || stA.solar_max_raw_wm2, 0)} <span class="kpi-unit">W/m²</span>`}</div>
          <div class="kpi-meta">Pico validado: ${fmtNum(stA.solar_max_wm2 || stA.solar_max_raw_wm2, 1)} W/m² · UV máx.: ${stA.uvi_max ?? stA.uvi_max_raw ?? '—'}</div>
        </div>
      </div>

      <!-- Sumario de capítulos del anuario -->
      <nav class="almanac-tabs-nav" id="almanac-tabs-nav" aria-label="Sumario de capítulos del anuario">
        <button type="button" class="almanac-tab-btn active" data-almanac-tab="resumen">I. Resumen y crónica</button>
        <button type="button" class="almanac-tab-btn" data-almanac-tab="clima">II. Temperatura y lluvia</button>
        <button type="button" class="almanac-tab-btn" data-almanac-tab="viento">III. Viento y suradas</button>
        <button type="button" class="almanac-tab-btn" data-almanac-tab="agro">IV. Agroclima y balance</button>
        <button type="button" class="almanac-tab-btn" data-almanac-tab="tablas">V. Tablas y datos</button>
        <button type="button" class="almanac-tab-btn" data-almanac-tab="todo">Edición completa</button>
      </nav>

      <div class="almanac-tab-panel" data-tab-panel="resumen">
      ${renderYearToDateComparisonHtml(alm, STATE.cache.almanacs)}
      ${renderAlmanacBroadsheetHtml(alm, idx)}

      <!-- Episodios meteorológicos destacados del año -->
      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">Efemérides y episodios destacados de ${alm.year}</h3>
            <p class="section-subtitle">Hitos atmosféricos documentados con los registros de la estación</p>
          </div>
        </div>
        <div class="episodes-list">
          ${episodesHtml}
        </div>
      </section>

      ${renderAlmanacEclipseSectionHtml(alm)}
      </div>

      <div class="almanac-tab-panel almanac-tab-hidden" data-tab-panel="clima">
      <!-- Gráficos principales: Climograma y Rango térmico diario -->
      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">Dinámica termo-pluviométrica de ${alm.year}</h3>
            <p class="section-subtitle">Climograma mensual y curva diaria de temperaturas máximas, medias y mínimas</p>
          </div>
        </div>

        <div class="charts-grid-2">
          <div class="chart-panel">
            <div class="chart-panel-header">
              <div>
                <h4 class="chart-panel-title">Climograma anual (${alm.year})</h4>
                <p class="chart-panel-subtitle">Precipitación acumulada mensual (mm) y temperaturas medias, máximas y mínimas (°C)</p>
              </div>
              ${renderChartExportBtn('chart-alm-climogram', `Climograma anual ${alm.year}`)}
            </div>
            <div class="chart-canvas-wrap">
              <canvas id="chart-alm-climogram" role="img" aria-label="Climograma anual: precipitación mensual y temperaturas" aria-describedby="chart-alm-climogram-a11y-desc"></canvas>
            </div>
          </div>

          <div class="chart-panel">
            <div class="chart-panel-header">
              <div>
                <h4 class="chart-panel-title">Evolución y amplitud térmica diaria (${alm.year})</h4>
                <p class="chart-panel-subtitle">Banda entre máxima y mínima diaria · Máx.: ${fmtNum(stT.max_abs, 1)} °C | Mín.: ${fmtNum(stT.min_abs, 1)} °C</p>
              </div>
              ${renderChartExportBtn('chart-alm-temprange', `Amplitud térmica diaria ${alm.year}`)}
            </div>
            <div class="chart-canvas-wrap">
              <canvas id="chart-alm-temprange" role="img" aria-label="Evolución y amplitud térmica diaria" aria-describedby="chart-alm-temprange-a11y-desc"></canvas>
            </div>
          </div>
        </div>

        <!-- Calendario matricial anual interactivo (12 x 31) -->
        <div class="chart-panel" style="margin-bottom:24px">
          <div class="chart-panel-header">
            <div>
              <h4 class="chart-panel-title">Calendario diario de observación (${alm.year})</h4>
              <p class="chart-panel-subtitle">Mapa de calor día a día (1 a 31 de cada mes). Toque o pase el cursor sobre cualquier celda para ver el detalle diario.</p>
            </div>
            <div class="btn-group" role="group" aria-label="Variable del calendario anual">
              <button type="button" id="btn-cal-rain" class="btn ${STATE.calendarMode === 'rain' ? 'btn-primary' : ''}">
                ☔ Precipitación diaria (mm)
              </button>
              <button type="button" id="btn-cal-temp" class="btn ${STATE.calendarMode === 'temp' ? 'btn-primary' : ''}">
                🌡️ Temperatura media (°C)
              </button>
            </div>
          </div>
          <div id="almanac-calendar-container" class="calendar-heatmap-wrap"></div>
          <div id="cal-day-inspector" class="cal-day-inspector" aria-live="polite"></div>
          <div class="calendar-event-legend" aria-label="Leyenda de acontecimientos">
            <span class="legend-item"><span class="legend-dot"></span> <strong>Punto rojo:</strong> día parte de un episodio catalogado</span>
            <span class="legend-item"><span class="legend-box"></span> <strong>Borde dorado:</strong> día pico de intensidad</span>
            <span class="legend-item"><em>(Toque o pase el cursor por cualquier celda para ver el detalle y el badge del episodio)</em></span>
          </div>
        </div>

        <!-- Hietograma diario y rachas máximas -->
        <div class="charts-grid-2">
          <div class="chart-panel">
            <div class="chart-panel-header">
              <div>
                <h4 class="chart-panel-title">Precipitación diaria y curva de lluvia acumulada (${alm.year})</h4>
                <p class="chart-panel-subtitle">Hietograma diario (barras, mm) y progresión acumulada anual (línea continua, mm)</p>
              </div>
              ${renderChartExportBtn('chart-alm-dailyrain', `Precipitación diaria ${alm.year}`)}
            </div>
            <div class="chart-canvas-wrap">
              <canvas id="chart-alm-dailyrain" role="img" aria-label="Precipitación diaria y curva de lluvia acumulada" aria-describedby="chart-alm-dailyrain-a11y-desc"></canvas>
            </div>
          </div>

          <div class="chart-panel">
            <div class="chart-panel-header">
              <div>
                <h4 class="chart-panel-title">Rachas máximas diarias de viento (${alm.year})</h4>
                <p class="chart-panel-subtitle">Racha máxima diaria (km/h) y umbral de viento fuerte (40 km/h)</p>
              </div>
              ${renderChartExportBtn('chart-alm-windgust', `Rachas máximas de viento ${alm.year}`)}
            </div>
            <div class="chart-canvas-wrap">
              <canvas id="chart-alm-windgust" role="img" aria-label="Rachas máximas diarias de viento" aria-describedby="chart-alm-windgust-a11y-desc"></canvas>
            </div>
          </div>
        </div>

        <!-- Rosa de los vientos y Escala Beaufort -->
        <div class="charts-grid-2">
          <div class="chart-panel">
            <div class="chart-panel-header">
              <div>
                <h4 class="chart-panel-title">Rosa de los vientos (16 rumbos)</h4>
                <p class="chart-panel-subtitle" id="windrose-subtitle-${alm.year}">Rumbo predominante: <strong>${alm.wind_analysis?.predominant_sector || stW.predominant_sector}</strong> · Basado en ${fmtNum(alm.wind_analysis?.total_direction_observations || 0, 0)} observaciones (${alm.wind_analysis?.source_resolution || '30 min'})</p>
              </div>
              <div class="chart-header-actions">
                <div class="windrose-toggle-group" id="windrose-tools-${alm.year}">
                  <button type="button" class="windrose-toggle-btn active" id="btn-windrose-polar-${alm.year}" title="Rosa náutica polar 360°">Circular</button>
                  <button type="button" class="windrose-toggle-btn" id="btn-windrose-bar-${alm.year}" title="Histograma de frecuencias en barras">Barras</button>
                </div>
                ${renderChartExportBtn('chart-alm-windrose', `Rosa de los vientos ${alm.year}`)}
              </div>
            </div>

            <!-- EVO-033: Filtro interactivo estacional y mensual -->
            <div class="windrose-filter-bar">
              <div class="windrose-period-group" role="group" aria-label="Filtro temporal de la rosa de los vientos">
                <button type="button" class="btn-windrose-filter ${(!STATE.windRoseFilter || STATE.windRoseFilter === 'annual') ? 'active' : ''}" data-period="annual" data-year="${alm.year}">Anual</button>
                <button type="button" class="btn-windrose-filter ${STATE.windRoseFilter === 'winter' ? 'active' : ''}" data-period="winter" data-year="${alm.year}">❄️ Invierno</button>
                <button type="button" class="btn-windrose-filter ${STATE.windRoseFilter === 'spring' ? 'active' : ''}" data-period="spring" data-year="${alm.year}">🌱 Primavera</button>
                <button type="button" class="btn-windrose-filter ${STATE.windRoseFilter === 'summer' ? 'active' : ''}" data-period="summer" data-year="${alm.year}">☀️ Verano</button>
                <button type="button" class="btn-windrose-filter ${STATE.windRoseFilter === 'autumn' ? 'active' : ''}" data-period="autumn" data-year="${alm.year}">🍂 Otoño</button>
              </div>
              <div class="windrose-month-selector">
                <label for="sel-windrose-month-${alm.year}" class="windrose-month-label">Mes:</label>
                <select id="sel-windrose-month-${alm.year}" class="select-windrose-month" data-year="${alm.year}">
                  <option value="">Seleccionar mes...</option>
                  ${MONTH_NAMES_ES.map((mName, idx) => {
                    const mVal = String(idx + 1);
                    const isSel = String(STATE.windRoseFilter) === mVal;
                    return `<option value="${mVal}" ${isSel ? 'selected' : ''}>${mName}</option>`;
                  }).join('')}
                </select>
              </div>
            </div>

            <div class="chart-canvas-wrap tall">
              <canvas id="chart-alm-windrose" role="img" aria-label="Rosa de los vientos de 16 rumbos" aria-describedby="chart-alm-windrose-a11y-desc"></canvas>
            </div>
            <div class="windrose-pattern-note" id="windrose-pattern-note-${alm.year}"></div>
            <div class="windrose-legend-bar">
              <span class="windrose-leg-item"><span class="windrose-dot dot-south"></span> <strong>Surada / Foehn</strong> (S, SSW, SW, SSE)</span>
              <span class="windrose-leg-item"><span class="windrose-dot dot-north"></span> <strong>Cantábrico</strong> (NW, WNW, N, NNW)</span>
              <span class="windrose-leg-item"><span class="windrose-dot dot-east"></span> <strong>Brisas este</strong> (NE, ENE, E, ESE)</span>
              <span class="windrose-leg-item"><span class="windrose-dot dot-other"></span> <strong>Otros cuadrantes</strong> (W, WSW)</span>
            </div>
          </div>

          <div class="chart-panel">
            <div class="chart-panel-header">
              <div>
                <h4 class="chart-panel-title">Clasificación de días según la escala de Beaufort</h4>
                <p class="chart-panel-subtitle">Distribución del viento medio diario en el fondo del valle del Covadal</p>
              </div>
              ${renderChartExportBtn('chart-alm-beaufort', `Distribución Beaufort ${alm.year}`)}
            </div>
            <div class="chart-canvas-wrap tall">
              <canvas id="chart-alm-beaufort" role="img" aria-label="Clasificación de días según la escala de Beaufort" aria-describedby="chart-alm-beaufort-a11y-desc"></canvas>
            </div>
          </div>
        </div>
      </section>

      </div>

      <div class="almanac-tab-panel almanac-tab-hidden" data-tab-panel="viento">
      <!-- EVO-005: Análisis algorítmico de patrones compatibles con «suradas» y efecto Foehn -->
      <section class="section-block" aria-labelledby="sec-foehn-title">
        <div class="section-header">
          <div>
            <h3 id="sec-foehn-title" class="section-title">${getMeteoIcon('heat', { className: 'meteo-icon-sm' })} Patrones compatibles con episodios de «surada» y efecto Foehn (${alm.year})</h3>
            <p class="section-subtitle">
              El algoritmo identifica en los registros en superficie patrones termohigrométricos y eólicos compatibles con este fenómeno (umbral empírico de veleta 120°–245°, recalentamiento y caída brusca de humedad)
            </p>
          </div>
        </div>

        <div class="kpi-grid" style="margin-bottom:18px">
          <div class="kpi-card accent-heat">
            <div class="kpi-label">Días con patrón compatible (${alm.year})</div>
            <div class="kpi-value">${fmtNum(foehn.total_foehn_days, 0)} <span class="kpi-unit">días</span></div>
            <div class="kpi-meta">${foehn.wind_foehn_days} de perfil eólico (≥35 km/h) · ${foehn.thermal_foehn_days} de perfil térmico</div>
          </div>
          <div class="kpi-card accent-wind">
            <div class="kpi-label">Racha máxima en estos episodios</div>
            <div class="kpi-value">${foehn.max_gust_kmh !== null ? fmtNum(foehn.max_gust_kmh, 1) : '—'} <span class="kpi-unit">km/h</span></div>
            <div class="kpi-meta">${foehn.max_gust_date ? `Registrada el ${fmtDateLinkES(foehn.max_gust_date)}` : 'Sin registros'}</div>
          </div>
          <div class="kpi-card accent-heat">
            <div class="kpi-label">Techo térmico en patrón Foehn</div>
            <div class="kpi-value">${foehn.max_temp_c !== null ? fmtNum(foehn.max_temp_c, 1) : '—'} <span class="kpi-unit">°C</span></div>
            <div class="kpi-meta">${foehn.max_temp_date ? `Alcanzado el ${fmtDateLinkES(foehn.max_temp_date)}` : 'Sin registros'}</div>
          </div>
          <div class="kpi-card accent-solar">
            <div class="kpi-label">Mínimo de humedad en estos días</div>
            <div class="kpi-value">${foehn.min_humidity_pct !== null ? fmtNum(foehn.min_humidity_pct, 0) : '—'} <span class="kpi-unit">%</span></div>
            <div class="kpi-meta">${foehn.min_humidity_date ? `Resecamiento máximo el ${fmtDateLinkES(foehn.min_humidity_date)}` : 'Sin registros'}</div>
          </div>
        </div>

        <div class="callout callout-info" style="margin-bottom:16px;font-size:0.86rem">
          <strong>Nota metodológica: identificación de patrones compatibles.</strong>
          Dado que una estación meteorológica en superficie registra variables locales en un único punto del valle y no el campo barométrico sinóptico en altura, <strong>este algoritmo identifica patrones instrumentales compatibles con el fenómeno de «surada» / efecto Foehn</strong>. ${escapeHtml(foehn.criteria_summary || '')}
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Episodios instrumentales de viento sur y efecto Foehn registrados en ${alm.year}</caption>
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col">Modalidad sinóptica</th>
                <th scope="col" class="num">T. máx.</th>
                <th scope="col" class="num">T. mín.</th>
                <th scope="col" class="num">Amplitud (ΔT)</th>
                <th scope="col" class="num">HR mín.</th>
                <th scope="col" class="num">Racha máx.</th>
                <th scope="col" class="num">Rumbo</th>
                <th scope="col" class="num">Salto máx. 3 h (ΔT / ΔHR)</th>
              </tr>
            </thead>
            <tbody>
              ${foehnRowsHtml || '<tr><td colspan="9" style="text-align:center">No se detectaron episodios bajo este umbral.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>

      </div>

      <div class="almanac-tab-panel almanac-tab-hidden" data-tab-panel="agro">
      <!-- EVO-006: Grados día de calefacción, refrigeración y desarrollo agrícola -->
      <section class="section-block" aria-labelledby="sec-degree-days-title">
        <div class="section-header">
          <div>
            <h3 id="sec-degree-days-title" class="section-title">${getMeteoIcon('sprout', { className: 'meteo-icon-sm' })} Grados día: Energía, confort en el hogar y ciclo agrícola (${alm.year})</h3>
            <p class="section-subtitle">
              Indicadores agroclimáticos y energéticos calculados día a día: cuantifican la demanda de calefacción doméstica, el confort estival y la energía térmica acumulada para praderas y huertas
            </p>
          </div>
        </div>

        <div class="degree-days-grid">
          <div class="degree-card accent-hdd">
            <div class="degree-card-header">
              <span class="degree-icon">🏠</span>
              <div>
                <h4 class="degree-title">Calefacción en el hogar (<abbr class="glossary-term" data-term="hdd">HDD</abbr>)</h4>
                <span class="degree-base">Base de confort térmico: 15,5 °C</span>
              </div>
            </div>
            <div class="degree-value">${fmtNum(dd.hdd_15_5, 1)} <span class="degree-unit">HDD</span></div>
            <div class="degree-meta">
              <div><strong>Mes de mayor demanda:</strong> ${maxHddStr}</div>
            </div>
            <p class="degree-desc">
              Cuantifica la necesidad real de calentar las viviendas. Cuando la temperatura media diaria en Riotuerto desciende de 15,5 °C, las edificaciones pierden calor hacia el exterior y precisan calefacción. Cada grado por debajo suma un grado día. Refleja de forma fidedigna el gasto en leña, pellets o combustible en los hogares del municipio.
            </p>
          </div>

          <div class="degree-card accent-cdd">
            <div class="degree-card-header">
              <span class="degree-icon">❄️</span>
              <div>
                <h4 class="degree-title">Demanda de refrigeración (<abbr class="glossary-term" data-term="cdd">CDD</abbr>)</h4>
                <span class="degree-base">Base de sobrecalentamiento: 21,0 °C</span>
              </div>
            </div>
            <div class="degree-value">${fmtNum(dd.cdd_21_0, 1)} <span class="degree-unit">CDD</span></div>
            <div class="degree-meta">
              <div><strong>Mes de mayor demanda:</strong> ${maxCddStr}</div>
            </div>
            <p class="degree-desc">
              Evalúa el sobrecalentamiento interior en verano. En el fondo de valle de Riotuerto, las casas disfrutan de refrigeración pasiva natural gracias al clima oceánico; cifras elevadas señalan tardes de bochorno o <abbr class="glossary-term" data-term="noche_tropical">noches tropicales</abbr> en las que abrir ventanas no basta para disipar el calor acumulado en las estancias.
            </p>
          </div>

          <div class="degree-card accent-gdd">
            <div class="degree-card-header">
              <span class="degree-icon">🌾</span>
              <div>
                <h4 class="degree-title">Desarrollo agrícola y praderas (<abbr class="glossary-term" data-term="gdd">GDD</abbr>)</h4>
                <span class="degree-base"><abbr class="glossary-term" data-term="cero_vegetativo">Cero vegetativo</abbr>: 10,0 °C</span>
              </div>
            </div>
            <div class="degree-value">${fmtNum(dd.gdd_10_0, 1)} <span class="degree-unit">GDD</span></div>
            <div class="degree-meta">
              <div><strong>Pico de actividad biológica:</strong> ${maxGddStr}</div>
            </div>
            <p class="degree-desc">
              Mide la energía térmica útil acumulada para el desarrollo vegetal. Por encima de 10 °C, el pasto de las praderas y los cultivos despiertan e impulsan su fotosíntesis. Permite a ganaderos y hortelanos seguir el ritmo de rebrote de la hierba, los cortes de forraje y las cosechas de huerta.
            </p>
          </div>
        </div>

        <!-- Enlace a la sección Riotuerto cotidiano (EVO-013) -->
        <div class="callout callout-info" style="margin-top:20px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
          <div>
            <strong>🚜 Aplicación en la vida práctica de Riotuerto:</strong>
            Las recomendaciones cotidianas basadas en estos indicadores bioclimáticos (calefacción, huerta, siega, robots cortacésped y fenología de ${alm.year}) se encuentran agrupadas para todos los vecinos en la sección dedicada.
          </div>
          <a href="#cotidiano" class="btn btn-sm btn-primary" style="white-space:nowrap">Consultar Riotuerto cotidiano →</a>
        </div>
      </section>

      </div>

      <div class="almanac-tab-panel almanac-tab-hidden" data-tab-panel="clima">
      <!-- EVO-007: Matriz de percentiles térmicos y distribución de días por bandas de confort -->
      <section class="section-block" aria-labelledby="sec-thermal-bands-title">
        <div class="section-header">
          <div>
            <h3 id="sec-thermal-bands-title" class="section-title">${getMeteoIcon('thermometer', { className: 'meteo-icon-sm' })} Estructura térmica, percentiles y bandas de confort (${alm.year})</h3>
            <p class="section-subtitle">
              Distribución de los ${cov.valid_days} días observados en categorías de confort según la temperatura máxima diaria y umbrales no paramétricos estándar
            </p>
          </div>
        </div>

        <!-- Barra apilada continua 100% -->
        <div class="thermal-bar-container">
          <div class="thermal-stacked-bar" role="progressbar" aria-label="Distribución térmica anual">
            ${thermalBarHtml}
          </div>
        </div>

        <!-- Tarjetas de las 6 bandas -->
        <div class="thermal-bands-grid">
          ${thermalCardsHtml}
        </div>

        <!-- Indicadores de percentiles y rango central -->
        <div class="kpi-grid">
          <div class="kpi-card accent-forest">
            <div class="kpi-label">Mediana anual (P50)</div>
            <div class="kpi-value">${fmtNum(tp.temp_mean.P50, 1)} <span class="kpi-unit">°C</span></div>
            <div class="kpi-meta">Media aritmética: ${fmtNum(stT.mean, 1)} °C · Insensible a valores atípicos</div>
          </div>
          <div class="kpi-card accent-solar">
            <div class="kpi-label">Rango central del 50 % (P25 – P75)</div>
            <div class="kpi-value">${fmtNum(tp.temp_mean.P25, 1)} <span class="kpi-unit">a</span> ${fmtNum(tp.temp_mean.P75, 1)} <span class="kpi-unit">°C</span></div>
            <div class="kpi-meta">Amplitud intercuartílica (IQR): ${fmtNum(tp.temp_mean.P75 - tp.temp_mean.P25, 1)} °C</div>
          </div>
          <div class="kpi-card accent-forest">
            <div class="kpi-label">Zona de confort (15 a 25 °C)</div>
            <div class="kpi-value">${comfortDays} <span class="kpi-unit">días</span></div>
            <div class="kpi-meta">${fmtNum(comfortPct, 1)} % del año en temperaturas óptimas</div>
          </div>
          <div class="kpi-card accent-heat">
            <div class="kpi-label">Extremos no paramétricos (P05 / P95)</div>
            <div class="kpi-value">${fmtNum(tp.temp_mean.P05, 1)} <span class="kpi-unit">/</span> ${fmtNum(tp.temp_mean.P95, 1)} <span class="kpi-unit">°C</span></div>
            <div class="kpi-meta">Solo el 5 % fue más frío que P05 o más cálido que P95</div>
          </div>
        </div>
      </section>

      </div>

      <div class="almanac-tab-panel almanac-tab-hidden" data-tab-panel="tablas">
      <!-- Ficha estadística exhaustiva del año -->
      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">Ficha estadística anual completa (${alm.year})</h3>
            <p class="section-subtitle">Indicadores observados y conteo de umbrales térmicos, pluviométricos y eólicos</p>
          </div>
          <div class="btn-group">
            <button type="button" id="btn-print-almanac" class="btn btn-print">Imprimir ficha / Guardar PDF</button>
            <button type="button" id="btn-dl-year-xlsx" class="btn btn-excel">${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Descargar libro del año (${alm.year}.xlsx)</button>
            <button type="button" id="btn-dl-year-csv" class="btn">⬇ Descargar serie diaria ${alm.year} (CSV)</button>
            <a href="./data/almanac_${alm.year}.json" download="meteoriotuerto_almanaque_${alm.year}.json" class="btn">⬇ Descargar JSON anual</a>
          </div>
        </div>

        <div class="stats-two-col">
          <div class="table-responsive">
            <table class="data-table">
              <caption class="table-caption">Termometría y umbrales térmicos registrados en ${alm.year}</caption>
              <thead>
                <tr>
                  <th scope="col" colspan="3">Termometría y umbrales térmicos (${alm.year})</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Temperatura media anual</td><td class="num"><strong>${fmtNum(stT.mean, 1)} °C</strong></td><td>Promedio de ${cov.valid_days} días</td></tr>
                <tr><td>Media de las máximas diarias</td><td class="num">${fmtNum(stT.max_mean, 1)} °C</td><td></td></tr>
                <tr><td>Media de las mínimas diarias</td><td class="num">${fmtNum(stT.min_mean, 1)} °C</td><td></td></tr>
                <tr><td>Temperatura máxima absoluta</td><td class="num"><strong>${fmtNum(stT.max_abs, 1)} °C</strong></td><td>${fmtDateLinkES(stT.max_abs_date)}${stT.max_abs_time ? ` (${stT.max_abs_time} h)` : ''}</td></tr>
                <tr><td>Temperatura mínima absoluta</td><td class="num"><strong>${fmtNum(stT.min_abs, 1)} °C</strong></td><td>${fmtDateLinkES(stT.min_abs_date)}${stT.min_abs_time ? ` (${stT.min_abs_time} h)` : ''}</td></tr>
                <tr><td>Día más frío (máxima más baja)</td><td class="num">${fmtNum(stT.lowest_max, 1)} °C</td><td>${fmtDateLinkES(stT.lowest_max_date)}</td></tr>
                <tr><td>Noche más cálida (mínima más alta)</td><td class="num">${fmtNum(stT.highest_min, 1)} °C</td><td>${fmtDateLinkES(stT.highest_min_date)}</td></tr>
                <tr><td>Mayor amplitud térmica diaria</td><td class="num">${fmtNum(stT.max_daily_amplitude, 1)} °C</td><td>${fmtDateLinkES(stT.max_daily_amplitude_date)} (media: ${fmtNum(stT.mean_daily_amplitude, 1)} °C)</td></tr>
                <tr><td>Días de helada (T. mín. ≤ 0 °C)</td><td class="num">${stT.frost_days_le_0} ${stT.frost_days_le_0 === 1 ? 'día' : 'días'}</td><td></td></tr>
                <tr><td>Días cálidos (T. máx. ≥ 25 °C)</td><td class="num">${stT.warm_days_ge_25} ${stT.warm_days_ge_25 === 1 ? 'día' : 'días'}</td><td></td></tr>
                <tr><td>Días de calor (T. máx. ≥ 30 °C)</td><td class="num">${stT.hot_days_ge_30} ${stT.hot_days_ge_30 === 1 ? 'día' : 'días'}</td><td></td></tr>
                <tr><td>Días de calor intenso (T. máx. ≥ 35 °C)</td><td class="num">${stT.intense_heat_days_ge_35} ${stT.intense_heat_days_ge_35 === 1 ? 'día' : 'días'}</td><td></td></tr>
                <tr><td>Días de calor extremo (T. máx. ≥ 40 °C)</td><td class="num">${stT.extreme_heat_days_ge_40} ${stT.extreme_heat_days_ge_40 === 1 ? 'día' : 'días'}</td><td></td></tr>
                <tr><td>Noches tropicales (T. mín. ≥ 20 °C)</td><td class="num">${stT.tropical_nights_ge_20} ${stT.tropical_nights_ge_20 === 1 ? 'noche' : 'noches'}</td><td>Noches ecuatoriales (≥25 °C): ${stT.torrid_nights_ge_25}</td></tr>
                <tr><td>Grados día de calefacción (HDD 15,5 °C)</td><td class="num"><strong>${fmtNum(dd.hdd_15_5, 1)} HDD</strong></td><td>Demanda térmica · Pico: ${maxHddStr}</td></tr>
                <tr><td>Grados día de refrigeración (CDD 21,0 °C)</td><td class="num"><strong>${fmtNum(dd.cdd_21_0, 1)} CDD</strong></td><td>Estrés estival · Pico: ${maxCddStr}</td></tr>
                <tr><td>Grados día desarrollo agrícola (GDD 10,0 °C)</td><td class="num"><strong>${fmtNum(dd.gdd_10_0, 1)} GDD</strong></td><td>Energía biológica · Pico: ${maxGddStr}</td></tr>
                <tr><td>Mediana térmica del año (P50)</td><td class="num"><strong>${fmtNum(tp.temp_mean.P50, 1)} °C</strong></td><td>P25: ${fmtNum(tp.temp_mean.P25, 1)} °C · P75: ${fmtNum(tp.temp_mean.P75, 1)} °C</td></tr>
                <tr><td>Días en zona de confort (15 a 25 °C)</td><td class="num"><strong>${comfortDays} días</strong></td><td>${fmtNum(comfortPct, 1)} % de los días observados</td></tr>
                <tr><td>Extremos del 5 % (P05 / P95)</td><td class="num">${fmtNum(tp.temp_mean.P05, 1)} / ${fmtNum(tp.temp_mean.P95, 1)} °C</td><td>P10: ${fmtNum(tp.temp_mean.P10, 1)} °C · P90: ${fmtNum(tp.temp_mean.P90, 1)} °C</td></tr>
              </tbody>
            </table>
          </div>

          <div class="table-responsive">
            <table class="data-table">
              <caption class="table-caption">Pluviometría, viento y variables atmosféricas registradas en ${alm.year}</caption>
              <thead>
                <tr>
                  <th scope="col" colspan="3">Pluviometría, viento y atmósfera (${alm.year})</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Precipitación total acumulada</td><td class="num"><strong>${fmtNum(stP.total_mm, 1)} mm</strong></td><td>${fmtNum(stP.rain_days_pct, 1)} % de los días con lluvia</td></tr>
                <tr><td>Días de lluvia apreciable (≥ 0,2 mm)</td><td class="num">${stP.days_ge_02mm} días</td><td>Días ≥ 1,0 mm: ${stP.days_ge_1mm} días</td></tr>
                <tr><td>Días de lluvia abundante (≥ 10 mm)</td><td class="num">${stP.days_ge_10mm} días</td><td>Días muy fuertes (≥ 30 mm): ${stP.days_ge_30mm} días</td></tr>
                <tr><td>Precipitación máxima en 24 horas</td><td class="num"><strong>${fmtNum(stP.max_daily_mm, 1)} mm</strong></td><td>${fmtDateLinkES(stP.max_daily_date)}</td></tr>
                <tr><td>Intensidad máxima de precipitación</td><td class="num">${fmtNum(stP.max_rain_rate_mm_h, 1)} mm/h</td><td>${fmtDateLinkES(stP.max_rain_rate_date)}${stP.max_rain_rate_time ? ` (${stP.max_rain_rate_time} h)` : ''}</td></tr>
                <tr><td>Mes más lluvioso / más seco</td><td class="num">${stP.wettest_month} (${fmtNum(stP.wettest_month_mm, 1)} mm)</td><td>Mín.: ${stP.driest_month} (${fmtNum(stP.driest_month_mm, 1)} mm)</td></tr>
                <tr><td>Racha más larga de días lloviendo</td><td class="num">${stP.spells.max_wet_days} días seguidos</td><td>${fmtDateLinkES(stP.spells.max_wet_start, false, true)} a ${fmtDateLinkES(stP.spells.max_wet_end, false, true)}</td></tr>
                <tr><td>Racha más larga sin lluvia (< 0,2 mm)</td><td class="num">${stP.spells.max_dry_days} días seguidos</td><td>${fmtDateLinkES(stP.spells.max_dry_start, false, true)} a ${fmtDateLinkES(stP.spells.max_dry_end, false, true)}</td></tr>
                <tr><td>Velocidad media del viento</td><td class="num">${fmtNum(stW.mean_speed_kmh, 1)} km/h</td><td>Rumbo dominante: ${stW.predominant_sector}</td></tr>
                <tr><td>Racha máxima de viento</td><td class="num"><strong>${fmtNum(stW.max_gust_kmh, 1)} km/h</strong></td><td>${fmtDateLinkES(stW.max_gust_date)}${stW.max_gust_time ? ` (${stW.max_gust_time} h)` : ''}</td></tr>
                <tr><td>Días con rachas ≥ 40 km/h / ≥ 60 km/h</td><td class="num">${stW.days_gust_ge_40} días</td><td>Rachas ≥ 60 km/h: ${stW.days_gust_ge_60} días</td></tr>
                <tr><td>Días con patrón compatible con «surada» / Foehn</td><td class="num"><strong>${foehn.total_foehn_days} días</strong></td><td>Perfil eólico: ${foehn.wind_foehn_days} d · Perfil térmico: ${foehn.thermal_foehn_days} d</td></tr>
                <tr><td>Humedad relativa media / mínima</td><td class="num">${fmtNum(stA.humidity_mean_pct, 1)} %</td><td>Mín.: ${fmtNum(stA.humidity_min_pct, 0)} % (${fmtDateLinkES(stA.humidity_min_date, false, true)})</td></tr>
                <tr><td>Presión atmosférica máx. / mín.</td><td class="num">${fmtNum(stA.pressure_max_hpa, 1)} hPa</td><td>Mín.: ${fmtNum(stA.pressure_min_hpa, 1)} hPa (${fmtDateLinkES(stA.pressure_min_date, false, true)})</td></tr>
                <tr><td>Radiación solar máx. / Horas sol est.</td><td class="num">${fmtNum(stA.solar_max_wm2 || stA.solar_max_raw_wm2, 1)} W/m²</td><td>${stA.estimated_sunshine_hours !== null ? `${fmtNum(stA.estimated_sunshine_hours, 1)} h (≥120 W/m²)` : 'Serie 30 min no disponible'}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      </div>

      <div class="almanac-tab-panel" data-tab-panel="resumen">
      <!-- Desglose estacional en 4 trimestres canónicos OMM (EVO-019 / EVO-C) -->
      ${renderAlmanacSeasonsHtml(alm)}
      </div>

      <div class="almanac-tab-panel almanac-tab-hidden" data-tab-panel="agro">
      <!-- Balance hídrico del suelo y Evapotranspiración ET0 (EVO-022 / EVO-A) -->
      ${renderAlmanacWaterBalanceHtml(alm)}
      </div>

      <div class="almanac-tab-panel almanac-tab-hidden" data-tab-panel="tablas">
      <!-- Catálogo de episodios climáticos extremos del año (EVO-020 / EVO-D) -->
      ${renderAlmanacExtremeEpisodesHtml(alm)}

      <!-- Desglose mensual en tabla -->
      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">Resumen climatológico mensual (${alm.year})</h3>
            <p class="section-subtitle">Valores mensuales de temperatura, extremos absolutos, precipitación, rachas de viento y humedad</p>
          </div>
          <div>
            <button type="button" id="btn-export-monthly-xlsx" class="btn btn-excel">
              ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar resumen a Excel (.xlsx)
            </button>
          </div>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Resumen mensual y acumulados anuales de variables meteorológicas de ${alm.year}</caption>
            <thead>
              <tr>
                <th scope="col">Mes</th>
                <th scope="col" class="num">T. media (°C)</th>
                <th scope="col" class="num">Med. máx. (°C)</th>
                <th scope="col" class="num">Med. mín. (°C)</th>
                <th scope="col" class="num">T. máx. abs. (°C)</th>
                <th scope="col" class="num">T. mín. abs. (°C)</th>
                <th scope="col" class="num">Lluvia (mm)</th>
                <th scope="col" class="num">Días ≥0,2 mm</th>
                <th scope="col" class="num">Máx. 24 h (mm)</th>
                <th scope="col" class="num">Racha máx. (km/h)</th>
                <th scope="col" class="num">Días Foehn</th>
                <th scope="col" class="num" title="Grados día de calefacción base 15,5 °C">HDD (15,5 °C)</th>
                <th scope="col" class="num" title="Grados día de refrigeración base 21,0 °C">CDD (21 °C)</th>
                <th scope="col" class="num" title="Grados día de desarrollo agrícola base 10,0 °C">GDD (10 °C)</th>
                <th scope="col" class="num">Humedad med.</th>
                <th scope="col" class="num">Hoja A4</th>
              </tr>
            </thead>
            <tbody>
              ${monthlyRowsHtml}
            </tbody>
            <tfoot>
              <tr>
                <td>Anual / Total (${alm.year})</td>
                <td class="num">${fmtNum(stT.mean, 1)}</td>
                <td class="num">${fmtNum(stT.max_mean, 1)}</td>
                <td class="num">${fmtNum(stT.min_mean, 1)}</td>
                <td class="num">${fmtNum(stT.max_abs, 1)}</td>
                <td class="num">${fmtNum(stT.min_abs, 1)}</td>
                <td class="num">${fmtNum(stP.total_mm, 1)}</td>
                <td class="num">${fmtNum(stP.days_ge_02mm, 0)}</td>
                <td class="num">${fmtNum(stP.max_daily_mm, 1)}</td>
                <td class="num">${fmtNum(stW.max_gust_kmh, 1)}</td>
                <td class="num">${fmtNum(foehn.total_foehn_days, 0)}</td>
                <td class="num"><strong>${fmtNum(dd.hdd_15_5, 1)}</strong></td>
                <td class="num"><strong>${fmtNum(dd.cdd_21_0, 1)}</strong></td>
                <td class="num"><strong>${fmtNum(dd.gdd_10_0, 1)}</strong></td>
                <td class="num">${fmtNum(stA.humidity_mean_pct, 1)} %</td>
                <td class="num">—</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
      </div>

      <!-- Navegación inferior entre almanaques consecutivos (EVO-002) -->
      <nav class="almanac-pager" aria-label="Navegación entre ediciones anuales del almanaque">
        ${prevYear ? `
          <a href="#almanaque/${prevYear}" class="almanac-pager-card prev">
            <span class="pager-dir">← Edición anual anterior</span>
            <strong class="pager-title">Anuario meteorológico ${prevYear}</strong>
            <span class="pager-meta">${escapeHtml(prevSum?.character || '')}${prevSum ? ` · ${fmtNum(prevSum.temp_mean, 1)} °C · ${fmtNum(prevSum.rain_total_mm, 1)} mm` : ''}</span>
          </a>
        ` : `
          <a href="#portada" class="almanac-pager-card prev">
            <span class="pager-dir">← Inicio de la serie consolidada</span>
            <strong class="pager-title">Portada del anuario digital</strong>
            <span class="pager-meta">Síntesis general, récords y mapa de Riotuerto</span>
          </a>
        `}
        <a href="#comparativas" class="almanac-pager-card center">
          <span class="pager-dir">Perspectiva interanual</span>
          <strong class="pager-title">Comparar años (2022–2026)</strong>
          <span class="pager-meta">Curva espagueti de lluvia, anomalías y matrices</span>
        </a>
        ${nextYear ? `
          <a href="#almanaque/${nextYear}" class="almanac-pager-card next">
            <span class="pager-dir">Edición anual siguiente →</span>
            <strong class="pager-title">Anuario meteorológico ${nextYear}${nextSum?.is_provisional ? ' (Avance)' : ''}</strong>
            <span class="pager-meta">${escapeHtml(nextSum?.character || '')}${nextSum ? ` · ${fmtNum(nextSum.temp_mean, 1)} °C · ${fmtNum(nextSum.rain_total_mm, 1)} mm` : ''}</span>
          </a>
        ` : `
          <a href="#explorador" class="almanac-pager-card next">
            <span class="pager-dir">Consulta avanzada →</span>
            <strong class="pager-title">Explorador de series históricas</strong>
            <span class="pager-meta">Filtrado diario por fechas, umbrales y descarga CSV</span>
          </a>
        `}
      </nav>

      <!-- Viñeta de remate tipográfico (EVO-047) -->
      <div class="meteo-vignette" aria-hidden="true">${getMeteoIcon('fleuron', { className: 'meteo-icon-vignette' })}</div>
    `;

    // Controlador de pestañas temáticas del Anuario (reduce desplazamiento en móvil)
    const almanacTabBtns = container.querySelectorAll('.almanac-tab-btn');
    const almanacPanels = container.querySelectorAll('.almanac-tab-panel');
    let currentAlmanacTab = 'resumen';
    const activateAlmanacTab = (tabKey) => {
      currentAlmanacTab = tabKey;
      almanacTabBtns.forEach((b) => b.classList.toggle('active', b.dataset.almanacTab === tabKey));
      almanacPanels.forEach((p) => {
        const show = tabKey === 'todo' || p.dataset.tabPanel === tabKey;
        p.classList.toggle('almanac-tab-hidden', !show);
      });
      if (tabKey !== 'resumen') {
        requestAnimationFrame(() => {
          Object.values(STATE.charts || {}).forEach((ch) => {
            if (ch && typeof ch.resize === 'function') {
              ch.resize();
              if (typeof ch.update === 'function') ch.update('none');
            }
          });
          window.dispatchEvent(new Event('resize'));
        });
      }
    };
    almanacTabBtns.forEach((btn) => {
      btn.addEventListener('click', () => activateAlmanacTab(btn.dataset.almanacTab || 'resumen'));
    });
    if (anchor && anchor.startsWith('mes-')) {
      activateAlmanacTab('tablas');
    }
    if (anchor && anchor.startsWith('hoja-')) {
      const mTarget = parseInt(anchor.replace('hoja-', ''), 10);
      activateAlmanacTab('tablas');
      if (mTarget >= 1 && mTarget <= 12) {
        setTimeout(() => openMonthlySheetModal(alm, mTarget), 60);
      }
    }

    // Botones de Hoja mensual imprimible (1 línea por día en A4)
    container.querySelectorAll('[data-open-month-sheet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openMonthlySheetModal(alm, Number(btn.dataset.openMonthSheet));
      });
    });

    // Eventos del calendario y descarga
    renderCalendarMatrix(alm, STATE.calendarMode);
    document.getElementById('btn-cal-rain')?.addEventListener('click', () => {
      STATE.calendarMode = 'rain';
      document.getElementById('btn-cal-rain')?.classList.add('btn-primary');
      document.getElementById('btn-cal-temp')?.classList.remove('btn-primary');
      renderCalendarMatrix(alm, 'rain');
    });
    document.getElementById('btn-cal-temp')?.addEventListener('click', () => {
      STATE.calendarMode = 'temp';
      document.getElementById('btn-cal-temp')?.classList.add('btn-primary');
      document.getElementById('btn-cal-rain')?.classList.remove('btn-primary');
      renderCalendarMatrix(alm, 'temp');
    });
    document.getElementById('btn-export-monthly-xlsx')?.addEventListener('click', () => {
      exportAlmanacMonthlyToExcel(alm);
    });
    document.getElementById('btn-dl-year-xlsx')?.addEventListener('click', () => {
      exportAlmanacFullYearToExcel(alm);
    });
    document.getElementById('btn-dl-year-csv')?.addEventListener('click', () => {
      downloadYearDailyCSV(alm);
    });
    const triggerPrint = () => {
      const wasDark = STATE.theme === 'dark';
      const prevTab = currentAlmanacTab;
      if (wasDark) {
        STATE.theme = 'light';
        document.documentElement.setAttribute('data-theme', 'light');
      }
      // Desplegar todos los capítulos antes de imprimir para que Chart.js pinte los lienzos con dimensiones reales
      activateAlmanacTab('todo');
      renderAlmanacCharts(alm);

      const restoreAfterPrint = () => {
        window.removeEventListener('afterprint', restoreAfterPrint);
        if (wasDark) {
          STATE.theme = 'dark';
          document.documentElement.setAttribute('data-theme', 'dark');
          renderAlmanacCharts(alm);
        }
        if (prevTab !== 'todo') {
          activateAlmanacTab(prevTab);
        }
      };
      window.addEventListener('afterprint', restoreAfterPrint);

      setTimeout(() => {
        Object.values(STATE.charts || {}).forEach((ch) => {
          if (ch && typeof ch.resize === 'function') {
            ch.resize();
            if (typeof ch.update === 'function') ch.update('none');
          }
        });
        window.print();
      }, 280);
    };
    document.getElementById('btn-print-almanac-top')?.addEventListener('click', triggerPrint);
    document.getElementById('btn-print-almanac')?.addEventListener('click', triggerPrint);

    const triggerBroadsheetPrint = (e) => {
      if (e) e.stopPropagation();
      const detailsEl = document.getElementById('broadsheet-preview-details');
      const wasOpen = detailsEl ? detailsEl.open : false;
      if (detailsEl) detailsEl.open = true;
      document.body.classList.add('print-mode-broadsheet');
      const wasDark = STATE.theme === 'dark';
      if (wasDark) {
        STATE.theme = 'light';
        document.documentElement.setAttribute('data-theme', 'light');
      }
      setTimeout(() => {
        window.print();
        document.body.classList.remove('print-mode-broadsheet');
        if (detailsEl && !wasOpen) detailsEl.open = false;
        if (wasDark) {
          STATE.theme = 'dark';
          document.documentElement.setAttribute('data-theme', 'dark');
        }
      }, 150);
    };
    document.getElementById('btn-print-broadsheet')?.addEventListener('click', triggerBroadsheetPrint);
    document.getElementById('btn-print-broadsheet-inline')?.addEventListener('click', triggerBroadsheetPrint);

    const triggerBroadsheetPng = (e) => {
      if (e) e.stopPropagation();
      exportAlmanacBroadsheetPNG(alm, idx);
    };
    document.getElementById('btn-download-broadsheet-png')?.addEventListener('click', triggerBroadsheetPng);
    document.getElementById('btn-dl-broadsheet-png-inline')?.addEventListener('click', triggerBroadsheetPng);

    // Controles interactivos de la rosa de los vientos (EVO-017 y EVO-033)
    const btnPolar = document.getElementById(`btn-windrose-polar-${alm.year}`);
    const btnBar = document.getElementById(`btn-windrose-bar-${alm.year}`);
    if (btnPolar && btnBar) {
      if ((STATE.windRoseMode || 'polar') === 'bar') {
        btnBar.classList.add('active');
        btnPolar.classList.remove('active');
      } else {
        btnPolar.classList.add('active');
        btnBar.classList.remove('active');
      }
      btnPolar.addEventListener('click', () => {
        STATE.windRoseMode = 'polar';
        btnPolar.classList.add('active');
        btnBar.classList.remove('active');
        renderAlmanacWindRose(alm, 'polar', STATE.windRoseFilter || 'annual');
      });
      btnBar.addEventListener('click', () => {
        STATE.windRoseMode = 'bar';
        btnBar.classList.add('active');
        btnPolar.classList.remove('active');
        renderAlmanacWindRose(alm, 'bar', STATE.windRoseFilter || 'annual');
      });
    }

    // Filtros estacionales y mensuales de la rosa de los vientos (EVO-033)
    const filterBtns = document.querySelectorAll(`.btn-windrose-filter[data-year="${alm.year}"]`);
    const monthSelect = document.getElementById(`sel-windrose-month-${alm.year}`);

    filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const period = btn.getAttribute('data-period') || 'annual';
        STATE.windRoseFilter = period;
        filterBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (monthSelect) monthSelect.value = '';
        renderAlmanacWindRose(alm, STATE.windRoseMode || 'polar', period);
      });
    });

    if (monthSelect) {
      monthSelect.addEventListener('change', (e) => {
        const val = e.target.value;
        if (val) {
          STATE.windRoseFilter = val;
          filterBtns.forEach((b) => b.classList.remove('active'));
          renderAlmanacWindRose(alm, STATE.windRoseMode || 'polar', val);
        } else {
          STATE.windRoseFilter = 'annual';
          filterBtns.forEach((b) => {
            if (b.getAttribute('data-period') === 'annual') b.classList.add('active');
            else b.classList.remove('active');
          });
          renderAlmanacWindRose(alm, STATE.windRoseMode || 'polar', 'annual');
        }
      });
    }

    // Renderizar gráficos del almanaque
    renderAlmanacCharts(alm);
  }

  function renderCalendarMatrix(alm, mode) {
    const wrap = document.getElementById('almanac-calendar-container');
    if (!wrap) return;

    const ds = alm.daily_series;
    const byDate = {};
    ds.dates.forEach((d, idx) => {
      byDate[d] = {
        rain: ds.rain_daily[idx],
        tmean: ds.temp_mean[idx],
        tmax: ds.temp_max[idx],
        tmin: ds.temp_min[idx],
        gust: ds.wind_gust[idx],
      };
    });

    // EVO-031: Catálogo de episodios para marcar distintivos en días destacados
    const episodesList = (alm.extreme_episodes && alm.extreme_episodes.episodes) || [];

    const isLeap = (alm.year % 4 === 0 && alm.year % 100 !== 0) || (alm.year % 400 === 0);
    const daysInMonths = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

    let dayHeaders = '<tr><th scope="col" class="month-label">Mes \\ Día</th>';
    for (let d = 1; d <= 31; d++) {
      dayHeaders += `<th scope="col">${d}</th>`;
    }
    dayHeaders += '</tr>';

    let bodyRows = '';
    for (let m = 1; m <= 12; m++) {
      const maxD = daysInMonths[m - 1];
      bodyRows += `<tr><th scope="row" class="month-label">${MONTH_SHORT_ES[m - 1]}</th>`;
      for (let d = 1; d <= 31; d++) {
        if (d > maxD) {
          bodyRows += `<td class="cal-cell invalid-day"></td>`;
          continue;
        }
        const iso = `${alm.year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const rec = byDate[iso];
        const val = rec ? (mode === 'rain' ? rec.rain : rec.tmean) : null;

        if (!rec || val === null || val === undefined) {
          bodyRows += `<td class="cal-cell missing-day" title="${fmtDateES(iso)}: Sin datos" data-date="${iso}" data-missing="1" tabindex="0" role="button" aria-label="${fmtDateES(iso)}: Sin datos">—</td>`;
          continue;
        }

        const epForDay = episodesList.find((e) => e.start_date <= iso && iso <= e.end_date);
        const isPeak = epForDay && epForDay.peak_date === iso;
        let eventClasses = '';
        if (epForDay) {
          eventClasses = isPeak ? ' has-episode cal-peak-event' : ' has-episode';
        }

        const style = getCalendarCellStyle(val, mode);
        const disp = val === 0 && mode === 'rain' ? '0' : fmtNum(val, val >= 10 || val <= -1 ? 0 : 1);
        let tooltip = `${fmtDateES(iso, false)} · T.med: ${fmtNum(rec.tmean, 1)} °C (${fmtNum(rec.tmin, 1)} / ${fmtNum(rec.tmax, 1)} °C) · Lluvia: ${fmtNum(rec.rain, 1)} mm · Racha: ${fmtNum(rec.gust, 1)} km/h`;
        if (epForDay) {
          tooltip += ` · ⚡ [Episodio: ${epForDay.type_label} (${fmtNum(epForDay.peak_value, 1)} ${epForDay.peak_value_unit})]`;
        }
        bodyRows += `<td id="cal-cell-${iso}" class="cal-cell${eventClasses}" style="${style}" title="${escapeHtml(tooltip)}" data-date="${iso}" tabindex="0" role="button" aria-label="${escapeHtml(tooltip)}">${disp}</td>`;
      }
      bodyRows += '</tr>';
    }

    wrap.innerHTML = `<table class="calendar-matrix" aria-label="Calendario diario de ${alm.year}"><caption class="table-caption">Matriz de calendario diario de ${mode === 'rain' ? 'precipitación (mm)' : 'temperatura media (°C)'} de ${alm.year}</caption><thead>${dayHeaders}</thead><tbody>${bodyRows}</tbody></table>`;

    // Visor interactivo táctil y de clic para inspeccionar cualquier día (móvil y escritorio)
    const inspector = document.getElementById('cal-day-inspector');
    const renderDayInspector = (iso) => {
      if (!inspector || !iso) return;
      wrap.querySelectorAll('.cal-cell.cal-cell-selected').forEach((c) => c.classList.remove('cal-cell-selected'));
      const activeCell = wrap.querySelector(`.cal-cell[data-date="${iso}"]`);
      if (activeCell) activeCell.classList.add('cal-cell-selected');

      const rec = byDate[iso];
      if (!rec || (rec.rain === null && rec.tmean === null)) {
        inspector.innerHTML = `
          <div class="cal-day-inspector-header">
            <strong class="cal-day-inspector-date">${fmtDateES(iso, true)}</strong>
            <span class="cal-day-inspector-muted">Sin datos registrados para esta fecha</span>
          </div>
        `;
        return;
      }

      const epForDay = episodesList.find((e) => e.start_date <= iso && iso <= e.end_date);
      const isPeak = epForDay && epForDay.peak_date === iso;
      const epBadgeHtml = epForDay
        ? `<div class="cal-day-episode-badge${isPeak ? ' is-peak' : ''}">
             <span>⚡ <strong>${escapeHtml(epForDay.type_label)}</strong> (${fmtNum(epForDay.peak_value, 1)} ${escapeHtml(epForDay.peak_value_unit)})${isPeak ? ' · Día pico' : ''}</span>
             ${epForDay.id ? `<a href="#records/episodio/${encodeURIComponent(epForDay.id)}" class="cal-day-ep-link">Ver episodio →</a>` : ''}
           </div>`
        : '';

      inspector.innerHTML = `
        <div class="cal-day-inspector-header">
          <strong class="cal-day-inspector-date">${fmtDateES(iso, true)}</strong> <a href="#dia/${iso}" class="data-link" style="margin-left:8px;font-size:0.82rem">Ver ficha completa →</a>
          <a href="#explorador/${iso}/${iso}" class="cal-day-explorer-link">🔍 Ver día en Explorador</a>
        </div>
        <div class="cal-day-metrics">
          <div class="cal-day-metric"><span class="cal-day-metric-lbl">T. media</span><strong>${fmtNum(rec.tmean, 1)} °C</strong></div>
          <div class="cal-day-metric"><span class="cal-day-metric-lbl">Mín / Máx</span><strong>${fmtNum(rec.tmin, 1)} / ${fmtNum(rec.tmax, 1)} °C</strong></div>
          <div class="cal-day-metric"><span class="cal-day-metric-lbl">Lluvia</span><strong>${fmtNum(rec.rain, 1)} mm</strong></div>
          <div class="cal-day-metric"><span class="cal-day-metric-lbl">Racha máx.</span><strong>${fmtNum(rec.gust, 1)} km/h</strong></div>
        </div>
        ${epBadgeHtml}
      `;
    };

    // Delegación de eventos táctil/clic y teclado sobre las celdas de la matriz
    wrap.onclick = (ev) => {
      const cell = ev.target.closest('.cal-cell[data-date]');
      if (cell) {
        renderDayInspector(cell.getAttribute('data-date'));
      }
    };
    wrap.onkeydown = (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        const cell = ev.target.closest('.cal-cell[data-date]');
        if (cell) {
          ev.preventDefault();
          renderDayInspector(cell.getAttribute('data-date'));
        }
      }
    };

    // Preseleccionar el día más destacado del año según el modo activo para mostrar un ejemplo inmediato
    let defaultDate = null;
    if (mode === 'rain' && alm.stats?.precipitation?.max_daily_date) {
      defaultDate = alm.stats.precipitation.max_daily_date;
    } else if (mode === 'temp' && alm.stats?.temperature?.max_abs_date) {
      defaultDate = alm.stats.temperature.max_abs_date;
    } else if (ds.dates && ds.dates.length > 0) {
      defaultDate = ds.dates[ds.dates.length - 1];
    }
    if (defaultDate) {
      renderDayInspector(defaultDate);
    }
  }

  function getCalendarCellStyle(val, mode) {
    if (mode === 'rain') {
      if (val <= 0) return 'background:var(--bg-subtle);color:var(--txt-muted);';
      if (val < 2) return 'background:#bae6fd;color:#0c4a6e;';
      if (val < 10) return 'background:#38bdf8;color:#082f49;font-weight:600;';
      if (val < 25) return 'background:#0284c7;color:#ffffff;font-weight:600;';
      if (val < 50) return 'background:#0369a1;color:#ffffff;font-weight:700;';
      return 'background:#1e3a8a;color:#ffffff;font-weight:700;';
    }
    // Temperatura media (°C)
    if (val <= 4) return 'background:#0284c7;color:#ffffff;font-weight:600;';
    if (val <= 9) return 'background:#7dd3fc;color:#082f49;';
    if (val <= 14) return 'background:#e0f2fe;color:#0c4a6e;';
    if (val <= 18) return 'background:#fef3c7;color:#78350f;';
    if (val <= 22) return 'background:#fdba74;color:#7c2d12;font-weight:600;';
    return 'background:#ea580c;color:#ffffff;font-weight:700;';
  }

  function renderAlmanacCharts(alm) {
    const pal = chartPalette();
    const mLabels = alm.monthly.map((m) => m.short);
    const ds = alm.daily_series;
    const shortDates = ds.dates.map((d) => fmtDateShortMonth(d));

    // 1. Climograma anual
    createChart('alm_climogram', 'chart-alm-climogram', {
      type: 'bar',
      data: {
        labels: mLabels,
        datasets: [
          {
            label: 'T. máxima media (°C)',
            data: alm.monthly.map((m) => m.temp_max_mean),
            type: 'line',
            borderColor: pal.heat,
            backgroundColor: pal.heat,
            borderWidth: 2,
            pointRadius: 3.5,
            tension: 0.3,
            yAxisID: 'yTemp',
          },
          {
            label: 'T. media mensual (°C)',
            data: alm.monthly.map((m) => m.temp_mean),
            type: 'line',
            borderColor: pal.forest,
            backgroundColor: pal.forest,
            borderWidth: 2.8,
            pointRadius: 4,
            tension: 0.3,
            yAxisID: 'yTemp',
          },
          {
            label: 'T. mínima media (°C)',
            data: alm.monthly.map((m) => m.temp_min_mean),
            type: 'line',
            borderColor: pal.cold,
            backgroundColor: pal.cold,
            borderWidth: 2,
            pointRadius: 3.5,
            tension: 0.3,
            yAxisID: 'yTemp',
          },
          {
            label: 'Precipitación mensual (mm)',
            data: alm.monthly.map((m) => m.rain_total),
            backgroundColor: pal.rainBar,
            borderColor: pal.rain,
            borderWidth: 1,
            borderRadius: 4,
            yAxisID: 'yRain',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: pal.text } } },
        scales: {
          x: { ticks: { color: pal.text }, grid: { color: pal.grid } },
          yRain: {
            position: 'left',
            beginAtZero: true,
            title: { display: true, text: 'Precipitación (mm)', color: pal.text },
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
          yTemp: {
            position: 'right',
            title: { display: true, text: 'Temperatura (°C)', color: pal.text },
            ticks: { color: pal.text },
            grid: { drawOnChartArea: false },
          },
        },
      },
    });

    // 2. Rango térmico diario
    createChart('alm_temprange', 'chart-alm-temprange', {
      type: 'line',
      data: {
        labels: shortDates,
        datasets: [
          {
            label: 'T. máxima diaria (°C)',
            data: ds.temp_max,
            borderColor: pal.heat,
            backgroundColor: pal.ampBand,
            borderWidth: 1.3,
            pointRadius: 0,
            fill: '+1',
            tension: 0.15,
          },
          {
            label: 'T. mínima diaria (°C)',
            data: ds.temp_min,
            borderColor: pal.cold,
            backgroundColor: 'transparent',
            borderWidth: 1.3,
            pointRadius: 0,
            fill: false,
            tension: 0.15,
          },
          {
            label: 'T. media diaria (°C)',
            data: ds.temp_mean,
            borderColor: pal.forest,
            borderWidth: 1.6,
            pointRadius: 0,
            fill: false,
            tension: 0.15,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: pal.text } } },
        scales: {
          x: { ticks: { color: pal.text, maxTicksLimit: 12 }, grid: { color: pal.grid } },
          y: {
            title: { display: true, text: 'Temperatura (°C)', color: pal.text },
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
        },
      },
    });

    // 3. Lluvia diaria y curva acumulada anual (EVO-001)
    const almRainDatasets = [
      {
        type: 'bar',
        label: 'Precipitación diaria (mm)',
        a11yAgg: 'sum',
        data: ds.rain_daily,
        backgroundColor: pal.rainBar,
        borderColor: pal.rain,
        borderWidth: 1,
        yAxisID: 'y',
        order: 2,
      },
    ];
    if (ds.rain_accum) {
      almRainDatasets.push({
        type: 'line',
        label: `Lluvia acumulada anual (${alm.year})`,
        a11yAgg: 'cum_last',
        data: ds.rain_accum,
        borderColor: '#0284c7',
        borderWidth: 2.5,
        pointRadius: 0,
        pointHoverRadius: 5,
        yAxisID: 'y1',
        order: 1,
      });
    }

    const isMobileChart = typeof window !== 'undefined' && window.innerWidth <= 640;

    createChart('alm_dailyrain', 'chart-alm-dailyrain', {
      type: 'bar',
      data: {
        labels: shortDates,
        datasets: almRainDatasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: pal.text, boxWidth: isMobileChart ? 10 : 16, font: { size: isMobileChart ? 11 : 12 } } },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${fmtNum(ctx.parsed.y, 1)} mm`,
            },
          },
        },
        scales: {
          x: { ticks: { color: pal.text, maxTicksLimit: isMobileChart ? 6 : 12, font: { size: isMobileChart ? 10 : 11 } }, grid: { color: pal.grid } },
          y: {
            beginAtZero: true,
            title: { display: !isMobileChart, text: 'Lluvia diaria (mm)', color: pal.text },
            ticks: { color: pal.text, font: { size: isMobileChart ? 10 : 11 } },
            grid: { color: pal.grid },
          },
          y1: {
            position: 'right',
            beginAtZero: true,
            title: { display: !isMobileChart, text: 'Acumulado anual (mm)', color: pal.text },
            ticks: { color: pal.text, font: { size: isMobileChart ? 10 : 11 } },
            grid: { drawOnChartArea: false },
          },
        },
      },
    });

    // 4. Rachas máximas diarias
    createChart('alm_windgust', 'chart-alm-windgust', {
      type: 'line',
      data: {
        labels: shortDates,
        datasets: [
          {
            label: 'Racha máxima diaria (km/h)',
            data: ds.wind_gust,
            borderColor: pal.wind,
            backgroundColor: pal.forestFill,
            borderWidth: 1.4,
            pointRadius: 0,
            fill: true,
            tension: 0.15,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: pal.text, font: { size: isMobileChart ? 11 : 12 } } } },
        scales: {
          x: { ticks: { color: pal.text, maxTicksLimit: isMobileChart ? 6 : 12, font: { size: isMobileChart ? 10 : 11 } }, grid: { color: pal.grid } },
          y: {
            beginAtZero: true,
            title: { display: !isMobileChart, text: 'Racha máxima (km/h)', color: pal.text },
            ticks: { color: pal.text, font: { size: isMobileChart ? 10 : 11 } },
            grid: { color: pal.grid },
          },
        },
      },
    });

    // 5. Rosa de los vientos (16 sectores: modo polar circular náutico o histograma de barras con filtro estacional/mensual)
    renderAlmanacWindRose(alm, STATE.windRoseMode || 'polar', STATE.windRoseFilter || 'annual');

    // 6. Distribución Beaufort
    const bft = alm.wind_analysis.beaufort_daily;
    createChart('alm_beaufort', 'chart-alm-beaufort', {
      type: 'bar',
      data: {
        labels: bft.map((b) => isMobileChart ? b.label.replace(/\s*km\/h/g, '') : b.label),
        datasets: [
          {
            label: 'Número de días',
            data: bft.map((b) => b.days),
            backgroundColor: pal.forest,
            borderRadius: 4,
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: pal.text, font: { size: isMobileChart ? 11 : 12 } } } },
        scales: {
          x: {
            beginAtZero: true,
            title: { display: !isMobileChart, text: 'Días en el año', color: pal.text },
            ticks: { color: pal.text, font: { size: isMobileChart ? 10 : 11 } },
            grid: { color: pal.grid },
          },
          y: { ticks: { color: pal.text, font: { size: isMobileChart ? 10 : 11 } }, grid: { color: pal.grid } },
        },
      },
    });

    // 7. Balance Hídrico Mensual: Lluvia vs ET0 vs Balance neto (EVO-022 / EVO-A)
    const wbEl = document.getElementById('chart-alm-waterbalance');
    if (wbEl && alm.stats?.water_balance) {
      createChart('alm_waterbalance', 'chart-alm-waterbalance', {
        type: 'bar',
        data: {
          labels: mLabels,
          datasets: [
            {
              type: 'bar',
              label: 'Precipitación mensual (mm)',
              data: alm.monthly.map((m) => m.rain_total),
              backgroundColor: 'rgba(37, 99, 235, 0.65)',
              borderColor: '#2563eb',
              borderWidth: 1.5,
              borderRadius: 4,
              order: 2,
              yAxisID: 'yRain',
            },
            {
              type: 'bar',
              label: 'Evapotranspiración ET₀ (mm)',
              data: alm.monthly.map((m) => m.eto_mm),
              backgroundColor: 'rgba(234, 88, 12, 0.65)',
              borderColor: '#ea580c',
              borderWidth: 1.5,
              borderRadius: 4,
              order: 2,
              yAxisID: 'yRain',
            },
            {
              type: 'line',
              label: 'Balance neto P - ET₀ (mm)',
              data: alm.monthly.map((m) => m.water_balance_mm),
              borderColor: '#059669',
              backgroundColor: '#059669',
              borderWidth: 2.5,
              pointRadius: 4.5,
              pointBackgroundColor: alm.monthly.map((m) => (m.water_balance_mm !== null && m.water_balance_mm < 0 ? '#dc2626' : '#059669')),
              pointBorderColor: '#ffffff',
              pointBorderWidth: 1.5,
              tension: 0.25,
              order: 1,
              yAxisID: 'yRain',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { color: pal.text } },
            tooltip: {
              callbacks: {
                label: function (ctx) {
                  const val = ctx.parsed.y;
                  if (val === null || val === undefined) return '';
                  const prefix = ctx.dataset.label.includes('Balance') && val > 0 ? '+' : '';
                  return `${ctx.dataset.label}: ${prefix}${fmtNum(val, 1)} mm`;
                },
              },
            },
          },
          scales: {
            x: { ticks: { color: pal.text }, grid: { color: pal.grid } },
            yRain: {
              beginAtZero: false,
              title: { display: true, text: 'Milímetros (mm)', color: pal.text },
              ticks: { color: pal.text },
              grid: { color: pal.grid },
            },
          },
        },
      });
    }
  }

  const SECTOR_NAMES_ES = {
    N: 'Norte (Tramontana)',
    NNE: 'Nor-Nordeste',
    NE: 'Nordeste (Gris)',
    ENE: 'Este-Nordeste',
    E: 'Este (Levante)',
    ESE: 'Este-Sudeste',
    SE: 'Sudeste (Siroco)',
    SSE: 'Sur-Sudeste',
    S: 'Sur (Surada / Ábrego)',
    SSW: 'Sur-Sudoeste (Surada)',
    SW: 'Sudoeste (Vendaval / Foehn)',
    WSW: 'Oeste-Sudoeste',
    W: 'Oeste (Poniente)',
    WNW: 'Oeste-Noroeste',
    NW: 'Noroeste (Gallego / Galerna)',
    NNW: 'Nor-Noroeste',
  };

  function getWindSectorColor(sector, isDark, alpha = 0.78) {
    if (['S', 'SSW'].includes(sector)) return `rgba(234, 88, 12, ${alpha})`;
    if (['SW', 'SSE'].includes(sector)) return `rgba(249, 115, 22, ${alpha})`;
    if (['NW', 'NNW'].includes(sector)) return `rgba(2, 132, 199, ${alpha})`;
    if (['WNW', 'N'].includes(sector)) return `rgba(14, 165, 233, ${alpha})`;
    if (['NNE', 'NE'].includes(sector)) return `rgba(6, 182, 212, ${alpha})`;
    if (['ENE', 'E', 'ESE'].includes(sector)) return `rgba(20, 184, 166, ${alpha})`;
    return `rgba(99, 102, 241, ${alpha})`;
  }

  function getWindSectorBorder(sector) {
    if (['S', 'SSW', 'SW', 'SSE'].includes(sector)) return '#ea580c';
    if (['NW', 'NNW', 'WNW', 'N'].includes(sector)) return '#0284c7';
    if (['NNE', 'NE'].includes(sector)) return '#0891b2';
    if (['ENE', 'E', 'ESE'].includes(sector)) return '#0d9488';
    return '#4f46e5';
  }

  function renderAlmanacWindRose(alm, mode, period) {
    const chosenMode = mode || STATE.windRoseMode || 'polar';
    const chosenPeriod = period || STATE.windRoseFilter || 'annual';
    const pal = chartPalette();
    const isDark = STATE.theme === 'dark';

    // Determinar conjunto de datos según filtro (EVO-033)
    let rose = alm.wind_analysis?.rose_16 || [];
    let totalObs = alm.wind_analysis?.total_direction_observations || 0;
    let predSector = alm.wind_analysis?.predominant_sector || '—';
    let periodLabel = `Año completo ${alm.year}`;

    if (['winter', 'spring', 'summer', 'autumn'].includes(chosenPeriod)) {
      const seasonData = alm.wind_analysis?.seasons?.[chosenPeriod];
      if (seasonData) {
        rose = seasonData.rose_16 || [];
        totalObs = seasonData.total_obs || 0;
        predSector = seasonData.predominant_sector || '—';
      }
      const seasonNames = {
        winter: 'Invierno (DJF)',
        spring: 'Primavera (MAM)',
        summer: 'Verano (JJA)',
        autumn: 'Otoño (SON)',
      };
      periodLabel = `${seasonNames[chosenPeriod]} ${alm.year}`;
    } else if (chosenPeriod && chosenPeriod !== 'annual') {
      const mNum = String(Number(chosenPeriod));
      const monthData = alm.wind_analysis?.monthly?.[mNum];
      if (monthData) {
        rose = monthData.rose_16 || [];
        totalObs = monthData.total_obs || 0;
        predSector = monthData.predominant_sector || '—';
      }
      const mIdx = Number(chosenPeriod) - 1;
      periodLabel = `${MONTH_NAMES_ES[mIdx] || ('Mes ' + mNum)} de ${alm.year}`;
    }

    // Calcular pesos de cuadrantes para la nota sinóptica
    const southSectors = ['S', 'SSW', 'SW', 'SSE'];
    const northSectors = ['NW', 'NNW', 'WNW', 'N'];
    const eastSectors = ['NE', 'ENE', 'E', 'ESE'];

    let southPct = 0;
    let northPct = 0;
    let eastPct = 0;

    rose.forEach((r) => {
      const f = Number(r.frequency_pct) || 0;
      if (southSectors.includes(r.sector)) southPct += f;
      if (northSectors.includes(r.sector)) northPct += f;
      if (eastSectors.includes(r.sector)) eastPct += f;
    });

    southPct = Math.round(southPct * 10) / 10;
    northPct = Math.round(northPct * 10) / 10;
    eastPct = Math.round(eastPct * 10) / 10;

    // Actualizar subtítulo y nota sinóptica en el DOM
    const subEl = document.getElementById(`windrose-subtitle-${alm.year}`);
    if (subEl) {
      const predName = SECTOR_NAMES_ES[predSector] ? ` (${SECTOR_NAMES_ES[predSector]})` : '';
      subEl.innerHTML = `Período: <strong>${periodLabel}</strong> · Rumbo dominante: <strong>${predSector}</strong>${predName} · Basado en <strong>${fmtNum(totalObs, 0)}</strong> observaciones (${alm.wind_analysis?.source_resolution || '30 min'})`;
    }

    const noteEl = document.getElementById(`windrose-pattern-note-${alm.year}`);
    if (noteEl) {
      if (totalObs === 0) {
        noteEl.innerHTML = `<em>Sin registros anemométricos suficientes para este intervalo temporal en ${alm.year}.</em>`;
      } else {
        let patternDesc = '';
        if (southPct >= 35) {
          patternDesc = `Dominio marcado del cuadrante <strong>sur / Foehn (${southPct} %)</strong>. Los vientos descendentes de la cordillera Cantábrica canalizados por el valle generan calentamiento adiabático, desecación ambiental e intensas rachas características en Riotuerto.`;
        } else if (northPct >= 30) {
          patternDesc = `Predominio de advecciones marítimas del <strong>Cantábrico y noroeste (${northPct} %)</strong>. Aportan aire oceánico húmedo, nubosidad orográfica estratiforme y un régimen térmico contenido.`;
        } else if (eastPct >= 25 && eastPct >= southPct && eastPct >= northPct) {
          patternDesc = `Prevalencia de <strong>brisas del este / nordeste (${eastPct} %)</strong>. Típicas de situaciones de estabilidad anticiclónica estival o régimen de brisas marinas de retorno.`;
        } else {
          patternDesc = `Régimen mixto de transición: <strong>${southPct} %</strong> componentes de sur/suroeste frente a <strong>${northPct} %</strong> de procedencia atlántica/noroeste y <strong>${eastPct} %</strong> brisas del este.`;
        }
        noteEl.innerHTML = `<strong>Análisis sinóptico local:</strong> ${patternDesc}`;
      }
    }

    if (chosenMode === 'polar') {
      createChart('alm_windrose', 'chart-alm-windrose', {
        type: 'polarArea',
        data: {
          labels: rose.map((r) => r.sector),
          datasets: [
            {
              label: 'Frecuencia relativa (%)',
              data: rose.map((r) => r.frequency_pct),
              backgroundColor: rose.map((r) => getWindSectorColor(r.sector, isDark, isDark ? 0.82 : 0.72)),
              borderColor: rose.map(() => (isDark ? 'rgba(15, 23, 42, 0.9)' : '#ffffff')),
              borderWidth: 1.5,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          startAngle: -11.25,
          animation: { duration: 500 },
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: isDark ? 'rgba(15, 23, 42, 0.95)' : 'rgba(255, 255, 255, 0.96)',
              titleColor: isDark ? '#f8fafc' : '#0f172a',
              bodyColor: isDark ? '#e2e8f0' : '#334155',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
              borderWidth: 1,
              padding: 11,
              callbacks: {
                title: (items) => {
                  const idx = items[0].dataIndex;
                  const r = rose[idx];
                  return `${r.sector} · ${SECTOR_NAMES_ES[r.sector] || r.sector}`;
                },
                label: (context) => {
                  const r = rose[context.dataIndex];
                  return [
                    ` Frecuencia: ${fmtNum(r.frequency_pct, 1)} % (${fmtNum(r.count, 0)} obs.)`,
                    ` Velocidad media: ${fmtNum(r.mean_speed_kmh, 1)} km/h`,
                    ` Racha máxima: ${fmtNum(r.max_gust_kmh, 1)} km/h`,
                  ];
                },
              },
            },
          },
          scales: {
            r: {
              startAngle: -11.25,
              grid: {
                circular: true,
                color: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.07)',
              },
              angleLines: {
                display: true,
                color: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.10)',
                lineWidth: 1,
              },
              ticks: {
                display: true,
                color: pal.muted,
                backdropColor: 'transparent',
                font: { size: 10 },
                callback: (val) => `${val} %`,
              },
              pointLabels: {
                display: true,
                centerPointLabels: true,
                font: {
                  size: 11,
                  weight: '600',
                },
                color: (ctx) => {
                  const label = ctx.label;
                  if (['S', 'SSW', 'SW', 'SSE'].includes(label)) return isDark ? '#fb923c' : '#c2410c';
                  if (['N', 'NW', 'NNW', 'WNW'].includes(label)) return isDark ? '#38bdf8' : '#0369a1';
                  return isDark ? '#e2e8f0' : '#334155';
                },
              },
            },
          },
        },
      });
    } else {
      createChart('alm_windrose', 'chart-alm-windrose', {
        type: 'bar',
        data: {
          labels: rose.map((r) => r.sector),
          datasets: [
            {
              label: 'Frecuencia relativa (%)',
              data: rose.map((r) => r.frequency_pct),
              backgroundColor: rose.map((r) => getWindSectorColor(r.sector, isDark, isDark ? 0.85 : 0.75)),
              borderColor: rose.map((r) => getWindSectorBorder(r.sector)),
              borderWidth: 1.2,
              borderRadius: 4,
            },
          ],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                title: (items) => {
                  const r = rose[items[0].dataIndex];
                  return `${r.sector} · ${SECTOR_NAMES_ES[r.sector] || r.sector}`;
                },
                label: (context) => {
                  const r = rose[context.dataIndex];
                  return [
                    ` Frecuencia: ${fmtNum(r.frequency_pct, 1)} % (${fmtNum(r.count, 0)} obs.)`,
                    ` Velocidad media: ${fmtNum(r.mean_speed_kmh, 1)} km/h`,
                    ` Racha máxima: ${fmtNum(r.max_gust_kmh, 1)} km/h`,
                  ];
                },
              },
            },
          },
          scales: {
            x: {
              beginAtZero: true,
              title: { display: true, text: 'Frecuencia (%)', color: pal.text },
              ticks: { color: pal.text },
              grid: { color: pal.grid },
            },
            y: {
              ticks: {
                color: pal.text,
                font: {
                  weight: (ctx) => (['N', 'E', 'S', 'W'].includes(ctx.tick?.label) ? '700' : '500'),
                },
              },
              grid: { color: pal.grid },
            },
          },
        },
      });
    }
  }

  function downloadYearDailyCSV(alm) {
    const ds = alm.daily_series;
    const headers = [
      'fecha', 'temp_media_c', 'temp_max_c', 'temp_min_c', 'amplitud_c',
      'humedad_media_pct', 'lluvia_diaria_mm', 'viento_medio_kmh', 'racha_max_kmh',
      'direccion_viento_deg', 'presion_rel_hpa', 'radiacion_max_wm2', 'uvi_max',
    ];
    const rows = [headers.join(',')];
    ds.dates.forEach((d, i) => {
      rows.push([
        d,
        ds.temp_mean[i] ?? '',
        ds.temp_max[i] ?? '',
        ds.temp_min[i] ?? '',
        ds.temp_amp[i] ?? '',
        ds.humidity_mean[i] ?? '',
        ds.rain_daily[i] ?? '',
        ds.wind_speed[i] ?? '',
        ds.wind_gust[i] ?? '',
        ds.wind_dir[i] ?? '',
        ds.pressure_rel[i] ?? '',
        ds.solar_max[i] ?? '',
        ds.uvi_max[i] ?? '',
      ].join(','));
    });
    triggerBlobDownload(rows.join('\n'), `meteoriotuerto_diario_${alm.year}.csv`, 'text/csv;charset=utf-8;');
  }

  function triggerBlobDownload(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /* ------------------------------------------------------------------------
   * EXPORTACIÓN NATIVA A EXCEL (.XLSX) CON SHEETJS (MEJ-003: CARGA DIFERIDA BAJO DEMANDA)
   * ------------------------------------------------------------------------ */
  async function ensureXLSXLoaded() {
    if (window.XLSX && typeof window.XLSX.writeFile === 'function') {
      return window.XLSX;
    }
    return new Promise((resolve, reject) => {
      const existing = document.getElementById('script-xlsx-vendor');
      if (existing) {
        if (window.XLSX && typeof window.XLSX.writeFile === 'function') {
          return resolve(window.XLSX);
        }
        existing.addEventListener('load', () => resolve(window.XLSX));
        existing.addEventListener('error', () => reject(new Error('No se pudo cargar la librería XLSX')));
        return;
      }
      const s = document.createElement('script');
      s.id = 'script-xlsx-vendor';
      s.src = './src/js/vendor/xlsx.mini.min.js';
      s.async = true;
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => {
        const sCdn = document.createElement('script');
        sCdn.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.mini.min.js';
        sCdn.async = true;
        sCdn.onload = () => resolve(window.XLSX);
        sCdn.onerror = (e) => reject(new Error('Error al cargar la librería de exportación a Excel.'));
        document.head.appendChild(sCdn);
      };
      document.head.appendChild(s);
    });
  }

  async function exportWorkbookToXLSX(sheetsMap, defaultFilename) {
    const prevCursor = document.body.style.cursor;
    try {
      document.body.style.cursor = 'wait';
      const XLSX = await ensureXLSXLoaded();
      const wb = XLSX.utils.book_new();
      Object.entries(sheetsMap).forEach(([rawSheetName, sheetData]) => {
        const sheetName = rawSheetName.replace(/[:\\/?*\[\]]/g, '_').slice(0, 31);
        let ws;
        if (Array.isArray(sheetData) && Array.isArray(sheetData[0])) {
          ws = XLSX.utils.aoa_to_sheet(sheetData);
        } else {
          ws = XLSX.utils.json_to_sheet(sheetData);
        }
        XLSX.utils.book_append_sheet(wb, ws, sheetName);
      });
      XLSX.writeFile(wb, defaultFilename);
    } catch (err) {
      console.error('Error al exportar archivo Excel:', err);
      alert('No se pudo generar el archivo Excel: ' + (err.message || err));
    } finally {
      document.body.style.cursor = prevCursor;
    }
  }

  function exportAlmanacMonthlyToExcel(alm) {
    const stT = alm.stats.temperature;
    const stP = alm.stats.precipitation;
    const stW = alm.stats.wind;
    const stA = alm.stats.atmosphere_and_solar;
    const dd = alm.stats.degree_days || {};
    const foehn = alm.foehn_analysis || { total_foehn_days: 0 };

    const monthlyHeaders = [
      'Mes', 'Días válidos', 'Días mes', 'T. media (°C)', 'Media máx. (°C)', 'Media mín. (°C)',
      'T. máx. abs. (°C)', 'Fecha máx.', 'T. mín. abs. (°C)', 'Fecha mín.', 'Lluvia total (mm)',
      'Días lluvia ≥0,2 mm', 'Días lluvia ≥10 mm', 'Lluvia máx. 24 h (mm)', 'Fecha máx. lluvia',
      'Viento medio (km/h)', 'Racha máx. (km/h)', 'Fecha racha', 'Días helada (≤0 °C)',
      'Días calor (≥30 °C)', 'Noches tropicales (≥20 °C)', 'Días Foehn / surada',
      'HDD Calefacción (15,5 °C)', 'CDD Refrigeración (21,0 °C)', 'GDD Agrícola (10,0 °C)',
      'Humedad media (%)', 'Presión media (hPa)'
    ];

    const monthlyRows = [monthlyHeaders];
    alm.monthly.forEach((m) => {
      monthlyRows.push([
        m.name, m.valid_days, m.calendar_days, m.temp_mean, m.temp_max_mean, m.temp_min_mean,
        m.temp_max_abs, m.temp_max_date, m.temp_min_abs, m.temp_min_date, m.rain_total,
        m.rain_days_02, m.rain_days_10, m.rain_max_day, m.rain_max_date,
        m.wind_speed_mean, m.wind_gust_max, m.wind_gust_date, m.frost_days,
        m.hot_days_30, m.tropical_nights, m.foehn_days ?? 0, m.hdd_15_5,
        m.cdd_21_0, m.gdd_10_0, m.humidity_mean, m.pressure_mean
      ]);
    });

    monthlyRows.push([
      `Anual / Total (${alm.year})`, alm.coverage.valid_days, alm.coverage.observed_span_days,
      stT.mean, stT.max_mean, stT.min_mean, stT.max_abs, stT.max_abs_date, stT.min_abs, stT.min_abs_date,
      stP.total_mm, stP.days_ge_02mm, stP.days_ge_10mm, stP.max_daily_mm, stP.max_daily_date,
      stW.mean_speed_kmh, stW.max_gust_kmh, stW.max_gust_date, stT.frost_days_le_0,
      stT.hot_days_ge_30, stT.tropical_nights_ge_20, foehn.total_foehn_days,
      dd.hdd_15_5, dd.cdd_21_0, dd.gdd_10_0, stA.humidity_mean_pct, stA.pressure_mean_hpa
    ]);

    const metadataRows = [
      ['Archivo climatológico local', 'MeteoRiotuerto — Notario del clima de Riotuerto'],
      ['Emplazamiento', 'Barrio de Arriba, Riotuerto (Cantabria, España)'],
      ['Coordenadas (WGS84) y cota', '43.341° N, 3.670° W · 115 m s. n. m.'],
      ['Año observado', alm.year],
      ['Estado del anuario', alm.is_provisional ? 'Provisional (año en curso)' : 'Anuario cerrado y consolidado'],
      ['Carácter sinóptico', alm.editorial?.character || ''],
      ['Titular editorial', alm.editorial?.headline || ''],
      ['Días observados válidos', alm.coverage.valid_days],
      ['Días transcurridos en periodo', alm.coverage.observed_span_days],
      ['Porcentaje de cobertura (%)', alm.coverage.coverage_pct],
      ['Temperatura media anual (°C)', stT.mean],
      ['Máxima absoluta anual (°C)', stT.max_abs],
      ['Fecha máxima absoluta', stT.max_abs_date],
      ['Mínima absoluta anual (°C)', stT.min_abs],
      ['Fecha mínima absoluta', stT.min_abs_date],
      ['Precipitación total anual (mm)', stP.total_mm],
      ['Días con lluvia apreciable (≥0,2 mm)', stP.days_ge_02mm],
      ['Precipitación máxima en 24 h (mm)', stP.max_daily_mm],
      ['Fecha máx. precipitación 24 h', stP.max_daily_date],
      ['Racha máxima de viento (km/h)', stW.max_gust_kmh],
      ['Fecha racha máxima', stW.max_gust_date],
      ['Días con patrón Foehn / surada', foehn.total_foehn_days],
      ['HDD Calefacción (base 15,5 °C)', dd.hdd_15_5],
      ['CDD Refrigeración (base 21,0 °C)', dd.cdd_21_0],
      ['GDD Crecimiento agrícola (base 10,0 °C)', dd.gdd_10_0],
      ['Fecha de generación del archivo', new Date().toISOString()]
    ];

    exportWorkbookToXLSX({
      [`Resumen_Mensual_${alm.year}`]: monthlyRows,
      [`Ficha_Anual_${alm.year}`]: metadataRows
    }, `meteoriotuerto_resumen_mensual_${alm.year}.xlsx`);
  }

  function exportAlmanacFullYearToExcel(alm) {
    const ds = alm.daily_series;
    const dailyHeaders = [
      'Fecha', 'T. media (°C)', 'T. máx. (°C)', 'T. mín. (°C)', 'Amplitud (°C)',
      'Lluvia diaria (mm)', 'Lluvia acumulada (mm)', 'Viento medio (km/h)', 'Racha máx. (km/h)',
      'Rumbo viento (°)', 'Sector', 'HDD Calefacción (15,5 °C)', 'CDD Refrigeración (21,0 °C)',
      'GDD Agrícola (10,0 °C)', 'Humedad media (%)', 'Presión relativa (hPa)',
      'Radiación máx. (W/m²)', 'Índice UV máx.'
    ];

    const dailyRows = [dailyHeaders];
    ds.dates.forEach((d, i) => {
      const tm = ds.temp_mean[i];
      const hdd = tm !== null && tm !== undefined ? Number(Math.max(0, 15.5 - tm).toFixed(1)) : null;
      const cdd = tm !== null && tm !== undefined ? Number(Math.max(0, tm - 21.0).toFixed(1)) : null;
      const gdd = tm !== null && tm !== undefined ? Number(Math.max(0, tm - 10.0).toFixed(1)) : null;

      dailyRows.push([
        d,
        ds.temp_mean[i],
        ds.temp_max[i],
        ds.temp_min[i],
        ds.temp_amp[i],
        ds.rain_daily[i],
        ds.rain_accum ? ds.rain_accum[i] : null,
        ds.wind_speed[i],
        ds.wind_gust[i],
        ds.wind_dir[i],
        ds.wind_dir[i] !== null && ds.wind_dir[i] !== undefined ? degToSector(ds.wind_dir[i]) : '',
        hdd,
        cdd,
        gdd,
        ds.humidity_mean[i],
        ds.pressure_rel[i],
        ds.solar_max[i],
        ds.uvi_max[i]
      ]);
    });

    const epHeaders = ['Fecha', 'Tipo', 'Título del episodio', 'Valor registrado', 'Descripción'];
    const epRows = [epHeaders];
    (alm.editorial?.episodes || []).forEach((ep) => {
      epRows.push([ep.date, ep.type, ep.title, ep.value, ep.description]);
    });

    const monthlyHeaders = [
      'Mes', 'Días válidos', 'Días mes', 'T. media (°C)', 'Media máx. (°C)', 'Media mín. (°C)',
      'T. máx. abs. (°C)', 'Fecha máx.', 'T. mín. abs. (°C)', 'Fecha mín.', 'Lluvia total (mm)',
      'Días lluvia ≥0,2 mm', 'Días lluvia ≥10 mm', 'Lluvia máx. 24 h (mm)', 'Fecha máx. lluvia',
      'Viento medio (km/h)', 'Racha máx. (km/h)', 'Fecha racha', 'Días helada',
      'Días calor ≥30 °C', 'Noches tropicales', 'Días Foehn', 'HDD (15,5 °C)',
      'CDD (21,0 °C)', 'GDD (10,0 °C)', 'Humedad (%)', 'Presión (hPa)'
    ];
    const monthlyRows = [monthlyHeaders];
    alm.monthly.forEach((m) => {
      monthlyRows.push([
        m.name, m.valid_days, m.calendar_days, m.temp_mean, m.temp_max_mean, m.temp_min_mean,
        m.temp_max_abs, m.temp_max_date, m.temp_min_abs, m.temp_min_date, m.rain_total,
        m.rain_days_02, m.rain_days_10, m.rain_max_day, m.rain_max_date,
        m.wind_speed_mean, m.wind_gust_max, m.wind_gust_date, m.frost_days,
        m.hot_days_30, m.tropical_nights, m.foehn_days ?? 0, m.hdd_15_5,
        m.cdd_21_0, m.gdd_10_0, m.humidity_mean, m.pressure_mean
      ]);
    });

    exportWorkbookToXLSX({
      [`Serie_Diaria_${alm.year}`]: dailyRows,
      [`Resumen_Mensual_${alm.year}`]: monthlyRows,
      [`Episodios_${alm.year}`]: epRows
    }, `meteoriotuerto_libro_anual_${alm.year}.xlsx`);
  }

  function exportComparisonsSynopticToExcel(comp) {
    const headers = [
      'Año', 'Carácter sinóptico', 'T. media (°C)', 'Anomalía T. (°C)', 'Mediana P50 (°C)',
      'T. máx. abs. (°C)', 'T. mín. abs. (°C)', 'Días confort 15-25 °C', 'Confort (%)',
      'Lluvia total (mm)', 'Anomalía lluvia (mm)', 'Días lluvia ≥0,2 mm', 'Días lluvia ≥30 mm',
      'Días helada (≤0 °C)', 'Días calor (≥30 °C)', 'Noches tropicales (≥20 °C)', 'Días Foehn / surada',
      'HDD Calefacción (15,5 °C)', 'CDD Refrigeración (21,0 °C)', 'GDD Agrícola (10,0 °C)',
      'Racha máx. (km/h)', 'Días válidos', 'Cobertura (%)'
    ];
    const rows = [headers];
    comp.yearly_table.forEach((r) => {
      rows.push([
        r.year + (r.is_provisional ? ' (provisional)' : ''),
        r.character,
        r.temp_mean,
        r.temp_anomaly_vs_series,
        r.temp_median,
        r.temp_max_abs,
        r.temp_min_abs,
        r.comfort_days_15_25,
        r.comfort_pct_15_25,
        r.rain_total_mm,
        r.rain_anomaly_mm,
        r.rain_days_02,
        r.rain_days_30,
        r.frost_days,
        r.hot_days_30,
        r.tropical_nights,
        r.foehn_days,
        r.hdd_15_5,
        r.cdd_21_0,
        r.gdd_10_0,
        r.wind_gust_max_kmh,
        r.valid_days,
        r.coverage_pct
      ]);
    });

    const ref = comp.reference_baseline;
    rows.push([
      `Referencia OMM local (${ref.years_included.join('–')})`,
      'Promedio climático del periodo cerrado de referencia',
      ref.mean_annual_temp_c,
      0,
      null,
      null,
      null,
      null,
      null,
      ref.mean_annual_rain_mm,
      0,
      ref.mean_annual_rain_days,
      null,
      null,
      null,
      null,
      null,
      ref.mean_annual_hdd_15_5,
      ref.mean_annual_cdd_21_0,
      ref.mean_annual_gdd_10_0,
      null,
      null,
      null
    ]);

    const matTHeaders = ['Año', ...MONTH_NAMES_ES];
    const matTRows = [matTHeaders];
    Object.entries(comp.monthly_matrices?.temp_mean || {}).forEach(([y, vals]) => {
      matTRows.push([y, ...vals]);
    });

    const matRHeaders = ['Año', ...MONTH_NAMES_ES];
    const matRRows = [matRHeaders];
    Object.entries(comp.monthly_matrices?.rain_total || {}).forEach(([y, vals]) => {
      matRRows.push([y, ...vals]);
    });

    exportWorkbookToXLSX({
      'Cuadro_Sinoptico_2022_2026': rows,
      'Matriz_Temperaturas_C': matTRows,
      'Matriz_Precipitacion_mm': matRRows
    }, 'meteoriotuerto_comparativas_sinopticas.xlsx');
  }

  function exportQuinquenniumToExcel(q5) {
    if (!q5) return;
    const ann = q5.annual_summary || {};
    const rows = [
      ['METEORIOTUERTO — NORMALES CLIMATOLÓGICAS PROVISIONALES DEL PRIMER QUINQUENIO (2022–2026)'],
      ['Estación Meteorológica Automática de Barrio de Arriba · Riotuerto (Cantabria, España)'],
      ['Coordenadas: 43,341° N, 3,670° O · Altitud: 115 m s. n. m. · Directrices OMM WMO-No. 1203'],
      [`Fecha de generación: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} · Licencia CC BY 4.0`],
      [],
      [
        'Mes',
        'Años obs.',
        'Estado de consolidación',
        'T. Media (°C)',
        'T. Máx. Media (°C)',
        'T. Mín. Media (°C)',
        'T. Máx. Abs. Lustro (°C)',
        'Año Máx. Abs.',
        'T. Mín. Abs. Lustro (°C)',
        'Año Mín. Abs.',
        'Lluvia Normal (mm)',
        'Días Lluvia (≥0,2 mm)',
        'Días Lluvia (≥10 mm)',
        'Máx. lluvia 24 h (mm)',
        'Año Máx. lluvia 24 h',
        'Viento Medio (km/h)',
        'Racha Máx. Lustro (km/h)',
        'Año Racha Máx.',
        'Días Foehn / Surada',
        'Días Helada (≤0 °C)',
        'Días Calor (≥30 °C)',
        'Noches Tropicales (≥20 °C)',
        'HDD (15,5 °C)',
        'CDD (21,0 °C)',
        'GDD (10,0 °C)',
        'Evapotranspiración ET₀ (mm)',
        'Balance Hídrico (mm)'
      ]
    ];

    (q5.monthly_normals || []).forEach((m) => {
      rows.push([
        m.name,
        m.sample_years_count,
        m.is_fully_consolidated ? 'Consolidado (5 años)' : 'Referencia (4 años cerrados)',
        m.temp_mean,
        m.temp_max_mean,
        m.temp_min_mean,
        m.temp_max_abs,
        m.temp_max_abs_year,
        m.temp_min_abs,
        m.temp_min_abs_year,
        m.rain_total_mm,
        m.rain_days_02,
        m.rain_days_10,
        m.rain_max_day_mm,
        m.rain_max_day_year,
        m.wind_speed_mean_kmh,
        m.wind_gust_max_kmh,
        m.wind_gust_max_year,
        m.foehn_days,
        m.frost_days,
        m.hot_days_30,
        m.tropical_nights,
        m.hdd_15_5,
        m.cdd_21_0,
        m.gdd_10_0,
        m.eto_mm,
        m.water_balance_mm
      ]);
    });

    const getRecordYear = (rec) => (rec?.date ? Number(String(rec.date).slice(0, 4)) : null);
    rows.push([
      'AÑO NORMALIZADO (2022–2026)',
      5,
      'Normal Quinquenal Provisoria (WMO-No. 1203)',
      ann.temp_mean,
      null,
      null,
      ann.records_lustrum?.temp_max_abs?.value,
      getRecordYear(ann.records_lustrum?.temp_max_abs),
      ann.records_lustrum?.temp_min_abs?.value,
      getRecordYear(ann.records_lustrum?.temp_min_abs),
      ann.rain_total_mm,
      ann.rain_days_02,
      ann.rain_days_10,
      ann.records_lustrum?.rain_max_daily?.value,
      getRecordYear(ann.records_lustrum?.rain_max_daily),
      null,
      ann.records_lustrum?.wind_gust_max?.value,
      getRecordYear(ann.records_lustrum?.wind_gust_max),
      ann.foehn_days,
      ann.frost_days,
      ann.hot_days_30,
      ann.tropical_nights,
      ann.hdd_15_5,
      ann.cdd_21_0,
      ann.gdd_10_0,
      ann.eto_total_mm,
      ann.water_balance_mm
    ]);

    const recordRows = [
      ['RÉCORDS ABSOLUTOS DEL PRIMER QUINQUENIO (2022–2026) — METEORIOTUERTO'],
      ['Barrio de Arriba · Riotuerto (Cantabria, 115 m s. n. m.)'],
      [],
      ['Hito climatológico', 'Valor récord', 'Unidad', 'Fecha', 'Contexto sinóptico'],
      ['Temperatura máxima absoluta', ann.records_lustrum?.temp_max_abs?.value, '°C', ann.records_lustrum?.temp_max_abs?.date, 'Ola de calor histórica en agosto de 2024'],
      ['Temperatura mínima absoluta', ann.records_lustrum?.temp_min_abs?.value, '°C', ann.records_lustrum?.temp_min_abs?.date, 'Helada por inversión térmica en enero de 2024'],
      ['Precipitación máxima en 24 h', ann.records_lustrum?.rain_max_daily?.value, 'mm', ann.records_lustrum?.rain_max_daily?.date, 'Temporal atlántico histórico (Borrasca Fien)'],
      ['Racha máxima absoluta de viento', ann.records_lustrum?.wind_gust_max?.value, 'km/h', ann.records_lustrum?.wind_gust_max?.date, 'Vendaval del sur / surada (Borrasca Karlotta)'],
      ['Mayor oscilación térmica en 24 h', ann.records_lustrum?.max_daily_amplitude?.value, '°C', ann.records_lustrum?.max_daily_amplitude?.date, 'Amplitud térmica extrema el 6 de julio de 2026'],
      ['Máxima intensidad de precipitación', ann.records_lustrum?.rain_rate_max?.value, 'mm/h', ann.records_lustrum?.rain_rate_max?.date, 'Tormenta torrencial convectiva en junio de 2025']
    ];

    exportWorkbookToXLSX({
      'Normales_Quinquenio_2022_2026': rows,
      'Records_Lustro_2022_2026': recordRows
    }, 'meteoriotuerto_normales_quinquenio_2022_2026.xlsx');
  }

  function exportHeadToHeadScoreboardToExcel(profA, profB, mode) {
    const scoreboardHeaders = [
      'Indicador climatológico',
      `Periodo A (${profA.shortLabel})`,
      `Periodo B (${profB.shortLabel})`,
      'Diferencia (B − A)',
      'Unidad',
      'Fecha extremo Periodo A',
      'Fecha extremo Periodo B'
    ];

    const metricDefs = [
      { label: 'Temperatura media diaria', key: 'tempMean', unit: '°C', dec: 1 },
      { label: 'Mediana térmica diaria (P50)', key: 'tempMedian', unit: '°C', dec: 1 },
      { label: 'Media de las temperaturas máximas', key: 'tempMaxMean', unit: '°C', dec: 1 },
      { label: 'Media de las temperaturas mínimas', key: 'tempMinMean', unit: '°C', dec: 1 },
      { label: 'Amplitud térmica media diaria', key: 'tempAmpMean', unit: '°C', dec: 1 },
      { label: 'Temperatura máxima absoluta', key: 'tempMaxAbs', unit: '°C', dec: 1, dateKey: 'tempMaxDate' },
      { label: 'Temperatura mínima absoluta', key: 'tempMinAbs', unit: '°C', dec: 1, dateKey: 'tempMinDate' },
      { label: 'Días en confort térmico (15–25 °C)', key: 'comfortDays1525', unit: 'días', dec: 0 },
      { label: 'Días cálidos (≥25 °C)', key: 'warmDays25', unit: 'días', dec: 0 },
      { label: 'Días de calor intenso (≥30 °C)', key: 'hotDays30', unit: 'días', dec: 0 },
      { label: 'Días de helada (≤0 °C)', key: 'frostDays', unit: 'días', dec: 0 },
      { label: 'Noches tropicales (mín. ≥20 °C)', key: 'tropicalNights', unit: 'noches', dec: 0 },
      { label: 'Precipitación total acumulada', key: 'rainTotal', unit: 'mm', dec: 1 },
      { label: 'Días de lluvia apreciable (≥0,2 mm)', key: 'rainDays02', unit: 'días', dec: 0 },
      { label: profA.rainHeavyLabel, key: 'rainHeavyDays', unit: 'días', dec: 0 },
      { label: 'Precipitación máxima en 24 h', key: 'rainMaxDay', unit: 'mm', dec: 1, dateKey: 'rainMaxDate' },
      { label: 'Velocidad media del viento', key: 'windSpeedMean', unit: 'km/h', dec: 1 },
      { label: 'Racha máxima de viento', key: 'windGustMax', unit: 'km/h', dec: 1, dateKey: 'windGustDate' },
      { label: 'Días con patrón Foehn / surada', key: 'foehnDays', unit: 'días', dec: 0 },
      { label: 'Grados día de calefacción (HDD 15,5 °C)', key: 'hdd', unit: 'HDD', dec: 1 },
      { label: 'Grados día de refrigeración (CDD 21,0 °C)', key: 'cdd', unit: 'CDD', dec: 1 },
      { label: 'Grados día de crecimiento vegetal (GDD 10,0 °C)', key: 'gdd', unit: 'GDD', dec: 1 },
      { label: 'Humedad relativa media', key: 'humidityMean', unit: '%', dec: 1 },
      { label: 'Presión atmosférica media', key: 'pressureMean', unit: 'hPa', dec: 1 },
      { label: 'Días válidos observados', key: 'validDays', unit: 'días', dec: 0 }
    ];

    const rows = [scoreboardHeaders];
    metricDefs.forEach((mDef) => {
      const valA = profA[mDef.key];
      const valB = profB[mDef.key];
      const hasBoth = valA !== null && valA !== undefined && valB !== null && valB !== undefined;
      const diff = hasBoth ? Number((valB - valA).toFixed(mDef.dec)) : null;

      rows.push([
        mDef.label,
        valA,
        valB,
        diff,
        mDef.unit,
        mDef.dateKey ? profA[mDef.dateKey] || '' : '',
        mDef.dateKey ? profB[mDef.dateKey] || '' : ''
      ]);
    });

    const seriesHeaders = [
      mode === 'yearly' ? 'Mes' : 'Día del mes',
      `T. media ${profA.shortLabel} (°C)`,
      `T. media ${profB.shortLabel} (°C)`,
      `Lluvia ${profA.shortLabel} (mm)`,
      `Lluvia ${profB.shortLabel} (mm)`
    ];
    const seriesRows = [seriesHeaders];
    for (let i = 0; i < profA.seriesLabels.length; i += 1) {
      seriesRows.push([
        profA.seriesLabels[i],
        profA.seriesTemp[i],
        profB.seriesTemp[i],
        profA.seriesRain[i],
        profB.seriesRain[i]
      ]);
    }

    const safeA = profA.shortLabel.replace(/[\s\/:]/g, '_');
    const safeB = profB.shortLabel.replace(/[\s\/:]/g, '_');
    exportWorkbookToXLSX({
      'Scoreboard_H2H': rows,
      'Series_Superpuestas': seriesRows
    }, `meteoriotuerto_h2h_${safeA}_vs_${safeB}.xlsx`);
  }

  function exportExplorerSelectionToExcel(rows, dateFrom, dateTo) {
    const headers = [
      'Fecha', 'T. media (°C)', 'T. máx. (°C)', 'T. mín. (°C)', 'Amplitud (°C)',
      'Lluvia (mm)', 'Viento medio (km/h)', 'Racha máx. (km/h)', 'Humedad media (%)', 'Presión rel. (hPa)'
    ];
    const exportRows = [headers];
    rows.forEach((r) => {
      exportRows.push([
        r.date, r.temp_mean, r.temp_max, r.temp_min, r.temp_amp,
        r.rain_daily, r.wind_speed, r.wind_gust, r.humidity_mean, r.pressure_rel
      ]);
    });

    const sheets = {
      'Seleccion_MeteoRiotuerto': exportRows,
    };

    // EVO-036: Si el modo multianual está activo, añadir hoja con la matriz comparativa de años
    if (STATE.explorer.chartMode === 'multiannual') {
      const vKey = STATE.explorer.variable;
      const vMeta = EXPLORER_VARIABLES[vKey];
      const multiHeaders = ['Día del año (MM-DD)', '2022', '2023', '2024', '2025', '2026'];
      const multiRows = [multiHeaders];

      const sampleDaysInMonth = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
      const byYearDay = { 2022: {}, 2023: {}, 2024: {}, 2025: {}, 2026: {} };
      rows.forEach((r) => {
        if (byYearDay[r.year] && r[vKey] !== null && r[vKey] !== undefined) {
          byYearDay[r.year][r.date.slice(5)] = r[vKey];
        }
      });

      sampleDaysInMonth.forEach((maxD, mIdx) => {
        const mStr = String(mIdx + 1).padStart(2, '0');
        for (let d = 1; d <= maxD; d++) {
          const dStr = String(d).padStart(2, '0');
          const mmdd = `${mStr}-${dStr}`;
          multiRows.push([
            mmdd,
            byYearDay[2022][mmdd] ?? '',
            byYearDay[2023][mmdd] ?? '',
            byYearDay[2024][mmdd] ?? '',
            byYearDay[2025][mmdd] ?? '',
            byYearDay[2026][mmdd] ?? '',
          ]);
        }
      });
      sheets['Matriz_Multianual'] = multiRows;
    }

    exportWorkbookToXLSX(sheets, `meteoriotuerto_seleccion_${dateFrom}_${dateTo}.xlsx`);
  }

  function exportAbsoluteRecordsToExcel(rec) {
    const absHeaders = ['Indicador', 'Valor numérico', 'Unidad', 'Fecha', 'Hora', 'Contexto / Efeméride'];
    const absRows = [absHeaders];
    Object.values(rec.absolute_records || {}).forEach((item) => {
      if (item && item.label) {
        absRows.push([item.label, item.value, item.unit, item.date, item.time || '', item.context || '']);
      }
    });

    const metaRows = [
      ['Archivo climatológico local', 'MeteoRiotuerto — Notario del clima de Riotuerto'],
      ['Emplazamiento', 'Barrio de Arriba, Riotuerto (Cantabria, España) · 43.341° N, 3.670° W, 115 m s. n. m.'],
      ['Periodo de referencia analizado', rec.period_covered],
      ['Días con observación validada', rec.total_observed_days],
      ['Aviso metodológico', rec.methodological_disclaimer],
      ['Fecha de exportación', new Date().toISOString()]
    ];

    exportWorkbookToXLSX({
      'Extremos_Absolutos': absRows,
      'Ficha_Metodologica': metaRows
    }, 'meteoriotuerto_extremos_absolutos.xlsx');
  }

  function exportRankingsToExcel(rec, activeKey) {
    const topKeys = [
      { key: 'top_hottest_days', name: 'Top10_Calidos', title: 'Top 10 días más cálidos (T. máx. absoluta)', valLabel: 'T. máx. extrema (°C)' },
      { key: 'top_coldest_days', name: 'Top10_Frios', title: 'Top 10 madrugadas más frías (T. mín. absoluta)', valLabel: 'T. mín. extrema (°C)' },
      { key: 'top_wettest_days', name: 'Top10_Lluviosos', title: 'Top 10 días más lluviosos (precipitación en 24 h)', valLabel: 'Lluvia 24 h (mm)' },
      { key: 'top_windiest_days', name: 'Top10_Viento', title: 'Top 10 mayores rachas de viento (km/h)', valLabel: 'Racha máx. (km/h)' },
      { key: 'top_amplitude_days', name: 'Top10_Amplitud', title: 'Top 10 mayores amplitudes térmicas diarias', valLabel: 'Amplitud (ΔT, °C)' },
      { key: 'top_coldest_max_days', name: 'Top10_Invernales_Frios', title: 'Top 10 días invernales más fríos (T. máx. más baja)', valLabel: 'T. máx. fría (°C)' },
      { key: 'top_warmest_min_days', name: 'Top10_Noches_Calidas', title: 'Top 10 noches más cálidas (T. mín. más alta)', valLabel: 'T. mín. cálida (°C)' }
    ];

    // La categoría actualmente seleccionada por el usuario encabeza el libro (Hoja 1)
    const current = topKeys.find((k) => k.key === activeKey) || topKeys[0];
    const ordered = [current, ...topKeys.filter((k) => k.key !== current.key)];

    const sheets = {};
    ordered.forEach(({ key, name, valLabel }) => {
      const items = rec.rankings?.[key] || [];
      const rankHeaders = ['Posición', 'Fecha', 'Año', valLabel, 'T. máx. (°C)', 'T. mín. (°C)', 'T. media (°C)', 'Lluvia 24 h (mm)', 'Racha máx. (km/h)'];
      const rankRows = [rankHeaders];
      items.forEach((it, idx) => {
        rankRows.push([
          idx + 1, it.date, it.year, it.value, it.temp_max, it.temp_min, it.temp_mean, it.rain_daily, it.wind_gust
        ]);
      });
      sheets[name] = rankRows;
    });

    const safeKey = (activeKey || 'rankings').replace(/[^a-zA-Z0-9_]/g, '_');
    exportWorkbookToXLSX(sheets, `meteoriotuerto_rankings_${safeKey}.xlsx`);
  }

  function exportMonthlyRecordsToExcel(rec) {
    const moHeaders = [
      'Mes', 'Techo térmico (°C)', 'Fecha techo térmico', 'Suelo térmico (°C)', 'Fecha suelo térmico',
      'Precipitación máx. 24 h (mm)', 'Fecha máx. precipitación', 'Racha máx. viento (km/h)', 'Fecha racha máx.',
      'Año más lluvioso', 'Lluvia total récord (mm)', 'Año más seco', 'Lluvia total año seco (mm)',
      'Año más cálido', 'T. media año cálido (°C)', 'Año más frío', 'T. media año frío (°C)'
    ];
    const moRows = [moHeaders];
    (rec.monthly_records || []).forEach((m) => {
      moRows.push([
        m.name,
        m.temp_max_abs,
        m.temp_max_date,
        m.temp_min_abs,
        m.temp_min_date,
        m.max_daily_rain,
        m.max_daily_rain_date,
        m.max_wind_gust,
        m.max_wind_gust_date,
        m.wettest_edition ? m.wettest_edition.year : '',
        m.wettest_edition ? m.wettest_edition.rain_mm : null,
        m.driest_edition ? m.driest_edition.year : '',
        m.driest_edition ? m.driest_edition.rain_mm : null,
        m.warmest_edition ? m.warmest_edition.year : '',
        m.warmest_edition ? m.warmest_edition.temp_mean : null,
        m.coldest_edition ? m.coldest_edition.year : '',
        m.coldest_edition ? m.coldest_edition.temp_mean : null
      ]);
    });

    const metaRows = [
      ['Archivo climatológico local', 'MeteoRiotuerto — Notario del clima de Riotuerto'],
      ['Emplazamiento', 'Barrio de Arriba, Riotuerto (Cantabria, España) · 43.341° N, 3.670° W, 115 m s. n. m.'],
      ['Tabla', 'Efemérides y extremos por mes del calendario (Enero a Diciembre)'],
      ['Periodo observado', rec.period_covered],
      ['Fecha de exportación', new Date().toISOString()]
    ];

    exportWorkbookToXLSX({
      'Efemerides_Mensuales': moRows,
      'Ficha_Informativa': metaRows
    }, 'meteoriotuerto_efemerides_mensuales.xlsx');
  }

  function exportRecordsToExcel(rec) {
    exportRankingsToExcel(rec, STATE.recordsRankingKey);
  }

  function exportAuditQualityToExcel(almanacs, overview) {
    const headers = [
      'Año', 'Días válidos', 'Días posibles en periodo', 'Cobertura diaria (%)',
      'Registros 30 min limpios', 'Duplicados depurados', 'Filas diarias incrustadas depuradas',
      'Filas fuera de año depuradas', 'Glitches RF filtrados', 'Incidencias y notas técnicas'
    ];
    const rows = [headers];
    Object.keys(almanacs).sort().forEach((y) => {
      const alm = almanacs[y];
      const cov = alm.coverage;
      const m30 = cov.quality_audit?.intraday_meta || {};
      const notes = [];
      if (!cov.has_30min_series) {
        notes.push('Solo serie diaria consolidada en repositorio.');
      } else {
        if (m30.embedded_daily_removed > 0) notes.push(`Depuradas ${m30.embedded_daily_removed} filas diarias incrustadas.`);
        if (m30.duplicates_removed > 0) notes.push(`Eliminados ${m30.duplicates_removed} timestamps duplicados.`);
        if (m30.out_of_year_removed > 0) {
          notes.push(m30.out_of_year_removed === 1 ? 'Excluida 1 fila fuera del año natural.' : `Excluidas ${m30.out_of_year_removed} filas fuera del año natural.`);
        }
        if (m30.glitches_filtered && m30.glitches_filtered.length > 0) {
          notes.push(`Filtrado pico RF espurio (${m30.glitches_filtered.length}).`);
        }
      }
      if (cov.missing_days > 0) {
        notes.push(cov.missing_days === 1 ? '1 día sin observación.' : `${cov.missing_days} días sin observación.`);
      }
      if (alm.is_provisional) notes.push(`Año en curso hasta ${alm.last_observed_date}.`);

      rows.push([
        alm.year,
        cov.valid_days,
        cov.observed_span_days,
        cov.coverage_pct,
        cov.has_30min_series ? cov.clean_30min_records : null,
        m30.duplicates_removed || 0,
        m30.embedded_daily_removed || 0,
        m30.out_of_year_removed || 0,
        m30.glitches_filtered ? m30.glitches_filtered.length : 0,
        notes.join(' ') || 'Serie íntegra sin incidencias.'
      ]);
    });

    exportWorkbookToXLSX({
      'Auditoria_y_Calidad': rows
    }, 'meteoriotuerto_auditoria_calidad.xlsx');
  }

  function exportPhenologyCalendarToExcel(allAlmanacs) {
    const years = getAvailableYears();
    const phenoByYear = {};
    years.forEach((y) => {
      phenoByYear[y] = computePhenologicalCalendar(allAlmanacs[y]?.daily_series);
    });

    const headers = [
      'Labor o actividad cotidiana',
      'Criterio agroclimático',
      'Fecha media habitual',
      ...years.map((y) => (isProvisionalYear(y) ? `${y} (Avance)` : String(y)))
    ];
    const rows = [headers];

    PHENOLOGY_EVENTS.forEach((ev) => {
      const r = [
        ev.name,
        ev.criteria,
        ev.typicalDate
      ];
      years.forEach((y) => {
        const val = phenoByYear[y]?.[ev.key];
        r.push(val ? fmtDateES(val, false) : (isProvisionalYear(y) ? 'Pendiente' : '—'));
      });
      rows.push(r);
    });

    const metaHeaders = ['Clave', 'Información'];
    const metaRows = [
      metaHeaders,
      ['Título', 'Calendario histórico de labores cotidianas y fenología de Riotuerto (2022–2026)'],
      ['Estación', 'Barrio de Arriba (Riotuerto, Cantabria, 115 m s. n. m.)'],
      ['Periodo', '2022–2026 (5 años documentados)'],
      ['Metodología', 'Cálculo algorítmico continuo sobre series diarias: temperatura media, grados día (HDD/GDD), cero vegetativo (10 °C), precipitación y humedad relativa.'],
      ['Fecha de exportación', new Date().toISOString()]
    ];

    exportWorkbookToXLSX({
      'Calendario_Agroclimatico': rows,
      'Ficha_Metodologica': metaRows
    }, 'meteoriotuerto_calendario_agroclimatico_2022_2026.xlsx');
  }

  function exportSeasonalComparisonToExcel(seasonalComp) {
    if (!seasonalComp) return;
    const table = seasonalComp.table || [];
    const headers = [
      'Año', 'Estación', 'Código OMM', 'Meses canónicos', 'Días válidos', 'Días estación',
      'Estado', 'T. media (°C)', 'Anomalía T. (°C)', 'Media máx. (°C)', 'Media mín. (°C)',
      'T. máx. abs. (°C)', 'Fecha máx.', 'T. mín. abs. (°C)', 'Fecha mín.',
      'Lluvia total (mm)', 'Anomalía lluvia (mm)', 'Anomalía lluvia (%)', 'Días lluvia (≥0,2 mm)',
      'Días lluvia (≥10 mm)', 'Días lluvia (≥30 mm)', 'Lluvia máx. 24 h (mm)', 'Fecha máx. lluvia',
      'Viento medio (km/h)', 'Racha máx. (km/h)', 'Fecha racha máx.',
      'Días helada (≤0 °C)', 'Días cálidos (≥25 °C)', 'Días calor (≥30 °C)',
      'Noches tropicales (≥20 °C)', 'Días Foehn (surada)',
      'HDD Calefacción (15,5 °C)', 'CDD Refrigeración (21,0 °C)', 'GDD Agrícola (10,0 °C)', 'Notas'
    ];
    const rows = [headers];
    table.forEach((r) => {
      rows.push([
        r.year, r.season_name, r.season_code, r.months_label, r.observed_days, r.expected_days,
        r.is_provisional ? 'Provisional' : 'Consolidada',
        r.temp_mean, r.temp_anomaly, r.temp_max_mean, r.temp_min_mean,
        r.temp_max_abs, r.temp_max_date, r.temp_min_abs, r.temp_min_date,
        r.rain_total_mm, r.rain_anomaly_mm, r.rain_anomaly_pct, r.rain_days_02,
        r.rain_days_10, r.rain_days_30, r.max_daily_rain_mm, r.max_daily_rain_date,
        r.wind_speed_mean_kmh, r.wind_gust_max_kmh, r.wind_gust_max_date,
        r.frost_days, r.warm_days_25, r.hot_days_30,
        r.tropical_nights, r.foehn_days,
        r.hdd_15_5, r.cdd_21_0, r.gdd_10_0, r.notes || ''
      ]);
    });

    const refHeaders = [
      'Estación', 'Código OMM', 'Meses canónicos', 'T. media ref. (°C)', 'Lluvia ref. (mm)',
      'Días lluvia ref.', 'Heladas ref.', 'Días ≥30 °C ref.', 'Foehn ref.', 'GDD ref.', 'HDD ref.'
    ];
    const refRows = [refHeaders];
    const base = seasonalComp.baseline_reference_2022_2025 || {};
    (seasonalComp.seasons_meta || []).forEach((sm) => {
      const b = base[sm.id] || {};
      refRows.push([
        sm.name, sm.code, sm.months_es, b.temp_mean, b.rain_total_mm, b.rain_days_02,
        b.frost_days, b.hot_days_30, b.foehn_days, b.gdd_10_0, b.hdd_15_5
      ]);
    });

    const metaRows = [
      ['Clave', 'Información'],
      ['Título', 'Climatología estacional canónica OMM (DJF, MAM, JJA, SON) de Riotuerto (2022–2026)'],
      ['Estación', 'Barrio de Arriba, Riotuerto (Cantabria, 115 m s. n. m.)'],
      ['Estándar climatológico', 'Trimestres canónicos de la Organización Meteorológica Mundial (OMM)'],
      ['Periodo de referencia interna', '2022–2025 (4 años naturales cerrados y consolidados)'],
      ['Fecha de exportación', new Date().toISOString()]
    ];

    exportWorkbookToXLSX({
      'Climatologia_Estacional': rows,
      'Normales_Referencia_2022_2025': refRows,
      'Metadatos': metaRows
    }, 'meteoriotuerto_climatologia_estacional_2022_2026.xlsx');
  }

  function exportExtremeEpisodesToExcel(extremeEpisodes) {
    if (!extremeEpisodes) return;
    const episodes = extremeEpisodes.episodes || [];
    const headers = [
      'ID Episodio', 'Tipo de episodio', 'Fecha inicio', 'Fecha fin', 'Duración (días)',
      'Año', 'Estado', 'Intensidad / Pico', 'Unidad pico', 'Fecha pico',
      'Lluvia total (mm)', 'Métrica media', 'Etiqueta métrica', 'T. media (°C)',
      'Indicador complementario', 'Etiqueta indicador', 'Descripción y resumen'
    ];
    const rows = [headers];
    episodes.forEach((e) => {
      rows.push([
        e.id,
        e.type_label,
        e.start_date,
        e.end_date,
        e.duration_days,
        e.year,
        e.is_provisional ? 'Provisional' : 'Consolidado',
        e.peak_value,
        e.peak_value_unit,
        e.peak_date,
        e.total_rain_mm !== undefined ? e.total_rain_mm : '',
        e.mean_primary !== undefined ? e.mean_primary : '',
        e.mean_primary_label || '',
        e.mean_temp !== undefined ? e.mean_temp : '',
        e.extra_count !== undefined ? e.extra_count : '',
        e.extra_label || '',
        e.summary || ''
      ]);
    });

    const critHeaders = ['Tipo de episodio', 'Icono', 'Criterio umbral de detección', 'Descripción climatológica'];
    const critRows = [critHeaders];
    const criteria = extremeEpisodes.criteria || {};
    Object.values(criteria).forEach((c) => {
      critRows.push([c.name, c.icon, c.threshold, c.description]);
    });

    const kpiHeaders = ['Hito extremo histórico', 'Tipo', 'Duración / Valor récord', 'Fechas'];
    const kpiRows = [kpiHeaders];
    const kpis = extremeEpisodes.summary_kpis || {};
    if (kpis.longest_heatwave) {
      kpiRows.push(['Ola de calor más prolongada', 'Ola de calor', `${kpis.longest_heatwave.duration_days} días (pico ${kpis.longest_heatwave.peak_value} °C)`, `${kpis.longest_heatwave.start_date} a ${kpis.longest_heatwave.end_date}`]);
    }
    if (kpis.hottest_heatwave) {
      kpiRows.push(['Ola de calor más tórrida', 'Ola de calor', `Pico ${kpis.hottest_heatwave.peak_value} °C (${kpis.hottest_heatwave.duration_days} días)`, `${kpis.hottest_heatwave.start_date} a ${kpis.hottest_heatwave.end_date}`]);
    }
    if (kpis.longest_coldwave) {
      kpiRows.push(['Ola de frío más prolongada', 'Ola de frío', `${kpis.longest_coldwave.duration_days} días (mín. ${kpis.longest_coldwave.peak_value} °C)`, `${kpis.longest_coldwave.start_date} a ${kpis.longest_coldwave.end_date}`]);
    }
    if (kpis.coldest_coldwave) {
      kpiRows.push(['Ola de frío más gélida', 'Ola de frío', `Mínima ${kpis.coldest_coldwave.peak_value} °C (${kpis.coldest_coldwave.duration_days} días)`, `${kpis.coldest_coldwave.start_date} a ${kpis.coldest_coldwave.end_date}`]);
    }
    if (kpis.longest_wet_spell) {
      kpiRows.push(['Racha de lluvia más prolongada', 'Racha de lluvia', `${kpis.longest_wet_spell.duration_days} días seguidos (${kpis.longest_wet_spell.total_rain_mm} mm)`, `${kpis.longest_wet_spell.start_date} a ${kpis.longest_wet_spell.end_date}`]);
    }
    if (kpis.most_copious_wet_spell) {
      kpiRows.push(['Racha de lluvia más copiosa', 'Racha de lluvia', `${kpis.most_copious_wet_spell.total_rain_mm} mm acumulados (${kpis.most_copious_wet_spell.duration_days} días)`, `${kpis.most_copious_wet_spell.start_date} a ${kpis.most_copious_wet_spell.end_date}`]);
    }
    if (kpis.longest_dry_spell) {
      kpiRows.push(['Racha seca más prolongada', 'Racha seca', `${kpis.longest_dry_spell.duration_days} días sin lluvia (<0,2 mm)`, `${kpis.longest_dry_spell.start_date} a ${kpis.longest_dry_spell.end_date}`]);
    }
    if (kpis.longest_foehn_spell) {
      kpiRows.push(['Surada / Foehn más persistente', 'Surada persistente', `${kpis.longest_foehn_spell.duration_days} días seguidos (racha ${kpis.longest_foehn_spell.peak_value} km/h)`, `${kpis.longest_foehn_spell.start_date} a ${kpis.longest_foehn_spell.end_date}`]);
    }

    const metaRows = [
      ['Clave', 'Información'],
      ['Título', 'Catálogo cronológico de episodios climáticos extremos de Riotuerto (2022–2026)'],
      ['Estación', 'Barrio de Arriba, Riotuerto (Cantabria, 115 m s. n. m.)'],
      ['Criterios de detección', 'Adaptación local de normas OMM / AEMET para Riotuerto'],
      ['Total de episodios catalogados', episodes.length],
      ['Fecha de exportación', new Date().toISOString()]
    ];

    exportWorkbookToXLSX({
      'Episodios_Extremos': rows,
      'Criterios_Deteccion': critRows,
      'Hitos_Historicos': kpiRows,
      'Metadatos': metaRows
    }, 'meteoriotuerto_catalogo_episodios_extremos_2022_2026.xlsx');
  }

  function exportWaterBalanceToExcel(comp) {
    if (!comp || !comp.water_balance_comparison) return;
    const wbc = comp.water_balance_comparison;
    const yearsData = wbc.years || {};

    const summaryHeaders = [
      'Año', 'Estado', 'Lluvia total (mm)', 'Evapotranspiración ET₀ (mm)',
      'Balance neto P - ET₀ (mm)', 'Balance estival JJA (mm)',
      'Días déficit (P < ET₀)', 'Días recarga (P ≥ ET₀)',
      'Mes mayor déficit', 'Déficit mes (mm)',
      'Mes mayor superávit', 'Superávit mes (mm)'
    ];
    const summaryRows = [summaryHeaders];
    Object.keys(yearsData).sort().forEach((y) => {
      const yd = yearsData[y];
      summaryRows.push([
        Number(y),
        y === '2026' ? 'Provisional' : 'Consolidado',
        yd.rain_total_mm,
        yd.eto_total_mm,
        yd.water_balance_mm,
        yd.summer_balance_mm,
        yd.deficit_days,
        yd.surplus_days,
        yd.driest_month,
        yd.driest_month_mm,
        yd.wettest_month,
        yd.wettest_month_mm
      ]);
    });
    summaryRows.push([
      'Media ref. (2022–2025)',
      'Referencia interna',
      comp.reference_baseline?.mean_annual_rain_mm,
      wbc.mean_annual_eto_mm,
      wbc.mean_annual_water_balance_mm,
      wbc.mean_summer_balance_mm,
      '—',
      '—',
      'Julio',
      -77.3,
      'Noviembre',
      240.6
    ]);

    const mHeaders = ['Año', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic', 'Total Anual (mm)'];
    const etoRows = [mHeaders];
    const etoMatrix = comp.monthly_matrices?.eto_total || {};
    Object.keys(etoMatrix).sort().forEach((y) => {
      const vals = etoMatrix[y] || [];
      const tot = yearsData[y]?.eto_total_mm;
      etoRows.push([Number(y), ...vals, tot]);
    });
    if (wbc.monthly_baseline_eto) {
      etoRows.push(['Media ref. (2022–2025)', ...wbc.monthly_baseline_eto, wbc.mean_annual_eto_mm]);
    }

    const wbRows = [mHeaders];
    const wbMatrix = comp.monthly_matrices?.water_balance || {};
    Object.keys(wbMatrix).sort().forEach((y) => {
      const vals = wbMatrix[y] || [];
      const tot = yearsData[y]?.water_balance_mm;
      wbRows.push([Number(y), ...vals, tot]);
    });
    if (wbc.monthly_baseline_water_balance) {
      wbRows.push(['Media ref. (2022–2025)', ...wbc.monthly_baseline_water_balance, wbc.mean_annual_water_balance_mm]);
    }

    const metaRows = [
      ['Clave', 'Información'],
      ['Título', 'Balance Hídrico del Suelo y Evapotranspiración de Referencia (ET0) de Riotuerto (2022–2026)'],
      ['Estación', 'Barrio de Arriba, Riotuerto (Cantabria, 115 m s. n. m.)'],
      ['Coordenadas', '43.341° N, 3.670° W (Cuenca del río Covadal / Miera)'],
      ['Metodología', wbc.methodology || 'FAO-56 Hargreaves-Samani (1985)'],
      ['Formulación ET0', 'ET0 = 0.0023 * Ra_eq * (Tmean + 17.8) * sqrt(Tmax - Tmin)'],
      ['Diagnóstico agroclimático', wbc.agroclimatic_assessment || ''],
      ['Periodo de referencia interna', '2022–2025 (4 años naturales cerrados y consolidados)'],
      ['Fecha de exportación', new Date().toISOString()]
    ];

    exportWorkbookToXLSX({
      'Resumen_Anual': summaryRows,
      'Matriz_Mensual_ET0': etoRows,
      'Matriz_Mensual_Balance': wbRows,
      'Metodologia_FAO56': metaRows
    }, 'meteoriotuerto_balance_hidrico_2022_2026.xlsx');
  }

  /* ------------------------------------------------------------------------
   * VISTA 3: EXPLORADOR DE DATOS HISTÓRICOS
   * ------------------------------------------------------------------------ */
  async function renderExplorador() {
    await Promise.all([ensureIndexLoaded(), ensureAllAlmanacsLoaded()]);
    const container = document.getElementById('view-explorador');
    const maxObsDate = STATE.cache.index?.series_overview?.last_consolidated_date || '2026-12-31';
    if (!STATE.explorer.dateTo) {
      STATE.explorer.dateTo = maxObsDate;
    }

    const varOptionsHtml = Object.entries(EXPLORER_VARIABLES).map(([k, v]) => {
      const sel = STATE.explorer.variable === k ? 'selected' : '';
      return `<option value="${k}" ${sel}>${escapeHtml(v.label)} (${v.unit})</option>`;
    }).join('');

    // EVO-036: Opciones para la 2ª variable en modo comparativo dual
    const var2OptionsHtml = [
      `<option value="none" ${STATE.explorer.variable2 === 'none' ? 'selected' : ''}>Desactivada (sin 2ª variable)</option>`,
      ...Object.entries(EXPLORER_VARIABLES).map(([k, v]) => {
        const sel = STATE.explorer.variable2 === k ? 'selected' : '';
        return `<option value="${k}" ${sel}>${escapeHtml(v.label)} (${v.unit})</option>`;
      }),
    ].join('');

    container.innerHTML = `
      <header class="editorial-masthead editorial-hero" aria-label="Cabecera editorial del explorador de series">
        <div class="editorial-masthead-kicker">
          ${getMeteoIcon('fleuron')} METEORIOTUERTO · EXPLORADOR DE SERIES DIARIAS Y MATRIZ MULTIANUAL
        </div>
        <h2 id="explorador-heading" class="editorial-masthead-title editorial-title">Explorador interactivo del registro histórico (2022–2026)</h2>
        <p class="editorial-masthead-meta editorial-lead">
          Consulte, filtre y descargue las observaciones diarias y mensuales registradas por MeteoRiotuerto.
          Puede acotar cualquier periodo temporal, superponer series interanuales sobre el ciclo anual,
          comparar dos variables con doble escala Y, aislar episodios extremos y exportar los registros resultantes.
        </p>
      </header>

      <form id="explorer-form" class="controls-toolbar" onsubmit="return false;">
        <div class="control-group">
          <label for="exp-var">Variable meteorológica</label>
          <select id="exp-var" class="form-select">${varOptionsHtml}</select>
        </div>
        <div class="control-group">
          <label for="exp-mode">Modo del gráfico</label>
          <select id="exp-mode" class="form-select">
            <option value="single" ${STATE.explorer.chartMode === 'single' ? 'selected' : ''}>📈 Cronológico continuo (1 serie)</option>
            <option value="multiannual" ${STATE.explorer.chartMode === 'multiannual' ? 'selected' : ''}>🗓️ Superposición multianual (2022–2026)</option>
            <option value="dual" ${STATE.explorer.chartMode === 'dual' ? 'selected' : ''}>⚖️ Doble variable (Eje secundario)</option>
          </select>
        </div>
        <div class="control-group" id="exp-group-var2" style="${STATE.explorer.chartMode === 'dual' ? '' : 'display:none;'}">
          <label for="exp-var2">2ª Variable comparada</label>
          <select id="exp-var2" class="form-select">${var2OptionsHtml}</select>
        </div>
        <div class="control-group">
          <label for="exp-year">Filtro rápido de año</label>
          <select id="exp-year" class="form-select">
            <option value="all" ${STATE.explorer.yearFilter === 'all' ? 'selected' : ''}>Toda la serie (2022–2026)</option>
            <option value="2026" ${STATE.explorer.yearFilter === '2026' ? 'selected' : ''}>2026 (Provisional)</option>
            <option value="2025" ${STATE.explorer.yearFilter === '2025' ? 'selected' : ''}>2025</option>
            <option value="2024" ${STATE.explorer.yearFilter === '2024' ? 'selected' : ''}>2024</option>
            <option value="2023" ${STATE.explorer.yearFilter === '2023' ? 'selected' : ''}>2023</option>
            <option value="2022" ${STATE.explorer.yearFilter === '2022' ? 'selected' : ''}>2022</option>
          </select>
        </div>
        <div class="control-group">
          <label for="exp-from">Desde fecha</label>
          <input type="date" id="exp-from" class="form-input" value="${STATE.explorer.dateFrom}" min="2022-01-01" max="${maxObsDate}">
        </div>
        <div class="control-group">
          <label for="exp-to">Hasta fecha</label>
          <input type="date" id="exp-to" class="form-input" value="${STATE.explorer.dateTo}" min="2022-01-01" max="${maxObsDate}">
        </div>
        <div class="control-group">
          <label for="exp-episode">Filtro de umbral / episodio</label>
          <select id="exp-episode" class="form-select">
            <option value="all">Todos los registros válidos</option>
            <option value="frost">Días de helada (T. mín. ≤ 0 °C)</option>
            <option value="heat30">Días de calor (T. máx. ≥ 30 °C)</option>
            <option value="heat35">Calor intenso (T. máx. ≥ 35 °C)</option>
            <option value="tropical">Noches tropicales (T. mín. ≥ 20 °C)</option>
            <option value="rain02">Días con lluvia (≥ 0,2 mm)</option>
            <option value="rain10">Lluvia abundante (≥ 10 mm)</option>
            <option value="rain30">Lluvia muy fuerte (≥ 30 mm)</option>
            <option value="wind40">Viento fuerte (Racha ≥ 40 km/h)</option>
            <option value="wind60">Temporal de viento (Racha ≥ 60 km/h)</option>
            <option value="foehn">Patrones compatibles con «surada» / efecto Foehn</option>
          </select>
        </div>
        <div class="control-group">
          <label for="exp-agg">Resolución gráfica</label>
          <select id="exp-agg" class="form-select">
            <option value="daily" ${STATE.explorer.aggregation === 'daily' ? 'selected' : ''}>Serie diaria</option>
            <option value="monthly" ${STATE.explorer.aggregation === 'monthly' ? 'selected' : ''}>Agregación mensual</option>
          </select>
        </div>
      </form>

      <div id="explorer-kpis" class="kpi-grid"></div>

      <div id="explorer-chart-panel" class="chart-panel" style="margin-bottom:28px">
        <div class="chart-panel-header">
          <div>
            <h3 id="explorer-chart-title" class="chart-panel-title">Serie temporal</h3>
            <p id="explorer-chart-sub" class="chart-panel-subtitle"></p>
          </div>
          <div class="btn-group">
            <button type="button" id="btn-exp-xlsx" class="btn btn-excel">${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar a Excel (.xlsx)</button>
            <button type="button" id="btn-exp-csv" class="btn">⬇ Exportar (CSV)</button>
            <button type="button" id="btn-exp-json" class="btn">⬇ Exportar (JSON)</button>
            ${renderChartExportBtn('chart-explorer-main', 'Serie temporal')}
          </div>
        </div>
        <div class="chart-canvas-wrap tall">
          <canvas id="chart-explorer-main" role="img" aria-label="Serie temporal interactiva del explorador" aria-describedby="chart-explorer-main-a11y-desc"></canvas>
        </div>
      </div>

      <div id="explorer-single-day-card" class="explorer-single-day-card" hidden aria-live="polite"></div>

      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">Tabla de registros diarios filtrados</h3>
            <p id="explorer-table-summary" class="section-subtitle"></p>
          </div>
          <div class="btn-group">
            <button type="button" id="btn-exp-prev" class="btn">← Anterior</button>
            <span id="exp-page-indicator" class="mono" style="align-self:center;padding:0 10px;font-size:0.85rem"></span>
            <button type="button" id="btn-exp-next" class="btn">Siguiente →</button>
          </div>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Registros diarios de variables meteorológicas según los filtros aplicados</caption>
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col" class="num">T. media (°C)</th>
                <th scope="col" class="num">T. máx. (°C)</th>
                <th scope="col" class="num">T. mín. (°C)</th>
                <th scope="col" class="num">Amplitud (°C)</th>
                <th scope="col" class="num">Lluvia (mm)</th>
                <th scope="col" class="num">Viento med. (km/h)</th>
                <th scope="col" class="num">Racha máx. (km/h)</th>
                <th scope="col" class="num">Humedad (%)</th>
                <th scope="col" class="num">Presión (hPa)</th>
              </tr>
            </thead>
            <tbody id="explorer-table-body"></tbody>
          </table>
        </div>
      </section>

      <!-- Viñeta de remate tipográfico (EVO-047) -->
      <div class="meteo-vignette" aria-hidden="true">${getMeteoIcon('fleuron', { className: 'meteo-icon-vignette' })}</div>
    `;

    const updateFromControls = (resetPage = true) => {
      STATE.explorer.variable = document.getElementById('exp-var').value;
      STATE.explorer.chartMode = document.getElementById('exp-mode').value;
      STATE.explorer.variable2 = document.getElementById('exp-var2')?.value || 'none';
      STATE.explorer.dateFrom = document.getElementById('exp-from').value || '2022-01-01';
      STATE.explorer.dateTo = document.getElementById('exp-to').value || maxObsDate;
      STATE.explorer.episodeFilter = document.getElementById('exp-episode').value;
      STATE.explorer.aggregation = document.getElementById('exp-agg').value;

      const grp2 = document.getElementById('exp-group-var2');
      if (grp2) grp2.style.display = STATE.explorer.chartMode === 'dual' ? '' : 'none';

      if (resetPage) STATE.explorer.page = 1;
      refreshExplorerResults();
    };

    document.getElementById('exp-mode')?.addEventListener('change', (e) => {
      const mode = e.target.value;
      STATE.explorer.chartMode = mode;
      const grp2 = document.getElementById('exp-group-var2');
      if (grp2) grp2.style.display = mode === 'dual' ? '' : 'none';
      if (mode === 'dual' && (!STATE.explorer.variable2 || STATE.explorer.variable2 === 'none')) {
        STATE.explorer.variable2 = STATE.explorer.variable === 'rain_daily' ? 'temp_mean' : 'rain_daily';
        const v2Sel = document.getElementById('exp-var2');
        if (v2Sel) v2Sel.value = STATE.explorer.variable2;
      }
      updateFromControls(true);
    });

    document.getElementById('exp-year').addEventListener('change', (e) => {
      const val = e.target.value;
      STATE.explorer.yearFilter = val;
      if (val === 'all') {
        document.getElementById('exp-from').value = '2022-01-01';
        document.getElementById('exp-to').value = maxObsDate;
      } else if (val === '2026') {
        document.getElementById('exp-from').value = '2026-01-01';
        document.getElementById('exp-to').value = maxObsDate;
      } else {
        document.getElementById('exp-from').value = `${val}-01-01`;
        document.getElementById('exp-to').value = `${val}-12-31`;
      }
      updateFromControls(true);
    });

    ['exp-var', 'exp-var2', 'exp-from', 'exp-to', 'exp-episode', 'exp-agg'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => updateFromControls(true));
    });

    document.getElementById('btn-exp-prev')?.addEventListener('click', () => {
      if (STATE.explorer.page > 1) {
        STATE.explorer.page -= 1;
        refreshExplorerResults(false);
      }
    });
    document.getElementById('btn-exp-next')?.addEventListener('click', () => {
      STATE.explorer.page += 1;
      refreshExplorerResults(false);
    });

    refreshExplorerResults(true);
  }

  function getFilteredExplorerRows() {
    const rows = [];
    const years = Object.keys(STATE.cache.almanacs).map(Number).sort((a, b) => a - b);
    const { dateFrom, dateTo, episodeFilter } = STATE.explorer;

    years.forEach((y) => {
      const ds = STATE.cache.almanacs[y].daily_series;
      ds.dates.forEach((d, i) => {
        if (d < dateFrom || d > dateTo) return;
        const rec = {
          date: d,
          year: y,
          month: d.slice(0, 7),
          temp_mean: ds.temp_mean[i],
          temp_max: ds.temp_max[i],
          temp_min: ds.temp_min[i],
          temp_amp: ds.temp_amp[i],
          rain_daily: ds.rain_daily[i],
          wind_speed: ds.wind_speed[i],
          wind_gust: ds.wind_gust[i],
          humidity_mean: ds.humidity_mean[i],
          pressure_rel: ds.pressure_rel[i],
          solar_max: ds.solar_max[i],
          foehn_flag: ds.foehn_flag ? ds.foehn_flag[i] : 0,
        };
        if (rec.temp_mean === null && rec.rain_daily === null) return;

        if (episodeFilter === 'frost' && !(rec.temp_min !== null && rec.temp_min <= 0)) return;
        if (episodeFilter === 'heat30' && !(rec.temp_max !== null && rec.temp_max >= 30)) return;
        if (episodeFilter === 'heat35' && !(rec.temp_max !== null && rec.temp_max >= 35)) return;
        if (episodeFilter === 'tropical' && !(rec.temp_min !== null && rec.temp_min >= 20)) return;
        if (episodeFilter === 'rain02' && !(rec.rain_daily !== null && rec.rain_daily >= 0.2)) return;
        if (episodeFilter === 'rain10' && !(rec.rain_daily !== null && rec.rain_daily >= 10)) return;
        if (episodeFilter === 'rain30' && !(rec.rain_daily !== null && rec.rain_daily >= 30)) return;
        if (episodeFilter === 'wind40' && !(rec.wind_gust !== null && rec.wind_gust >= 40)) return;
        if (episodeFilter === 'wind60' && !(rec.wind_gust !== null && rec.wind_gust >= 60)) return;
        if (episodeFilter === 'foehn' && rec.foehn_flag !== 1) return;

        rows.push(rec);
      });
    });

    return rows;
  }

  function refreshExplorerResults(redrawChart = true) {
    const rows = getFilteredExplorerRows();
    const vKey = STATE.explorer.variable;
    const vMeta = EXPLORER_VARIABLES[vKey];
    const validRows = rows.filter((r) => r[vKey] !== null && r[vKey] !== undefined);

    let maxRec = null;
    let minRec = null;
    let sumVal = 0;

    validRows.forEach((r) => {
      const val = r[vKey];
      sumVal += val;
      if (!maxRec || val > maxRec[vKey]) maxRec = r;
      if (!minRec || val < minRec[vKey]) minRec = r;
    });

    const meanVal = validRows.length > 0 ? sumVal / validRows.length : null;

    const isSingleDay = rows.length === 1 && STATE.explorer.chartMode !== 'multiannual';

    const kpiBox = document.getElementById('explorer-kpis');
    if (kpiBox) {
      kpiBox.hidden = isSingleDay;
      if (isSingleDay) {
        kpiBox.innerHTML = '';
      } else if (STATE.explorer.chartMode === 'multiannual') {
        kpiBox.innerHTML = `
          <div class="kpi-card accent-forest">
            <div class="kpi-label">Modo activo</div>
            <div class="kpi-value">5 <span class="kpi-unit">años</span></div>
            <div class="kpi-meta">Superposición multianual (2022–2026)</div>
          </div>
          <div class="kpi-card accent-rain">
            <div class="kpi-label">Variable comparada</div>
            <div class="kpi-value" style="font-size:1.1rem;padding:6px 0;">${escapeHtml(vMeta.label)}</div>
            <div class="kpi-meta">Unidad: ${vMeta.unit} · Agregación: ${vMeta.agg === 'sum' ? 'Suma acumulada' : 'Media'}</div>
          </div>
          <div class="kpi-card accent-heat">
            <div class="kpi-label">Máximo absoluto en la serie</div>
            <div class="kpi-value">${maxRec ? fmtNum(maxRec[vKey], vMeta.dec) : '—'} <span class="kpi-unit">${vMeta.unit}</span></div>
            <div class="kpi-meta">${maxRec ? `${fmtDateES(maxRec.date)} (${maxRec.year})` : 'Sin registros'}</div>
          </div>
          <div class="kpi-card accent-cold">
            <div class="kpi-label">Mínimo absoluto en la serie</div>
            <div class="kpi-value">${minRec ? fmtNum(minRec[vKey], vMeta.dec) : '—'} <span class="kpi-unit">${vMeta.unit}</span></div>
            <div class="kpi-meta">${minRec ? `${fmtDateES(minRec.date)} (${minRec.year})` : 'Sin registros'}</div>
          </div>
        `;
      } else if (STATE.explorer.chartMode === 'dual' && STATE.explorer.variable2 && STATE.explorer.variable2 !== 'none') {
        const v2Key = STATE.explorer.variable2;
        const v2Meta = EXPLORER_VARIABLES[v2Key];
        const v2Valid = rows.filter((r) => r[v2Key] !== null && r[v2Key] !== undefined);
        let v2Sum = 0;
        let v2Max = null;
        let v2Min = null;
        v2Valid.forEach((r) => {
          const val = r[v2Key];
          v2Sum += val;
          if (!v2Max || val > v2Max[v2Key]) v2Max = r;
          if (!v2Min || val < v2Min[v2Key]) v2Min = r;
        });
        const v2Mean = v2Valid.length > 0 ? v2Sum / v2Valid.length : null;
        kpiBox.innerHTML = `
          <div class="kpi-card accent-forest">
            <div class="kpi-label">Jornadas observadas</div>
            <div class="kpi-value">${fmtNum(validRows.length, 0)} <span class="kpi-unit">${validRows.length === 1 ? 'día' : 'días'}</span></div>
            <div class="kpi-meta">Periodo: ${fmtDateES(STATE.explorer.dateFrom, false)} a ${fmtDateES(STATE.explorer.dateTo, false)}</div>
          </div>
          <div class="kpi-card accent-rain">
            <div class="kpi-label">Eje izq.: ${escapeHtml(vMeta.label)}</div>
            <div class="kpi-value">${fmtNum(vMeta.agg === 'sum' ? sumVal : meanVal, vMeta.dec)} <span class="kpi-unit">${vMeta.unit}</span></div>
            <div class="kpi-meta">${vMeta.agg === 'sum' ? 'Total acumulado' : 'Media diaria'} · Máx: ${maxRec ? fmtNum(maxRec[vKey], vMeta.dec) : '—'}</div>
          </div>
          <div class="kpi-card accent-heat">
            <div class="kpi-label">Eje der.: ${escapeHtml(v2Meta.label)}</div>
            <div class="kpi-value">${fmtNum(v2Meta.agg === 'sum' ? v2Sum : v2Mean, v2Meta.dec)} <span class="kpi-unit">${v2Meta.unit}</span></div>
            <div class="kpi-meta">${v2Meta.agg === 'sum' ? 'Total acumulado' : 'Media diaria'} · Máx: ${v2Max ? fmtNum(v2Max[v2Key], v2Meta.dec) : '—'}</div>
          </div>
          <div class="kpi-card accent-cold">
            <div class="kpi-label">Modo superpuesto dual</div>
            <div class="kpi-value" style="font-size:1.1rem;padding:6px 0;">Doble escala Y</div>
            <div class="kpi-meta">Eje primario vs secundario</div>
          </div>
        `;
      } else {
        kpiBox.innerHTML = `
          <div class="kpi-card accent-forest">
            <div class="kpi-label">Jornadas en la selección</div>
            <div class="kpi-value">${fmtNum(validRows.length, 0)} <span class="kpi-unit">${validRows.length === 1 ? 'día' : 'días'}</span></div>
            <div class="kpi-meta">Periodo: ${fmtDateES(STATE.explorer.dateFrom, false)} a ${fmtDateES(STATE.explorer.dateTo, false)}</div>
          </div>
          <div class="kpi-card accent-rain">
            <div class="kpi-label">${vMeta.agg === 'sum' ? 'Total acumulado del periodo' : 'Promedio del periodo'}</div>
            <div class="kpi-value">${fmtNum(vMeta.agg === 'sum' ? sumVal : meanVal, vMeta.dec)} <span class="kpi-unit">${vMeta.unit}</span></div>
            <div class="kpi-meta">${vMeta.agg === 'sum' ? `Media por día seleccionado: ${fmtNum(meanVal, 1)} ${vMeta.unit}` : escapeHtml(vMeta.label)}</div>
          </div>
          <div class="kpi-card accent-heat">
            <div class="kpi-label">Máximo en la selección</div>
            <div class="kpi-value">${maxRec ? fmtNum(maxRec[vKey], vMeta.dec) : '—'} <span class="kpi-unit">${vMeta.unit}</span></div>
            <div class="kpi-meta">${maxRec ? `Registrado el ${fmtDateES(maxRec.date)}` : 'Sin registros'}</div>
          </div>
          <div class="kpi-card accent-cold">
            <div class="kpi-label">Mínimo en la selección</div>
            <div class="kpi-value">${minRec ? fmtNum(minRec[vKey], vMeta.dec) : '—'} <span class="kpi-unit">${vMeta.unit}</span></div>
            <div class="kpi-meta">${minRec ? `Registrado el ${fmtDateES(minRec.date)}` : 'Sin registros'}</div>
          </div>
        `;
      }
    }

    const chartPanel = document.getElementById('explorer-chart-panel');
    if (chartPanel) {
      chartPanel.hidden = isSingleDay;
    }

    if (isSingleDay) {
      destroyChartsInPrefix('explorer_main');
    } else if (redrawChart) {
      const pal = chartPalette();
      const isDark = STATE.theme === 'dark';
      const titleEl = document.getElementById('explorer-chart-title');
      const subEl = document.getElementById('explorer-chart-sub');

      if (STATE.explorer.chartMode === 'multiannual') {
        const availableYears = getAvailableYears();
        if (titleEl) titleEl.textContent = `Comparativa multianual: ${vMeta.label} (${vMeta.unit})`;
        if (subEl) subEl.textContent = `Superposición interanual (2022–2026) sobre el ciclo anual · Haga clic en la leyenda para activar/desactivar años`;

        const YEAR_COLORS = {
          2022: { stroke: isDark ? '#60a5fa' : '#2563eb', fill: 'rgba(37, 99, 235, 0.15)' },
          2023: { stroke: isDark ? '#34d399' : '#059669', fill: 'rgba(5, 150, 105, 0.15)' },
          2024: { stroke: isDark ? '#f87171' : '#dc2626', fill: 'rgba(220, 38, 38, 0.15)' },
          2025: { stroke: isDark ? '#c084fc' : '#7c3aed', fill: 'rgba(124, 58, 237, 0.15)' },
          2026: { stroke: isDark ? '#fbbf24' : '#d97706', fill: 'rgba(217, 119, 6, 0.15)' },
        };

        if (STATE.explorer.aggregation === 'monthly') {
          const labels = MONTH_SHORT_ES;
          const datasets = availableYears.map((yr) => {
            const yrRows = rows.filter((r) => r.year === yr && r[vKey] !== null);
            const byM = {};
            yrRows.forEach((r) => {
              const m = parseInt(r.month.split('-')[1], 10);
              if (!byM[m]) byM[m] = [];
              byM[m].push(r[vKey]);
            });
            const data = [];
            for (let m = 1; m <= 12; m++) {
              const arr = byM[m];
              if (!arr || arr.length === 0) {
                data.push(null);
              } else if (vMeta.agg === 'sum') {
                data.push(Number(arr.reduce((a, b) => a + b, 0).toFixed(1)));
              } else if (vMeta.agg === 'max') {
                data.push(Number(Math.max(...arr).toFixed(1)));
              } else if (vMeta.agg === 'min') {
                data.push(Number(Math.min(...arr).toFixed(1)));
              } else {
                data.push(Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)));
              }
            }
            const col = YEAR_COLORS[yr] || { stroke: '#94a3b8', fill: 'rgba(148, 163, 184, 0.15)' };
            return {
              label: `${yr}`,
              a11yAgg: vMeta.agg === 'sum' ? 'sum' : undefined,
              data,
              borderColor: col.stroke,
              backgroundColor: vMeta.type === 'bar' ? col.fill : 'transparent',
              borderWidth: yr === 2026 ? 2.5 : 2,
              borderDash: yr === 2026 ? [4, 4] : undefined,
              pointRadius: 3,
              fill: false,
              tension: 0.15,
            };
          });

          createChart('explorer_main', 'chart-explorer-main', {
            type: vMeta.type === 'bar' ? 'bar' : 'line',
            data: { labels, datasets },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              interaction: { mode: 'index', intersect: false },
              plugins: {
                legend: { display: true, labels: { color: pal.text, usePointStyle: true, boxWidth: 10 } },
                tooltip: {
                  callbacks: {
                    label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y !== null ? fmtNum(ctx.parsed.y, vMeta.dec) + ' ' + vMeta.unit : 'Sin dato'}`,
                  },
                },
              },
              scales: {
                x: { ticks: { color: pal.text }, grid: { color: pal.grid } },
                y: {
                  title: { display: true, text: `${vMeta.label} (${vMeta.unit})`, color: pal.text },
                  ticks: { color: pal.text },
                  grid: { color: pal.grid },
                },
              },
            },
          });
        } else {
          // Daily: Eje de 366 días (1 ene a 31 dic)
          const daysTemplate = [];
          const labelDisplay = [];
          const sampleDaysInMonth = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
          sampleDaysInMonth.forEach((maxD, mIdx) => {
            const mStr = String(mIdx + 1).padStart(2, '0');
            for (let d = 1; d <= maxD; d++) {
              const dStr = String(d).padStart(2, '0');
              daysTemplate.push(`${mStr}-${dStr}`);
              labelDisplay.push(`${d} ${MONTH_SHORT_ES[mIdx].toLowerCase()}`);
            }
          });

          const datasets = availableYears.map((yr) => {
            const yrRows = rows.filter((r) => r.year === yr);
            const mapByDay = {};
            yrRows.forEach((r) => {
              const mmdd = r.date.slice(5);
              if (r[vKey] !== null && r[vKey] !== undefined) {
                mapByDay[mmdd] = r[vKey];
              }
            });
            const data = daysTemplate.map((mmdd) => (mapByDay[mmdd] !== undefined ? mapByDay[mmdd] : null));
            const col = YEAR_COLORS[yr] || { stroke: '#94a3b8', fill: 'rgba(148, 163, 184, 0.15)' };
            return {
              label: `${yr}`,
              a11yAgg: vMeta.agg === 'sum' ? 'sum' : undefined,
              data,
              borderColor: col.stroke,
              backgroundColor: 'transparent',
              borderWidth: yr === 2026 ? 2.5 : 1.8,
              borderDash: yr === 2026 ? [4, 3] : undefined,
              pointRadius: 0,
              pointHoverRadius: 4,
              fill: false,
              tension: 0.1,
            };
          });

          createChart('explorer_main', 'chart-explorer-main', {
            type: 'line',
            data: { labels: labelDisplay, datasets },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              interaction: { mode: 'index', intersect: false },
              plugins: {
                legend: { display: true, labels: { color: pal.text, usePointStyle: true, boxWidth: 10 } },
                tooltip: {
                  callbacks: {
                    title: (items) => (items.length ? `Día ${items[0].label}` : ''),
                    label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y !== null ? fmtNum(ctx.parsed.y, vMeta.dec) + ' ' + vMeta.unit : 'Sin dato'}`,
                  },
                },
              },
              scales: {
                x: {
                  ticks: {
                    color: pal.text,
                    maxTicksLimit: 12,
                    callback: function (val) {
                      return labelDisplay[val] || '';
                    },
                  },
                  grid: { color: pal.grid },
                },
                y: {
                  title: { display: true, text: `${vMeta.label} (${vMeta.unit})`, color: pal.text },
                  ticks: { color: pal.text },
                  grid: { color: pal.grid },
                },
              },
            },
          });
        }
      } else if (STATE.explorer.chartMode === 'dual' && STATE.explorer.variable2 && STATE.explorer.variable2 !== 'none') {
        const v2Key = STATE.explorer.variable2;
        const v2Meta = EXPLORER_VARIABLES[v2Key];
        if (titleEl) titleEl.textContent = `${vMeta.label} vs. ${v2Meta.label}`;
        if (subEl) subEl.textContent = `Superposición simultánea de 2 variables con doble escala (eje izq.: ${vMeta.unit} / eje der.: ${v2Meta.unit}) · ${validRows.length} días`;

        let chartLabels = [];
        let chartValues1 = [];
        let chartValues2 = [];

        if (STATE.explorer.aggregation === 'monthly') {
          const byMonth = {};
          validRows.forEach((r) => {
            if (!byMonth[r.month]) byMonth[r.month] = { v1: [], v2: [] };
            if (r[vKey] !== null) byMonth[r.month].v1.push(r[vKey]);
            if (r[v2Key] !== null) byMonth[r.month].v2.push(r[v2Key]);
          });
          chartLabels = Object.keys(byMonth).sort();
          chartValues1 = chartLabels.map((m) => {
            const arr = byMonth[m].v1;
            if (!arr.length) return null;
            if (vMeta.agg === 'sum') return Number(arr.reduce((a, b) => a + b, 0).toFixed(1));
            if (vMeta.agg === 'max') return Number(Math.max(...arr).toFixed(1));
            if (vMeta.agg === 'min') return Number(Math.min(...arr).toFixed(1));
            return Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1));
          });
          chartValues2 = chartLabels.map((m) => {
            const arr = byMonth[m].v2;
            if (!arr.length) return null;
            if (v2Meta.agg === 'sum') return Number(arr.reduce((a, b) => a + b, 0).toFixed(1));
            if (v2Meta.agg === 'max') return Number(Math.max(...arr).toFixed(1));
            if (v2Meta.agg === 'min') return Number(Math.min(...arr).toFixed(1));
            return Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1));
          });
        } else {
          chartLabels = validRows.map((r) => r.date);
          chartValues1 = validRows.map((r) => r[vKey]);
          chartValues2 = validRows.map((r) => r[v2Key]);
        }

        createChart('explorer_main', 'chart-explorer-main', {
          data: {
            labels: chartLabels,
            datasets: [
              {
                type: vMeta.type,
                label: `${vMeta.label} (${vMeta.unit})`,
                data: chartValues1,
                yAxisID: 'y',
                borderColor: vMeta.color,
                backgroundColor: vMeta.type === 'bar' ? pal.rainBar : pal.forestFill,
                borderWidth: vMeta.type === 'bar' ? 1 : 1.8,
                pointRadius: validRows.length > 120 && STATE.explorer.aggregation === 'daily' ? 0 : 2.5,
                fill: vMeta.type === 'line' && v2Meta.type !== 'line',
                tension: 0.15,
                order: 2,
              },
              {
                type: v2Meta.type,
                label: `${v2Meta.label} (${v2Meta.unit})`,
                data: chartValues2,
                yAxisID: 'y1',
                borderColor: v2Meta.color,
                backgroundColor: v2Meta.type === 'bar' ? (pal.ampBand || 'rgba(251, 146, 60, 0.3)') : 'transparent',
                borderWidth: v2Meta.type === 'bar' ? 1 : 2,
                borderDash: vMeta.type === 'line' && v2Meta.type === 'line' ? [4, 4] : undefined,
                pointRadius: validRows.length > 120 && STATE.explorer.aggregation === 'daily' ? 0 : 2.5,
                fill: false,
                tension: 0.15,
                order: 1,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
              legend: { display: true, labels: { color: pal.text, usePointStyle: true } },
            },
            scales: {
              x: { ticks: { color: pal.text, maxTicksLimit: 14 }, grid: { color: pal.grid } },
              y: {
                position: 'left',
                title: { display: true, text: `${vMeta.label} (${vMeta.unit})`, color: pal.text },
                ticks: { color: pal.text },
                grid: { color: pal.grid },
              },
              y1: {
                position: 'right',
                title: { display: true, text: `${v2Meta.label} (${v2Meta.unit})`, color: pal.text },
                ticks: { color: pal.text },
                grid: { drawOnChartArea: false },
              },
            },
          },
        });
      } else {
        // Single variable
        if (titleEl) titleEl.textContent = `${vMeta.label} (${vMeta.unit})`;
        if (subEl) subEl.textContent = `${validRows.length} días con observación entre ${fmtDateES(STATE.explorer.dateFrom, false)} y ${fmtDateES(STATE.explorer.dateTo, false)}`;

        let chartLabels = [];
        let chartValues = [];

        if (STATE.explorer.aggregation === 'monthly') {
          const byMonth = {};
          validRows.forEach((r) => {
            if (!byMonth[r.month]) byMonth[r.month] = [];
            byMonth[r.month].push(r[vKey]);
          });
          chartLabels = Object.keys(byMonth).sort();
          chartValues = chartLabels.map((m) => {
            const arr = byMonth[m];
            if (vMeta.agg === 'sum') return Number(arr.reduce((a, b) => a + b, 0).toFixed(1));
            if (vMeta.agg === 'max') return Number(Math.max(...arr).toFixed(1));
            if (vMeta.agg === 'min') return Number(Math.min(...arr).toFixed(1));
            return Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1));
          });
        } else {
          chartLabels = validRows.map((r) => r.date);
          chartValues = validRows.map((r) => r[vKey]);
        }

        createChart('explorer_main', 'chart-explorer-main', {
          type: vMeta.type,
          data: {
            labels: chartLabels,
            datasets: [
              {
                label: `${vMeta.label} (${vMeta.unit})`,
                data: chartValues,
                borderColor: vMeta.color,
                backgroundColor: vMeta.type === 'bar' ? pal.rainBar : pal.forestFill,
                borderWidth: vMeta.type === 'bar' ? 1 : 1.5,
                pointRadius: validRows.length > 120 && STATE.explorer.aggregation === 'daily' ? 0 : 2.5,
                fill: vMeta.type === 'line',
                tension: 0.15,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: { legend: { labels: { color: pal.text } } },
            scales: {
              x: { ticks: { color: pal.text, maxTicksLimit: 14 }, grid: { color: pal.grid } },
              y: {
                title: { display: true, text: `${vMeta.label} (${vMeta.unit})`, color: pal.text },
                ticks: { color: pal.text },
                grid: { color: pal.grid },
              },
            },
          },
        });
      }
    }

    // Tabla paginada (ordenada de más reciente a más antigua)
    const sortedDesc = [...rows].sort((a, b) => (a.date < b.date ? 1 : -1));
    const totalPages = Math.max(1, Math.ceil(sortedDesc.length / STATE.explorer.pageSize));
    if (STATE.explorer.page > totalPages) STATE.explorer.page = totalPages;
    const startIdx = (STATE.explorer.page - 1) * STATE.explorer.pageSize;
    const pageRows = sortedDesc.slice(startIdx, startIdx + STATE.explorer.pageSize);

    const pageInd = document.getElementById('exp-page-indicator');
    if (pageInd) pageInd.textContent = `Página ${STATE.explorer.page} de ${totalPages}`;
    const summaryEl = document.getElementById('explorer-table-summary');
    if (summaryEl) summaryEl.textContent = `Mostrando ${pageRows.length} de ${sortedDesc.length} días seleccionados`;

    const singleCardEl = document.getElementById('explorer-single-day-card');
    if (singleCardEl) {
      if (sortedDesc.length === 1) {
        const r = sortedDesc[0];
        const ds = STATE.cache.almanacs[r.year]?.daily_series;
        const idx = ds ? ds.dates.indexOf(r.date) : -1;
        const getV = (key) => (ds && idx >= 0 && ds[key] ? ds[key][idx] : null);
        const wdir = getV('wind_dir');
        const dirStr = (wdir !== null && wdir !== undefined) ? `${fmtNum(wdir, 0)}° (${degToSector16(wdir)})` : '—';
        const humMin = getV('humidity_min');
        const humMax = getV('humidity_max');
        const presMin = getV('pressure_rel_min');
        const presMax = getV('pressure_rel_max');
        const feelsLike = getV('feels_like');
        const dewPoint = getV('dew_point');
        const rainRate = getV('rain_rate');
        const uviMax = getV('uvi_max');
        const etoVal = getV('eto');
        const wbVal = getV('water_balance');
        const monthNum = Number(r.date.slice(5, 7));
        const notableNote = NOTABLE_SHIFTS_BY_DATE[r.date] || '';
        const lunarInfo = computeLunarPhase(r.date);
        const lunarStr = lunarInfo
          ? `${lunarInfo.name} (${lunarInfo.illumination} %)`
          : '—';

        // Navegación día anterior / día siguiente dentro de la serie observada
        const allSortedDates = (STATE.explorer.allRows || []).map((row) => row.date).sort();
        const curPos = allSortedDates.indexOf(r.date);
        const prevDate = curPos > 0 ? allSortedDates[curPos - 1] : null;
        const nextDate = (curPos >= 0 && curPos < allSortedDates.length - 1) ? allSortedDates[curPos + 1] : null;

        // Comparativa «Este mismo día en otros años» (MM-DD)
        const mmdd = r.date.slice(5);
        const availYears = getAvailableYears();
        const sameDayRows = availYears.map((y) => {
          const yDs = STATE.cache.almanacs[y]?.daily_series;
          if (!yDs || !yDs.dates) return null;
          const targetIso = `${y}-${mmdd}`;
          const j = yDs.dates.indexOf(targetIso);
          if (j < 0) return null;
          return {
            year: y,
            date: targetIso,
            isCurrent: targetIso === r.date,
            tmean: yDs.temp_mean ? yDs.temp_mean[j] : null,
            tmax: yDs.temp_max ? yDs.temp_max[j] : null,
            tmin: yDs.temp_min ? yDs.temp_min[j] : null,
            rain: yDs.rain_daily ? yDs.rain_daily[j] : null,
            gust: yDs.wind_gust ? yDs.wind_gust[j] : null,
            hum: yDs.humidity_mean ? yDs.humidity_mean[j] : null,
          };
        }).filter(Boolean);

        const sameDayHtml = sameDayRows.length > 1 ? `
          <div class="explorer-same-day-wrap">
            <h4 class="explorer-same-day-title">Este mismo día (${r.date.slice(8, 10)}/${r.date.slice(5, 7)}) en otros años de la serie</h4>
            <div class="table-responsive">
              <table class="data-table explorer-same-day-table">
                <caption class="table-caption">Comparativa de este mismo día en otros años de la serie (2022–2026)</caption>
                <thead>
                  <tr>
                    <th scope="col">Año</th>
                    <th scope="col" class="num">T. media</th>
                    <th scope="col" class="num">T. máx.</th>
                    <th scope="col" class="num">T. mín.</th>
                    <th scope="col" class="num">Lluvia</th>
                    <th scope="col" class="num">Racha máx.</th>
                    <th scope="col" class="num">Humedad</th>
                  </tr>
                </thead>
                <tbody>
                  ${sameDayRows.map((sd) => `
                    <tr class="${sd.isCurrent ? 'same-day-current' : ''}">
                      <td class="mono">${sd.isCurrent ? `<strong>${sd.year}</strong>` : `<a href="#dia/${sd.date}" title="Abrir ficha del ${sd.date}">${sd.year}</a>`}</td>
                      <td class="num">${fmtNum(sd.tmean, 1)} °C</td>
                      <td class="num" style="color:var(--accent-heat)">${fmtNum(sd.tmax, 1)} °C</td>
                      <td class="num" style="color:var(--accent-cold)">${fmtNum(sd.tmin, 1)} °C</td>
                      <td class="num" style="color:var(--accent-rain)">${fmtNum(sd.rain, 1)} mm</td>
                      <td class="num">${sd.gust !== null && sd.gust !== undefined ? `${fmtNum(sd.gust, 1)} km/h` : '—'}</td>
                      <td class="num">${sd.hum !== null && sd.hum !== undefined ? `${fmtNum(sd.hum, 1)} %` : '—'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : '';

        singleCardEl.innerHTML = `
          <div class="explorer-day-header">
            <div>
              <span class="editorial-kicker">FICHA DIARIA DEL ANUARIO · SERIE CONSOLIDADA</span>
              <h3 class="explorer-day-title">${fmtDateES(r.date)}</h3>
            </div>
            <div class="explorer-day-actions">
              ${r.foehn_flag === 1 ? '<span class="badge badge-foehn">Patrón Surada / Foehn</span>' : ''}
              ${notableNote ? `<span class="badge" style="background:var(--accent-rain-soft);color:var(--accent-rain)">${escapeHtml(notableNote)}</span>` : ''}
              <div class="explorer-day-nav-group">
                ${prevDate ? `<a href="#dia/${prevDate}" class="btn btn-subtle" title="Día anterior (${prevDate})">← Anterior</a>` : ''}
                ${nextDate ? `<a href="#dia/${nextDate}" class="btn btn-subtle" title="Día siguiente (${nextDate})">Siguiente →</a>` : ''}
                <a href="#almanaque/${r.year}" class="btn btn-subtle">Anuario ${r.year}</a>
                <a href="#almanaque/${r.year}/hoja-${String(monthNum).padStart(2, '0')}" class="btn btn-secondary">Hoja del mes</a>
                <button type="button" id="btn-print-single-day" class="btn btn-print" title="Imprimir ficha diaria">Imprimir ficha</button>
              </div>
            </div>
          </div>
          <div class="explorer-day-grid">
            <div class="explorer-day-item"><span>T. media</span><strong>${fmtNum(r.temp_mean, 1)} °C</strong></div>
            <div class="explorer-day-item"><span>T. máxima</span><strong style="color:var(--accent-heat)">${fmtNum(r.temp_max, 1)} °C</strong></div>
            <div class="explorer-day-item"><span>T. mínima</span><strong style="color:var(--accent-cold)">${fmtNum(r.temp_min, 1)} °C</strong></div>
            <div class="explorer-day-item"><span>Amplitud (ΔT)</span><strong>${fmtNum(r.temp_amp, 1)} °C</strong></div>
            <div class="explorer-day-item"><span>Sensación térmica</span><strong>${feelsLike !== null ? `${fmtNum(feelsLike, 1)} °C` : '—'}</strong></div>
            <div class="explorer-day-item"><span>Punto de rocío</span><strong>${dewPoint !== null ? `${fmtNum(dewPoint, 1)} °C` : '—'}</strong></div>
            <div class="explorer-day-item"><span>Lluvia acumulada</span><strong style="color:var(--accent-rain)">${fmtNum(r.rain_daily, 1)} mm</strong></div>
            <div class="explorer-day-item"><span>Intensidad punta</span><strong>${rainRate !== null ? `${fmtNum(rainRate, 1)} mm/h` : '—'}</strong></div>
            <div class="explorer-day-item"><span>Viento medio</span><strong>${fmtNum(r.wind_speed, 1)} km/h</strong></div>
            <div class="explorer-day-item"><span>Racha máxima</span><strong>${fmtNum(r.wind_gust, 1)} km/h</strong></div>
            <div class="explorer-day-item"><span>Rumbo dominante</span><strong>${dirStr}</strong></div>
            <div class="explorer-day-item"><span>Humedad relativa</span><strong>${fmtNum(r.humidity_mean, 1)} %</strong>${(humMin !== null && humMax !== null) ? `<small>${fmtNum(humMin, 0)}–${fmtNum(humMax, 0)} %</small>` : ''}</div>
            <div class="explorer-day-item"><span>Presión (QFF)</span><strong>${fmtNum(r.pressure_rel, 1)} hPa</strong>${(presMin !== null && presMax !== null) ? `<small>${fmtNum(presMin, 1)}–${fmtNum(presMax, 1)}</small>` : ''}</div>
            <div class="explorer-day-item"><span>Radiación solar máx.</span><strong>${r.solar_max !== null ? `${fmtNum(r.solar_max, 1)} W/m²` : '—'}</strong></div>
            <div class="explorer-day-item"><span>Índice UV máx.</span><strong>${uviMax !== null ? fmtNum(uviMax, 0) : '—'}</strong></div>
            <div class="explorer-day-item"><span>ET₀ / Balance</span><strong>${etoVal !== null ? `${fmtNum(etoVal, 1)} mm` : '—'}</strong>${wbVal !== null ? `<small>Bal.: ${fmtSignNum(wbVal, 1, 'mm')}</small>` : ''}</div>
            <div class="explorer-day-item"><span>Fase lunar</span><strong>${escapeHtml(lunarStr)}</strong></div>
          </div>
          ${sameDayHtml}
        `;
        singleCardEl.hidden = false;
        const btnPrintDay = document.getElementById('btn-print-single-day');
        if (btnPrintDay) {
          btnPrintDay.onclick = () => window.print();
        }
      } else {
        singleCardEl.hidden = true;
        singleCardEl.innerHTML = '';
      }
    }

    const tbody = document.getElementById('explorer-table-body');
    if (tbody) {
      tbody.innerHTML = pageRows.map((r) => `
        <tr>
          <td class="mono"><a href="#dia/${r.date}" title="Abrir ficha completa del ${r.date}">${r.date}</a></td>
          <td class="num"><strong>${fmtNum(r.temp_mean, 1)}</strong></td>
          <td class="num" style="color:var(--accent-heat)">${fmtNum(r.temp_max, 1)}</td>
          <td class="num" style="color:var(--accent-cold)">${fmtNum(r.temp_min, 1)}</td>
          <td class="num">${fmtNum(r.temp_amp, 1)}</td>
          <td class="num" style="color:var(--accent-rain)"><strong>${fmtNum(r.rain_daily, 1)}</strong></td>
          <td class="num">${fmtNum(r.wind_speed, 1)}</td>
          <td class="num">${fmtNum(r.wind_gust, 1)}</td>
          <td class="num">${fmtNum(r.humidity_mean, 1)} %</td>
          <td class="num">${fmtNum(r.pressure_rel, 1)}</td>
        </tr>
      `).join('');
    }

    // Botones de exportación de la selección activa
    const btnXlsx = document.getElementById('btn-exp-xlsx');
    if (btnXlsx) {
      btnXlsx.onclick = () => {
        exportExplorerSelectionToExcel(rows, STATE.explorer.dateFrom, STATE.explorer.dateTo);
      };
    }

    const btnCsv = document.getElementById('btn-exp-csv');
    if (btnCsv) {
      btnCsv.onclick = () => {
        const hdr = ['fecha', 'temp_media_c', 'temp_max_c', 'temp_min_c', 'amplitud_c', 'lluvia_mm', 'viento_medio_kmh', 'racha_max_kmh', 'humedad_pct', 'presion_hpa'];
        const csvLines = [hdr.join(',')];
        rows.forEach((r) => {
          csvLines.push([
            r.date, r.temp_mean ?? '', r.temp_max ?? '', r.temp_min ?? '', r.temp_amp ?? '',
            r.rain_daily ?? '', r.wind_speed ?? '', r.wind_gust ?? '', r.humidity_mean ?? '', r.pressure_rel ?? '',
          ].join(','));
        });
        triggerBlobDownload(csvLines.join('\n'), `meteoriotuerto_seleccion_${STATE.explorer.dateFrom}_${STATE.explorer.dateTo}.csv`, 'text/csv;charset=utf-8;');
      };
    }

    const btnJson = document.getElementById('btn-exp-json');
    if (btnJson) {
      btnJson.onclick = () => {
        triggerBlobDownload(JSON.stringify(rows, null, 2), `meteoriotuerto_seleccion_${STATE.explorer.dateFrom}_${STATE.explorer.dateTo}.json`, 'application/json;charset=utf-8;');
      };
    }
  }

  /* ------------------------------------------------------------------------
   * VISTA 4: RÉCORDS Y ACONTECIMIENTOS METEOROLÓGICOS (EVO-048)
   * ------------------------------------------------------------------------ */
  async function renderRecords() {
    const rec = await ensureRecordsLoaded();
    const container = document.getElementById('view-records');
    const abs = rec.absolute_records;

    const absCards = [
      { item: abs.temp_max, accent: 'accent-heat', icon: 'heat' },
      { item: abs.temp_min, accent: 'accent-cold', icon: 'cold' },
      { item: abs.max_daily_rain, accent: 'accent-rain', icon: 'rain-heavy' },
      { item: { label: 'Mayor intensidad de precipitación', value: abs.max_rain_rate.value, unit: 'mm/h', date: abs.max_rain_rate.date, time: abs.max_rain_rate.time, context: `Máximo acumulado en 1 hora: ${fmtNum(abs.max_hourly_rain.value, 1)} mm (${fmtDateES(abs.max_hourly_rain.date, false)})` }, accent: 'accent-rain', icon: 'rain-gauge' },
      { item: abs.max_wind_gust, accent: 'accent-wind', icon: 'wind' },
      { item: abs.max_thermal_amplitude, accent: 'accent-solar', icon: 'sun' },
      { item: abs.coldest_day_max, accent: 'accent-cold', icon: 'frost' },
      { item: abs.warmest_night_min, accent: 'accent-heat', icon: 'heatwave' },
      { item: abs.pressure_max, accent: 'accent-forest', icon: 'barometer' },
      { item: abs.pressure_min, accent: 'accent-forest', icon: 'storm' },
    ];

    const absHtml = absCards.map(({ item, accent, icon }) => `
      <div class="kpi-card ${accent} kpi-card-interactive">
        <div class="kpi-card-top">
          <span class="kpi-card-icon" aria-hidden="true">${getMeteoIcon(icon, { className: 'meteo-icon-kpi' })}</span>
          <div class="kpi-label">${escapeHtml(item.label)}</div>
        </div>
        <div class="kpi-value">${fmtNum(item.value, 1)} <span class="kpi-unit">${escapeHtml(item.unit)}</span></div>
        <div class="kpi-meta">
          <strong>${fmtDateLinkES(item.date)}</strong>${item.time ? ` (${item.time} h)` : ''}<br>
          <span>${escapeHtml(item.context || '')}</span>
        </div>
        <div class="kpi-action">
          <a href="#dia/${item.date}" class="kpi-action-link" title="Consultar todos los datos de este día">
            <span>${getMeteoIcon('calendar-otd', { className: 'meteo-icon-sm' })}</span>
            <span>Ver ficha del día →</span>
          </a>
        </div>
      </div>
    `).join('');

    const monthlyRecRows = rec.monthly_records.map((m, idx) => {
      const moNum = String(idx + 1).padStart(2, '0');
      return `
        <tr>
          <td><a href="#almanaque/2025/mes-${moNum}" title="Consultar este mes en el almanaque"><strong>${m.name}</strong></a></td>
          <td class="num" style="color:var(--accent-heat)"><strong>${fmtNum(m.temp_max_abs, 1)} °C</strong> <small>(${fmtDateLinkES(m.temp_max_date, false)})</small></td>
          <td class="num" style="color:var(--accent-cold)"><strong>${fmtNum(m.temp_min_abs, 1)} °C</strong> <small>(${fmtDateLinkES(m.temp_min_date, false)})</small></td>
          <td class="num" style="color:var(--accent-rain)"><strong>${fmtNum(m.max_daily_rain, 1)} mm</strong> <small>(${fmtDateLinkES(m.max_daily_rain_date, false)})</small></td>
          <td class="num">${fmtNum(m.max_wind_gust, 1)} km/h <small>(${fmtDateLinkES(m.max_wind_gust_date, false)})</small></td>
          <td class="num">${m.wettest_edition ? `<a href="#almanaque/${m.wettest_edition.year}/mes-${moNum}">${m.wettest_edition.year} (${fmtNum(m.wettest_edition.rain_mm, 1)} mm)</a>` : '—'}</td>
          <td class="num">${m.driest_edition ? `<a href="#almanaque/${m.driest_edition.year}/mes-${moNum}">${m.driest_edition.year} (${fmtNum(m.driest_edition.rain_mm, 1)} mm)</a>` : '—'}</td>
          <td class="num">${m.warmest_edition ? `<a href="#almanaque/${m.warmest_edition.year}/mes-${moNum}">${m.warmest_edition.year} (${fmtNum(m.warmest_edition.temp_mean, 1)} °C)</a>` : '—'}</td>
        </tr>
      `;
    }).join('');

    // 3 meses hito calculados dinámicamente desde monthly_records (solo meses completos)
    const mrList = rec.monthly_records || [];
    const wettestMonthRec = mrList.reduce((best, m) => (m.wettest_edition && (!best || m.wettest_edition.rain_mm > best.rain_mm) ? { name: m.name, ...m.wettest_edition } : best), null);
    const driestMonthRec = mrList.reduce((best, m) => (m.driest_edition && (!best || m.driest_edition.rain_mm < best.rain_mm) ? { name: m.name, ...m.driest_edition } : best), null);
    const warmestMonthRec = mrList.reduce((best, m) => (m.warmest_edition && (!best || m.warmest_edition.temp_mean > best.temp_mean) ? { name: m.name, ...m.warmest_edition } : best), null);

    const ee = rec.extreme_episodes || {};
    const kpis = ee.summary_kpis || {};
    const counts = ee.counts_by_type || {};
    const totalEpisodesCount = ee.total_episodes_count || 0;

    const kpiCards = [
      {
        typeKey: 'heatwave',
        kpiClass: 'kpi-heat',
        label: `${getMeteoIcon('heatwave')} Ola de calor récord`,
        val: kpis.longest_heatwave ? `${kpis.longest_heatwave.duration_days} días` : '—',
        sub: kpis.longest_heatwave ? `Pico: ${fmtNum(kpis.longest_heatwave.peak_value, 1)} °C · ${fmtDateES(kpis.longest_heatwave.start_date, false)} al ${fmtDateES(kpis.longest_heatwave.end_date, false)}` : ''
      },
      {
        typeKey: 'coldwave',
        kpiClass: 'kpi-cold',
        label: `${getMeteoIcon('frost')} Ola de frío récord`,
        val: kpis.longest_coldwave ? `${kpis.longest_coldwave.duration_days} días` : '—',
        sub: kpis.longest_coldwave ? `Mínima: ${fmtNum(kpis.longest_coldwave.peak_value, 1)} °C · ${fmtDateES(kpis.longest_coldwave.start_date, false)} al ${fmtDateES(kpis.longest_coldwave.end_date, false)}` : ''
      },
      {
        typeKey: 'wet_spell',
        kpiClass: 'kpi-wet',
        label: `${getMeteoIcon('rain-gauge')} Racha de lluvia récord`,
        val: kpis.longest_wet_spell ? `${kpis.longest_wet_spell.duration_days} días` : '—',
        sub: kpis.longest_wet_spell ? `Total: ${fmtNum(kpis.longest_wet_spell.total_rain_mm, 1)} mm · ${fmtDateES(kpis.longest_wet_spell.start_date, false)} al ${fmtDateES(kpis.longest_wet_spell.end_date, false)}` : ''
      },
      {
        typeKey: 'dry_spell',
        kpiClass: 'kpi-dry',
        label: `${getMeteoIcon('sun')} Racha seca récord`,
        val: kpis.longest_dry_spell ? `${kpis.longest_dry_spell.duration_days} días` : '—',
        sub: kpis.longest_dry_spell ? `Sin lluvia (<0,2 mm) · ${fmtDateES(kpis.longest_dry_spell.start_date, false)} al ${fmtDateES(kpis.longest_dry_spell.end_date, false)}` : ''
      },
      {
        typeKey: 'foehn_spell',
        kpiClass: 'kpi-foehn',
        label: `${getMeteoIcon('wind-vane')} Surada más prolongada`,
        val: kpis.longest_foehn_spell ? `${kpis.longest_foehn_spell.duration_days} días` : '—',
        sub: kpis.longest_foehn_spell ? `Racha: ${fmtNum(kpis.longest_foehn_spell.peak_value, 1)} km/h · ${fmtDateES(kpis.longest_foehn_spell.start_date, false)} al ${fmtDateES(kpis.longest_foehn_spell.end_date, false)}` : ''
      }
    ];

    const kpiCardsHtml = kpiCards.map((c) => `
      <div class="episode-kpi-card ${c.kpiClass} episode-kpi-card-clickable" data-filter-type="${c.typeKey}" role="button" tabindex="0" title="Haga clic para filtrar el catálogo por este tipo de episodio">
        <span class="episode-kpi-label">${c.label}</span>
        <div class="episode-kpi-val">${c.val}</div>
        <div class="episode-kpi-sub">${escapeHtml(c.sub)}</div>
      </div>
    `).join('');

    container.innerHTML = `
      <header class="editorial-masthead editorial-hero" aria-label="Cabecera editorial de la monografía de hitos y extremos">
        <div class="editorial-masthead-kicker">
          ${getMeteoIcon('fleuron')} METEORIOTUERTO · MONOGRAFÍA DE HITOS Y EXTREMOS · CATÁLOGO DE ${fmtNum(totalEpisodesCount, 0)} EPISODIOS
        </div>
        <h2 id="records-heading" class="editorial-masthead-title editorial-title">Acontecimientos históricos y catálogo de récords</h2>
        <p class="editorial-masthead-meta editorial-lead">
          Memoria climatológica y compendio de efemérides documentadas en Barrio de Arriba (Riotuerto, Cantabria, 115 m s. n. m.). Registro de temporales orográficos, episodios cálidos, valores absolutos contrastados y clasificaciones de la serie.
        </p>

        <!-- Subnavegación rápida de anclas -->
        <nav class="records-subnav" aria-label="Acceso directo a secciones de la monografía">
          <a href="#sec-abs-records" class="records-subnav-link" data-records-scroll="sec-abs-records">
            <span class="subnav-icon">${getMeteoIcon('trophy-record')}</span>
            <span>Extremos absolutos</span>
          </a>
          <a href="#sec-major-events" class="records-subnav-link" data-records-scroll="sec-major-events">
            <span class="subnav-icon">${getMeteoIcon('storm')}</span>
            <span>Grandes crónicas</span>
          </a>
          <a href="#sec-rankings" class="records-subnav-link" data-records-scroll="sec-rankings">
            <span class="subnav-icon">${getMeteoIcon('fleuron')}</span>
            <span>Rankings Top 10</span>
          </a>
          <a href="#sec-monthly-records" class="records-subnav-link" data-records-scroll="sec-monthly-records">
            <span class="subnav-icon">${getMeteoIcon('calendar-otd')}</span>
            <span>Efemérides mensuales</span>
          </a>
          <a href="#sec-episodes-catalog" class="records-subnav-link" data-records-scroll="sec-episodes-catalog">
            <span class="subnav-icon">${getMeteoIcon('barometer')}</span>
            <span>Catálogo de episodios (${fmtNum(totalEpisodesCount, 0)})</span>
          </a>
        </nav>
      </header>

      <div class="callout callout-info" style="margin-bottom:28px">
        <strong>Periodo de referencia considerado:</strong> ${escapeHtml(rec.period_covered)} (${fmtNum(rec.total_observed_days, 0)} días con observación validada). ${escapeHtml(rec.methodological_disclaimer || '')}
      </div>

      <!-- SECCIÓN 1: CUADRO DE EXTREMOS ABSOLUTOS -->
      <section class="section-block" id="sec-abs-records" aria-labelledby="sec-abs-title">
        <div class="section-header">
          <div>
            <h3 id="sec-abs-title" class="section-title">Cuadro de extremos absolutos de la estación</h3>
            <p class="section-subtitle">Registros máximos y mínimos verificados y depurados de anomalías de transmisión</p>
          </div>
          <div>
            <button type="button" id="btn-export-abs-records-xlsx" class="btn btn-excel">
              <span>${getMeteoIcon('download', { className: 'meteo-icon-sm' })}</span>
              <span>Exportar extremos absolutos a Excel (.xlsx)</span>
            </button>
          </div>
        </div>
        <div class="kpi-grid">
          ${absHtml}
        </div>
      </section>

      <!-- SECCIÓN 2: SALA DE GRANDES CRÓNICAS Y TEMPORALES DE RIOTUERTO -->
      <section class="section-block" id="sec-major-events" aria-labelledby="sec-major-events-title">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">MEMORIA VIVA Y RELATO CLIMATOLÓGICO DEL VALLE</div>
            <h3 id="sec-major-events-title" class="section-title">Grandes acontecimientos meteorológicos que marcaron Riotuerto</h3>
            <p class="section-subtitle">Episodios destacados, temporales y extremos documentados por la estación en Barrio de Arriba</p>
          </div>
          <a href="#sec-episodes-catalog" class="btn records-subnav-link" data-records-scroll="sec-episodes-catalog">
            <span>Ver catálogo cronológico completo (${fmtNum(totalEpisodesCount, 0)}) ↓</span>
          </a>
        </div>

        ${renderFeaturedChroniclesGrid(rec, 'h4')}
      </section>

      <!-- SECCIÓN 2B: TRANSICIONES BRUSCAS DEL NOROESTE Y GALERNAS (2023–2026) -->
      <section class="section-block" id="sec-galerna-transitions" aria-labelledby="sec-galerna-title">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">REGISTRO SEMIHORARIO (30 MIN · 2023–2026)</div>
            <h3 id="sec-galerna-title" class="section-title">Galernas litorales y transiciones bruscas del noroeste</h3>
            <p class="section-subtitle">
              Episodios con caída térmica acusada, repunte de humedad y giro al sector NW/N en Barrio de Arriba (14 km tierra adentro, rachas amortiguadas respecto al litoral). En 2022 no existe serie semihoraria.
            </p>
          </div>
          <a href="#glosario" class="btn btn-secondary" data-open-term="galerna">¿Qué es una galerna?</a>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Galernas confirmadas con aviso AEMET y transiciones bruscas por frentes o tormentas observadas en Barrio de Arriba (2023–2026)</caption>
            <thead>
              <tr>
                <th scope="col">Fecha y hora</th>
                <th scope="col">Clasificación</th>
                <th scope="col">Caída térmica (≤ 2 h)</th>
                <th scope="col">Humedad</th>
                <th scope="col" class="num">Δ Presión</th>
                <th scope="col">Racha y giro</th>
                <th scope="col">Contexto sinóptico</th>
              </tr>
            </thead>
            <tbody>
              ${GALERNA_AND_SHIFT_EVENTS.map((ev) => `
                <tr>
                  <td class="mono"><a href="#dia/${ev.date}" class="date-link" title="Abrir ficha diaria del ${ev.date}"><strong>${fmtDateES(ev.date, false)}</strong></a> <small>(${escapeHtml(ev.time)} h)</small></td>
                  <td><span class="badge" style="background:${ev.category === 'galerna' ? 'var(--accent-rain-soft)' : 'var(--bg-subtle)'}; color:${ev.category === 'galerna' ? 'var(--accent-rain)' : 'var(--txt-secondary)'};">${escapeHtml(ev.categoryLabel)}</span></td>
                  <td class="mono">${escapeHtml(ev.tempDrop)}</td>
                  <td class="mono">${escapeHtml(ev.humJump)}</td>
                  <td class="num mono"><strong>${escapeHtml(ev.presJump)}</strong></td>
                  <td class="mono">${escapeHtml(ev.gustShift)}</td>
                  <td>${escapeHtml(ev.context)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <!-- SECCIÓN 3: RANKINGS TOP 10 -->
      <section class="section-block" id="sec-rankings" aria-labelledby="sec-rankings-title">
        <div class="section-header">
          <div>
            <h3 id="sec-rankings-title" class="section-title">Clasificaciones históricas (Top 10 de toda la serie)</h3>
            <p class="section-subtitle">Los diez días más extremos observados en Riotuerto según cada indicador meteorológico</p>
          </div>
          <div class="table-header-actions">
            <button type="button" id="btn-export-rankings-xlsx" class="btn btn-excel" title="Exportar clasificación Top 10 a Excel">
              <span>${getMeteoIcon('download', { className: 'meteo-icon-sm' })}</span>
              <span>Exportar ranking Top 10 a Excel (.xlsx)</span>
            </button>
            <!-- Selector oculto pero accesible para compatibilidad y tests -->
            <select id="select-ranking-cat" class="form-select ranking-select-fallback" style="display:none" aria-label="Seleccionar categoría del ranking histórico">
              <option value="top_hottest_days">Días más cálidos (T. máx. absoluta)</option>
              <option value="top_coldest_days">Madrugadas más frías (T. mín. absoluta)</option>
              <option value="top_wettest_days">Días más lluviosos (precipitación en 24 h)</option>
              <option value="top_windiest_days">Mayores rachas de viento (km/h)</option>
              <option value="top_amplitude_days">Mayores amplitudes térmicas diarias</option>
              <option value="top_coldest_max_days">Días invernales más fríos (T. máx. más baja)</option>
              <option value="top_warmest_min_days">Noches más cálidas (T. mín. más alta)</option>
            </select>
          </div>
        </div>

        <!-- Selector horizontal interactivo por píldoras con iconos a plumilla -->
        <div class="ranking-pills-bar" role="tablist" aria-label="Categorías de clasificación histórica Top 10">
          <button type="button" class="ranking-pill-btn ${STATE.recordsRankingKey === 'top_hottest_days' ? 'active' : ''}" data-ranking="top_hottest_days">${getMeteoIcon('heat', { className: 'meteo-icon-sm' })} Días más cálidos</button>
          <button type="button" class="ranking-pill-btn ${STATE.recordsRankingKey === 'top_coldest_days' ? 'active' : ''}" data-ranking="top_coldest_days">${getMeteoIcon('cold', { className: 'meteo-icon-sm' })} Madrugadas frías</button>
          <button type="button" class="ranking-pill-btn ${STATE.recordsRankingKey === 'top_wettest_days' ? 'active' : ''}" data-ranking="top_wettest_days">${getMeteoIcon('rain-heavy', { className: 'meteo-icon-sm' })} Lluvia 24 h</button>
          <button type="button" class="ranking-pill-btn ${STATE.recordsRankingKey === 'top_windiest_days' ? 'active' : ''}" data-ranking="top_windiest_days">${getMeteoIcon('wind', { className: 'meteo-icon-sm' })} Rachas viento</button>
          <button type="button" class="ranking-pill-btn ${STATE.recordsRankingKey === 'top_amplitude_days' ? 'active' : ''}" data-ranking="top_amplitude_days">${getMeteoIcon('sun', { className: 'meteo-icon-sm' })} Amplitud térmica</button>
          <button type="button" class="ranking-pill-btn ${STATE.recordsRankingKey === 'top_coldest_max_days' ? 'active' : ''}" data-ranking="top_coldest_max_days">${getMeteoIcon('frost', { className: 'meteo-icon-sm' })} Días gélidos</button>
          <button type="button" class="ranking-pill-btn ${STATE.recordsRankingKey === 'top_warmest_min_days' ? 'active' : ''}" data-ranking="top_warmest_min_days">${getMeteoIcon('heatwave', { className: 'meteo-icon-sm' })} Noches cálidas</button>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Ranking histórico de efemérides y valores extremos de Riotuerto</caption>
            <thead>
              <tr>
                <th scope="col">Pos.</th>
                <th scope="col">Fecha</th>
                <th scope="col">Año</th>
                <th scope="col" class="num">Valor extremo</th>
                <th scope="col" class="num">T. máx. (°C)</th>
                <th scope="col" class="num">T. mín. (°C)</th>
                <th scope="col" class="num">T. media (°C)</th>
                <th scope="col" class="num">Lluvia 24 h (mm)</th>
                <th scope="col" class="num">Racha máx. (km/h)</th>
              </tr>
            </thead>
            <tbody id="ranking-table-body"></tbody>
          </table>
        </div>
      </section>

      <!-- SECCIÓN 4: EFEMÉRIDES POR MES DEL AÑO -->
      <section class="section-block" id="sec-monthly-records" aria-labelledby="sec-monthly-title">
        <div class="section-header">
          <div>
            <h3 id="sec-monthly-title" class="section-title">Efemérides y extremos por mes del calendario (Enero – Diciembre)</h3>
            <p class="section-subtitle">Comparativa del comportamiento extremo de cada mes a lo largo de todos los años observados</p>
          </div>
          <div>
            <button type="button" id="btn-export-records-monthly-xlsx" class="btn btn-excel">
              <span>${getMeteoIcon('download', { className: 'meteo-icon-sm' })}</span>
              <span>Exportar efemérides mensuales a Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        <!-- 3 Tarjetas de meses hito (calculadas dinámicamente desde monthly_records) -->
        <div class="monthly-highlights-grid">
          <div class="monthly-highlight-card hl-rain">
            <span class="monthly-highlight-label">${getMeteoIcon('rain-heavy')} Mes más lluvioso registrado</span>
            <div class="monthly-highlight-val">${wettestMonthRec ? `${escapeHtml(wettestMonthRec.name)} ${wettestMonthRec.year} · ${fmtNum(wettestMonthRec.rain_mm, 1)} mm` : '—'}</div>
            <div class="monthly-highlight-meta">Récord absoluto de pluviosidad mensual en la serie completa de la estación.</div>
          </div>
          <div class="monthly-highlight-card hl-dry">
            <span class="monthly-highlight-label">${getMeteoIcon('sun')} Mes más seco de la serie</span>
            <div class="monthly-highlight-val">${driestMonthRec ? `${escapeHtml(driestMonthRec.name)} ${driestMonthRec.year} · ${fmtNum(driestMonthRec.rain_mm, 1)} mm` : '—'}</div>
            <div class="monthly-highlight-meta">Menor acumulado mensual registrado entre todos los meses cerrados del archivo (2022–2026).</div>
          </div>
          <div class="monthly-highlight-card hl-heat">
            <span class="monthly-highlight-label">${getMeteoIcon('heat')} Mes con mayor temperatura media</span>
            <div class="monthly-highlight-val">${warmestMonthRec ? `${escapeHtml(warmestMonthRec.name)} ${warmestMonthRec.year} · ${fmtNum(warmestMonthRec.temp_mean, 1)} °C` : '—'}</div>
            <div class="monthly-highlight-meta">Temperatura media mensual más alta registrada en la serie consolidada de Barrio de Arriba.</div>
          </div>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Efemérides y valores extremos por mes del calendario (2022–2026)</caption>
            <thead>
              <tr>
                <th scope="col">Mes</th>
                <th scope="col" class="num">Techo térmico</th>
                <th scope="col" class="num">Suelo térmico</th>
                <th scope="col" class="num">Máxima lluvia 24 h</th>
                <th scope="col" class="num">Racha máxima</th>
                <th scope="col" class="num">Edición más lluviosa</th>
                <th scope="col" class="num">Edición más seca</th>
                <th scope="col" class="num">Edición más cálida</th>
              </tr>
            </thead>
            <tbody>
              ${monthlyRecRows}
            </tbody>
          </table>
        </div>
      </section>

      <!-- SECCIÓN 5: CATÁLOGO CRONOLÓGICO DE EPISODIOS CLIMÁTICOS EXTREMOS -->
      <section class="section-block extreme-episodes-section" id="extreme-episodes-section" aria-labelledby="episodes-heading">
        <div class="section-header" id="sec-episodes-catalog">
          <div>
            <h3 id="episodes-heading" class="section-title">${getMeteoIcon('storm', { className: 'meteo-icon-sm' })} Catálogo cronológico de episodios climáticos extremos (2022–2026)</h3>
            <p class="section-subtitle">
              Detección algorítmica de olas de calor, olas de frío, rachas de lluvia persistente, periodos secos y suradas continuadas
            </p>
          </div>
          <div>
            <button type="button" id="btn-export-episodes-xlsx" class="btn btn-excel">
              <span>${getMeteoIcon('download', { className: 'meteo-icon-sm' })}</span>
              <span>Exportar catálogo de episodios a Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        <!-- Hitos récord del catálogo (Clickables para filtrar) -->
        <div class="episodes-kpis-grid">
          ${kpiCardsHtml}
        </div>

        <!-- Controles de filtrado, buscador y conmutador de vista -->
        <div class="episodes-controls-bar">
          <div class="episodes-tabs-bar" role="tablist" aria-label="Filtro de tipo de episodio extremo">
            <button type="button" class="episodes-filter-btn ${STATE.episodes.filterType === 'all' ? 'active' : ''}" data-type="all">Todos (${totalEpisodesCount})</button>
            <button type="button" class="episodes-filter-btn ${STATE.episodes.filterType === 'heatwave' ? 'active' : ''}" data-type="heatwave">${getMeteoIcon('heat', { className: 'meteo-icon-sm' })} Olas de calor (${counts.heatwave || 0})</button>
            <button type="button" class="episodes-filter-btn ${STATE.episodes.filterType === 'coldwave' ? 'active' : ''}" data-type="coldwave">${getMeteoIcon('cold', { className: 'meteo-icon-sm' })} Olas de frío (${counts.coldwave || 0})</button>
            <button type="button" class="episodes-filter-btn ${STATE.episodes.filterType === 'wet_spell' ? 'active' : ''}" data-type="wet_spell">${getMeteoIcon('rain-heavy', { className: 'meteo-icon-sm' })} Rachas lluvia (${counts.wet_spell || 0})</button>
            <button type="button" class="episodes-filter-btn ${STATE.episodes.filterType === 'dry_spell' ? 'active' : ''}" data-type="dry_spell">${getMeteoIcon('sun', { className: 'meteo-icon-sm' })} Rachas secas (${counts.dry_spell || 0})</button>
            <button type="button" class="episodes-filter-btn ${STATE.episodes.filterType === 'foehn_spell' ? 'active' : ''}" data-type="foehn_spell">${getMeteoIcon('wind', { className: 'meteo-icon-sm' })} Suradas (${counts.foehn_spell || 0})</button>
          </div>

          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap">
            <!-- Buscador en tiempo real -->
            <div class="episodes-search-box">
              <span class="episodes-search-icon" aria-hidden="true">${getMeteoIcon('search')}</span>
              <input type="search" id="input-episodes-search" class="episodes-search-input" placeholder="Buscar episodio (ej. Fien, 2023, surada...)" aria-label="Buscar episodios extremos" value="${escapeHtml(STATE.episodes.searchQuery || '')}" />
            </div>

            <!-- Selector de año -->
            <div style="display:flex; align-items:center; gap:6px">
              <label for="select-episodes-year" style="font-size:0.82rem; font-weight:600; color:var(--txt-secondary)">Año:</label>
              <select id="select-episodes-year" class="form-select" style="padding:5px 10px; font-size:0.82rem">
                <option value="all">Todos (2022–2026)</option>
                <option value="2022">2022</option>
                <option value="2023">2023</option>
                <option value="2024">2024</option>
                <option value="2025">2025</option>
                <option value="2026">2026 (En curso)</option>
              </select>
            </div>

            <!-- Conmutador de vista [Tabla / Fichas] -->
            <div class="view-mode-toggle" role="group" aria-label="Modo de visualización del catálogo">
              <button type="button" id="btn-episodes-view-table" class="btn-toggle ${STATE.episodes.viewMode !== 'cards' ? 'active' : ''}" title="Visualizar como tabla completa">
                ${getMeteoIcon('barometer', { className: 'meteo-icon-sm' })} Tabla
              </button>
              <button type="button" id="btn-episodes-view-cards" class="btn-toggle ${STATE.episodes.viewMode === 'cards' ? 'active' : ''}" title="Visualizar como fichas de crónica">
                ${getMeteoIcon('almanac-book', { className: 'meteo-icon-sm' })} Fichas
              </button>
            </div>
          </div>
        </div>

        <!-- Contenedor modo Tabla -->
        <div id="episodes-table-wrap" class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Catálogo cronológico de episodios climáticos extremos de Riotuerto (2022–2026)</caption>
            <thead>
              <tr>
                <th scope="col">Tipo de episodio</th>
                <th scope="col">Periodo (Inicio — Fin)</th>
                <th scope="col" class="num">Duración</th>
                <th scope="col">Año</th>
                <th scope="col" class="num">Intensidad máxima</th>
                <th scope="col">Fecha pico</th>
                <th scope="col" class="num">Métrica media / total</th>
                <th scope="col">Indicador complementario</th>
                <th scope="col">Descripción y síntesis del episodio</th>
              </tr>
            </thead>
            <tbody id="episodes-table-body">
              <!-- Renderizado dinámicamente -->
            </tbody>
          </table>
        </div>

        <!-- Contenedor modo Fichas / Tarjetas de crónica -->
        <div id="episodes-cards-wrap" class="episodes-cards-grid" style="display:none">
          <!-- Renderizado dinámicamente -->
        </div>
      </section>

      <!-- Viñeta de remate tipográfico (EVO-047) -->
      <div class="meteo-vignette" aria-hidden="true">${getMeteoIcon('fleuron', { className: 'meteo-icon-vignette' })}</div>
    `;

    // Conectar subnavegación de anclas suaves
    container.querySelectorAll('.records-subnav-link').forEach((link) => {
      link.addEventListener('click', (e) => {
        const targetId = link.getAttribute('data-records-scroll');
        if (targetId) {
          const targetEl = document.getElementById(targetId);
          if (targetEl) {
            e.preventDefault();
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      });
    });

    // Conectar exportadores a Excel
    document.getElementById('btn-export-abs-records-xlsx')?.addEventListener('click', () => {
      exportAbsoluteRecordsToExcel(rec);
    });
    document.getElementById('btn-export-rankings-xlsx')?.addEventListener('click', () => {
      exportRankingsToExcel(rec, STATE.recordsRankingKey);
    });
    document.getElementById('btn-export-records-monthly-xlsx')?.addEventListener('click', () => {
      exportMonthlyRecordsToExcel(rec);
    });

    // Conectar píldoras de clasificación Top 10
    const rankingPills = container.querySelectorAll('.ranking-pill-btn');
    rankingPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        const key = pill.getAttribute('data-ranking');
        rankingPills.forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        STATE.recordsRankingKey = key;
        const sel = document.getElementById('select-ranking-cat');
        if (sel) sel.value = key;
        renderRankingRows(rec);
      });
    });

    const sel = document.getElementById('select-ranking-cat');
    if (sel) {
      sel.value = STATE.recordsRankingKey;
      sel.addEventListener('change', (e) => {
        STATE.recordsRankingKey = e.target.value;
        rankingPills.forEach((p) => {
          if (p.getAttribute('data-ranking') === e.target.value) {
            p.classList.add('active');
          } else {
            p.classList.remove('active');
          }
        });
        renderRankingRows(rec);
      });
    }

    renderRankingRows(rec);
    initExtremeEpisodes(rec);
  }

  function renderRankingRows(rec) {
    const key = STATE.recordsRankingKey;
    const list = rec.rankings[key] || [];
    const unitMap = {
      top_hottest_days: '°C',
      top_coldest_days: '°C',
      top_wettest_days: 'mm',
      top_windiest_days: 'km/h',
      top_amplitude_days: '°C',
      top_coldest_max_days: '°C',
      top_warmest_min_days: '°C',
    };
    const barClassMap = {
      top_hottest_days: 'bar-heat',
      top_coldest_days: 'bar-cold',
      top_wettest_days: 'bar-rain',
      top_windiest_days: 'bar-wind',
      top_amplitude_days: 'bar-heat',
      top_coldest_max_days: 'bar-cold',
      top_warmest_min_days: 'bar-heat',
    };
    const unit = unitMap[key] || '';
    const barClass = barClassMap[key] || 'bar-default';
    const tbody = document.getElementById('ranking-table-body');
    if (!tbody) return;

    // Calcular magnitud máxima para barras de datos proporcionales
    const maxVal = Math.max(...list.map((r) => Math.abs(r.value || 0)), 1);

    tbody.innerHTML = list.map((r) => {
      const pct = Math.min(100, Math.max(12, Math.round((Math.abs(r.value || 0) / maxVal) * 100)));
      let rankBadge = `<span class="rank-badge rank-badge-default">#${r.rank}</span>`;
      if (r.rank === 1) rankBadge = `<span class="rank-badge rank-badge-gold" title="Récord histórico">#1</span>`;
      else if (r.rank === 2) rankBadge = `<span class="rank-badge rank-badge-silver" title="Segundo registro histórico">#2</span>`;
      else if (r.rank === 3) rankBadge = `<span class="rank-badge rank-badge-bronze" title="Tercer registro histórico">#3</span>`;

      return `
        <tr>
          <td class="mono" style="white-space:nowrap">${rankBadge}</td>
          <td><a href="#dia/${r.date}" title="Abrir ficha diaria completa del ${r.date}"><strong>${fmtDateES(r.date)}</strong></a></td>
          <td class="mono"><a href="#almanaque/${r.year}">${r.year}</a></td>
          <td class="num val-cell-bar">
            <div class="data-bar-wrap">
              <div class="data-bar-fill ${barClass}" style="width:${pct}%"></div>
              <span class="data-bar-text"><strong>${fmtNum(r.value, 1)} ${unit}</strong></span>
            </div>
          </td>
          <td class="num">${fmtNum(r.temp_max, 1)}</td>
          <td class="num">${fmtNum(r.temp_min, 1)}</td>
          <td class="num">${fmtNum(r.temp_mean, 1)}</td>
          <td class="num">${fmtNum(r.rain_daily, 1)}</td>
          <td class="num">${fmtNum(r.wind_gust, 1)}</td>
        </tr>
      `;
    }).join('');
  }

  /* ------------------------------------------------------------------------
   * EVO-020 (EVO-D) & EVO-048: Funciones auxiliares de episodios climáticos extremos
   * ------------------------------------------------------------------------ */
  function renderExtremeEpisodesTable(rec) {
    const ee = rec.extreme_episodes || {};
    const tbody = document.getElementById('episodes-table-body');
    const cardsWrap = document.getElementById('episodes-cards-wrap');
    const tableWrap = document.getElementById('episodes-table-wrap');
    if (!tbody || !cardsWrap || !tableWrap) return;

    let list = ee.episodes || [];
    const filterType = STATE.episodes.filterType;
    const yearFilter = STATE.episodes.yearFilter;
    const searchQuery = (STATE.episodes.searchQuery || '').toLowerCase().trim();

    if (filterType && filterType !== 'all') {
      list = list.filter((e) => e.type === filterType);
    }
    if (yearFilter && yearFilter !== 'all') {
      list = list.filter((e) => String(e.year) === yearFilter);
    }
    if (searchQuery) {
      list = list.filter((e) => {
        const text = `${e.type_label || ''} ${e.start_date || ''} ${e.end_date || ''} ${e.summary || ''} ${e.year || ''} ${e.peak_value || ''}`.toLowerCase();
        return text.includes(searchQuery);
      });
    }

    // Gestionar modo de visualización: Tabla vs Fichas
    const isCards = STATE.episodes.viewMode === 'cards';
    tableWrap.style.display = isCards ? 'none' : 'block';
    cardsWrap.style.display = isCards ? 'grid' : 'none';

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:24px; color:var(--txt-muted)">No se han registrado episodios con los filtros y búsqueda seleccionados.</td></tr>`;
      cardsWrap.innerHTML = `<div style="grid-column: 1 / -1; text-align:center; padding:32px; color:var(--txt-muted)">No se han registrado episodios con los filtros y búsqueda seleccionados.</div>`;
      return;
    }

    // Renderizado modo Tabla
    tbody.innerHTML = list.map((e) => {
      const monthPart = e.start_date ? e.start_date.split('-')[1] : null;
      const almMonthHref = monthPart ? `#almanaque/${e.year}/mes-${monthPart}` : `#almanaque/${e.year}`;
      const yearHtml = e.is_provisional
        ? `<a href="${almMonthHref}" title="Abrir mes de este episodio en el almanaque">${e.year}</a> <span class="badge badge-provisional" style="font-size:0.65rem">prov.</span>`
        : `<a href="${almMonthHref}" title="Abrir mes de este episodio en el almanaque"><strong>${e.year}</strong></a>`;

      let metricHtml = '';
      if (e.total_rain_mm !== undefined) {
        metricHtml = `<strong>${fmtNum(e.total_rain_mm, 1)} mm</strong> <small style="display:block; color:var(--txt-muted)">total acumulado</small>`;
      } else if (e.mean_primary !== undefined) {
        const u = e.peak_value_unit === 'km/h' ? 'km/h' : '°C';
        metricHtml = `<strong>${fmtNum(e.mean_primary, 1)} ${u}</strong> <small style="display:block; color:var(--txt-muted)">${escapeHtml(e.mean_primary_label || '')}</small>`;
      } else {
        metricHtml = '—';
      }

      let extraHtml = '';
      if (e.extra_count !== undefined && e.extra_count > 0) {
        extraHtml = `<strong>${e.extra_count}</strong> <small style="color:var(--txt-muted)">${escapeHtml(e.extra_label || '')}</small>`;
      } else {
        extraHtml = `<span style="color:var(--txt-muted)">—</span>`;
      }

      return `
        <tr id="episode-${e.id}" class="episode-table-row">
          <td>
            <span class="episode-badge episode-badge-${e.type}">
              ${e.type_icon} ${escapeHtml(e.type_label)}
            </span>
          </td>
          <td>
            <a href="#explorador/${e.start_date}/${e.end_date}" title="Consultar las observaciones diarias de este periodo en el Explorador" style="text-decoration:underline; text-underline-offset:2px">
              <strong>${fmtDateES(e.start_date, false)}</strong> al <strong>${fmtDateES(e.end_date, false)}</strong>
            </a>
          </td>
          <td class="num mono"><strong>${e.duration_days} días</strong></td>
          <td class="mono">${yearHtml}</td>
          <td class="num mono">
            <strong style="color:${e.type_color || 'var(--txt-primary)'}">${fmtNum(e.peak_value, 1)} ${escapeHtml(e.peak_value_unit || '')}</strong>
          </td>
          <td><small>${fmtDateLinkES(e.peak_date, false)}</small></td>
          <td class="num mono">${metricHtml}</td>
          <td>${extraHtml}</td>
          <td><small style="line-height:1.35; display:block">${escapeHtml(e.summary)}</small></td>
        </tr>
      `;
    }).join('');

    // Renderizado modo Fichas / Tarjetas
    cardsWrap.innerHTML = list.map((e) => {
      const monthPart = e.start_date ? e.start_date.split('-')[1] : null;
      const almMonthHref = monthPart ? `#almanaque/${e.year}/mes-${monthPart}` : `#almanaque/${e.year}`;
      const yearHtml = e.is_provisional
        ? `<a href="${almMonthHref}" title="Abrir mes de este episodio en el almanaque">${e.year}</a> <span class="badge badge-provisional" style="font-size:0.65rem">prov.</span>`
        : `<a href="${almMonthHref}" title="Abrir mes de este episodio en el almanaque"><strong>${e.year}</strong></a>`;

      return `
        <article class="episode-catalog-card" id="episode-card-${e.id}">
          <div class="episode-catalog-card-header">
            <span class="episode-badge episode-badge-${e.type}">${e.type_icon} ${escapeHtml(e.type_label)}</span>
            <span class="episode-catalog-year">${yearHtml}</span>
          </div>
          <div class="episode-catalog-dates">
            <strong>${fmtDateLinkES(e.start_date, false)}</strong> al <strong>${fmtDateLinkES(e.end_date, false)}</strong>
            <span class="episode-catalog-dur">(${e.duration_days} días)</span>
          </div>
          <div class="episode-catalog-peak">
            <span>Pico:</span>
            <strong style="color:${e.type_color || 'var(--txt-primary)'}">${fmtNum(e.peak_value, 1)} ${escapeHtml(e.peak_value_unit || '')}</strong>
            <small>(${fmtDateLinkES(e.peak_date, false)})</small>
          </div>
          <p class="episode-catalog-summary">${escapeHtml(e.summary)}</p>
          <div class="episode-catalog-card-footer">
            <a href="#explorador/${e.start_date}/${e.end_date}" class="episode-link-subtle" title="Ver observaciones en el Explorador">
              ${getMeteoIcon('calendar-otd', { className: 'meteo-icon-sm' })} Datos diarios →
            </a>
            <a href="${almMonthHref}" class="episode-link-subtle" title="Ver en el almanaque">
              ${getMeteoIcon('almanac-book', { className: 'meteo-icon-sm' })} Almanaque →
            </a>
          </div>
        </article>
      `;
    }).join('');
  }

  function initExtremeEpisodes(rec) {
    renderExtremeEpisodesTable(rec);

    // Botones de filtro de categoría
    const filterBtns = document.querySelectorAll('.episodes-filter-btn');
    filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        filterBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        STATE.episodes.filterType = btn.dataset.type || 'all';
        renderExtremeEpisodesTable(rec);
      });
    });

    // Tarjetas KPI de resumen clickables para filtrar directamente
    const kpiCards = document.querySelectorAll('.episode-kpi-card-clickable');
    kpiCards.forEach((kpi) => {
      kpi.addEventListener('click', () => {
        const type = kpi.dataset.filterType;
        if (type) {
          STATE.episodes.filterType = type;
          filterBtns.forEach((b) => {
            if (b.dataset.type === type) b.classList.add('active');
            else b.classList.remove('active');
          });
          renderExtremeEpisodesTable(rec);
          document.getElementById('sec-episodes-catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      kpi.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          kpi.click();
        }
      });
    });

    // Buscador en tiempo real de episodios
    const searchInput = document.getElementById('input-episodes-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        STATE.episodes.searchQuery = e.target.value;
        renderExtremeEpisodesTable(rec);
      });
    }

    // Selector de año
    const yearSelect = document.getElementById('select-episodes-year');
    if (yearSelect) {
      yearSelect.value = STATE.episodes.yearFilter;
      yearSelect.addEventListener('change', (e) => {
        STATE.episodes.yearFilter = e.target.value;
        renderExtremeEpisodesTable(rec);
      });
    }

    // Conmutadores de vista Tabla vs Fichas
    const btnTable = document.getElementById('btn-episodes-view-table');
    const btnCards = document.getElementById('btn-episodes-view-cards');
    if (btnTable && btnCards) {
      btnTable.addEventListener('click', () => {
        btnTable.classList.add('active');
        btnCards.classList.remove('active');
        STATE.episodes.viewMode = 'table';
        renderExtremeEpisodesTable(rec);
      });
      btnCards.addEventListener('click', () => {
        btnCards.classList.add('active');
        btnTable.classList.remove('active');
        STATE.episodes.viewMode = 'cards';
        renderExtremeEpisodesTable(rec);
      });
    }

    document.getElementById('btn-export-episodes-xlsx')?.addEventListener('click', () => {
      exportExtremeEpisodesToExcel(rec.extreme_episodes);
    });
  }

  /* ------------------------------------------------------------------------
   * AÑO HIDROLÓGICO (1 oct – 30 sep) Y VALORES DE REFERENCIA COMPLEMENTARIOS
   * ------------------------------------------------------------------------ */
  function computeHydrologicalYears(almanacs) {
    const availYears = getAvailableYears();
    const buckets = new Map();
    let maxObservedDate = '';

    availYears.forEach((y) => {
      const ds = almanacs[y]?.daily_series;
      if (!ds || !ds.dates) return;
      for (let i = 0; i < ds.dates.length; i += 1) {
        const dStr = ds.dates[i];
        if (!dStr) continue;
        if (dStr > maxObservedDate) maxObservedDate = dStr;
        const yr = Number(dStr.slice(0, 4));
        const mo = Number(dStr.slice(5, 7));
        const rain = ds.rain_daily ? ds.rain_daily[i] : null;
        const eto = ds.eto ? ds.eto[i] : null;
        if (rain === null || rain === undefined) continue;

        const startYr = mo >= 10 ? yr : yr - 1;
        const endYr = startYr + 1;
        const key = `${startYr}-${endYr}`;
        if (!buckets.has(key)) {
          buckets.set(key, {
            key,
            label: `${startYr}–${endYr}`,
            startYr,
            endYr,
            startDate: dStr,
            endDate: dStr,
            validDays: 0,
            rainTotal: 0,
            rainDays02: 0,
            rainDays10: 0,
            etoSum: 0,
            etoCount: 0,
            maxDailyRain: null,
            maxDailyDate: null,
          });
        }
        const b = buckets.get(key);
        if (dStr < b.startDate) b.startDate = dStr;
        if (dStr > b.endDate) b.endDate = dStr;
        b.validDays += 1;
        b.rainTotal += Number(rain);
        if (Number(rain) >= 0.2) b.rainDays02 += 1;
        if (Number(rain) >= 10.0) b.rainDays10 += 1;
        if (eto !== null && eto !== undefined) {
          b.etoSum += Number(eto);
          b.etoCount += 1;
        }
        if (b.maxDailyRain === null || Number(rain) > b.maxDailyRain) {
          b.maxDailyRain = Number(rain);
          b.maxDailyDate = dStr;
        }
      }
    });

    const minAvail = availYears.length ? availYears[0] : 2022;
    const years = Array.from(buckets.values())
      .filter((b) => b.startYr >= minAvail) // Excluye 2021–2022 sin oct–dic 2021
      .sort((a, b) => a.startYr - b.startYr)
      .map((b) => {
        const expectedEnd = `${b.endYr}-09-30`;
        const isCurrent = maxObservedDate < expectedEnd;
        const isComplete = !isCurrent && b.validDays >= 300;
        const rainTotal = Number(b.rainTotal.toFixed(1));
        const etoTotal = b.etoCount > 0 ? Number(b.etoSum.toFixed(1)) : null;
        const waterBalance = etoTotal !== null ? Number((rainTotal - etoTotal).toFixed(1)) : null;
        return {
          ...b,
          rainTotal,
          etoTotal,
          waterBalance,
          isCurrent,
          isComplete,
        };
      });

    const completed = years.filter((y) => y.isComplete);
    const meanRain = completed.length
      ? Number((completed.reduce((acc, y) => acc + y.rainTotal, 0) / completed.length).toFixed(1))
      : null;

    return {
      years,
      completedCount: completed.length,
      meanRain,
      currentHydro: years.find((y) => y.isCurrent) || null,
    };
  }

  function computeReferenceClimateSupplementary(almanacs) {
    const consolidatedYears = getAvailableYears().filter((y) => almanacs[y] && !almanacs[y].is_provisional);
    const months = [];
    const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

    for (let mNum = 1; mNum <= 12; mNum += 1) {
      const tmaxVals = [];
      const tminVals = [];
      const humVals = [];
      const presVals = [];
      const windVals = [];
      const solarVals = [];
      let gustMax = null;
      let gustDate = null;
      let gustYear = null;
      let validYearsCount = 0;

      consolidatedYears.forEach((y) => {
        const mObj = (almanacs[y]?.monthly || []).find((m) => m.month === mNum);
        if (!mObj || !mObj.calendar_days || (mObj.valid_days / mObj.calendar_days) < 0.8) return;
        validYearsCount += 1;
        if (mObj.temp_max_mean !== null && mObj.temp_max_mean !== undefined) tmaxVals.push(Number(mObj.temp_max_mean));
        if (mObj.temp_min_mean !== null && mObj.temp_min_mean !== undefined) tminVals.push(Number(mObj.temp_min_mean));
        if (mObj.humidity_mean !== null && mObj.humidity_mean !== undefined) humVals.push(Number(mObj.humidity_mean));
        if (mObj.pressure_mean !== null && mObj.pressure_mean !== undefined) presVals.push(Number(mObj.pressure_mean));
        if (mObj.wind_speed_mean !== null && mObj.wind_speed_mean !== undefined) windVals.push(Number(mObj.wind_speed_mean));
        if (mObj.solar_max !== null && mObj.solar_max !== undefined) solarVals.push(Number(mObj.solar_max));
        if (mObj.wind_gust_max !== null && mObj.wind_gust_max !== undefined) {
          const g = Number(mObj.wind_gust_max);
          if (gustMax === null || g > gustMax) {
            gustMax = g;
            gustDate = mObj.wind_gust_date || null;
            gustYear = y;
          }
        }
      });

      months.push({
        month: mNum,
        name: MONTH_NAMES_ES[mNum - 1],
        yearsCount: validYearsCount,
        tempMaxMean: avg(tmaxVals),
        tempMinMean: avg(tminVals),
        humidityMean: avg(humVals),
        pressureMean: avg(presVals),
        windSpeedMean: avg(windVals),
        windGustMax: gustMax,
        windGustDate: gustDate,
        windGustYear: gustYear,
        solarMaxMean: avg(solarVals),
      });
    }

    const annGust = months.reduce((best, m) => (
      m.windGustMax !== null && (best === null || m.windGustMax > best.windGustMax) ? m : best
    ), null);

    return {
      months,
      annual: {
        tempMaxMean: avg(months.map((m) => m.tempMaxMean).filter((v) => v !== null)),
        tempMinMean: avg(months.map((m) => m.tempMinMean).filter((v) => v !== null)),
        humidityMean: avg(months.map((m) => m.humidityMean).filter((v) => v !== null)),
        pressureMean: avg(months.map((m) => m.pressureMean).filter((v) => v !== null)),
        windSpeedMean: avg(months.map((m) => m.windSpeedMean).filter((v) => v !== null)),
        windGustMax: annGust ? annGust.windGustMax : null,
        windGustDate: annGust ? annGust.windGustDate : null,
        windGustYear: annGust ? annGust.windGustYear : null,
        solarMaxMean: avg(months.map((m) => m.solarMaxMean).filter((v) => v !== null)),
      },
    };
  }

  function renderHydrologicalYearChart(hydroData) {
    const canvas = document.getElementById('chart-comp-hydro-year');
    if (!canvas || typeof Chart === 'undefined' || !hydroData || !hydroData.years.length) return;
    const pal = chartPalette();
    const labels = hydroData.years.map((y) => (y.isCurrent ? `${y.label} (en curso)` : y.label));
    const values = hydroData.years.map((y) => y.rainTotal);
    const bgColors = hydroData.years.map((y) => (y.isCurrent ? 'rgba(13, 148, 136, 0.55)' : 'rgba(29, 78, 216, 0.78)'));
    const datasets = [
      {
        type: 'bar',
        label: 'Lluvia acumulada (mm)',
        data: values,
        backgroundColor: bgColors,
        borderColor: hydroData.years.map((y) => (y.isCurrent ? '#0d9488' : '#1d4ed8')),
        borderWidth: 1,
        borderRadius: 3,
      },
    ];
    if (hydroData.meanRain !== null) {
      datasets.push({
        type: 'line',
        label: `Media completos (${fmtNum(hydroData.meanRain, 1)} mm)`,
        data: labels.map(() => hydroData.meanRain),
        borderColor: '#b91c1c',
        borderDash: [6, 4],
        borderWidth: 2,
        pointRadius: 0,
        fill: false,
      });
    }
    createChart('comp_hydro_year', 'chart-comp-hydro-year', {
      type: 'bar',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: pal.text } },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${fmtNum(ctx.parsed.y, 1)} mm`,
            },
          },
        },
        scales: {
          x: { ticks: { color: pal.text }, grid: { display: false } },
          y: {
            beginAtZero: true,
            title: { display: true, text: 'Precipitación (mm)', color: pal.text },
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
        },
      },
    });
  }

  function exportHydrologicalYearsToExcel(hydroData) {
    if (!hydroData || !hydroData.years) return;
    const rows = [
      ['Año hidrológico', 'Estado', 'Inicio', 'Fin', 'Días obs.', 'Lluvia total (mm)', 'Días >= 0,2 mm', 'Días >= 10 mm', 'ET0 (mm)', 'Balance P - ET0 (mm)', 'Máxima 24 h (mm)', 'Fecha máxima'],
      ...hydroData.years.map((hy) => [
        hy.label,
        hy.isCurrent ? 'En curso' : (hy.isComplete ? 'Completo' : 'Parcial'),
        hy.startDate,
        hy.endDate,
        hy.validDays,
        hy.rainTotal,
        hy.rainDays02,
        hy.rainDays10,
        hy.etoTotal,
        hy.waterBalance,
        hy.maxDailyRain,
        hy.maxDailyDate || '',
      ]),
    ];
    exportWorkbookToXLSX({ 'Anos_Hidrologicos': rows }, 'meteoriotuerto_anos_hidrologicos.xlsx');
  }

  function exportReferenceSupplementaryToExcel(refSuppData) {
    if (!refSuppData || !refSuppData.months) return;
    const rows = [
      ['Mes', 'Años válidos', 'T. máx. media (°C)', 'T. mín. media (°C)', 'Humedad media (%)', 'Presión media (hPa)', 'Viento medio (km/h)', 'Racha máx. abs. (km/h)', 'Fecha racha', 'Solar máx. media (W/m²)'],
      ...refSuppData.months.map((m) => [
        m.name,
        m.yearsCount,
        m.tempMaxMean !== null ? Number(m.tempMaxMean.toFixed(1)) : null,
        m.tempMinMean !== null ? Number(m.tempMinMean.toFixed(1)) : null,
        m.humidityMean !== null ? Number(m.humidityMean.toFixed(1)) : null,
        m.pressureMean !== null ? Number(m.pressureMean.toFixed(1)) : null,
        m.windSpeedMean !== null ? Number(m.windSpeedMean.toFixed(1)) : null,
        m.windGustMax !== null ? Number(m.windGustMax.toFixed(1)) : null,
        m.windGustDate || '',
        m.solarMaxMean !== null ? Number(m.solarMaxMean.toFixed(0)) : null,
      ]),
    ];
    exportWorkbookToXLSX({ 'Referencia_2022_2025': rows }, 'meteoriotuerto_valores_referencia_2022_2025.xlsx');
  }

  /* ------------------------------------------------------------------------
   * VISTA 5: COMPARATIVAS ENTRE AÑOS
   * ------------------------------------------------------------------------ */
  async function renderComparativas() {
    const [comp, almanacs] = await Promise.all([
      ensureComparisonsLoaded(),
      ensureAllAlmanacsLoaded(),
    ]);
    const container = document.getElementById('view-comparativas');
    const ref = comp.reference_baseline;
    const rows = comp.yearly_table;
    const refRows = rows.filter((r) => !r.is_provisional);
    const refMean = (field) => {
      const vals = refRows.map((r) => r[field]).filter((v) => v !== null && v !== undefined && !Number.isNaN(Number(v)));
      return vals.length ? vals.reduce((a, b) => a + Number(b), 0) / vals.length : null;
    };
    const refMax = (field) => {
      const vals = refRows.map((r) => r[field]).filter((v) => v !== null && v !== undefined && !Number.isNaN(Number(v)));
      return vals.length ? Math.max(...vals.map(Number)) : null;
    };
    const refMin = (field) => {
      const vals = refRows.map((r) => r[field]).filter((v) => v !== null && v !== undefined && !Number.isNaN(Number(v)));
      return vals.length ? Math.min(...vals.map(Number)) : null;
    };

    // Cómputo del Año Hidrológico (1 de octubre – 30 de septiembre) y Valores de referencia complementarios (2022–2025)
    const hydroData = computeHydrologicalYears(almanacs);
    const refSuppData = computeReferenceClimateSupplementary(almanacs);

    const hydroRowsHtml = hydroData.years.map((hy) => {
      const anomRain = (hy.isComplete && hydroData.meanRain !== null) ? (hy.rainTotal - hydroData.meanRain) : null;
      const anomPct = (anomRain !== null && hydroData.meanRain > 0) ? ((anomRain / hydroData.meanRain) * 100) : null;
      const statusBadge = hy.isCurrent
        ? '<span class="badge badge-provisional">En curso</span>'
        : (!hy.isComplete ? '<span class="badge">Parcial</span>' : '<span class="badge badge-complete">Completo</span>');
      return `
        <tr>
          <td class="mono"><strong>${hy.label}</strong> ${statusBadge}</td>
          <td class="mono" style="font-size:0.82rem;color:var(--txt-secondary)">${hy.startDate} → ${hy.endDate}</td>
          <td class="num">${hy.validDays} d</td>
          <td class="num" style="color:var(--accent-rain)"><strong>${fmtNum(hy.rainTotal, 1)} mm</strong></td>
          <td class="num">${anomPct !== null ? fmtSignNum(anomPct, 1, '%') : '—'}</td>
          <td class="num">${hy.rainDays02} d</td>
          <td class="num">${hy.rainDays10} d</td>
          <td class="num">${hy.etoTotal !== null ? `${fmtNum(hy.etoTotal, 1)} mm` : '—'}</td>
          <td class="num" style="color:${(hy.waterBalance ?? 0) >= 0 ? '#059669' : '#dc2626'}"><strong>${hy.waterBalance !== null ? fmtSignNum(hy.waterBalance, 1, 'mm') : '—'}</strong></td>
          <td class="num">${hy.maxDailyRain !== null ? `<a href="#dia/${hy.maxDailyDate}" title="Abrir ficha del ${hy.maxDailyDate}">${fmtNum(hy.maxDailyRain, 1)} mm</a> <small class="mono">(${hy.maxDailyDate})</small>` : '—'}</td>
        </tr>
      `;
    }).join('');

    const refSuppRowsHtml = refSuppData.months.map((m) => `
      <tr>
        <td><strong>${m.name}</strong></td>
        <td class="num">${m.yearsCount}</td>
        <td class="num">${fmtNum(m.tempMaxMean, 1)} °C</td>
        <td class="num">${fmtNum(m.tempMinMean, 1)} °C</td>
        <td class="num">${fmtNum(m.humidityMean, 1)} %</td>
        <td class="num">${fmtNum(m.pressureMean, 1)} hPa</td>
        <td class="num">${fmtNum(m.windSpeedMean, 1)} km/h</td>
        <td class="num">${m.windGustMax !== null ? (m.windGustDate ? `<a href="#dia/${m.windGustDate}" title="Abrir ficha del ${m.windGustDate}"><strong>${fmtNum(m.windGustMax, 1)} km/h</strong></a> <small>(${m.windGustYear})</small>` : `<strong>${fmtNum(m.windGustMax, 1)} km/h</strong>`) : '—'}</td>
        <td class="num">${m.solarMaxMean !== null ? `${fmtNum(m.solarMaxMean, 0)} W/m²` : '—'}</td>
      </tr>
    `).join('');

    const tableRowsHtml = rows.map((r) => `
      <tr>
        <td class="mono"><a href="#almanaque/${r.year}"><strong>${r.year}</strong></a> ${r.is_provisional ? '<span class="badge badge-provisional">Prov.</span>' : ''}</td>
        <td>${escapeHtml(r.character)}</td>
        <td class="num"><strong>${fmtNum(r.temp_mean, 1)} °C</strong></td>
        <td class="num">${r.is_provisional ? '—' : fmtSignNum(r.temp_anomaly_vs_series, 2, '°C')}</td>
        <td class="num">${fmtNum(r.temp_median, 1)} °C</td>
        <td class="num" style="color:var(--accent-heat)">${fmtNum(r.temp_max_abs, 1)} °C</td>
        <td class="num" style="color:var(--accent-cold)">${fmtNum(r.temp_min_abs, 1)} °C</td>
        <td class="num" style="color:var(--accent-forest)"><strong>${r.comfort_days_15_25}</strong> <small>(${fmtNum(r.comfort_pct_15_25, 1)} %)</small></td>
        <td class="num" style="color:var(--accent-rain)"><strong>${fmtNum(r.rain_total_mm, 1)} mm</strong></td>
        <td class="num">${r.is_provisional ? '—' : fmtSignNum(r.rain_anomaly_pct, 1, '%')}</td>
        <td class="num">${r.rain_days_02}</td>
        <td class="num">${r.rain_days_30}</td>
        <td class="num">${r.frost_days}</td>
        <td class="num">${r.hot_days_30}</td>
        <td class="num">${r.tropical_nights}</td>
        <td class="num"><strong>${r.foehn_days ?? '—'}</strong></td>
        <td class="num">${fmtNum(r.hdd_15_5, 1)}</td>
        <td class="num">${fmtNum(r.cdd_21_0, 1)}</td>
        <td class="num" style="color:var(--accent-forest)"><strong>${fmtNum(r.gdd_10_0, 1)}</strong></td>
        <td class="num">${fmtNum(r.wind_gust_max_kmh, 1)} km/h</td>
      </tr>
    `).join('');

    const wbc = comp.water_balance_comparison || {};
    const wbYears = wbc.years || {};
    const wbTableRowsHtml = Object.keys(wbYears).sort().map((y) => {
      const yd = wbYears[y];
      const isProv = y === '2026';
      const isSurplus = yd.water_balance_mm >= 0;
      return `
        <tr>
          <td class="mono">
            <a href="#almanaque/${y}"><strong>${y}</strong></a>
            ${isProv ? '<span class="badge badge-provisional">Prov.</span>' : ''}
          </td>
          <td class="num" style="color:var(--accent-rain)"><strong>${fmtNum(yd.rain_total_mm, 1)} mm</strong></td>
          <td class="num" style="color:#0284c7"><strong>${fmtNum(yd.eto_total_mm, 1)} mm</strong></td>
          <td class="num" style="color:${isSurplus ? '#059669' : '#ea580c'}"><strong>${isSurplus ? '+' : ''}${fmtNum(yd.water_balance_mm, 1)} mm</strong></td>
          <td class="num" style="color:#ea580c"><strong>${yd.summer_balance_mm > 0 ? '+' : ''}${fmtNum(yd.summer_balance_mm, 1)} mm</strong></td>
          <td class="num">${yd.deficit_days}</td>
          <td class="num">${yd.surplus_days}</td>
          <td>${escapeHtml(yd.driest_month || '—')} (${fmtNum(yd.driest_month_mm, 1)} mm)</td>
          <td>${escapeHtml(yd.wettest_month || '—')} (+${fmtNum(yd.wettest_month_mm, 1)} mm)</td>
        </tr>
      `;
    }).join('');

    // EVO-040: Primer Quinquenio Climatológico (2022–2026) · Normales Provisionales OMM
    const q5 = comp.quinquennium_2022_2026 || {};
    const q5Ann = q5.annual_summary || {};
    const q5Months = q5.monthly_normals || [];
    const q5Rec = q5Ann.records_lustrum || {};
    const q5RainPct = q5Ann.rain_days_02 != null ? (q5Ann.rain_days_02 / 365.25) * 100 : null;

    // KPIs dinámicos de precipitación acumulada para el año en curso (2026)
    const cumData = comp.cumulative_precipitation || {};
    const cum2026Arr = cumData.years?.['2026'] || [];
    let cumLastIdx = -1;
    for (let i = cum2026Arr.length - 1; i >= 0; i -= 1) {
      if (cum2026Arr[i] !== null && cum2026Arr[i] !== undefined) {
        cumLastIdx = i;
        break;
      }
    }
    const cum2026Val = cumLastIdx >= 0 ? cum2026Arr[cumLastIdx] : null;
    const cum2026Label = cumLastIdx >= 0 ? (cumData.labels?.[cumLastIdx] || 'última fecha') : 'última fecha';
    const cumBaseAtDate = cumLastIdx >= 0 ? (cumData.baseline_mean?.[cumLastIdx] ?? null) : null;
    const cumDiffMm = (cum2026Val !== null && cumBaseAtDate !== null) ? (cum2026Val - cumBaseAtDate) : null;
    const cumDiffPct = (cumDiffMm !== null && cumBaseAtDate) ? (cumDiffMm / cumBaseAtDate) * 100 : null;
    const wettestYearRow = rows.filter((r) => !r.is_provisional).reduce((best, r) => (!best || r.rain_total_mm > best.rain_total_mm ? r : best), null);

    const q5TableRowsHtml = q5Months.map((m) => {
      const isCons = m.is_fully_consolidated;
      return `
        <tr>
          <td><strong>${m.name}</strong></td>
          <td class="num">${m.sample_years_count}/5 ${isCons ? '<span class="badge" style="font-size:0.65rem;background:#059669;color:#fff">5 años</span>' : '<span class="badge" style="font-size:0.65rem;background:#d97706;color:#fff">4 años</span>'}</td>
          <td class="num"><strong>${fmtNum(m.temp_mean, 1)} °C</strong></td>
          <td class="num">${fmtNum(m.temp_max_mean, 1)} °C</td>
          <td class="num">${fmtNum(m.temp_min_mean, 1)} °C</td>
          <td class="num" style="color:var(--accent-heat)">${fmtNum(m.temp_max_abs, 1)} °C <small>('${String(m.temp_max_abs_year).slice(2)})</small></td>
          <td class="num" style="color:var(--accent-cold)">${fmtNum(m.temp_min_abs, 1)} °C <small>('${String(m.temp_min_abs_year).slice(2)})</small></td>
          <td class="num" style="color:var(--accent-rain)"><strong>${fmtNum(m.rain_total_mm, 1)} mm</strong></td>
          <td class="num">${fmtNum(m.rain_days_02, 1)} d</td>
          <td class="num">${fmtNum(m.rain_days_10, 1)} d</td>
          <td class="num" style="color:var(--accent-rain)">${fmtNum(m.rain_max_day_mm, 1)} mm <small>('${String(m.rain_max_day_year).slice(2)})</small></td>
          <td class="num">${fmtNum(m.frost_days, 1)} d</td>
          <td class="num">${fmtNum(m.hot_days_30, 1)} d</td>
          <td class="num">${fmtNum(m.foehn_days, 1)} d</td>
          <td class="num">${fmtNum(m.eto_mm, 1)} mm</td>
          <td class="num" style="color:${(m.water_balance_mm ?? 0) >= 0 ? '#059669' : '#ea580c'}"><strong>${(m.water_balance_mm ?? 0) >= 0 ? '+' : ''}${fmtNum(m.water_balance_mm, 1)} mm</strong></td>
        </tr>
      `;
    }).join('');

    container.innerHTML = `
      <header class="editorial-masthead editorial-hero" aria-label="Cabecera editorial de comparativas interanuales">
        <div class="editorial-masthead-kicker">
          ${getMeteoIcon('fleuron')} METEORIOTUERTO · ANÁLISIS CLIMATOLÓGICO MULTIANUAL Y NORMALES DEL PRIMER QUINQUENIO (2022–2026)
        </div>
        <h2 id="comparativas-heading" class="editorial-masthead-title editorial-title">Comparativas entre años (2022–${Math.max(...getAvailableYears())})</h2>
        <p class="editorial-masthead-meta editorial-lead">
          Análisis comparativo del régimen térmico, pluviométrico y de extremos entre los años documentados por
          MeteoRiotuerto. Permite contrastar las anomalías respecto al promedio de la serie completa disponible
          y examinar la variabilidad interanual de cada mes.
        </p>
      </header>

      <div class="callout callout-warning" style="margin-bottom:24px; border-left-width:5px; padding:18px 22px">
        <h4 style="font-size:1rem; font-weight:700; margin-bottom:8px; color:var(--txt-primary)">
          ${getMeteoIcon('almanac-book', { className: 'meteo-icon-sm' })} Alcance científico: Comparaciones anuales y representatividad climatológica
        </h4>
        <p style="margin-bottom:8px; line-height:1.55">
          Este archivo proporciona <strong>comparaciones anuales muy útiles</strong> para examinar el comportamiento y la variabilidad meteorológica reciente en Barrio de Arriba.
          Sin embargo, <strong>la serie todavía no permite establecer normales climatológicas estándar de 30 años ni atribuir tendencias climáticas sólidas con garantías estadísticas</strong>.
        </p>
        <p style="font-size:0.86rem; color:var(--txt-secondary); margin:0">
          Según los estándares de la Organización Meteorológica Mundial (OMM), la definición de normales climatológicas requiere un mínimo de 30 años de registros homogéneos. Las anomalías mostradas a continuación se calculan exclusivamente respecto al promedio de los años completos disponibles en este archivo local (2022–2025: <strong>${fmtNum(ref.mean_annual_temp_c, 2)} °C</strong> y <strong>${fmtNum(ref.mean_annual_rain_mm, 1)} mm/año</strong>), con fines divulgativos y de comparación entre ejercicios recientes.
        </p>
      </div>

      <!-- EVO-011: Comparador cara a cara (head-to-head) entre dos años o meses -->
      <section class="section-block h2h-section" id="h2h-comparator-container" aria-labelledby="h2h-heading"></section>

      <div class="section-header">
        <div>
          <h3 class="section-title">Gráficos comparativos interanuales</h3>
          <p class="section-subtitle">Anomalías respecto a la media 2022–2025 y distribución mensual superpuesta</p>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:0.88rem;font-weight:600;cursor:pointer">
          <input type="checkbox" id="chk-include-2026" ${STATE.include2026InComparisons ? 'checked' : ''}>
          <span>Incluir el año en curso ${(STATE.cache.index?.series_overview?.provisional_years || [2027]).join(', ')} (provisional) en los gráficos</span>
        </label>
      </div>

      <!-- Gráfico espagueti de precipitación acumulada interanual (EVO-001) -->
      <div class="chart-panel" style="margin-bottom:28px">
        <div class="chart-panel-header">
          <div>
            <h4 class="chart-panel-title">${getMeteoIcon('rain-gauge', { className: 'meteo-icon-sm' })} Evolución interanual de la precipitación acumulada (curva espagueti)</h4>
            <p class="chart-panel-subtitle">Suma diaria acumulada (1 ene – 31 dic) de cada año y contraste con la curva media de referencia 2022–2025</p>
          </div>
          ${renderChartExportBtn('chart-comp-cum-rain', 'Precipitación acumulada interanual')}
        </div>
        <div class="chart-canvas-wrap" style="height:440px">
          <canvas id="chart-comp-cum-rain" role="img" aria-label="Evolución interanual de la precipitación acumulada" aria-describedby="chart-comp-cum-rain-a11y-desc"></canvas>
        </div>
        <div class="cum-rain-kpis">
          <div class="cum-kpi-box">
            <span class="cum-kpi-label">Año en curso 2026 (al ${escapeHtml(cum2026Label)})</span>
            <span class="cum-kpi-val" style="color:var(--accent-rain)">${fmtNum(cum2026Val, 1)} mm</span>
            <span class="cum-kpi-sub">Registro provisional en observación</span>
          </div>
          <div class="cum-kpi-box">
            <span class="cum-kpi-label">Media esperada a ${escapeHtml(cum2026Label)}</span>
            <span class="cum-kpi-val">${fmtNum(cumBaseAtDate, 1)} mm</span>
            <span class="cum-kpi-sub">Promedio acumulado 2022–2025</span>
          </div>
          <div class="cum-kpi-box">
            <span class="cum-kpi-label">${(cumDiffMm ?? 0) >= 0 ? 'Superávit' : 'Déficit'} acumulado 2026</span>
            <span class="cum-kpi-val" style="color:${(cumDiffMm ?? 0) >= 0 ? '#059669' : '#ea580c'}">${fmtSignNum(cumDiffMm, 1, 'mm')} (${fmtSignNum(cumDiffPct, 1, '%')})</span>
            <span class="cum-kpi-sub">Balance hídrico frente al promedio a igual fecha</span>
          </div>
          <div class="cum-kpi-box">
            <span class="cum-kpi-label">Año récord más lluvioso</span>
            <span class="cum-kpi-val" style="color:#2563eb">${wettestYearRow ? `${wettestYearRow.year} (${fmtNum(wettestYearRow.rain_total_mm, 1)} mm)` : '—'}</span>
            <span class="cum-kpi-sub">Máximo absoluto de la serie</span>
          </div>
        </div>
      </div>

      <div class="charts-grid-2">
        <div class="chart-panel">
          <div class="chart-panel-header">
            <div>
              <h4 class="chart-panel-title">Anomalía pluviométrica anual respecto a la media 2022–2025</h4>
              <p class="chart-panel-subtitle">Diferencia en milímetros (mm) respecto a la referencia de ${fmtNum(ref.mean_annual_rain_mm, 1)} mm</p>
            </div>
            ${renderChartExportBtn('chart-comp-rain-anom', 'Anomalía pluviométrica anual')}
          </div>
          <div class="chart-canvas-wrap">
            <canvas id="chart-comp-rain-anom" role="img" aria-label="Anomalía pluviométrica anual respecto a la media" aria-describedby="chart-comp-rain-anom-a11y-desc"></canvas>
          </div>
        </div>

        <div class="chart-panel">
          <div class="chart-panel-header">
            <div>
              <h4 class="chart-panel-title">Comparativa de días de umbrales climáticos por año</h4>
              <p class="chart-panel-subtitle">Heladas (≤0 °C), calor (≥30 °C), lluvia intensa (≥30 mm) y viento fuerte (≥40 km/h)</p>
            </div>
            ${renderChartExportBtn('chart-comp-thresholds', 'Umbrales climáticos por año')}
          </div>
          <div class="chart-canvas-wrap">
            <canvas id="chart-comp-thresholds" role="img" aria-label="Comparativa de días de umbrales climáticos por año" aria-describedby="chart-comp-thresholds-a11y-desc"></canvas>
          </div>
        </div>
      </div>

      <div class="charts-grid-2">
        <div class="chart-panel">
          <div class="chart-panel-header">
            <div>
              <h4 class="chart-panel-title">Precipitación mensual comparada (Enero – Diciembre)</h4>
              <p class="chart-panel-subtitle">Evolución mensual por año frente al promedio mensual 2022–2025</p>
            </div>
            ${renderChartExportBtn('chart-comp-monthly-rain', 'Precipitación mensual comparada')}
          </div>
          <div class="chart-canvas-wrap">
            <canvas id="chart-comp-monthly-rain" role="img" aria-label="Precipitación mensual comparada interanual" aria-describedby="chart-comp-monthly-rain-a11y-desc"></canvas>
          </div>
        </div>

        <div class="chart-panel">
          <div class="chart-panel-header">
            <div>
              <h4 class="chart-panel-title">Temperatura media mensual comparada (Enero – Diciembre)</h4>
              <p class="chart-panel-subtitle">Curvas térmicas anuales superpuestas (°C)</p>
            </div>
            ${renderChartExportBtn('chart-comp-monthly-temp', 'Temperatura media mensual comparada')}
          </div>
          <div class="chart-canvas-wrap">
            <canvas id="chart-comp-monthly-temp" role="img" aria-label="Temperatura media mensual comparada interanual" aria-describedby="chart-comp-monthly-temp-a11y-desc"></canvas>
          </div>
        </div>
      </div>

      <!-- Gráfico comparativo de Grados Día (EVO-006) -->
      <div class="chart-panel" style="margin-bottom:28px">
        <div class="chart-panel-header">
          <div>
            <h4 class="chart-panel-title">🌱 Grados día anuales comparados (Calefacción HDD, Refrigeración CDD y Crecimiento GDD)</h4>
            <p class="chart-panel-subtitle">
              Demanda de calefacción en viviendas (HDD base 15,5 °C), sobrecalentamiento estival (CDD base 21,0 °C) y acumulación de energía biológica para praderas y huertas (GDD base 10,0 °C)
            </p>
          </div>
          ${renderChartExportBtn('chart-comp-degree-days', 'Grados día anuales comparados')}
        </div>
        <div class="chart-canvas-wrap" style="height:360px">
          <canvas id="chart-comp-degree-days" role="img" aria-label="Grados día anuales comparados: HDD, CDD y GDD" aria-describedby="chart-comp-degree-days-a11y-desc"></canvas>
        </div>
      </div>

      <!-- Gráfico comparativo de distribución térmica por bandas (EVO-007) -->
      <div class="chart-panel" style="margin-bottom:28px">
        <div class="chart-panel-header">
          <div>
            <h4 class="chart-panel-title">🌡️ Reparto de días por bandas térmicas y de confort (2022–2026)</h4>
            <p class="chart-panel-subtitle">
              Distribución porcentual acumulada (100 %) de los días de cada año según la temperatura máxima diaria: frío riguroso, fresco, templado, agradable, cálido y calor intenso
            </p>
          </div>
          ${renderChartExportBtn('chart-comp-thermal-distribution', 'Reparto de días por bandas térmicas')}
        </div>
        <div class="chart-canvas-wrap" style="height:320px">
          <canvas id="chart-comp-thermal-distribution" role="img" aria-label="Reparto de días por bandas térmicas y de confort" aria-describedby="chart-comp-thermal-distribution-a11y-desc"></canvas>
        </div>
      </div>

      <!-- EVO-019 (EVO-C): Climatología estacional comparada (Trimestres canónicos OMM) -->
      <section class="section-block seasonal-section" id="seasonal-comparison-section" aria-labelledby="seasonal-heading">
        <div class="section-header">
          <div>
            <h3 id="seasonal-heading" class="section-title">${getMeteoIcon('calendar-otd', { className: 'meteo-icon-sm' })} Climatología estacional comparada (Trimestres canónicos DJF, MAM, JJA, SON)</h3>
            <p class="section-subtitle">
              Evolución interanual de los 4 trimestres climáticos canónicos de la Organización Meteorológica Mundial (OMM): Invierno (DJF), Primavera (MAM), Verano (JJA) y Otoño (SON)
            </p>
          </div>
          <div>
            <button type="button" id="btn-export-seasonal-xlsx" class="btn btn-excel">
              ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar climatología estacional a Excel (.xlsx)
            </button>
          </div>
        </div>

        <!-- Barra de pestañas de estaciones -->
        <div class="seasonal-tabs-bar" role="tablist" aria-label="Filtro de estación climatológica">
          <button type="button" class="seasonal-tab-btn active" data-season="all" id="btn-season-all">🌐 Todas las estaciones</button>
          <button type="button" class="seasonal-tab-btn" data-season="winter" id="btn-season-winter">❄️ Invierno (DJF)</button>
          <button type="button" class="seasonal-tab-btn" data-season="spring" id="btn-season-spring">🌸 Primavera (MAM)</button>
          <button type="button" class="seasonal-tab-btn" data-season="summer" id="btn-season-summer">☀️ Verano (JJA)</button>
          <button type="button" class="seasonal-tab-btn" data-season="autumn" id="btn-season-autumn">🍂 Otoño (SON)</button>
        </div>

        <!-- Panel del gráfico comparativo estacional -->
        <div class="chart-panel" style="margin-top:16px; margin-bottom:24px">
          <div class="chart-panel-header" style="flex-wrap:wrap; gap:10px">
            <div>
              <h4 class="chart-panel-title" id="seasonal-chart-title">Comparativa estacional de temperatura y precipitación</h4>
              <p class="chart-panel-subtitle" id="seasonal-chart-subtitle">Contraste interanual de trimestres canónicos frente al promedio histórico 2022–2025</p>
            </div>
            <div class="chart-header-actions">
              <div class="seasonal-metric-toggles" role="group" aria-label="Métrica estacional para el gráfico">
                <button type="button" class="seasonal-metric-btn active" data-metric="temp" id="btn-smetric-temp">🌡️ T. Media (°C)</button>
                <button type="button" class="seasonal-metric-btn" data-metric="rain" id="btn-smetric-rain">💧 Lluvia (mm)</button>
                <button type="button" class="seasonal-metric-btn" data-metric="extremes" id="btn-smetric-extremes">⚡ Heladas / Calor</button>
                <button type="button" class="seasonal-metric-btn" data-metric="foehn" id="btn-smetric-foehn">🔥 Días Foehn</button>
              </div>
              ${renderChartExportBtn('chart-seasonal-comp', 'Comparativa estacional OMM')}
            </div>
          </div>
          <div class="chart-canvas-wrap" style="height:360px">
            <canvas id="chart-seasonal-comp" role="img" aria-label="Climatología estacional comparada OMM" aria-describedby="chart-seasonal-comp-a11y-desc"></canvas>
          </div>
        </div>

        <!-- Tabla analítica de todas las estaciones registradas -->
        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Comparativa estacional multianual de las cuatro estaciones OMM (2022–2026)</caption>
            <thead>
              <tr>
                <th scope="col">Año</th>
                <th scope="col">Estación</th>
                <th scope="col" class="num">OMM</th>
                <th scope="col">Meses</th>
                <th scope="col" class="num">Días</th>
                <th scope="col" class="num">T. media</th>
                <th scope="col" class="num">Anom. T.</th>
                <th scope="col" class="num">T. máx. abs.</th>
                <th scope="col" class="num">T. mín. abs.</th>
                <th scope="col" class="num">Lluvia trimestral</th>
                <th scope="col" class="num">Anom. lluvia</th>
                <th scope="col" class="num">Días ≥0,2 mm</th>
                <th scope="col" class="num">Heladas</th>
                <th scope="col" class="num">Días ≥30 °C</th>
                <th scope="col" class="num">Noches trop.</th>
                <th scope="col" class="num">Días Foehn</th>
                <th scope="col" class="num">GDD (10 °C)</th>
                <th scope="col" class="num">HDD (15,5 °C)</th>
                <th scope="col" class="num">Racha máx.</th>
              </tr>
            </thead>
            <tbody id="seasonal-table-body">
              <!-- Renderizado dinámicamente -->
            </tbody>
          </table>
        </div>

        <!-- Fichas de hitos estacionales históricos de Riotuerto -->
        <div class="seasonal-highlights-grid">
          <div class="seasonal-highlight-card" style="border-top: 3px solid #ea580c">
            <div class="seasonal-highlight-card-top">
              <span class="seasonal-highlight-badge" style="background:#ffedd5; color:#c2410c">${getMeteoIcon('sun', { className: 'meteo-icon-sm' })} Verano récord</span>
              <span style="font-size:1.2rem">🔥</span>
            </div>
            <div class="seasonal-highlight-val">2026 y 2024</div>
            <p class="seasonal-highlight-desc">
              El <strong>Verano 2026</strong> registró la media más cálida con <strong>20,6 °C</strong> (+1,3 °C sobre la referencia). En el <strong>Verano 2024</strong> se alcanzó la máxima absoluta histórica de Riotuerto con <strong>42,1 °C</strong> (11 de agosto).
            </p>
          </div>

          <div class="seasonal-highlight-card" style="border-top: 3px solid #d97706">
            <div class="seasonal-highlight-card-top">
              <span class="seasonal-highlight-badge" style="background:#fef3c7; color:#b45309">${getMeteoIcon('leaf', { className: 'meteo-icon-sm' })} Otoño torrencial</span>
              <span style="font-size:1.2rem">🌧️</span>
            </div>
            <div class="seasonal-highlight-val">695,5 mm</div>
            <p class="seasonal-highlight-desc">
              El <strong>Otoño 2024</strong> lidera la precipitación otoñal con <strong>695,5 mm</strong>, seguido de cerca por el <strong>Otoño 2023</strong> (639,8 mm). Concentra además el mayor número de advecciones de viento sur otoñal (19 días con Surada en 2022).
            </p>
          </div>

          <div class="seasonal-highlight-card" style="border-top: 3px solid #0284c7">
            <div class="seasonal-highlight-card-top">
              <span class="seasonal-highlight-badge" style="background:#e0f2fe; color:#0369a1">${getMeteoIcon('frost', { className: 'meteo-icon-sm' })} Invierno frío / nivoso</span>
              <span style="font-size:1.2rem">⛄</span>
            </div>
            <div class="seasonal-highlight-val">781,6 mm / 17 d</div>
            <p class="seasonal-highlight-desc">
              El <strong>Invierno 2022/2023</strong> fue el más lluvioso con <strong>781,6 mm</strong> (+40,3 % de superávit). El <strong>Invierno 2022</strong> concentró 17 días de helada en solo 2 meses por persistentes inversiones térmicas.
            </p>
          </div>

          <div class="seasonal-highlight-card" style="border-top: 3px solid #10b981">
            <div class="seasonal-highlight-card-top">
              <span class="seasonal-highlight-badge" style="background:#d1fae5; color:#065f46">${getMeteoIcon('sprout', { className: 'meteo-icon-sm' })} Primavera húmeda</span>
              <span style="font-size:1.2rem">🌱</span>
            </div>
            <div class="seasonal-highlight-val">551,4 mm</div>
            <p class="seasonal-highlight-desc">
              La <strong>Primavera 2026</strong> superó todas las marcas previas con <strong>551,4 mm</strong> (+49,0 % sobre la media de 370,1 mm) impulsando un desarrollo forrajero temprano de 356,9 GDD.
            </p>
          </div>
        </div>
      </section>

      <!-- Balance hídrico y evapotranspiración multianual (EVO-022 / EVO-A) -->
      <section class="section-block water-balance-section" id="sec-water-balance-comparative" aria-labelledby="wb-comp-title">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">RÉGIMEN AGROCLIMÁTICO Y DEMANDA EVAPORATIVA COMPARADA</div>
            <h3 id="wb-comp-title" class="section-title">${getMeteoIcon('rain-gauge', { className: 'meteo-icon-sm' })} Balance hídrico del suelo y evapotranspiración (ET₀) multianual (2022–2026)</h3>
            <p class="section-subtitle">
              Oferta pluviométrica vs demanda evapotranspirativa según formulación estándar FAO-56 Hargreaves-Samani (Lat. 43,341° N)
            </p>
          </div>
          <div>
            <button type="button" id="btn-export-waterbalance-xlsx" class="btn btn-excel">
              ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar balance hídrico a Excel (.xlsx)
            </button>
          </div>
        </div>

        <div class="chart-panel" style="margin-bottom:24px">
          <div class="chart-panel-header">
            <div>
              <h4 class="chart-panel-title">Comparativa interanual: lluvia anual frente a evapotranspiración ET₀ y balance neto</h4>
              <p class="chart-panel-subtitle">Precipitación total (mm), Evapotranspiración acumulada ET₀ (mm), Balance neto P &minus; ET₀ (mm) y Balance estival JJA (mm)</p>
            </div>
            ${renderChartExportBtn('chart-comp-waterbalance', 'Balance hídrico interanual')}
          </div>
          <div class="chart-canvas-wrap" style="height:380px">
            <canvas id="chart-comp-waterbalance" role="img" aria-label="Balance hídrico del suelo y evapotranspiración interanual" aria-describedby="chart-comp-waterbalance-a11y-desc"></canvas>
          </div>
        </div>

        <div class="table-responsive" style="margin-bottom:20px">
          <table class="data-table">
            <caption class="table-caption">Balance hídrico del suelo y evapotranspiración de referencia por año (2022–2026)</caption>
            <thead>
              <tr>
                <th scope="col">Año</th>
                <th scope="col" class="num">Lluvia total</th>
                <th scope="col" class="num">Evapotranspiración ET₀</th>
                <th scope="col" class="num">Balance neto (P &minus; ET₀)</th>
                <th scope="col" class="num">Balance estival (JJA)</th>
                <th scope="col" class="num">Días déficit (P &lt; ET₀)</th>
                <th scope="col" class="num">Días recarga (P &ge; ET₀)</th>
                <th scope="col">Mes mayor déficit</th>
                <th scope="col">Mes mayor superávit</th>
              </tr>
            </thead>
            <tbody>
              ${wbTableRowsHtml}
            </tbody>
            <tfoot>
              <tr>
                <td>Media ref. (2022–2025)</td>
                <td class="num"><strong>${fmtNum(ref.mean_annual_rain_mm, 1)} mm</strong></td>
                <td class="num"><strong>${fmtNum(comp.water_balance_comparison?.mean_annual_eto_mm, 1)} mm</strong></td>
                <td class="num" style="color:#059669"><strong>+${fmtNum(comp.water_balance_comparison?.mean_annual_water_balance_mm, 1)} mm</strong></td>
                <td class="num" style="color:#ea580c"><strong>${fmtNum(comp.water_balance_comparison?.mean_summer_balance_mm, 1)} mm</strong></td>
                <td class="num">—</td>
                <td class="num">—</td>
                <td>Julio (&minus;77,3 mm)</td>
                <td>Noviembre (+240,6 mm)</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div class="wb-assessment-callout">
          <h4>${getMeteoIcon('sprout', { className: 'meteo-icon-sm' })} Diagnóstico agroclimático cantábrico</h4>
          <p>
            ${escapeHtml(comp.water_balance_comparison?.agroclimatic_assessment || '')}
          </p>
        </div>
      </section>

      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">Cuadro sinóptico multianual (2022–2026)</h3>
            <p class="section-subtitle">Síntesis de todos los indicadores anuales y anomalías respecto al periodo cerrado 2022–2025</p>
          </div>
          <div>
            <button type="button" id="btn-export-synoptic-xlsx" class="btn btn-excel">
              ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar sinóptico a Excel (.xlsx)
            </button>
          </div>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Cuadro sinóptico multianual de indicadores climáticos y anomalías (2022–2026)</caption>
            <thead>
              <tr>
                <th scope="col">Año</th>
                <th scope="col">Carácter sinóptico</th>
                <th scope="col" class="num">T. media</th>
                <th scope="col" class="num">Anom. T.</th>
                <th scope="col" class="num" title="Mediana de temperatura media diaria">Mediana (P50)</th>
                <th scope="col" class="num">T. máx. abs.</th>
                <th scope="col" class="num">T. mín. abs.</th>
                <th scope="col" class="num" title="Días con máxima entre 15 y 25 °C">Confort (15–25 °C)</th>
                <th scope="col" class="num">Lluvia anual</th>
                <th scope="col" class="num">Anom. lluvia</th>
                <th scope="col" class="num">Días ≥0,2 mm</th>
                <th scope="col" class="num">Días ≥30 mm</th>
                <th scope="col" class="num">Heladas</th>
                <th scope="col" class="num">Días ≥30 °C</th>
                <th scope="col" class="num">Noches trop.</th>
                <th scope="col" class="num">Días Foehn</th>
                <th scope="col" class="num">HDD (15,5 °C)</th>
                <th scope="col" class="num">CDD (21 °C)</th>
                <th scope="col" class="num">GDD (10 °C)</th>
                <th scope="col" class="num">Racha máx.</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml}
            </tbody>
            <tfoot>
              <tr>
                <td>Media 2022–2025</td>
                <td>Referencia interna (4 años cerrados)</td>
                <td class="num">${fmtNum(ref.mean_annual_temp_c, 2)} °C</td>
                <td class="num">0,00 °C</td>
                <td class="num">${fmtNum(refMean('temp_median'), 1)} °C</td>
                <td class="num">${fmtNum(refMax('temp_max_abs'), 1)} °C (máx.)</td>
                <td class="num">${fmtNum(refMin('temp_min_abs'), 1)} °C (mín.)</td>
                <td class="num" style="color:var(--accent-forest)"><strong>${fmtNum(refMean('comfort_days_15_25'), 1)}</strong> (${fmtNum(refMean('comfort_pct_15_25'), 1)} %)</td>
                <td class="num">${fmtNum(ref.mean_annual_rain_mm, 1)} mm</td>
                <td class="num">0,0 %</td>
                <td class="num">${fmtNum(ref.mean_annual_rain_days, 1)}</td>
                <td class="num">${fmtNum(refMean('rain_days_30'), 1)}</td>
                <td class="num">${fmtNum(refMean('frost_days'), 1)}</td>
                <td class="num">${fmtNum(refMean('hot_days_30'), 1)}</td>
                <td class="num">${fmtNum(refMean('tropical_nights'), 1)}</td>
                <td class="num">${fmtNum(refMean('foehn_days'), 1)}</td>
                <td class="num">${fmtNum(ref.mean_annual_hdd_15_5, 1)}</td>
                <td class="num">${fmtNum(ref.mean_annual_cdd_21_0, 1)}</td>
                <td class="num" style="color:var(--accent-forest)">${fmtNum(ref.mean_annual_gdd_10_0, 1)}</td>
                <td class="num">${fmtNum(refMax('wind_gust_max_kmh'), 1)} km/h (máx.)</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <!-- EVO-040: Primer Quinquenio Climatológico (2022–2026) y Normales Provisionales OMM -->
      <section class="section-block quinquennium-section" id="sec-quinquennium" aria-labelledby="quinquennium-heading">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">SERIE CANÓNICA DE 5 AÑOS · DIRECTRICES OMM WMO-No. 1203</div>
            <h3 id="quinquennium-heading" class="section-title">Primer quinquenio climatológico de Riotuerto (2022–2026)</h3>
            <p class="section-subtitle">
              Normales climatológicas provisionales y medias de corto periodo para los primeros 5 años de observaciones en Barrio de Arriba
            </p>
          </div>
          <div>
            <button type="button" id="btn-export-quinquennium-xlsx" class="btn btn-excel">
              ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar normales del quinquenio (.xlsx)
            </button>
          </div>
        </div>

        <div class="quinquennium-hero-card">
          <div class="quinquennium-badge-bar">
            <span class="badge" style="background:#0284c7;color:#fff">5 AÑOS OBSERVADOS</span>
            <span class="badge" style="background:var(--accent-forest);color:#fff">SERIE DE REFERENCIA 2022–2026</span>
            <span class="badge" style="background:rgba(255,255,255,0.2);color:var(--txt-primary)">WMO-No. 1203</span>
          </div>
          <div class="quinquennium-kpis-grid">
            <div class="q-kpi-card">
              <span class="q-kpi-label">Temperatura media normal</span>
              <span class="q-kpi-val" style="color:var(--accent-heat)">${fmtNum(q5Ann.temp_mean, 1)} °C</span>
              <span class="q-kpi-sub">Promedio térmico del quinquenio 2022–2026</span>
            </div>
            <div class="q-kpi-card">
              <span class="q-kpi-label">Precipitación anual normal</span>
              <span class="q-kpi-val" style="color:var(--accent-rain)">${fmtNum(q5Ann.rain_total_mm, 1)} mm</span>
              <span class="q-kpi-sub">Suma de medias mensuales (clima hiperhúmedo)</span>
            </div>
            <div class="q-kpi-card">
              <span class="q-kpi-label">Frecuencia de precipitación</span>
              <span class="q-kpi-val" style="color:var(--accent-rain)">${fmtNum(q5Ann.rain_days_02, 1)} días/año</span>
              <span class="q-kpi-sub">${fmtNum(q5RainPct, 1)} % de los días con precipitación ≥0,2 mm</span>
            </div>
            <div class="q-kpi-card">
              <span class="q-kpi-label">Balance hídrico neto normal</span>
              <span class="q-kpi-val" style="color:#059669">+${fmtNum(q5Ann.water_balance_mm, 1)} mm</span>
              <span class="q-kpi-sub">Superávit anual P &minus; ET₀ (déficit estival: ${fmtNum(q5Ann.summer_water_balance_mm, 1)} mm)</span>
            </div>
          </div>

          <div class="quinquennium-records-box">
            <h4 style="font-size:0.95rem; font-weight:700; margin:0 0 10px 0; color:var(--txt-primary)">
              ${getMeteoIcon('trophy-record', { className: 'meteo-icon-sm' })} Hitos y récords climatológicos del lustro (2022–2026)
            </h4>
            <div class="quinquennium-records-grid">
              <div class="q-record-item">
                <span class="q-rec-title">Máxima absoluta</span>
                <span class="q-rec-val" style="color:var(--accent-heat)">${fmtNum(q5Rec.temp_max_abs?.value ?? 42.1, 1)} °C</span>
                <span class="q-rec-date"><a href="#dia/${q5Rec.temp_max_abs?.date || '2024-08-11'}">${fmtDateES(q5Rec.temp_max_abs?.date || '2024-08-11', false)}</a> (Calor extremo)</span>
              </div>
              <div class="q-record-item">
                <span class="q-rec-title">Mínima absoluta</span>
                <span class="q-rec-val" style="color:var(--accent-cold)">${fmtNum(q5Rec.temp_min_abs?.value ?? -3.1, 1)} °C</span>
                <span class="q-rec-date"><a href="#dia/${q5Rec.temp_min_abs?.date || '2024-01-20'}">${fmtDateES(q5Rec.temp_min_abs?.date || '2024-01-20', false)}</a> (Inversión térmica)</span>
              </div>
              <div class="q-record-item">
                <span class="q-rec-title">Precipitación 24 h</span>
                <span class="q-rec-val" style="color:var(--accent-rain)">${fmtNum(q5Rec.rain_max_daily?.value ?? 125.9, 1)} mm</span>
                <span class="q-rec-date"><a href="#dia/${q5Rec.rain_max_daily?.date || '2023-01-16'}">${fmtDateES(q5Rec.rain_max_daily?.date || '2023-01-16', false)}</a> (Borrasca Fien)</span>
              </div>
              <div class="q-record-item">
                <span class="q-rec-title">Racha máxima</span>
                <span class="q-rec-val" style="color:var(--txt-primary)">${fmtNum(q5Rec.wind_gust_max?.value ?? 97.2, 1)} km/h</span>
                <span class="q-rec-date"><a href="#dia/${q5Rec.wind_gust_max?.date || '2024-02-08'}">${fmtDateES(q5Rec.wind_gust_max?.date || '2024-02-08', false)}</a> (Vendaval Karlotta)</span>
              </div>
              <div class="q-record-item">
                <span class="q-rec-title">Oscilación térmica 24 h</span>
                <span class="q-rec-val" style="color:var(--accent-heat)">${fmtNum(q5Rec.max_daily_amplitude?.value ?? 25.2, 1)} °C</span>
                <span class="q-rec-date"><a href="#dia/${q5Rec.max_daily_amplitude?.date || '2026-07-06'}">${fmtDateES(q5Rec.max_daily_amplitude?.date || '2026-07-06', false)}</a> (Amplitud récord)</span>
              </div>
              <div class="q-record-item">
                <span class="q-rec-title">Intensidad máx. lluvia</span>
                <span class="q-rec-val" style="color:var(--accent-rain)">${fmtNum(q5Rec.rain_rate_max?.value ?? 145.2, 1)} mm/h</span>
                <span class="q-rec-date"><a href="#dia/${q5Rec.rain_rate_max?.date || '2025-06-10'}">${fmtDateES(q5Rec.rain_rate_max?.date || '2025-06-10', false)}</a> (Convectiva)</span>
              </div>
            </div>
          </div>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Normales climatológicas provisionales del Primer Quinquenio (2022–2026) mes a mes</caption>
            <thead>
              <tr>
                <th scope="col">Mes</th>
                <th scope="col" class="num">Años obs.</th>
                <th scope="col" class="num">T. media</th>
                <th scope="col" class="num">T. máx. media</th>
                <th scope="col" class="num">T. mín. media</th>
                <th scope="col" class="num">Máx. abs. lustro</th>
                <th scope="col" class="num">Mín. abs. lustro</th>
                <th scope="col" class="num">Lluvia normal</th>
                <th scope="col" class="num">Días ≥0,2 mm</th>
                <th scope="col" class="num">Días ≥10 mm</th>
                <th scope="col" class="num">Máx. día lustro</th>
                <th scope="col" class="num">Días helada</th>
                <th scope="col" class="num">Días ≥30 °C</th>
                <th scope="col" class="num">Días Foehn</th>
                <th scope="col" class="num">ET₀ normal</th>
                <th scope="col" class="num">Balance normal</th>
              </tr>
            </thead>
            <tbody>
              ${q5TableRowsHtml}
            </tbody>
            <tfoot>
              <tr>
                <td>AÑO NORMALIZADO</td>
                <td class="num">5 años</td>
                <td class="num"><strong>${fmtNum(q5Ann.temp_mean, 1)} °C</strong></td>
                <td class="num">—</td>
                <td class="num">—</td>
                <td class="num" style="color:var(--accent-heat)">${fmtNum(q5Rec.temp_max_abs?.value ?? 42.1, 1)} °C ('${String(q5Rec.temp_max_abs?.date || '2024').slice(2, 4)})</td>
                <td class="num" style="color:var(--accent-cold)">${fmtNum(q5Rec.temp_min_abs?.value ?? -3.1, 1)} °C ('${String(q5Rec.temp_min_abs?.date || '2024').slice(2, 4)})</td>
                <td class="num" style="color:var(--accent-rain)"><strong>${fmtNum(q5Ann.rain_total_mm, 1)} mm</strong></td>
                <td class="num">${fmtNum(q5Ann.rain_days_02, 1)} d</td>
                <td class="num">${fmtNum(q5Ann.rain_days_10, 1)} d</td>
                <td class="num" style="color:var(--accent-rain)">${fmtNum(q5Rec.rain_max_daily?.value ?? 125.9, 1)} mm ('${String(q5Rec.rain_max_daily?.date || '2023').slice(2, 4)})</td>
                <td class="num">${fmtNum(q5Ann.frost_days, 1)} d</td>
                <td class="num">${fmtNum(q5Ann.hot_days_30, 1)} d</td>
                <td class="num">${fmtNum(q5Ann.foehn_days, 1)} d</td>
                <td class="num">${fmtNum(q5Ann.eto_total_mm, 1)} mm</td>
                <td class="num" style="color:#059669"><strong>+${fmtNum(q5Ann.water_balance_mm, 1)} mm</strong></td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p style="font-size:0.84rem; color:var(--txt-secondary); margin:12px 0 0 0; line-height:1.5">
          <strong>Nota metodológica (WMO-No. 1203):</strong> La normal pluviométrica anual suma las 12 normales mensuales OMM consolidadas (cobertura ≥ 80 %), excluyendo meses incompletos (sep/oct 2023, may 2024 y dic 2026), por lo que difiere del promedio directo de los totales anuales observados.
        </p>
      </section>

      <!-- Año hidrológico (1 de octubre – 30 de septiembre) -->
      <section class="section-block" id="sec-hydrological-year" aria-labelledby="sec-hydro-title">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">CICLO PLUVIOMÉTRICO CANÓNICO · 1 DE OCTUBRE – 30 DE SEPTIEMBRE</div>
            <h3 id="sec-hydro-title" class="section-title">${getMeteoIcon('rain-gauge', { className: 'meteo-icon-sm' })} Balance por año hidrológico (2022–2027)</h3>
            <p class="section-subtitle">
              Contabilidad pluviométrica e hídrica según el año hidrológico estándar en España (de octubre a septiembre), complementaria al año natural
            </p>
          </div>
          <div>
            <button type="button" id="btn-export-hydro-xlsx" class="btn btn-excel">
              ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar años hidrológicos (.xlsx)
            </button>
          </div>
        </div>

        <div class="chart-card" style="margin-bottom:20px">
          <div class="chart-header">
            <div>
              <h4 class="chart-title">Precipitación acumulada por año hidrológico (mm)</h4>
              <span class="chart-subtitle">Media de ejercicios hidrológicos completos (${hydroData.completedCount} años): ${hydroData.meanRain !== null ? `${fmtNum(hydroData.meanRain, 1)} mm` : '—'}</span>
            </div>
            <div class="chart-actions">
              ${renderChartExportBtn('chart-comp-hydro-year', 'Lluvia por año hidrológico en Riotuerto')}
            </div>
          </div>
          <div class="chart-canvas-wrap chart-canvas-sm">
            <canvas id="chart-comp-hydro-year" role="img" aria-label="Gráfico de precipitación acumulada por año hidrológico" aria-describedby="chart-comp-hydro-year-a11y-desc"></canvas>
          </div>
          ${renderChartPlateFooter('chart-comp-hydro-year')}
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Balance pluviométrico e hídrico por año hidrológico (1 de octubre – 30 de septiembre)</caption>
            <thead>
              <tr>
                <th scope="col">Año hidrológico</th>
                <th scope="col">Periodo observado</th>
                <th scope="col" class="num">Días obs.</th>
                <th scope="col" class="num">Lluvia total</th>
                <th scope="col" class="num">Desv. vs media</th>
                <th scope="col" class="num">Días ≥0,2 mm</th>
                <th scope="col" class="num">Días ≥10 mm</th>
                <th scope="col" class="num">ET₀ total</th>
                <th scope="col" class="num">Balance (P − ET₀)</th>
                <th scope="col" class="num">Máxima 24 h</th>
              </tr>
            </thead>
            <tbody>
              ${hydroRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <!-- Valores climatológicos de referencia complementarios (2022–2025) -->
      <section class="section-block" id="sec-ref-climate-supp" aria-labelledby="sec-ref-supp-title">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">VALORES CLIMATOLÓGICOS DE REFERENCIA · SERIE CONSOLIDADA 2022–2025</div>
            <h3 id="sec-ref-supp-title" class="section-title">${getMeteoIcon('barometer', { className: 'meteo-icon-sm' })} Cuadro mensual de referencia: humedad, presión, viento e irradiancia</h3>
            <p class="section-subtitle">
              Referencia provisional mensual de los años consolidados (2022–2025, meses con cobertura ≥ 80 %), complementaria a la tabla termo-pluviométrica del quinquenio
            </p>
          </div>
          <div>
            <button type="button" id="btn-export-ref-supp-xlsx" class="btn btn-excel">
              ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar cuadro de referencia (.xlsx)
            </button>
          </div>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Valores climatológicos mensuales de referencia (2022–2025): temperaturas medias extremas, humedad, presión, viento e irradiancia</caption>
            <thead>
              <tr>
                <th scope="col">Mes</th>
                <th scope="col" class="num">Años vál.</th>
                <th scope="col" class="num">T. máx. media</th>
                <th scope="col" class="num">T. mín. media</th>
                <th scope="col" class="num">Humedad media</th>
                <th scope="col" class="num">Presión media</th>
                <th scope="col" class="num">Viento medio</th>
                <th scope="col" class="num">Racha máx. abs.</th>
                <th scope="col" class="num">Solar máx. media</th>
              </tr>
            </thead>
            <tbody>
              ${refSuppRowsHtml}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>MEDIA / EXTREMO ANUAL</strong></td>
                <td class="num">2022–2025</td>
                <td class="num"><strong>${fmtNum(refSuppData.annual.tempMaxMean, 1)} °C</strong></td>
                <td class="num"><strong>${fmtNum(refSuppData.annual.tempMinMean, 1)} °C</strong></td>
                <td class="num"><strong>${fmtNum(refSuppData.annual.humidityMean, 1)} %</strong></td>
                <td class="num"><strong>${fmtNum(refSuppData.annual.pressureMean, 1)} hPa</strong></td>
                <td class="num"><strong>${fmtNum(refSuppData.annual.windSpeedMean, 1)} km/h</strong></td>
                <td class="num">${refSuppData.annual.windGustMax !== null ? (refSuppData.annual.windGustDate ? `<a href="#dia/${refSuppData.annual.windGustDate}"><strong>${fmtNum(refSuppData.annual.windGustMax, 1)} km/h</strong></a> <small>(${refSuppData.annual.windGustYear})</small>` : `<strong>${fmtNum(refSuppData.annual.windGustMax, 1)} km/h</strong>`) : '—'}</td>
                <td class="num"><strong>${refSuppData.annual.solarMaxMean !== null ? `${fmtNum(refSuppData.annual.solarMaxMean, 0)} W/m²` : '—'}</strong></td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p style="font-size:0.84rem; color:var(--txt-secondary); margin:12px 0 0 0; line-height:1.5">
          <strong>Nota:</strong> El calendario fenológico y agroclimático multianual (calderas, siegas, huerta y setas) se consulta de forma unificada en <a href="#cotidiano">Riotuerto cotidiano</a>.
        </p>
      </section>

      <!-- Viñeta de remate tipográfico (EVO-047) -->
      <div class="meteo-vignette" aria-hidden="true">${getMeteoIcon('fleuron', { className: 'meteo-icon-vignette' })}</div>
    `;

    document.getElementById('chk-include-2026')?.addEventListener('change', (e) => {
      STATE.include2026InComparisons = e.target.checked;
      renderComparisonCharts(comp);
      updateSeasonalTable(comp);
      renderSeasonalComparisonChart(comp);
    });

    document.getElementById('btn-export-synoptic-xlsx')?.addEventListener('click', () => {
      exportComparisonsSynopticToExcel(comp);
    });

    document.getElementById('btn-export-hydro-xlsx')?.addEventListener('click', () => {
      exportHydrologicalYearsToExcel(hydroData);
    });

    document.getElementById('btn-export-ref-supp-xlsx')?.addEventListener('click', () => {
      exportReferenceSupplementaryToExcel(refSuppData);
    });

    document.getElementById('btn-export-seasonal-xlsx')?.addEventListener('click', () => {
      exportSeasonalComparisonToExcel(comp.seasonal_comparison);
    });

    document.getElementById('btn-export-waterbalance-xlsx')?.addEventListener('click', () => {
      exportWaterBalanceToExcel(comp);
    });

    document.getElementById('btn-export-quinquennium-xlsx')?.addEventListener('click', () => {
      exportQuinquenniumToExcel(q5);
    });

    renderHeadToHeadComparator(comp);
    renderComparisonCharts(comp);
    renderHydrologicalYearChart(hydroData);
    initSeasonalComparison(comp);
  }

  /* ------------------------------------------------------------------------
   * EVO-011: Comparador cara a cara (head-to-head) entre dos años o meses
   * ------------------------------------------------------------------------ */
  function computeMedianValue(arr) {
    const valid = arr.filter((v) => v !== null && v !== undefined && !Number.isNaN(Number(v))).map(Number).sort((a, b) => a - b);
    if (!valid.length) return null;
    const mid = Math.floor(valid.length / 2);
    return valid.length % 2 === 1 ? valid[mid] : Number(((valid[mid - 1] + valid[mid]) / 2).toFixed(1));
  }

  function extractH2HProfile(mode, year, month, comp) {
    const y = Number(year);
    const m = Number(month);
    const alm = STATE.cache.almanacs[y];
    const compRow = comp.yearly_table.find((r) => r.year === y);
    if (!alm) return null;

    if (mode === 'yearly') {
      const stT = alm.stats.temperature;
      const stP = alm.stats.precipitation;
      const stW = alm.stats.wind;
      const stA = alm.stats.atmosphere_and_solar;
      const dd = alm.stats.degree_days || {};
      const p50 = alm.stats.thermal_percentiles?.temp_mean?.P50 ?? compRow?.temp_median ?? null;

      return {
        mode: 'yearly',
        label: `Año ${y}${alm.is_provisional ? ' (prov.)' : ''}`,
        shortLabel: `${y}`,
        sublabel: `${alm.editorial?.character ? `${alm.editorial.character} · ` : ''}${alm.coverage.valid_days}/${alm.coverage.observed_span_days} días observados`,
        hasData: alm.coverage.valid_days > 0,
        isProvisional: alm.is_provisional,
        validDays: alm.coverage.valid_days,
        tempMean: stT.mean,
        tempMedian: p50,
        tempMaxMean: stT.max_mean,
        tempMinMean: stT.min_mean,
        tempAmpMean: stT.mean_daily_amplitude,
        tempMaxAbs: stT.max_abs,
        tempMaxDate: stT.max_abs_date,
        tempMinAbs: stT.min_abs,
        tempMinDate: stT.min_abs_date,
        frostDays: stT.frost_days_le_0,
        warmDays25: stT.warm_days_ge_25,
        hotDays30: stT.hot_days_ge_30,
        tropicalNights: stT.tropical_nights_ge_20,
        comfortDays1525: compRow ? compRow.comfort_days_15_25 : null,
        rainTotal: stP.total_mm,
        rainDays02: stP.days_ge_02mm,
        rainHeavyDays: stP.days_ge_30mm,
        rainHeavyLabel: 'Días de lluvia muy fuerte (≥30 mm)',
        rainMaxDay: stP.max_daily_mm,
        rainMaxDate: stP.max_daily_date,
        windSpeedMean: stW.mean_speed_kmh,
        windGustMax: stW.max_gust_kmh,
        windGustDate: stW.max_gust_date,
        foehnDays: stW.foehn_days ?? alm.foehn_analysis?.total_foehn_days ?? 0,
        hdd: dd.hdd_15_5 ?? null,
        cdd: dd.cdd_21_0 ?? null,
        gdd: dd.gdd_10_0 ?? null,
        humidityMean: stA.humidity_mean_pct,
        pressureMean: stA.pressure_mean_hpa,
        seriesLabels: MONTH_SHORT_ES,
        seriesTemp: alm.monthly.map((mo) => mo.temp_mean),
        seriesRain: alm.monthly.map((mo) => mo.rain_total),
      };
    }

    // Modo mensual: extraer mes m del año y
    const mObj = alm.monthly.find((mo) => mo.month === m);
    const prefix = `${y}-${String(m).padStart(2, '0')}-`;
    const ds = alm.daily_series;
    const dayMeans = [];
    const dayAmps = [];
    let warm25 = 0;
    let comfort1525 = 0;
    const seriesTemp = new Array(31).fill(null);
    const seriesRain = new Array(31).fill(null);

    for (let i = 0; i < ds.dates.length; i += 1) {
      const dStr = ds.dates[i];
      if (!dStr.startsWith(prefix)) continue;
      const dayNum = Number(dStr.slice(8, 10));
      const tMean = ds.temp_mean[i];
      const tMax = ds.temp_max[i];
      const tAmp = ds.temp_amp[i];
      const rain = ds.rain_daily[i];

      if (dayNum >= 1 && dayNum <= 31) {
        seriesTemp[dayNum - 1] = tMean;
        seriesRain[dayNum - 1] = rain;
      }
      if (tMean !== null && tMean !== undefined) dayMeans.push(tMean);
      if (tAmp !== null && tAmp !== undefined) dayAmps.push(tAmp);
      if (tMax !== null && tMax !== undefined) {
        if (tMax >= 25.0) warm25 += 1;
        if (tMax >= 15.0 && tMax < 25.0) comfort1525 += 1;
      }
    }

    const validDays = mObj ? mObj.valid_days : 0;
    const calDays = mObj ? mObj.calendar_days : 30;
    const avgAmp = dayAmps.length ? Number((dayAmps.reduce((a, b) => a + b, 0) / dayAmps.length).toFixed(1)) : null;

    return {
      mode: 'monthly',
      label: `${MONTH_NAMES_ES[m - 1]} de ${y}`,
      shortLabel: `${MONTH_SHORT_ES[m - 1]} ${y}`,
      sublabel: validDays > 0
        ? `${validDays}/${calDays} días registrados en ${MONTH_NAMES_ES[m - 1].toLowerCase()} de ${y}`
        : `Mes aún no observado en ${y}`,
      hasData: validDays > 0,
      isProvisional: alm.is_provisional,
      validDays,
      tempMean: mObj ? mObj.temp_mean : null,
      tempMedian: computeMedianValue(dayMeans),
      tempMaxMean: mObj ? mObj.temp_max_mean : null,
      tempMinMean: mObj ? mObj.temp_min_mean : null,
      tempAmpMean: avgAmp,
      tempMaxAbs: mObj ? mObj.temp_max_abs : null,
      tempMaxDate: mObj ? mObj.temp_max_date : null,
      tempMinAbs: mObj ? mObj.temp_min_abs : null,
      tempMinDate: mObj ? mObj.temp_min_date : null,
      frostDays: mObj ? mObj.frost_days : null,
      warmDays25: validDays > 0 ? warm25 : null,
      hotDays30: mObj ? mObj.hot_days_30 : null,
      tropicalNights: mObj ? mObj.tropical_nights : null,
      comfortDays1525: validDays > 0 ? comfort1525 : null,
      rainTotal: mObj ? mObj.rain_total : null,
      rainDays02: mObj ? mObj.rain_days_02 : null,
      rainHeavyDays: mObj ? mObj.rain_days_10 : null,
      rainHeavyLabel: 'Días de lluvia abundante (≥10 mm)',
      rainMaxDay: mObj ? mObj.rain_max_day : null,
      rainMaxDate: mObj ? mObj.rain_max_date : null,
      windSpeedMean: mObj ? mObj.wind_speed_mean : null,
      windGustMax: mObj ? mObj.wind_gust_max : null,
      windGustDate: mObj ? mObj.wind_gust_date : null,
      foehnDays: mObj ? mObj.foehn_days : null,
      hdd: mObj ? mObj.hdd_15_5 : null,
      cdd: mObj ? mObj.cdd_21_0 : null,
      gdd: mObj ? mObj.gdd_10_0 : null,
      humidityMean: mObj ? mObj.humidity_mean : null,
      pressureMean: mObj ? mObj.pressure_mean : null,
      seriesLabels: Array.from({ length: 31 }, (_, idx) => `Día ${idx + 1}`),
      seriesTemp,
      seriesRain,
    };
  }

  function renderHeadToHeadComparator(comp) {
    const h2hContainer = document.getElementById('h2h-comparator-container');
    if (!h2hContainer) return;

    const { mode, yearA, monthA, yearB, monthB } = STATE.headToHead;
    const years = getAvailableYears();
    const profA = extractH2HProfile(mode, yearA, monthA, comp);
    const profB = extractH2HProfile(mode, yearB, monthB, comp);
    if (!profA || !profB) return;

    const yearOptionsA = years.map((y) => `<option value="${y}" ${y === Number(yearA) ? 'selected' : ''}>${y}${isProvisionalYear(y) ? ' (prov.)' : ''}</option>`).join('');
    const yearOptionsB = years.map((y) => `<option value="${y}" ${y === Number(yearB) ? 'selected' : ''}>${y}${isProvisionalYear(y) ? ' (prov.)' : ''}</option>`).join('');
    const monthOptionsA = MONTH_NAMES_ES.map((name, idx) => `<option value="${idx + 1}" ${idx + 1 === Number(monthA) ? 'selected' : ''}>${name}</option>`).join('');
    const monthOptionsB = MONTH_NAMES_ES.map((name, idx) => `<option value="${idx + 1}" ${idx + 1 === Number(monthB) ? 'selected' : ''}>${name}</option>`).join('');

    // Construir veredicto narrativo automático
    let verdictHtml = '';
    if (!profA.hasData || !profB.hasData) {
      verdictHtml = `
        <div class="h2h-verdict-box">
          <strong>⚠️ Periodo sin observaciones consolidadas:</strong> Uno de los meses seleccionados pertenece a la parte aún no transcurrida del año en curso 2026. Seleccione un mes que ya cuente con observaciones consolidadas para contrastar datos.
        </div>
      `;
    } else {
      const dTemp = Number((profB.tempMean - profA.tempMean).toFixed(1));
      const dRain = Number((profB.rainTotal - profA.rainTotal).toFixed(1));
      const pctRain = profA.rainTotal > 0 ? Number(((dRain / profA.rainTotal) * 100).toFixed(1)) : null;
      const dHdd = profA.hdd !== null && profB.hdd !== null ? Number((profB.hdd - profA.hdd).toFixed(1)) : null;

      const tempPhrase = dTemp === 0
        ? `registró exactamente la misma temperatura media (<strong>${fmtNum(profB.tempMean, 1)} °C</strong>)`
        : dTemp > 0
          ? `fue <strong>+${fmtNum(dTemp, 1)} °C más cálido</strong> en promedio (${fmtNum(profB.tempMean, 1)} °C frente a ${fmtNum(profA.tempMean, 1)} °C)`
          : `fue <strong>${fmtNum(dTemp, 1)} °C más fresco</strong> en promedio (${fmtNum(profB.tempMean, 1)} °C frente a ${fmtNum(profA.tempMean, 1)} °C)`;

      const rainPhrase = dRain === 0
        ? `acumuló idéntica precipitación (${fmtNum(profB.rainTotal, 1)} mm)`
        : dRain > 0
          ? `recogió <strong>+${fmtNum(dRain, 1)} mm más de lluvia</strong> (${pctRain !== null ? `+${fmtNum(pctRain, 1)} %` : ''})`
          : `recogió <strong>${fmtNum(Math.abs(dRain), 1)} mm menos de lluvia</strong> (${pctRain !== null ? `${fmtNum(pctRain, 1)} %` : ''})`;

      const hddPhrase = dHdd !== null && Math.abs(dHdd) >= 1
        ? ` En términos energéticos domésticos, supuso <strong>${dHdd > 0 ? `+${fmtNum(dHdd, 1)} HDD más` : `${fmtNum(Math.abs(dHdd), 1)} HDD menos`}</strong> de demanda de calefacción.`
        : '';

      verdictHtml = `
        <div class="h2h-verdict-box">
          <span class="h2h-verdict-kicker">⚖️ SÍNTESIS DEL CONTRASTE (${escapeHtml(profB.shortLabel)} FRENTE A ${escapeHtml(profA.shortLabel)}):</span>
          <p class="h2h-verdict-text">
            En comparación con <strong>${escapeHtml(profA.label)}</strong>, el periodo <strong>${escapeHtml(profB.label)}</strong>
            ${tempPhrase} y ${rainPhrase}.${hddPhrase}
          </p>
        </div>
      `;
    }

    // Filas del marcador comparativo (Scoreboard)
    const metricDefs = [
      { label: 'Temperatura media', key: 'tempMean', unit: '°C', dec: 1, category: '🌡️ Termometría' },
      { label: 'Mediana térmica diaria (P50)', key: 'tempMedian', unit: '°C', dec: 1 },
      { label: 'Media de las máximas diarias', key: 'tempMaxMean', unit: '°C', dec: 1 },
      { label: 'Media de las mínimas diarias', key: 'tempMinMean', unit: '°C', dec: 1 },
      { label: 'Amplitud térmica media diaria', key: 'tempAmpMean', unit: '°C', dec: 1 },
      { label: 'Temperatura máxima absoluta', key: 'tempMaxAbs', unit: '°C', dec: 1, dateKey: 'tempMaxDate' },
      { label: 'Temperatura mínima absoluta', key: 'tempMinAbs', unit: '°C', dec: 1, dateKey: 'tempMinDate' },
      { label: 'Días en confort térmico (15–25 °C)', key: 'comfortDays1525', unit: 'días', dec: 0 },
      { label: 'Días de calor (≥30 °C)', key: 'hotDays30', unit: 'días', dec: 0 },
      { label: 'Días de helada (≤0 °C)', key: 'frostDays', unit: 'días', dec: 0 },
      { label: 'Noches tropicales (mín. ≥20 °C)', key: 'tropicalNights', unit: 'noches', dec: 0 },
      { label: 'Precipitación total acumulada', key: 'rainTotal', unit: 'mm', dec: 1, category: '💧 Pluviometría' },
      { label: 'Días de lluvia apreciable (≥0,2 mm)', key: 'rainDays02', unit: 'días', dec: 0 },
      { label: profA.rainHeavyLabel, key: 'rainHeavyDays', unit: 'días', dec: 0 },
      { label: 'Precipitación máxima en 24 h', key: 'rainMaxDay', unit: 'mm', dec: 1, dateKey: 'rainMaxDate' },
      { label: 'Velocidad media del viento', key: 'windSpeedMean', unit: 'km/h', dec: 1, category: '💨 Viento, Foehn y energía' },
      { label: 'Racha máxima de viento', key: 'windGustMax', unit: 'km/h', dec: 1, dateKey: 'windGustDate' },
      { label: 'Días con patrón Foehn / surada', key: 'foehnDays', unit: 'días', dec: 0 },
      { label: 'Grados día de calefacción (HDD 15,5 °C)', key: 'hdd', unit: 'HDD', dec: 1 },
      { label: 'Grados día de refrigeración (CDD 21 °C)', key: 'cdd', unit: 'CDD', dec: 1 },
      { label: 'Grados día de crecimiento vegetal (GDD 10 °C)', key: 'gdd', unit: 'GDD', dec: 1 },
    ];

    const scoreboardRowsHtml = metricDefs.map((mDef) => {
      const valA = profA[mDef.key];
      const valB = profB[mDef.key];
      const hasBoth = valA !== null && valA !== undefined && valB !== null && valB !== undefined;
      const diff = hasBoth ? Number((valB - valA).toFixed(mDef.dec)) : null;

      // Porcentaje para barra proporcional
      let pctA = 50;
      let pctB = 50;
      if (hasBoth) {
        const absA = Math.max(0, Number(valA));
        const absB = Math.max(0, Number(valB));
        const sum = absA + absB;
        if (sum > 0) {
          pctA = Math.round((absA / sum) * 100);
          pctB = 100 - pctA;
        }
      }

      const dateAStr = mDef.dateKey && profA[mDef.dateKey] ? ` <small class="mono" style="color:var(--txt-muted)">(${fmtDateLinkES(profA[mDef.dateKey], false)})</small>` : '';
      const dateBStr = mDef.dateKey && profB[mDef.dateKey] ? ` <small class="mono" style="color:var(--txt-muted)">(${fmtDateLinkES(profB[mDef.dateKey], false)})</small>` : '';

      const catRow = mDef.category
        ? `<tr class="h2h-cat-row"><td colspan="5">${mDef.category}</td></tr>`
        : '';

      const diffClass = diff === null || diff === 0 ? '' : diff > 0 ? 'h2h-diff-pos' : 'h2h-diff-neg';

      return `
        ${catRow}
        <tr>
          <td><strong>${escapeHtml(mDef.label)}</strong></td>
          <td class="num"><span class="h2h-val-a">${fmtNum(valA, mDef.dec, mDef.unit)}</span>${dateAStr}</td>
          <td class="h2h-bar-cell">
            <div class="h2h-dual-bar" title="${escapeHtml(profA.shortLabel)}: ${fmtNum(valA, mDef.dec)} vs ${escapeHtml(profB.shortLabel)}: ${fmtNum(valB, mDef.dec)}">
              <div class="h2h-bar-a" style="width:${pctA}%"></div>
              <div class="h2h-bar-b" style="width:${pctB}%"></div>
            </div>
          </td>
          <td class="num"><span class="h2h-val-b">${fmtNum(valB, mDef.dec, mDef.unit)}</span>${dateBStr}</td>
          <td class="num ${diffClass}"><strong>${diff !== null ? fmtSignNum(diff, mDef.dec, mDef.unit) : '—'}</strong></td>
        </tr>
      `;
    }).join('');

    const dTemp = profA.hasData && profB.hasData ? Number((profB.tempMean - profA.tempMean).toFixed(1)) : null;
    const dRain = profA.hasData && profB.hasData ? Number((profB.rainTotal - profA.rainTotal).toFixed(1)) : null;
    const dRainPct = profA.hasData && profB.hasData && profA.rainTotal > 0
      ? Number(((dRain / profA.rainTotal) * 100).toFixed(1))
      : null;
    const dHdd = profA.hasData && profB.hasData && profA.hdd !== null && profB.hdd !== null
      ? Number((profB.hdd - profA.hdd).toFixed(1))
      : null;
    const dFoehn = profA.hasData && profB.hasData && profA.foehnDays !== null && profB.foehnDays !== null
      ? profB.foehnDays - profA.foehnDays
      : null;

    h2hContainer.innerHTML = `
      <div class="section-header">
        <div>
          <h3 id="h2h-heading" class="section-title">Comparador cara a cara (Periodo A frente a Periodo B)</h3>
          <p class="section-subtitle">
            Seleccione dos años completos o dos meses específicos para calcular sus diferencias exactas (Δ = B − A) y superponer sus curvas
          </p>
        </div>
        <div class="h2h-mode-switch" role="group" aria-label="Modo de comparación cara a cara">
          <button type="button" class="btn ${mode === 'yearly' ? 'btn-primary' : ''}" id="btn-h2h-mode-yearly">📅 Año vs. Año</button>
          <button type="button" class="btn ${mode === 'monthly' ? 'btn-primary' : ''}" id="btn-h2h-mode-monthly">🗓️ Mes vs. Mes</button>
        </div>
      </div>

      <div class="h2h-controls-grid">
        <div class="h2h-period-card h2h-period-a">
          <div class="h2h-period-badge">PERIODO A (REFERENCIA)</div>
          <div class="h2h-selectors-row">
            ${mode === 'monthly' ? `
              <label class="h2h-select-label">
                <span>Mes A</span>
                <select id="sel-h2h-month-a" class="form-select">${monthOptionsA}</select>
              </label>
            ` : ''}
            <label class="h2h-select-label">
              <span>Año A</span>
              <select id="sel-h2h-year-a" class="form-select">${yearOptionsA}</select>
            </label>
          </div>
          <div class="h2h-period-summary">${escapeHtml(profA.sublabel)}</div>
        </div>

        <div class="h2h-swap-col">
          <button type="button" class="btn h2h-swap-btn" id="btn-h2h-swap" title="Intercambiar Periodo A y Periodo B">
            ⇄ Invertir A / B
          </button>
        </div>

        <div class="h2h-period-card h2h-period-b">
          <div class="h2h-period-badge">PERIODO B (CONTRASTE)</div>
          <div class="h2h-selectors-row">
            ${mode === 'monthly' ? `
              <label class="h2h-select-label">
                <span>Mes B</span>
                <select id="sel-h2h-month-b" class="form-select">${monthOptionsB}</select>
              </label>
            ` : ''}
            <label class="h2h-select-label">
              <span>Año B</span>
              <select id="sel-h2h-year-b" class="form-select">${yearOptionsB}</select>
            </label>
          </div>
          <div class="h2h-period-summary">${escapeHtml(profB.sublabel)}</div>
        </div>
      </div>

      <div class="h2h-presets-row">
        <span class="h2h-presets-label">Cruces destacados:</span>
        <button type="button" class="term-chip-link" data-h2h-preset="yearly:2023:8:2025:8">2023 (récord lluvia) vs. 2025</button>
        <button type="button" class="term-chip-link" data-h2h-preset="yearly:2022:8:2024:8">2022 vs. 2024 (récord calor/viento)</button>
        <button type="button" class="term-chip-link" data-h2h-preset="monthly:2023:8:2024:8">Agosto 2023 vs. Agosto 2024 (>40 °C)</button>
        <button type="button" class="term-chip-link" data-h2h-preset="monthly:2023:1:2025:1">Enero 2023 vs. Enero 2025</button>
        <button type="button" class="term-chip-link" data-h2h-preset="monthly:2025:10:2026:10">Octubre 2025 vs. Octubre 2026</button>
      </div>

      ${verdictHtml}

      <div class="kpi-grid-4" style="margin-bottom:20px">
        <div class="kpi-card">
          <div class="kpi-label">Δ Temperatura media (B − A)</div>
          <div class="kpi-value" style="color:${dTemp > 0 ? 'var(--accent-heat)' : dTemp < 0 ? 'var(--accent-cold)' : 'var(--txt-primary)'}">
            ${dTemp !== null ? fmtSignNum(dTemp, 1, '°C') : '—'}
          </div>
          <div class="kpi-meta">${escapeHtml(profA.shortLabel)}: <strong>${fmtNum(profA.tempMean, 1)} °C</strong> · ${escapeHtml(profB.shortLabel)}: <strong>${fmtNum(profB.tempMean, 1)} °C</strong></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Δ Precipitación acumulada (B − A)</div>
          <div class="kpi-value" style="color:var(--accent-rain)">
            ${dRain !== null ? fmtSignNum(dRain, 1, 'mm') : '—'}
          </div>
          <div class="kpi-meta">${dRainPct !== null ? `Variación: <strong>${fmtSignNum(dRainPct, 1, '%')}</strong> · ` : ''}${profA.rainDays02 ?? '—'} vs. ${profB.rainDays02 ?? '—'} días de lluvia</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Δ Demanda calefacción (HDD)</div>
          <div class="kpi-value" style="color:var(--accent-forest)">
            ${dHdd !== null ? fmtSignNum(dHdd, 1, 'HDD') : '—'}
          </div>
          <div class="kpi-meta">GDD agrícola: <strong>${fmtNum(profA.gdd, 0)}</strong> vs. <strong>${fmtNum(profB.gdd, 0)}</strong></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Δ Días patrón Foehn / surada</div>
          <div class="kpi-value" style="color:var(--accent-solar)">
            ${dFoehn !== null ? fmtSignNum(dFoehn, 0, 'días') : '—'}
          </div>
          <div class="kpi-meta">Racha máx.: <strong>${fmtNum(profA.windGustMax, 1)}</strong> vs. <strong>${fmtNum(profB.windGustMax, 1)} km/h</strong></div>
        </div>
      </div>

      <div class="chart-panel" style="margin-bottom:22px">
        <div class="chart-panel-header">
          <div>
            <h4 class="chart-panel-title">📈 Superposición directa: ${escapeHtml(profA.label)} vs. ${escapeHtml(profB.label)}</h4>
            <p class="chart-panel-subtitle">
              ${mode === 'yearly'
                ? 'Evolución mensual comparada de temperatura media (líneas, eje izquierdo) y precipitación acumulada (barras, eje derecho)'
                : 'Evolución diaria (días 1 al 31) de temperatura media diaria (líneas) y lluvia diaria (barras)'}
            </p>
          </div>
          ${renderChartExportBtn('chart-h2h-comparison', `Comparativa cara a cara ${profA.shortLabel} vs ${profB.shortLabel}`)}
        </div>
        <div class="chart-canvas-wrap" style="height:340px">
          <canvas id="chart-h2h-comparison" role="img" aria-label="Comparativa climatológica cara a cara entre dos periodos" aria-describedby="chart-h2h-comparison-a11y-desc"></canvas>
        </div>
      </div>

      <div class="table-responsive">
        <div class="table-header-actions" style="justify-content:space-between;margin-bottom:10px;">
          <h4 style="margin:0;font-size:0.95rem;font-weight:700;">Marcador cara a cara (21 indicadores)</h4>
          <button type="button" id="btn-export-h2h-xlsx" class="btn btn-excel">
            ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar cara a cara a Excel (.xlsx)
          </button>
        </div>
        <table class="data-table h2h-table">
          <caption class="table-caption">Marcador comparativo cara a cara de indicadores climatológicos: ${escapeHtml(profA.shortLabel)} vs. ${escapeHtml(profB.shortLabel)}</caption>
          <thead>
            <tr>
              <th scope="col">Indicador climatológico</th>
              <th scope="col" class="num" style="color:#2563eb">Periodo A (${escapeHtml(profA.shortLabel)})</th>
              <th scope="col" style="width:180px;text-align:center">Proporción A vs. B</th>
              <th scope="col" class="num" style="color:#d97706">Periodo B (${escapeHtml(profB.shortLabel)})</th>
              <th scope="col" class="num">Diferencia (B − A)</th>
            </tr>
          </thead>
          <tbody>
            ${scoreboardRowsHtml}
          </tbody>
        </table>
      </div>
    `;

    // Renderizar gráfico superpuesto A vs B
    const pal = chartPalette();
    createChart('comp-h2h-dual', 'chart-h2h-comparison', {
      data: {
        labels: profA.seriesLabels,
        datasets: [
          {
            type: 'line',
            label: `T. media ${profA.shortLabel} (°C)`,
            data: profA.seriesTemp,
            borderColor: '#2563eb',
            backgroundColor: '#2563eb',
            borderWidth: 2.5,
            pointRadius: mode === 'yearly' ? 4 : 2.5,
            tension: 0.25,
            yAxisID: 'yTemp',
          },
          {
            type: 'line',
            label: `T. media ${profB.shortLabel} (°C)`,
            data: profB.seriesTemp,
            borderColor: '#d97706',
            backgroundColor: '#d97706',
            borderWidth: 2.5,
            pointRadius: mode === 'yearly' ? 4 : 2.5,
            tension: 0.25,
            yAxisID: 'yTemp',
          },
          {
            type: 'bar',
            label: `Lluvia ${profA.shortLabel} (mm)`,
            data: profA.seriesRain,
            backgroundColor: 'rgba(37, 99, 235, 0.32)',
            borderColor: '#2563eb',
            borderWidth: 1,
            borderRadius: 3,
            yAxisID: 'yRain',
          },
          {
            type: 'bar',
            label: `Lluvia ${profB.shortLabel} (mm)`,
            data: profB.seriesRain,
            backgroundColor: 'rgba(217, 119, 6, 0.36)',
            borderColor: '#d97706',
            borderWidth: 1,
            borderRadius: 3,
            yAxisID: 'yRain',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: pal.text } },
        },
        scales: {
          x: {
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
          yTemp: {
            type: 'linear',
            position: 'left',
            title: { display: true, text: 'Temperatura media (°C)', color: pal.text },
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
          yRain: {
            type: 'linear',
            position: 'right',
            beginAtZero: true,
            title: { display: true, text: 'Precipitación (mm)', color: pal.rain },
            ticks: { color: pal.rain },
            grid: { drawOnChartArea: false },
          },
        },
      },
    });

    // Eventos de interacción del comparador cara a cara
    document.getElementById('btn-export-h2h-xlsx')?.addEventListener('click', () => {
      exportHeadToHeadScoreboardToExcel(profA, profB, mode);
    });
    document.getElementById('btn-h2h-mode-yearly')?.addEventListener('click', () => {
      STATE.headToHead.mode = 'yearly';
      renderHeadToHeadComparator(comp);
    });
    document.getElementById('btn-h2h-mode-monthly')?.addEventListener('click', () => {
      STATE.headToHead.mode = 'monthly';
      renderHeadToHeadComparator(comp);
    });
    document.getElementById('sel-h2h-year-a')?.addEventListener('change', (e) => {
      STATE.headToHead.yearA = Number(e.target.value);
      renderHeadToHeadComparator(comp);
    });
    document.getElementById('sel-h2h-year-b')?.addEventListener('change', (e) => {
      STATE.headToHead.yearB = Number(e.target.value);
      renderHeadToHeadComparator(comp);
    });
    document.getElementById('sel-h2h-month-a')?.addEventListener('change', (e) => {
      STATE.headToHead.monthA = Number(e.target.value);
      renderHeadToHeadComparator(comp);
    });
    document.getElementById('sel-h2h-month-b')?.addEventListener('change', (e) => {
      STATE.headToHead.monthB = Number(e.target.value);
      renderHeadToHeadComparator(comp);
    });
    document.getElementById('btn-h2h-swap')?.addEventListener('click', () => {
      const tmpY = STATE.headToHead.yearA;
      const tmpM = STATE.headToHead.monthA;
      STATE.headToHead.yearA = STATE.headToHead.yearB;
      STATE.headToHead.monthA = STATE.headToHead.monthB;
      STATE.headToHead.yearB = tmpY;
      STATE.headToHead.monthB = tmpM;
      renderHeadToHeadComparator(comp);
    });
    h2hContainer.querySelectorAll('[data-h2h-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const parts = (btn.getAttribute('data-h2h-preset') || '').split(':');
        if (parts.length === 5) {
          STATE.headToHead.mode = parts[0];
          STATE.headToHead.yearA = Number(parts[1]);
          STATE.headToHead.monthA = Number(parts[2]);
          STATE.headToHead.yearB = Number(parts[3]);
          STATE.headToHead.monthB = Number(parts[4]);
          renderHeadToHeadComparator(comp);
        }
      });
    });
  }

  function renderComparisonCharts(comp) {
    const pal = chartPalette();
    const ref = comp.reference_baseline;
    const rows = comp.yearly_table.filter((r) => STATE.include2026InComparisons || !r.is_provisional);
    const completeRows = comp.yearly_table.filter((r) => !r.is_provisional);

    // Colores diferenciados y consistentes por año
    const yearColors = {
      '2022': '#d97706',
      '2023': '#2563eb',
      '2024': '#0d9488',
      '2025': '#9333ea',
      '2026': '#059669',
      '2027': '#d97706',
    };

    // 0. Curva espagueti de precipitación acumulada (EVO-001)
    const cum = comp.cumulative_precipitation;
    if (cum && cum.years) {
      const cumDatasets = [];

      // Años consolidados
      const allYearsStr = getAvailableYears().map(String);
      allYearsStr.filter((y) => !isProvisionalYear(y) && cum.years[y]).forEach((y) => {
        const row = comp.yearly_table.find((r) => String(r.year) === y);
        const totalStr = row ? `${fmtNum(row.rain_total_mm, 1)} mm` : '';
        cumDatasets.push({
          label: `Año ${y} (${totalStr})`,
          data: cum.years[y],
          borderColor: yearColors[y] || '#475569',
          backgroundColor: yearColors[y] || '#475569',
          borderWidth: y === '2023' ? 2.8 : 2,
          pointRadius: 0,
          pointHoverRadius: 5,
          tension: 0.1,
        });
      });

      // Años provisionales si está habilitado
      if (STATE.include2026InComparisons) {
        allYearsStr.filter((y) => isProvisionalYear(y) && cum.years[y]).forEach((y) => {
          const yArr = cum.years[y];
          let lastI = -1;
          for (let i = yArr.length - 1; i >= 0; i -= 1) {
            if (yArr[i] !== null && yArr[i] !== undefined) {
              lastI = i;
              break;
            }
          }
          const yLabel = lastI >= 0
            ? `Año ${y} (${fmtNum(yArr[lastI], 1)} mm al ${cum.labels?.[lastI] || 'última fecha'} · prov.)`
            : `Año ${y} (prov.)`;
          cumDatasets.push({
            label: yLabel,
            data: yArr,
            borderColor: yearColors[y] || '#d97706',
            backgroundColor: yearColors[y] || '#d97706',
            borderWidth: 3.5,
            pointRadius: 0,
            pointHoverRadius: 7,
            tension: 0.1,
          });
        });
      }

      // Media de referencia 2022–2025 (curva punteada contrastada)
      const baselineColor = STATE.theme === 'dark' ? '#e2e8f0' : '#1e293b';
      cumDatasets.unshift({
        label: `Media referencia 2022–2025 (${fmtNum(ref.mean_annual_rain_mm, 1)} mm)`,
        data: cum.baseline_mean,
        borderColor: baselineColor,
        backgroundColor: baselineColor,
        borderDash: [6, 4],
        borderWidth: 3.2,
        pointRadius: 0,
        pointHoverRadius: 6,
        tension: 0.1,
      });

      createChart('comp_cum_rain', 'chart-comp-cum-rain', {
        type: 'line',
        data: {
          labels: cum.labels,
          datasets: cumDatasets,
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              labels: {
                color: pal.text,
                usePointStyle: true,
                boxWidth: 10,
              },
            },
            tooltip: {
              callbacks: {
                title: (items) => 'Día: ' + items[0].label,
                label: (ctx) => {
                  const lbl = ctx.dataset.label.split('(')[0].trim();
                  return `${lbl}: ${fmtNum(ctx.parsed.y, 1)} mm`;
                },
              },
            },
          },
          scales: {
            x: {
              ticks: { color: pal.text, maxTicksLimit: 12 },
              grid: { color: pal.grid },
            },
            y: {
              beginAtZero: true,
              title: { display: true, text: 'Precipitación acumulada (mm)', color: pal.text },
              ticks: { color: pal.text },
              grid: { color: pal.grid },
            },
          },
        },
      });
    }

    // 1. Anomalías de lluvia (sobre años cerrados)
    createChart('comp_rain_anom', 'chart-comp-rain-anom', {
      type: 'bar',
      data: {
        labels: completeRows.map((r) => String(r.year)),
        datasets: [
          {
            label: 'Anomalía pluviométrica (mm vs media 2022–2025)',
            data: completeRows.map((r) => r.rain_anomaly_mm),
            backgroundColor: completeRows.map((r) => (r.rain_anomaly_mm >= 0 ? pal.rainBar : 'rgba(234, 88, 12, 0.72)')),
            borderRadius: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: pal.text } } },
        scales: {
          x: { ticks: { color: pal.text }, grid: { color: pal.grid } },
          y: {
            title: { display: true, text: `Diferencia respecto a ${fmtNum(comp.reference_baseline?.mean_annual_rain_mm ?? 1875.0, 1)} mm`, color: pal.text },
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
        },
      },
    });

    // 2. Umbrales climáticos por año
    createChart('comp_thresholds', 'chart-comp-thresholds', {
      type: 'bar',
      data: {
        labels: rows.map((r) => (r.is_provisional ? `${r.year} (prov.)` : String(r.year))),
        datasets: [
          { label: 'Heladas (≤0 °C)', data: rows.map((r) => r.frost_days), backgroundColor: pal.cold },
          { label: 'Calor (≥30 °C)', data: rows.map((r) => r.hot_days_30), backgroundColor: pal.heat },
          { label: 'Lluvia muy fuerte (≥30 mm)', data: rows.map((r) => r.rain_days_30), backgroundColor: pal.rain },
          { label: 'Viento fuerte (≥40 km/h)', data: rows.map((r) => r.wind_days_40), backgroundColor: pal.wind },
          { label: 'Suradas / Foehn', data: rows.map((r) => r.foehn_days ?? 0), backgroundColor: pal.solar },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: pal.text } } },
        scales: {
          x: { ticks: { color: pal.text }, grid: { color: pal.grid } },
          y: {
            beginAtZero: true,
            title: { display: true, text: 'Número de días', color: pal.text },
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
        },
      },
    });

    const yearsToPlot = rows.map((r) => String(r.year));
    const mat = comp.monthly_matrices;

    // 3. Lluvia mensual comparada
    const rainDatasets = yearsToPlot.map((y) => ({
      label: isProvisionalYear(y) ? `${y} (prov.)` : y,
      data: mat.rain_total[y],
      backgroundColor: yearColors[y] || '#475569',
      borderRadius: 3,
    }));
    rainDatasets.push({
      label: 'Media 2022–2025',
      data: ref.monthly_mean_rain_mm,
      type: 'line',
      borderColor: pal.text,
      borderDash: [5, 5],
      borderWidth: 2,
      pointRadius: 3,
    });

    createChart('comp_monthly_rain', 'chart-comp-monthly-rain', {
      type: 'bar',
      data: { labels: mat.months, datasets: rainDatasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: pal.text } } },
        scales: {
          x: { ticks: { color: pal.text }, grid: { color: pal.grid } },
          y: {
            beginAtZero: true,
            title: { display: true, text: 'Precipitación mensual (mm)', color: pal.text },
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
        },
      },
    });

    // 4. Temperatura media mensual comparada
    const tempDatasets = yearsToPlot.map((y) => ({
      label: isProvisionalYear(y) ? `${y} (prov.)` : y,
      data: mat.temp_mean[y],
      borderColor: yearColors[y] || '#475569',
      backgroundColor: yearColors[y] || '#475569',
      borderWidth: 2,
      pointRadius: 3,
      tension: 0.25,
    }));
    tempDatasets.push({
      label: 'Media 2022–2025',
      data: ref.monthly_mean_temp_c,
      borderColor: pal.text,
      borderDash: [5, 5],
      borderWidth: 2.5,
      pointRadius: 3,
      tension: 0.25,
    });

    createChart('comp_monthly_temp', 'chart-comp-monthly-temp', {
      type: 'line',
      data: { labels: mat.months, datasets: tempDatasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: pal.text } } },
        scales: {
          x: { ticks: { color: pal.text }, grid: { color: pal.grid } },
          y: {
            title: { display: true, text: 'Temperatura media (°C)', color: pal.text },
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
        },
      },
    });

    // 5. Grados día anuales comparados (EVO-006)
    createChart('comp_degree_days', 'chart-comp-degree-days', {
      type: 'bar',
      data: {
        labels: rows.map((r) => (r.is_provisional ? `${r.year} (prov.)` : String(r.year))),
        datasets: [
          {
            label: 'Calefacción doméstica (HDD 15,5 °C)',
            data: rows.map((r) => r.hdd_15_5),
            backgroundColor: 'rgba(194, 65, 12, 0.85)',
            borderRadius: 4,
          },
          {
            label: 'Refrigeración estival (CDD 21,0 °C)',
            data: rows.map((r) => r.cdd_21_0),
            backgroundColor: 'rgba(14, 116, 144, 0.85)',
            borderRadius: 4,
          },
          {
            label: 'Desarrollo agrícola / praderas (GDD 10,0 °C)',
            data: rows.map((r) => r.gdd_10_0),
            backgroundColor: 'rgba(27, 67, 50, 0.85)',
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: pal.text } },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${fmtNum(ctx.parsed.y, 1)} grados día`,
            },
          },
        },
        scales: {
          x: { ticks: { color: pal.text }, grid: { color: pal.grid } },
          y: {
            beginAtZero: true,
            title: { display: true, text: 'Grados día acumulados', color: pal.text },
            ticks: { color: pal.text },
            grid: { color: pal.grid },
          },
        },
      },
    });

    // 6. Reparto de días por bandas térmicas y de confort (EVO-007)
    const tDist = comp.thermal_distribution;
    if (tDist && tDist.bands) {
      const yearsList = rows.map((r) => String(r.year));
      const datasets = tDist.bands.map((band, bIdx) => ({
        label: `${band.name} (${band.range})`,
        data: yearsList.map((y) => (tDist.years_pct[y] ? tDist.years_pct[y][bIdx] : 0)),
        backgroundColor: band.color,
        borderRadius: 2,
      }));

      createChart('comp_thermal_distribution', 'chart-comp-thermal-distribution', {
        type: 'bar',
        data: {
          labels: rows.map((r) => (r.is_provisional ? `${r.year} (prov.)` : String(r.year))),
          datasets: datasets,
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: 'top',
              labels: { color: pal.text, boxWidth: 12, usePointStyle: true },
            },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const y = yearsList[ctx.dataIndex];
                  const days = tDist.years[y] ? tDist.years[y][ctx.datasetIndex] : 0;
                  return `${ctx.dataset.label}: ${fmtNum(ctx.parsed.x, 1)} % (${days} días)`;
                },
              },
            },
          },
          scales: {
            x: {
              stacked: true,
              max: 100,
              title: { display: true, text: 'Distribución porcentual del año (%)', color: pal.text },
              ticks: { color: pal.text, callback: (v) => `${v} %` },
              grid: { color: pal.grid },
            },
            y: {
              stacked: true,
              ticks: { color: pal.text, font: { weight: 'bold' } },
              grid: { display: false },
            },
          },
        },
      });
    }

    // 7. Balance Hídrico Multianual: Lluvia vs ET0 vs Balance neto (EVO-022 / EVO-A)
    const wbCompEl = document.getElementById('chart-comp-waterbalance');
    if (wbCompEl && comp.water_balance_comparison) {
      const wbCompRows = comp.yearly_table.filter((r) => STATE.include2026InComparisons || !r.is_provisional);
      const labels = wbCompRows.map((r) => (r.is_provisional ? `${r.year} (prov.)` : String(r.year)));
      const rainData = wbCompRows.map((r) => r.rain_total_mm);
      const etoData = wbCompRows.map((r) => r.eto_total_mm);
      const netData = wbCompRows.map((r) => r.water_balance_mm);
      const summerData = wbCompRows.map((r) => r.summer_balance_mm);

      createChart('comp_waterbalance', 'chart-comp-waterbalance', {
        type: 'bar',
        data: {
          labels: labels,
          datasets: [
            {
              type: 'bar',
              label: 'Precipitación anual (mm)',
              data: rainData,
              backgroundColor: 'rgba(37, 99, 235, 0.7)',
              borderColor: '#2563eb',
              borderWidth: 1.5,
              borderRadius: 4,
              order: 3,
            },
            {
              type: 'bar',
              label: 'Evapotranspiración ET₀ (mm)',
              data: etoData,
              backgroundColor: 'rgba(234, 88, 12, 0.7)',
              borderColor: '#ea580c',
              borderWidth: 1.5,
              borderRadius: 4,
              order: 3,
            },
            {
              type: 'line',
              label: 'Balance neto anual P - ET₀ (mm)',
              data: netData,
              borderColor: '#059669',
              backgroundColor: '#059669',
              borderWidth: 2.8,
              pointRadius: 5,
              pointBackgroundColor: '#059669',
              pointBorderColor: '#ffffff',
              pointBorderWidth: 2,
              tension: 0.2,
              order: 1,
            },
            {
              type: 'line',
              label: 'Balance estival JJA (mm)',
              data: summerData,
              borderColor: '#dc2626',
              backgroundColor: '#dc2626',
              borderDash: [5, 5],
              borderWidth: 2.2,
              pointRadius: 4.5,
              pointBackgroundColor: '#dc2626',
              pointBorderColor: '#ffffff',
              pointBorderWidth: 1.5,
              tension: 0.2,
              order: 2,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { color: pal.text } },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const val = ctx.parsed.y;
                  if (val === null || val === undefined) return '';
                  const prefix = ctx.dataset.label.includes('Balance') && val > 0 ? '+' : '';
                  return `${ctx.dataset.label}: ${prefix}${fmtNum(val, 1)} mm`;
                },
              },
            },
          },
          scales: {
            x: { ticks: { color: pal.text, font: { weight: 'bold' } }, grid: { color: pal.grid } },
            y: {
              title: { display: true, text: 'Milímetros acumulados (mm)', color: pal.text },
              ticks: { color: pal.text },
              grid: { color: pal.grid },
            },
          },
        },
      });
    }
  }

  /* ------------------------------------------------------------------------
   * EVO-019 (EVO-C): Climatología estacional comparada (Trimestres canónicos OMM)
   * ------------------------------------------------------------------------ */
  function renderSeasonalTableRows(seasonalComp, seasonFilter) {
    if (!seasonalComp || !seasonalComp.table) return '';
    let rows = seasonalComp.table;
    if (seasonFilter && seasonFilter !== 'all') {
      rows = rows.filter((r) => r.season_id === seasonFilter);
    }
    if (!STATE.include2026InComparisons) {
      rows = rows.filter((r) => !r.is_provisional);
    }

    return rows.map((r) => {
      const yearBadge = r.is_provisional
        ? `<span class="badge badge-provisional">${r.year} (prov.)</span>`
        : `<strong>${r.year}</strong>`;
      const seasonBadge = `<span class="seasonal-pill seasonal-pill-${r.season_id}">${r.season_icon} ${r.season_name}</span>`;
      const ommBadge = `<span class="badge">${r.season_code}</span>`;

      const tAnomHtml = r.temp_anomaly !== null && r.temp_anomaly !== undefined
        ? `<span class="${r.temp_anomaly >= 0 ? 'text-warm' : 'text-cool'} font-mono">${fmtSignNum(r.temp_anomaly, 2, '°C')}</span>`
        : '—';

      const rAnomHtml = r.rain_anomaly_mm !== null && r.rain_anomaly_mm !== undefined
        ? `<span class="${r.rain_anomaly_mm >= 0 ? 'text-rain-surplus' : 'text-rain-deficit'} font-mono">${fmtSignNum(r.rain_anomaly_mm, 1, 'mm')} <small>(${fmtSignNum(r.rain_anomaly_pct, 1, '%')})</small></span>`
        : (r.is_provisional ? '<span class="badge badge-provisional">En curso</span>' : '—');

      return `
        <tr>
          <td>${yearBadge}</td>
          <td>${seasonBadge}</td>
          <td class="num">${ommBadge}</td>
          <td><small>${escapeHtml(r.months_label)}</small></td>
          <td class="num font-mono">${r.observed_days}/${r.expected_days}</td>
          <td class="num font-mono"><strong>${fmtNum(r.temp_mean, 1)} °C</strong></td>
          <td class="num font-mono">${tAnomHtml}</td>
          <td class="num font-mono">${fmtNum(r.temp_max_abs, 1)} °C</td>
          <td class="num font-mono">${fmtNum(r.temp_min_abs, 1)} °C</td>
          <td class="num font-mono"><strong>${fmtNum(r.rain_total_mm, 1)} mm</strong></td>
          <td class="num font-mono">${rAnomHtml}</td>
          <td class="num font-mono">${r.rain_days_02}</td>
          <td class="num font-mono">${r.frost_days}</td>
          <td class="num font-mono">${r.hot_days_30}</td>
          <td class="num font-mono">${r.tropical_nights}</td>
          <td class="num font-mono">${r.foehn_days}</td>
          <td class="num font-mono">${fmtNum(r.gdd_10_0, 1)}</td>
          <td class="num font-mono">${fmtNum(r.hdd_15_5, 1)}</td>
          <td class="num font-mono">${fmtNum(r.wind_gust_max_kmh, 1)} km/h</td>
        </tr>
      `;
    }).join('');
  }

  function updateSeasonalTable(comp) {
    const sc = comp?.seasonal_comparison;
    const tbody = document.getElementById('seasonal-table-body');
    if (!tbody || !sc) return;
    tbody.innerHTML = renderSeasonalTableRows(sc, STATE.seasonal.seasonFilter);
  }

  function renderSeasonalComparisonChart(comp) {
    const sc = comp?.seasonal_comparison;
    if (!sc || !sc.table) return;

    const pal = chartPalette();
    const filter = STATE.seasonal.seasonFilter || 'all';
    const metric = STATE.seasonal.metric || 'temp';
    const baseRef = sc.baseline_reference_2022_2025 || {};
    const seasonsMeta = sc.seasons_meta || [];

    const titleEl = document.getElementById('seasonal-chart-title');
    const subtitleEl = document.getElementById('seasonal-chart-subtitle');

    const yearColors = {
      2022: '#d97706',
      2023: '#2563eb',
      2024: '#059669',
      2025: '#7c3aed',
      2026: '#ea580c'
    };

    let chartConfig = null;

    if (filter === 'all') {
      const seasonLabels = seasonsMeta.map((s) => `${s.icon} ${s.name} (${s.code})`);
      const seasonIds = seasonsMeta.map((s) => s.id);

      const availableYears = [2022, 2023, 2024, 2025];
      if (STATE.include2026InComparisons) {
        availableYears.push(2026);
      }

      if (metric === 'temp') {
        if (titleEl) titleEl.textContent = 'Temperatura media estacional (°C) por trimestre OMM';
        if (subtitleEl) subtitleEl.textContent = 'Comparativa interanual de los 4 trimestres climáticos respecto a la normal interna 2022–2025';

        const datasets = availableYears.map((y) => {
          const color = yearColors[y] || '#64748b';
          const isProv = y === 2026;
          return {
            label: isProv ? `Año ${y} (prov.)` : `Año ${y}`,
            data: seasonIds.map((sId) => {
              const row = sc.table.find((r) => r.year === y && r.season_id === sId);
              return row ? row.temp_mean : null;
            }),
            backgroundColor: isProv ? 'rgba(234, 88, 12, 0.45)' : color,
            borderColor: color,
            borderWidth: isProv ? 2 : 1,
            borderDash: isProv ? [4, 4] : [],
            borderRadius: 4
          };
        });

        datasets.push({
          type: 'line',
          label: 'Normal Riotuerto (2022–2025)',
          data: seasonIds.map((sId) => baseRef[sId]?.temp_mean ?? null),
          borderColor: pal.text,
          borderWidth: 2,
          borderDash: [6, 4],
          pointRadius: 5,
          pointBackgroundColor: pal.text,
          fill: false
        });

        chartConfig = {
          type: 'bar',
          data: { labels: seasonLabels, datasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { color: pal.text, boxWidth: 14 } },
              tooltip: {
                callbacks: {
                  label: (ctx) => `${ctx.dataset.label}: ${fmtNum(ctx.parsed.y, 1)} °C`
                }
              }
            },
            scales: {
              x: { ticks: { color: pal.text, font: { weight: 'bold' } }, grid: { display: false } },
              y: {
                title: { display: true, text: 'Temperatura media (°C)', color: pal.text },
                ticks: { color: pal.text, callback: (v) => `${v} °C` },
                grid: { color: pal.grid }
              }
            }
          }
        };

      } else if (metric === 'rain') {
        if (titleEl) titleEl.textContent = 'Precipitación acumulada estacional (mm) por trimestre OMM';
        if (subtitleEl) subtitleEl.textContent = 'Lluvia total de cada trimestre frente al promedio histórico de referencia 2022–2025';

        const datasets = availableYears.map((y) => {
          const color = yearColors[y] || '#64748b';
          const isProv = y === 2026;
          return {
            label: isProv ? `Año ${y} (prov.)` : `Año ${y}`,
            data: seasonIds.map((sId) => {
              const row = sc.table.find((r) => r.year === y && r.season_id === sId);
              return row ? row.rain_total_mm : null;
            }),
            backgroundColor: isProv ? 'rgba(234, 88, 12, 0.45)' : color,
            borderColor: color,
            borderWidth: isProv ? 2 : 1,
            borderRadius: 4
          };
        });

        datasets.push({
          type: 'line',
          label: 'Normal Riotuerto (2022–2025)',
          data: seasonIds.map((sId) => baseRef[sId]?.rain_total_mm ?? null),
          borderColor: pal.text,
          borderWidth: 2,
          borderDash: [6, 4],
          pointRadius: 5,
          pointBackgroundColor: pal.text,
          fill: false
        });

        chartConfig = {
          type: 'bar',
          data: { labels: seasonLabels, datasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { color: pal.text, boxWidth: 14 } },
              tooltip: {
                callbacks: {
                  label: (ctx) => `${ctx.dataset.label}: ${fmtNum(ctx.parsed.y, 1)} mm`
                }
              }
            },
            scales: {
              x: { ticks: { color: pal.text, font: { weight: 'bold' } }, grid: { display: false } },
              y: {
                title: { display: true, text: 'Precipitación acumulada (mm)', color: pal.text },
                ticks: { color: pal.text, callback: (v) => `${v} mm` },
                grid: { color: pal.grid }
              }
            }
          }
        };

      } else if (metric === 'extremes') {
        if (titleEl) titleEl.textContent = 'Extremos térmicos: Heladas vs Calor por estación';
        if (subtitleEl) subtitleEl.textContent = 'Contraste estacional entre días de helada (≤0 °C) y días de calor (≥30 °C)';

        chartConfig = {
          type: 'bar',
          data: {
            labels: seasonLabels,
            datasets: [
              {
                label: 'Heladas (≤0 °C, media 2022–2025)',
                data: seasonIds.map((sId) => baseRef[sId]?.frost_days ?? 0),
                backgroundColor: 'rgba(2, 132, 199, 0.75)',
                borderColor: '#0284c7',
                borderWidth: 1,
                borderRadius: 4
              },
              {
                label: 'Días calor (≥30 °C, media 2022–2025)',
                data: seasonIds.map((sId) => baseRef[sId]?.hot_days_30 ?? 0),
                backgroundColor: 'rgba(234, 88, 12, 0.75)',
                borderColor: '#ea580c',
                borderWidth: 1,
                borderRadius: 4
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { color: pal.text, boxWidth: 14 } },
              tooltip: {
                callbacks: {
                  label: (ctx) => `${ctx.dataset.label}: ${fmtNum(ctx.parsed.y, 1)} días`
                }
              }
            },
            scales: {
              x: { ticks: { color: pal.text, font: { weight: 'bold' } }, grid: { display: false } },
              y: {
                title: { display: true, text: 'Días promedio por trimestre', color: pal.text },
                ticks: { color: pal.text },
                grid: { color: pal.grid }
              }
            }
          }
        };

      } else if (metric === 'foehn') {
        if (titleEl) titleEl.textContent = 'Días de viento sur / Foehn (surada) por trimestre OMM';
        if (subtitleEl) subtitleEl.textContent = 'Frecuencia de episodios de viento sur por estación en Riotuerto';

        const datasets = availableYears.map((y) => {
          const color = yearColors[y] || '#64748b';
          const isProv = y === 2026;
          return {
            label: isProv ? `Año ${y} (prov.)` : `Año ${y}`,
            data: seasonIds.map((sId) => {
              const row = sc.table.find((r) => r.year === y && r.season_id === sId);
              return row ? row.foehn_days : null;
            }),
            backgroundColor: isProv ? 'rgba(234, 88, 12, 0.45)' : color,
            borderColor: color,
            borderWidth: isProv ? 2 : 1,
            borderRadius: 4
          };
        });

        datasets.push({
          type: 'line',
          label: 'Promedio Riotuerto (2022–2025)',
          data: seasonIds.map((sId) => baseRef[sId]?.foehn_days ?? null),
          borderColor: pal.text,
          borderWidth: 2,
          borderDash: [6, 4],
          pointRadius: 5,
          pointBackgroundColor: pal.text,
          fill: false
        });

        chartConfig = {
          type: 'bar',
          data: { labels: seasonLabels, datasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { color: pal.text, boxWidth: 14 } },
              tooltip: {
                callbacks: {
                  label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y} días de surada`
                }
              }
            },
            scales: {
              x: { ticks: { color: pal.text, font: { weight: 'bold' } }, grid: { display: false } },
              y: {
                title: { display: true, text: 'Días de viento sur / Foehn', color: pal.text },
                ticks: { color: pal.text },
                grid: { color: pal.grid }
              }
            }
          }
        };
      }

    } else {
      const curSeasonMeta = seasonsMeta.find((s) => s.id === filter) || {
        name: filter,
        code: '',
        icon: '🍂',
        color: '#d97706'
      };
      const curBase = baseRef[filter] || {};

      let rows = sc.table.filter((r) => r.season_id === filter);
      if (!STATE.include2026InComparisons) {
        rows = rows.filter((r) => !r.is_provisional);
      }

      const yearLabels = rows.map((r) => (r.is_provisional ? `${r.year} (prov.)` : String(r.year)));
      const baseColor = curSeasonMeta.color || '#0284c7';

      if (metric === 'temp') {
        if (titleEl) titleEl.textContent = `${curSeasonMeta.icon} ${curSeasonMeta.name} (${curSeasonMeta.code}): Temperatura media interanual`;
        if (subtitleEl) subtitleEl.textContent = `Referencia normal 2022–2025: ${fmtNum(curBase.temp_mean, 1)} °C`;

        chartConfig = {
          type: 'bar',
          data: {
            labels: yearLabels,
            datasets: [
              {
                label: 'T. Media (°C)',
                data: rows.map((r) => r.temp_mean),
                backgroundColor: rows.map((r) => (r.is_provisional ? 'rgba(234, 88, 12, 0.45)' : baseColor)),
                borderColor: rows.map((r) => (r.is_provisional ? '#ea580c' : baseColor)),
                borderWidth: 1,
                borderRadius: 4
              },
              {
                type: 'line',
                label: `Normal 2022–2025 (${fmtNum(curBase.temp_mean, 1)} °C)`,
                data: rows.map(() => curBase.temp_mean),
                borderColor: pal.text,
                borderWidth: 2,
                borderDash: [6, 4],
                pointRadius: 0,
                fill: false
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { color: pal.text, boxWidth: 14 } },
              tooltip: {
                callbacks: {
                  afterLabel: (ctx) => {
                    const r = rows[ctx.dataIndex];
                    if (!r) return '';
                    return `T. Máx: ${fmtNum(r.temp_max_abs, 1)} °C | T. Mín: ${fmtNum(r.temp_min_abs, 1)} °C\nAnomalía: ${fmtSignNum(r.temp_anomaly, 2, '°C')}`;
                  }
                }
              }
            },
            scales: {
              x: { ticks: { color: pal.text, font: { weight: 'bold' } }, grid: { display: false } },
              y: {
                title: { display: true, text: 'Temperatura media (°C)', color: pal.text },
                ticks: { color: pal.text, callback: (v) => `${v} °C` },
                grid: { color: pal.grid }
              }
            }
          }
        };

      } else if (metric === 'rain') {
        if (titleEl) titleEl.textContent = `${curSeasonMeta.icon} ${curSeasonMeta.name} (${curSeasonMeta.code}): Precipitación acumulada interanual`;
        if (subtitleEl) subtitleEl.textContent = `Referencia normal 2022–2025: ${fmtNum(curBase.rain_total_mm, 1)} mm`;

        chartConfig = {
          type: 'bar',
          data: {
            labels: yearLabels,
            datasets: [
              {
                label: 'Precipitación (mm)',
                data: rows.map((r) => r.rain_total_mm),
                backgroundColor: rows.map((r) => (r.is_provisional ? 'rgba(2, 132, 199, 0.45)' : '#0284c7')),
                borderColor: '#0284c7',
                borderWidth: 1,
                borderRadius: 4
              },
              {
                type: 'line',
                label: `Normal 2022–2025 (${fmtNum(curBase.rain_total_mm, 1)} mm)`,
                data: rows.map(() => curBase.rain_total_mm),
                borderColor: pal.text,
                borderWidth: 2,
                borderDash: [6, 4],
                pointRadius: 0,
                fill: false
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { color: pal.text, boxWidth: 14 } },
              tooltip: {
                callbacks: {
                  afterLabel: (ctx) => {
                    const r = rows[ctx.dataIndex];
                    if (!r) return '';
                    return `Días lluvia: ${r.rain_days_02} | Máx. 24 h: ${fmtNum(r.max_daily_rain_mm, 1)} mm\nAnom: ${fmtSignNum(r.rain_anomaly_mm, 1, 'mm')} (${fmtSignNum(r.rain_anomaly_pct, 1, '%')})`;
                  }
                }
              }
            },
            scales: {
              x: { ticks: { color: pal.text, font: { weight: 'bold' } }, grid: { display: false } },
              y: {
                title: { display: true, text: 'Lluvia total (mm)', color: pal.text },
                ticks: { color: pal.text, callback: (v) => `${v} mm` },
                grid: { color: pal.grid }
              }
            }
          }
        };

      } else if (metric === 'extremes') {
        if (titleEl) titleEl.textContent = `${curSeasonMeta.icon} ${curSeasonMeta.name}: Indicadores extremos e impacto térmico`;
        if (subtitleEl) subtitleEl.textContent = `Días de helada (≤0 °C), días cálidos (≥25 °C / ≥30 °C) y noches tropicales (≥20 °C)`;

        chartConfig = {
          type: 'bar',
          data: {
            labels: yearLabels,
            datasets: [
              {
                label: 'Heladas (≤0 °C)',
                data: rows.map((r) => r.frost_days),
                backgroundColor: '#0284c7',
                borderRadius: 4
              },
              {
                label: 'Días cálidos (≥25 °C)',
                data: rows.map((r) => r.warm_days_25),
                backgroundColor: '#f59e0b',
                borderRadius: 4
              },
              {
                label: 'Días calor (≥30 °C)',
                data: rows.map((r) => r.hot_days_30),
                backgroundColor: '#ea580c',
                borderRadius: 4
              },
              {
                label: 'Noches trop. (≥20 °C)',
                data: rows.map((r) => r.tropical_nights),
                backgroundColor: '#7c3aed',
                borderRadius: 4
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { color: pal.text, boxWidth: 14 } }
            },
            scales: {
              x: { ticks: { color: pal.text, font: { weight: 'bold' } }, grid: { display: false } },
              y: {
                title: { display: true, text: 'Número de días', color: pal.text },
                ticks: { color: pal.text },
                grid: { color: pal.grid }
              }
            }
          }
        };

      } else if (metric === 'foehn') {
        if (titleEl) titleEl.textContent = `${curSeasonMeta.icon} ${curSeasonMeta.name}: Días de viento sur / Foehn y racha máxima`;
        if (subtitleEl) subtitleEl.textContent = `Días con viento del sector sur (SE-SO) y racha máxima observada (km/h)`;

        chartConfig = {
          type: 'bar',
          data: {
            labels: yearLabels,
            datasets: [
              {
                type: 'bar',
                label: 'Días Foehn (surada)',
                data: rows.map((r) => r.foehn_days),
                backgroundColor: '#d97706',
                yAxisID: 'y',
                borderRadius: 4
              },
              {
                type: 'line',
                label: 'Racha máxima (km/h)',
                data: rows.map((r) => r.wind_gust_max_kmh),
                borderColor: '#ef4444',
                backgroundColor: '#ef4444',
                yAxisID: 'y1',
                pointRadius: 4,
                borderWidth: 2
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { color: pal.text, boxWidth: 14 } },
              tooltip: {
                callbacks: {
                  afterLabel: (ctx) => {
                    const r = rows[ctx.dataIndex];
                    if (!r) return '';
                    return `Fecha racha: ${r.wind_gust_max_date || '—'}`;
                  }
                }
              }
            },
            scales: {
              x: { ticks: { color: pal.text, font: { weight: 'bold' } }, grid: { display: false } },
              y: {
                title: { display: true, text: 'Días Foehn', color: pal.text },
                ticks: { color: pal.text },
                grid: { color: pal.grid }
              },
              y1: {
                position: 'right',
                title: { display: true, text: 'Racha máx. (km/h)', color: pal.text },
                ticks: { color: pal.text },
                grid: { display: false }
              }
            }
          }
        };
      }
    }

    if (chartConfig) {
      createChart('seasonal_comp', 'chart-seasonal-comp', chartConfig);
    }
  }

  function initSeasonalComparison(comp) {
    const sc = comp?.seasonal_comparison;
    if (!sc) return;

    updateSeasonalTable(comp);
    renderSeasonalComparisonChart(comp);

    const tabBtns = document.querySelectorAll('.seasonal-tab-btn');
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        tabBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        STATE.seasonal.seasonFilter = btn.dataset.season || 'all';
        updateSeasonalTable(comp);
        renderSeasonalComparisonChart(comp);
      });
    });

    const metricBtns = document.querySelectorAll('.seasonal-metric-btn');
    metricBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        metricBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        STATE.seasonal.metric = btn.dataset.metric || 'temp';
        renderSeasonalComparisonChart(comp);
      });
    });
  }

  /* ------------------------------------------------------------------------
   * MODELO TOPOCLIMÁTICO Y PERFIL OROGRÁFICO INTERACTIVO (EVO-018)
   * ------------------------------------------------------------------------ */
  const TOPOGRAPHY_DATA = {
    foehn: {
      id: 'foehn',
      title: 'Viento Sur y Efecto Foehn («La Surada cántabra»)',
      kicker: 'DINÁMICA 1: ADVECCIÓN DEL SUR Y SOTAVENTO ADIABÁTICO',
      color: '#ea580c',
      badge: '🔥 Efecto Foehn',
      physicalDescription: 'Cuando las borrascas o frentes atlánticos se aproximan por el oeste, se canaliza un flujo intenso del sector sur-sudoeste sobre la cordillera cantábrica. El aire húmedo asciende por la vertiente sur perdiendo humedad por condensación. Al rebasar el collado del Puerto de Alisas (674 m) y descender hacia el fondo del valle del Covadal (115 m), experimenta compresión adiabática seca: se calienta a razón de +1 °C por cada 100 m de descenso y su humedad relativa cae con rapidez.',
      territorialImpact: 'Produce desecación rápida de praderas y vegetación arbórea, aceleración eólica canalizada por el desfiladero con rachas muy fuertes en Barrio de Arriba y mayor riesgo de incendios forestales. En Cantabria se conoce tradicionalmente como «el viento de las castañas» por favorecer su caída en otoño, y genera ascensos térmicos bruscos incluso en invierno.',
      records: [
        { label: 'Racha máxima histórica', val: '97,2 km/h', sub: 'Sur / Karlotta · 8 de febrero de 2024' },
        { label: 'Desplome de humedad', val: '15 %', sub: 'Mínimo del registro con Surada' },
        { label: 'Techo térmico con Foehn', val: '41,3 °C', sub: '24 de junio de 2026 (40,4 °C en 2023)' },
        { label: 'Noches tropicales', val: '5 noches', sub: '1 en 2023 y 4 en el verano de 2026' },
      ],
    },
    orographic: {
      id: 'orographic',
      title: 'Frentes del Noroeste y Retención Orográfica',
      kicker: 'DINÁMICA 2: ADVECCIÓN CANTÁBRICA Y ASCENSO FORZADO',
      color: '#0284c7',
      badge: '🌧️ Lluvia orográfica',
      physicalDescription: 'Tras el paso de frentes fríos o con vientos marítimos del noroeste («gallego»), masas de aire polar marítimo muy húmedas procedentes del golfo de Vizcaya penetran tierra adentro por el curso bajo del río Miera desde la ría de Cubas (a solo 14 km de Riotuerto). Al encontrarse con la rampa orográfica del valle del Covadal y la barrera frontal del Puerto de Alisas (674 m), el aire no puede rodear el relieve y asciende forzado. El enfriamiento por expansión adiabática satura la masa de aire, generando densas nubes estratiformes encajonadas y precipitaciones orográficas copiosas.',
      territorialImpact: 'Explica por qué Riotuerto registra acumulados anuales elevados (entre 1.600 y más de 2.100 mm), superiores a los de la franja costera de Santander. En primavera y verano, este mismo pasillo del Miera canaliza hacia Barrio de Arriba las entradas súbitas de galerna litoral y las irrupciones frías posfrontales o tormentosas. Favorece la productividad forrajera de los pastizales y alimenta el caudal continuo del río Covadal y los acuíferos kársticos, aunque incrementa el riesgo de encharcamiento en vegas llanas durante temporales invernales.',
      records: [
        { label: 'Precipitación anual récord', val: '2.140,4 mm', sub: 'Año histórico 2023 (2.047,9 mm en 2024)' },
        { label: 'Máxima lluvia en 24 h', val: '125,9 mm', sub: '16 de enero de 2023 (borrasca Fien)' },
        { label: 'Días de lluvia apreciable', val: '219 días', sub: 'Promedio anual ≥0,2 mm (2022–2025)' },
        { label: 'Humedad relativa media', val: '84,3 %', sub: 'Régimen oceánico hiperhúmedo' },
      ],
    },
    inversion: {
      id: 'inversion',
      title: 'Noches Anticiclónicas e Inversión Térmica en Fondo de Valle',
      kicker: 'DINÁMICA 3: DRENAJE CATABÁTICO Y LAGO DE AIRE FRÍO',
      color: '#6366f1',
      badge: '❄️ Inversión térmica',
      physicalDescription: 'Bajo situaciones de alta presión invernal (anticiclón) con cielos completamente despejados y calma total de viento, el suelo de Riotuerto pierde calor de forma masiva por emisión de radiación infrarroja hacia el espacio exterior. El aire en contacto directo con las laderas y pastos se enfría bruscamente, haciéndose más denso y pesado. Por pura gravedad, este aire gélido drena lentamente laderas abajo («viento catabático») y se embalsa en el fondo cóncavo del valle en Barrio de Arriba (115 m) y La Cavada (62 m). Se invierte el gradiente térmico habitual.',
      territorialImpact: 'Genera las heladas más intensas del año en el fondo de valle (alcanzando hasta -3,1 °C) y formación de densa escarcha blanca sobre prados y techados, mientras que las viviendas situadas a media ladera (Monte, Rucandio) registran valores varios grados más suaves. Con frecuencia favorece la aparición de nieblas de irradiación matinales que se disipan rápidamente con el calentamiento solar.',
      records: [
        { label: 'Mínima absoluta del valle', val: '-3,1 °C', sub: '20 de enero de 2024' },
        { label: 'Días de helada al año', val: '3 a 20 días', sub: 'Promedio 11,8 días/año (Tª mín ≤0 °C)' },
        { label: 'Diferencial térmico fondo/ladera', val: '3 a 5 °C', sub: 'Más frío en el valle que en cumbres' },
        { label: 'Calma eólica nocturna', val: '<1,0 km/h', sub: 'Ausencia de turbulencia' },
      ],
    },
  };

  function generateTopographySVG(mode, isDark) {
    const skyFill = mode === 'foehn'
      ? (isDark ? 'url(#sky-grad-foehn-dark)' : 'url(#sky-grad-foehn)')
      : mode === 'orographic'
      ? (isDark ? 'url(#sky-grad-orographic-dark)' : 'url(#sky-grad-orographic)')
      : 'url(#sky-grad-inversion)';

    const terrainFill = isDark ? 'url(#terrain-grad-dark)' : 'url(#terrain-grad)';
    const gridLineColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.07)';
    const textMutedColor = isDark ? '#94a3b8' : '#64748b';
    const textPrimaryColor = isDark ? '#f8fafc' : '#0f172a';

    let skyDynamicHtml = '';
    let overlayDynamicHtml = '';

    if (mode === 'foehn') {
      skyDynamicHtml = `
        <g class="topo-flow-left">
          <path d="M 855,105 Q 805,45 745,80 Q 640,155 540,215 Q 470,248 430,265" fill="none" stroke="#ea580c" stroke-width="3.5" stroke-linecap="round" />
          <path d="M 865,135 Q 815,75 765,100 Q 660,175 565,230 Q 495,258 440,270" fill="none" stroke="#f97316" stroke-width="2.5" stroke-linecap="round" />
          <path d="M 845,75 Q 795,25 730,60 Q 625,135 525,200 Q 455,235 395,255" fill="none" stroke="#fbbf24" stroke-width="2" stroke-linecap="round" />
        </g>
        <polygon points="425,268 440,260 435,275" fill="#ea580c" />
        <ellipse cx="800" cy="50" rx="35" ry="12" fill="${isDark ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.85)'}" />
        <ellipse cx="785" cy="48" rx="20" ry="9" fill="${isDark ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.95)'}" />
      `;

      overlayDynamicHtml = `
        <text x="855" y="18" font-size="11" font-weight="800" fill="#ea580c" text-anchor="end">🔥 Viento Sur / Ábrego ⮨</text>
        <g transform="translate(460, 78)">
          <rect x="0" y="0" width="220" height="28" rx="5" fill="${isDark ? 'rgba(30,10,5,0.92)' : 'rgba(255,247,237,0.96)'}" stroke="#ea580c" stroke-width="1.2" />
          <text x="110" y="18" font-size="11" font-weight="700" text-anchor="middle" fill="${isDark ? '#fed7aa' : '#9a3412'}">Descenso adiabático (+1 °C/100m)</text>
        </g>
      `;
    } else if (mode === 'orographic') {
      skyDynamicHtml = `
        <g class="topo-flow-right">
          <path d="M 65,275 Q 180,270 290,255 Q 410,240 520,205 Q 630,155 710,95 Q 760,65 770,78" fill="none" stroke="#0284c7" stroke-width="3.5" stroke-linecap="round" />
          <path d="M 65,245 Q 180,240 300,225 Q 420,205 530,170 Q 640,125 720,75" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round" />
        </g>
        <polygon points="770,78 757,71 759,86" fill="#0284c7" />
        <path d="M 360,170 Q 420,130 480,140 Q 540,110 610,120 Q 680,80 750,90 Q 790,50 830,70 L 830,140 Q 720,160 580,210 Q 450,250 360,250 Z" fill="${isDark ? 'rgba(100,116,139,0.45)' : 'rgba(203,213,225,0.75)'}" />
        <ellipse cx="520" cy="130" rx="60" ry="25" fill="${isDark ? 'rgba(148,163,184,0.35)' : 'rgba(241,245,249,0.85)'}" />
        <ellipse cx="640" cy="100" rx="70" ry="30" fill="${isDark ? 'rgba(148,163,184,0.4)' : 'rgba(241,245,249,0.9)'}" />
        <ellipse cx="740" cy="75" rx="55" ry="22" fill="${isDark ? 'rgba(148,163,184,0.45)' : 'rgba(241,245,249,0.95)'}" />
        <g stroke="#38bdf8" stroke-width="1.8" stroke-dasharray="4 6" opacity="0.85">
          <line x1="390" y1="180" x2="380" y2="245" />
          <line x1="420" y1="170" x2="410" y2="240" />
          <line x1="445" y1="165" x2="435" y2="242" />
          <line x1="470" y1="160" x2="460" y2="235" />
          <line x1="500" y1="155" x2="490" y2="228" />
          <line x1="535" y1="150" x2="525" y2="218" />
          <line x1="570" y1="140" x2="560" y2="205" />
        </g>
      `;

      overlayDynamicHtml = `
        <text x="55" y="18" font-size="11" font-weight="800" fill="#0284c7">🌊 Flujo oceánico húmedo ⮞</text>
        <g transform="translate(190, 78)">
          <rect x="0" y="0" width="230" height="28" rx="5" fill="${isDark ? 'rgba(15,23,42,0.92)' : 'rgba(240,249,255,0.96)'}" stroke="#0284c7" stroke-width="1.2" />
          <text x="115" y="18" font-size="11" font-weight="700" text-anchor="middle" fill="${isDark ? '#bae6fd' : '#0369a1'}">Retención y condensación forzada</text>
        </g>
      `;
    } else if (mode === 'inversion') {
      skyDynamicHtml = `
        <circle cx="120" cy="55" r="14" fill="${isDark ? '#fef08a' : '#fde047'}" />
        <circle cx="126" cy="51" r="13" fill="${isDark ? '#0f172a' : '#1e1b4b'}" />
        <text x="210" y="60" fill="#fef08a" font-size="10" opacity="0.8">★</text>
        <text x="340" y="45" fill="#fef08a" font-size="8" opacity="0.6">★</text>
        <text x="510" y="55" fill="#fef08a" font-size="12" opacity="0.85">★</text>
        <text x="670" y="40" fill="#fef08a" font-size="9" opacity="0.7">★</text>
        <text x="770" y="48" fill="#fef08a" font-size="11" opacity="0.8">★</text>
        <path d="M 720,135 Q 670,180 620,225" fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="3 3" />
        <polygon points="620,225 628,217 631,225" fill="#38bdf8" />
        <path d="M 590,235 Q 530,250 480,265" fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="3 3" />
        <polygon points="480,265 490,260 491,268" fill="#38bdf8" />
        <path d="M 170,290 Q 280,284 390,270 Q 500,260 550,248 L 550,312 L 170,312 Z" fill="url(#cold-lake-grad)" />
        <path d="M 190,282 Q 220,278 250,282 T 310,282 T 370,282" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="2" />
        <path d="M 210,292 Q 240,288 270,292 T 330,292 T 390,292" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="2" />
      `;

      overlayDynamicHtml = `
        <g transform="translate(260, 78)">
          <rect x="0" y="0" width="270" height="28" rx="5" fill="rgba(15,23,42,0.94)" stroke="#6366f1" stroke-width="1.2" />
          <text x="135" y="18" font-size="11" font-weight="700" text-anchor="middle" fill="#c7d2fe">Inversión nocturna: Lago de aire frío</text>
        </g>
        <g transform="translate(180, 240)">
          <rect x="0" y="0" width="125" height="24" rx="4" fill="rgba(15,23,42,0.94)" stroke="#38bdf8" stroke-width="1.2" />
          <text x="62" y="16" font-size="10" font-weight="700" text-anchor="middle" fill="#67e8f9">❄ Fondo: -3,1 °C</text>
        </g>
        <g transform="translate(570, 135)">
          <line x1="65" y1="24" x2="65" y2="46" stroke="#f59e0b" stroke-width="1.2" stroke-dasharray="2 2" />
          <circle cx="65" cy="46" r="3" fill="#f59e0b" />
          <rect x="0" y="0" width="130" height="24" rx="4" fill="rgba(15,23,42,0.94)" stroke="#f59e0b" stroke-width="1.2" />
          <text x="65" y="16" font-size="10" font-weight="700" text-anchor="middle" fill="#fde68a">🌡️ Ladera: +4,5 °C</text>
        </g>
      `;
    }

    return `
      <svg class="topography-svg" viewBox="0 0 900 350" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Perfil orográfico y modelo microclimático del valle de Riotuerto">
        <defs>
          <linearGradient id="sky-grad-foehn" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#fffbeb" />
            <stop offset="60%" stop-color="#fef3c7" />
            <stop offset="100%" stop-color="#fed7aa" />
          </linearGradient>
          <linearGradient id="sky-grad-foehn-dark" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#1c100c" />
            <stop offset="60%" stop-color="#2d130a" />
            <stop offset="100%" stop-color="#4a1809" />
          </linearGradient>
          <linearGradient id="sky-grad-orographic" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#f1f5f9" />
            <stop offset="50%" stop-color="#cbd5e1" />
            <stop offset="100%" stop-color="#94a3b8" />
          </linearGradient>
          <linearGradient id="sky-grad-orographic-dark" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#0b1120" />
            <stop offset="50%" stop-color="#1e293b" />
            <stop offset="100%" stop-color="#334155" />
          </linearGradient>
          <linearGradient id="sky-grad-inversion" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#020617" />
            <stop offset="50%" stop-color="#0f172a" />
            <stop offset="100%" stop-color="#1e1b4b" />
          </linearGradient>
          <linearGradient id="terrain-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#15803d" />
            <stop offset="45%" stop-color="#166534" />
            <stop offset="80%" stop-color="#475569" />
            <stop offset="100%" stop-color="#334155" />
          </linearGradient>
          <linearGradient id="terrain-grad-dark" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#14532d" />
            <stop offset="45%" stop-color="#166534" />
            <stop offset="80%" stop-color="#334155" />
            <stop offset="100%" stop-color="#1e293b" />
          </linearGradient>
          <linearGradient id="cold-lake-grad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.1" />
            <stop offset="70%" stop-color="#0284c7" stop-opacity="0.38" />
            <stop offset="100%" stop-color="#0369a1" stop-opacity="0.65" />
          </linearGradient>
        </defs>

        <rect x="40" y="15" width="830" height="300" rx="8" fill="${skyFill}" />
        <line x1="40" y1="104" x2="870" y2="104" stroke="${gridLineColor}" stroke-dasharray="3 3" />
        <text x="35" y="107" font-size="9" fill="${textMutedColor}" text-anchor="end">600m</text>
        <line x1="40" y1="173" x2="870" y2="173" stroke="${gridLineColor}" stroke-dasharray="3 3" />
        <text x="35" y="176" font-size="9" fill="${textMutedColor}" text-anchor="end">400m</text>
        <line x1="40" y1="241" x2="870" y2="241" stroke="${gridLineColor}" stroke-dasharray="3 3" />
        <text x="35" y="244" font-size="9" fill="${textMutedColor}" text-anchor="end">200m</text>
        <line x1="40" y1="310" x2="870" y2="310" stroke="${gridLineColor}" />
        <text x="35" y="313" font-size="9" fill="${textMutedColor}" text-anchor="end">0m</text>

        ${skyDynamicHtml}

        <path d="M 40,310 L 70,310 Q 130,306 180,301 Q 250,293 310,282 Q 370,274 430,270 Q 510,260 600,210 Q 690,150 770,78 Q 815,78 860,170 L 860,320 L 40,320 Z" fill="${terrainFill}" />
        <path d="M 40,310 Q 120,308 180,303 Q 250,295 310,284 Q 370,276 430,272" fill="none" stroke="#38bdf8" stroke-width="2.5" opacity="0.75" />

        <circle cx="70" cy="310" r="3" fill="#38bdf8" />
        <text x="70" y="328" font-size="10" font-weight="600" fill="${textMutedColor}" text-anchor="middle">Mar Cantábrico (0 m)</text>

        <circle cx="310" cy="282" r="3" fill="${textPrimaryColor}" />
        <line x1="310" y1="282" x2="310" y2="295" stroke="${textMutedColor}" stroke-width="1" />
        <text x="310" y="307" font-size="10" font-weight="600" fill="${textPrimaryColor}" text-anchor="middle">La Cavada (62 m)</text>

        <circle cx="770" cy="78" r="4" fill="#f59e0b" />
        <line x1="770" y1="78" x2="770" y2="58" stroke="#f59e0b" stroke-width="1.2" />
        <text x="770" y="50" font-size="10" font-weight="700" fill="${textPrimaryColor}" text-anchor="middle">Puerto de Alisas (674 m)</text>

        <text x="55" y="34" font-size="11" font-weight="700" fill="${textMutedColor}">⮜ NORTE (Hacia la costa)</text>
        <text x="855" y="34" font-size="11" font-weight="700" fill="${textMutedColor}" text-anchor="end">SUR (Hacia la cordillera) ⮞</text>

        <g transform="translate(430, 270)">
          <circle cx="0" cy="-14" r="6" fill="${mode === 'foehn' ? '#ea580c' : mode === 'orographic' ? '#0284c7' : '#06b6d4'}" class="topo-pulse-circle" />
          <line x1="0" y1="0" x2="0" y2="-14" stroke="${textPrimaryColor}" stroke-width="2" />
          <circle cx="0" cy="-14" r="3.5" fill="${mode === 'foehn' ? '#ea580c' : mode === 'orographic' ? '#0284c7' : '#06b6d4'}" stroke="#ffffff" stroke-width="1.2" />
          <line x1="-5" y1="-14" x2="5" y2="-14" stroke="#ffffff" stroke-width="1.2" />
          <g transform="translate(0, -32)">
            <rect x="-85" y="-12" width="170" height="22" rx="4" fill="${isDark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.95)'}" stroke="${mode === 'foehn' ? '#ea580c' : mode === 'orographic' ? '#0284c7' : '#06b6d4'}" stroke-width="1.5" />
            <text x="0" y="3" font-size="10" font-weight="800" text-anchor="middle" fill="${textPrimaryColor}">📍 Barrio de Arriba (115 m)</text>
          </g>
        </g>

        ${overlayDynamicHtml}
      </svg>
    `;
  }

  function renderTopographyModule(mode) {
    const topoMode = mode || STATE.topographyMode || 'foehn';
    STATE.topographyMode = topoMode;
    const isDark = STATE.theme === 'dark';
    const data = TOPOGRAPHY_DATA[topoMode] || TOPOGRAPHY_DATA.foehn;

    ['foehn', 'orographic', 'inversion'].forEach((m) => {
      const btn = document.getElementById(`btn-topo-${m}`);
      if (btn) {
        if (m === topoMode) {
          btn.classList.add('active');
        } else {
          btn.classList.remove('active');
        }
      }
    });

    const svgContainer = document.getElementById('topography-svg-container');
    if (svgContainer) {
      svgContainer.innerHTML = generateTopographySVG(topoMode, isDark);
    }

    const explanationPanel = document.getElementById('topography-explanation-panel');
    if (explanationPanel) {
      const pillsHtml = data.records.map((r) => `
        <div class="topo-metric-pill">
          <span class="topo-metric-val">${escapeHtml(r.val)}</span>
          <span class="topo-metric-lbl">${escapeHtml(r.label)}</span>
          <span style="font-size:0.68rem;color:var(--txt-muted);margin-top:2px">${escapeHtml(r.sub)}</span>
        </div>
      `).join('');

      explanationPanel.innerHTML = `
        <div class="topo-explanation-card">
          <h4 class="topo-card-title">
            <span style="color:${data.color}">${data.badge}</span> ${escapeHtml(data.title)}
          </h4>
          <p class="topo-card-desc">
            ${data.physicalDescription}
          </p>
        </div>

        <div class="topo-explanation-card">
          <h4 class="topo-card-title">
            🌿 Impacto en el territorio y la vida cotidiana
          </h4>
          <p class="topo-card-desc">
            ${data.territorialImpact}
          </p>
          <div class="topo-metrics-grid">
            ${pillsHtml}
          </div>
        </div>
      `;
    }
  }

  function initTopographyModule() {
    ['foehn', 'orographic', 'inversion'].forEach((m) => {
      const btn = document.getElementById(`btn-topo-${m}`);
      if (btn) {
        btn.addEventListener('click', () => {
          renderTopographyModule(m);
        });
      }
    });
    renderTopographyModule(STATE.topographyMode || 'foehn');
  }

  /* ------------------------------------------------------------------------
   * VISTA 6: METODOLOGÍA Y CALIDAD DE LOS DATOS
   * ------------------------------------------------------------------------ */
  async function renderMetodologia() {
    await ensureAllAlmanacsLoaded();
    const idx = await ensureIndexLoaded();
    const container = document.getElementById('view-metodologia');
    const st = idx.station;

    const auditRowsHtml = Object.keys(STATE.cache.almanacs).sort().map((y) => {
      const alm = STATE.cache.almanacs[y];
      const cov = alm.coverage;
      const m30 = cov.quality_audit.intraday_meta;
      const notes = [];
      if (!cov.has_30min_series) {
        notes.push('Solo serie diaria consolidada en repositorio público.');
      } else {
        if (m30.embedded_daily_removed > 0) notes.push(`Depuradas ${m30.embedded_daily_removed} filas diarias incrustadas.`);
        if (m30.duplicates_removed > 0) notes.push(`Eliminados ${fmtNum(m30.duplicates_removed, 0)} timestamps duplicados.`);
        if (m30.out_of_year_removed > 0) {
          notes.push(m30.out_of_year_removed === 1 ? 'Excluida 1 fila fuera del año natural.' : `Excluidas ${m30.out_of_year_removed} filas fuera del año natural.`);
        }
        if (m30.glitches_filtered && m30.glitches_filtered.length > 0) {
          notes.push(`Filtrado pico RF espurio (${m30.glitches_filtered.length}).`);
        }
      }
      if (cov.missing_days > 0) {
        notes.push(cov.missing_days === 1 ? '1 día sin observación.' : `${cov.missing_days} días sin observación.`);
      }
      if (alm.is_provisional) {
        notes.push(`Año en curso hasta ${alm.last_observed_date}.`);
      }

      return `
        <tr>
          <td class="mono"><strong>${alm.year}</strong></td>
          <td class="num">${cov.valid_days} / ${cov.observed_span_days}</td>
          <td class="num"><strong>${fmtNum(cov.coverage_pct, 1)} %</strong></td>
          <td class="num">${cov.has_30min_series ? `${fmtNum(cov.clean_30min_records, 0)} reg.` : 'No disp.'}</td>
          <td>${escapeHtml(notes.join(' ') || 'Serie íntegra sin incidencias.')}</td>
          <td class="num"><a href="./data/almanac_${alm.year}.json" download="meteoriotuerto_almanaque_${alm.year}.json" class="btn" style="padding:4px 10px;font-size:0.78rem">JSON ${alm.year}</a></td>
        </tr>
      `;
    }).join('');

    container.innerHTML = `
      <header class="editorial-masthead editorial-hero" aria-label="Cabecera editorial de metodología y calidad">
        <div class="editorial-masthead-kicker">
          ${getMeteoIcon('fleuron')} METEORIOTUERTO · DOCUMENTACIÓN TÉCNICA, SENSORES Y METODOLOGÍA OMM
        </div>
        <h2 id="metodologia-heading" class="editorial-masthead-title editorial-title">Metodología, criterios estadísticos y fuentes de datos</h2>
        <p class="editorial-masthead-meta editorial-lead">
          Para que <strong>MeteoRiotuerto</strong> funcione como un archivo climático verificable y reutilizable,
          esta sección documenta las características geográficas del emplazamiento, el instrumental de medida,
          las definiciones matemáticas de cada indicador y los procedimientos de control de calidad aplicados.
        </p>
        <div style="margin-top:16px;padding-top:16px;border-top:1px solid var(--border-color);font-size:0.92rem;color:var(--txt-secondary);line-height:1.6">
          <p style="margin-bottom:8px">
            Cada cifra publicada en este archivo procede directamente de los registros instrumentales validados,
            distinguiendo con rigor entre observaciones directas, indicadores derivados y contexto sinóptico.
          </p>
          <p style="margin:0">
            El archivo ofrece <strong>comparaciones anuales muy útiles</strong> para examinar la variabilidad meteorológica reciente en Riotuerto,
            pero <strong>todavía no permite establecer <abbr class="glossary-term" data-term="normal_climatologica">normales climatológicas de 30 años</abbr> ni atribuir tendencias climáticas seculares con garantías estadísticas</strong>.
          </p>
        </div>
      </header>

      <div class="stats-two-col">
        <div class="chronicle-card">
          <h3>📍 Emplazamiento geográfico y microclima del valle</h3>
          <p style="margin-bottom:10px">
            La estación está situada en una pradera abierta en la localidad de <strong>${escapeHtml(st.location.locality)}</strong>,
            perteneciente al municipio de <strong>${escapeHtml(st.location.municipality)} (${escapeHtml(st.location.region)})</strong>,
            en la comarca histórica de <strong>Trasmiera</strong> (valle medio-alto del río Miera, entre <strong>La Cavada</strong> y el <strong>puerto de Alisas</strong>),
            en las coordenadas <a href="${idx.station.links.openstreetmap || 'https://www.openstreetmap.org/?mlat=43.341&mlon=-3.670#map=15/43.341/-3.670'}" target="_blank" rel="noopener noreferrer" title="Ver localización en OpenStreetMap"><code>43.341° N, 3.670° W</code></a> (WGS84: <code>43.341, -3.670</code>) y a una altitud de
            <strong>115 metros sobre el nivel del mar</strong>.
          </p>
          <p style="margin-bottom:10px">
            Ubicada en el fondo del <strong>valle del río Covadal</strong> (afluente de la cuenca del Miera), a 14 km de la costa
            cantábrica y a 5 km del puerto de Alisas, presenta un microclima de valle muy definido condicionado por el relieve:
          </p>
          <ul class="location-highlights" style="margin-bottom:14px">
            <li><strong><abbr class="glossary-term" data-term="lluvia_orografica">Retención orográfica cantábrica</abbr>:</strong> las masas de aire húmedo del noroeste procedentes del mar Cantábrico quedan retenidas contra la barrera montañosa, generando una elevada pluviosidad (habitualmente de 1.600 a más de 2.100 mm anuales).</li>
            <li><strong><abbr class="glossary-term" data-term="efecto_foehn">Efecto Foehn</abbr> (<abbr class="glossary-term" data-term="surada">«suradas»</abbr>):</strong> cuando el viento sopla del sur desciende recalentado desde la divisoria de la cordillera, disparando bruscamente las temperaturas y hundiendo la humedad relativa.</li>
            <li><strong><abbr class="glossary-term" data-term="inversion_termica">Inversión térmica nocturna</abbr>:</strong> en noches calmas y despejadas el aire frío drena hacia el fondo del valle, provocando heladas locales mientras las laderas permanecen más templadas.</li>
            <li><strong>Distancias clave:</strong> a 5 km de Alisas (674 m), a 7 km de Liérganes, a 16 km del aeropuerto de Santander y a 23 km de la ciudad de Santander.</li>
          </ul>

          <div class="station-location-map-wrap" style="margin-top:14px">
            <iframe
              class="station-osm-map"
              style="height:280px"
              src="https://www.openstreetmap.org/export/embed.html?bbox=-3.770%2C43.295%2C-3.560%2C43.385&amp;layer=mapnik&amp;marker=43.341%2C-3.670"
              title="Mapa topográfico de localización de Barrio de Arriba (Riotuerto, Cantabria)"
              loading="lazy">
            </iframe>
            <div class="map-link-bar">
              <a href="https://www.openstreetmap.org/?mlat=43.341&mlon=-3.670#map=15/43.341/-3.670" target="_blank" rel="noopener noreferrer">
                Explorar mapa en pantalla completa en OpenStreetMap ↗
              </a>
            </div>
          </div>
        </div>

        <div class="chronicle-card">
          <h3>⚙️ Instrumentación y adquisición verificada</h3>
          <p style="margin-bottom:10px">
            Las observaciones se realizan mediante una estación meteorológica automática <strong>${escapeHtml(st.hardware.station_model)}</strong>
            vinculada a una puerta de enlace <strong>${escapeHtml(st.hardware.gateway_model)}</strong>, instalada sobre un
            <strong>${escapeHtml(st.hardware.mounting.toLowerCase())}</strong>.
          </p>
          <p>
            La estación inició sus registros el <strong>29 de noviembre de 2020</strong> con una resolución de archivo de
            <strong>30 minutos</strong> referenciada a la zona horaria oficial <code>Europe/Madrid</code>. Los datos se
            consolidan periódicamente mediante el sistema automatizado <code>ecowitt_downloader</code> y se preservan
            en el repositorio público de datos abiertos <a href="${st.links.data_repo}" target="_blank" rel="noopener">egofer/meteoriotuerto</a>.
          </p>

          <figure class="station-photo-figure" style="margin-top:14px">
            <div class="station-photo-wrap">
              <span class="station-photo-badge">📷 29 nov. 2020 · Instalación</span>
              <picture>
                <source srcset="./assets/img/estacion-meteorologica-barrio-de-arriba.webp" type="image/webp">
                <img
                  src="./assets/img/estacion-meteorologica-barrio-de-arriba.jpg"
                  alt="Estación meteorológica Sainlogic WS3500 instalada en Barrio de Arriba (Riotuerto, Cantabria)"
                  class="station-photo-img"
                  loading="lazy"
                  width="1600"
                  height="1200"
                >
              </picture>
            </div>
            <figcaption class="station-photo-caption">
              <strong>Estación Sainlogic WS3500 en Barrio de Arriba (115 m s. n. m.).</strong> Fotografía documental tomada el 29 de noviembre de 2020 a las 12:40 h durante el izado del mástil e inicio formal de la serie histórica de observaciones en Riotuerto.
            </figcaption>
            <div class="station-photo-link-bar">
              <a href="./assets/img/estacion-meteorologica-barrio-de-arriba.jpg" target="_blank" rel="noopener noreferrer">
                Ver fotografía original en alta resolución (1600×1200) ↗
              </a>
            </div>
          </figure>
        </div>
      </div>

      <!-- Modelo topoclimático y perfil orográfico interactivo del valle del Covadal (EVO-018) -->
      <section class="section-block topography-section" id="topography-section">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">MODELO TOPOCLIMÁTICO Y PERFIL TRANSVERSAL DEL MUNICIPIO</div>
            <h3 class="section-title">Perfil orográfico y dinámicas atmosféricas de Riotuerto</h3>
            <p class="section-subtitle">Visualización interactiva: cómo el relieve del valle del Covadal modula la Surada (efecto Foehn), las lluvias cantábricas y las inversiones térmicas</p>
          </div>
          <div class="topography-mode-selector" id="topography-mode-selector">
            <button type="button" class="topography-mode-btn active" data-topo-mode="foehn" id="btn-topo-foehn">
              🔥 1. Viento Sur (Efecto Foehn)
            </button>
            <button type="button" class="topography-mode-btn" data-topo-mode="orographic" id="btn-topo-orographic">
              🌧️ 2. Frentes del NO (Lluvia orográfica)
            </button>
            <button type="button" class="topography-mode-btn" data-topo-mode="inversion" id="btn-topo-inversion">
              ❄️ 3. Noche anticiclónica (Inversión térmica)
            </button>
          </div>
        </div>

        <div class="topography-card">
          <div class="topography-svg-wrap" id="topography-svg-container"></div>
          <div class="topography-explanation-panel" id="topography-explanation-panel"></div>
        </div>
      </section>

      <div class="callout callout-warning" style="margin-top:24px; margin-bottom:28px; border-left-width:5px; padding:18px 22px">
        <h4 style="font-size:1rem; font-weight:700; margin-bottom:8px; color:var(--txt-primary)">
          ⚠️ Representatividad climatológica y atribución de tendencias (Normativa OMM)
        </h4>
        <p style="margin-bottom:8px; line-height:1.55">
          Este archivo proporciona <strong>comparaciones anuales muy útiles</strong> para documentar la meteorología observada y estudiar la variabilidad reciente del municipio de Riotuerto.
          Sin embargo, con registros consolidados desde 2022, <strong>la web todavía no permite establecer normales climatológicas oficiales de 30 años ni atribuir tendencias climáticas sólidas con garantías estadísticas</strong>.
        </p>
        <p style="font-size:0.86rem; color:var(--txt-secondary); margin:0">
          De acuerdo con los criterios de la Organización Meteorológica Mundial (OMM), las normales de referencia y la detección de señales climáticas a largo plazo exigen un periodo mínimo de 30 años de observaciones homogéneas. Las medias publicadas en este portal describen únicamente la línea base de la ventana temporal observada (2022–2025).
        </p>
      </div>

      <!-- Tabla de auditoría de cobertura y calidad por año -->
      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">Auditoría de cobertura temporal y depuración por año</h3>
            <p class="section-subtitle">Estado real comprobado de los archivos CSV originales y resultados del pipeline de validación</p>
          </div>
          <div>
            <button type="button" id="btn-export-audit-xlsx" class="btn btn-excel">
              ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Exportar auditoría a Excel (.xlsx)
            </button>
          </div>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <caption class="table-caption">Auditoría de cobertura temporal y control de calidad de la serie meteorológica por año</caption>
            <thead>
              <tr>
                <th scope="col">Año</th>
                <th scope="col" class="num">Días válidos / posibles</th>
                <th scope="col" class="num">Cobertura diaria</th>
                <th scope="col" class="num">Registros 30 min limpios</th>
                <th scope="col">Incidencias documentadas y acciones de control de calidad</th>
                <th scope="col" class="num">Datos procesados</th>
              </tr>
            </thead>
            <tbody>
              ${auditRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <!-- Definiciones estadísticas y criterios metodológicos -->
      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">Criterios científicos y definiciones estadísticas</h3>
            <p class="section-subtitle">Fórmulas, umbrales y reglas aplicadas en el procesamiento en Python (<code>scripts/build_data.py</code>)</p>
          </div>
        </div>

        <div class="chronicle-grid">
          <div class="chronicle-card">
            <h3>1. Termometría: medias y extremos</h3>
            <p>
              La <strong>temperatura media diaria</strong> se calcula como la media aritmética de las 48 lecturas
              semihorarias del día natural (00:00 a 23:59 hora local), método más preciso que la semisuma
              <code>(Tmáx + Tmín)/2</code> en valles con marcadas asimetrías por viento sur o inversión nocturna.
              La <strong>temperatura máxima y mínima diaria</strong> corresponden al extremo absoluto registrado en los
              intervalos del día. Las medias mensuales y anuales son el promedio de los días válidos observados.
            </p>
          </div>

          <div class="chronicle-card">
            <h3>2. Pluviometría e intensidades</h3>
            <p>
              Se considera <strong>día de precipitación apreciable</strong> aquel con un acumulado diario
              <code>≥ 0,2 mm</code> (resolución del pluvímetro de cazoletas). Se distinguen umbrales estandarizados de
              <code>≥ 1,0 mm</code>, <code>≥ 10,0 mm</code> (lluvia abundante) y <code>≥ 30,0 mm</code> (lluvia muy fuerte).
              Se diferencia estrictamente entre ausencia de lluvia (<code>0,0 mm</code>) y ausencia de observación
              (<code>null</code>), sin interpolar ni rellenar artificialmente los días sin datos.
            </p>
          </div>

          <div class="chronicle-card">
            <h3>3. Anemometría, rosa de vientos y Beaufort</h3>
            <p>
              La <strong>velocidad media diaria</strong> es el promedio de las lecturas del día y se clasifica mediante
              la escala internacional de Beaufort. La <strong>racha máxima</strong> recoge el pico instantáneo más alto
              del intervalo. La <strong>rosa de los vientos</strong> se divide en 16 sectores de 22,5° calculados sobre
              la serie semihoraria cuando está disponible (2023–2026) y sobre la moda diaria en 2022.
            </p>
          </div>

          <div class="chronicle-card">
            <h3>4. Radiación solar e insolación estimada</h3>
            <p>
              El piranómetro mide la <strong>irradiancia solar global horizontal (W/m²)</strong>. Siguiendo el criterio
              de la Organización Meteorológica Mundial (OMM), se estima la <strong>insolación directa (horas de sol)</strong>
              sumando los intervalos de 30 minutos cuya radiación supera el umbral de <code>120 W/m²</code>. Los valores
              brutos que exceden la constante solar extraterrestre (<code>1.361 W/m²</code>) o índices UV nocturnos se
              documentan y se filtran en los récords validados.
            </p>
          </div>

          <div class="chronicle-card">
            <h3>5. Control de calidad y no interpolación</h3>
            <p>
              Los archivos originales del repositorio de datos nunca se alteran destructivamente. El procesador en Python
              normaliza diferencias de cabeceras (25, 28 y 31 columnas) y separadores decimales, elimina bloques duplicados
              en las exportaciones brutas de 30 minutos (2023 y 2024) y anula paquetes de radiofrecuencia corruptos
              verificados en el archivo semihorario (como el registro nocturno del <code>31/05/2024 04:30</code> con <code>-14,6 °C</code> y
              <code>1.655,2 W/m²</code>, depurado desde la serie de 30 minutos por <code>build_data.py</code> y ajustado en la serie diaria consolidada).
            </p>
          </div>

          <div class="chronicle-card">
            <h3>6. Interpretación de anomalías y series cortas</h3>
            <p>
              Las comparativas interanuales utilizan como línea base interna el promedio de los años completos disponibles
              (<strong>2022–2025</strong>). Se advierte expresamente en toda la publicación que una serie de 4 a 5 años
              permite caracterizar la variabilidad interanual local, pero no sustituye a una normal climatológica oficial
              de 30 años ni permite atribuir por sí sola tendencias seculares de cambio climático.
            </p>
          </div>
        </div>
      </section>

      <!-- EVO-010: Interoperabilidad SIG (GeoJSON), JSON Schema y Datos Abiertos -->
      <section class="section-block" aria-labelledby="sec-opendata-sig">
        <div class="section-header">
          <div>
            <h3 id="sec-opendata-sig" class="section-title">Interoperabilidad SIG (GeoJSON), esquema técnico y datos abiertos</h3>
            <p class="section-subtitle">
              Recursos estandarizados para Sistemas de Información Geográfica (QGIS, ArcGIS) y análisis científico en Python o R
            </p>
          </div>
        </div>

        <div class="chronicle-grid" style="margin-bottom: 18px;">
          <div class="chronicle-card">
            <h3>1. Capa vectorial GeoJSON para SIG (<code>station.geojson</code>)</h3>
            <p>
              Publicada bajo el estándar internacional <strong>RFC 7946 (GeoJSON)</strong> en coordenadas geodésicas
              <strong>WGS84 (<code>EPSG:4326</code>)</strong>. Contiene la entidad puntual de la estación de Barrio de Arriba
              (<code>[-3.670, 43.341, 115]</code>) con una tabla de atributos completa (promedios 2022–2025, mediana térmica,
              pluviosidad, grados día <code>HDD/CDD/GDD</code> y récords absolutos), acompañada de los hitos fisiográficos
              que modulan el valle (divisoria del <strong>puerto de Alisas</strong> a 674 m s. n. m. y vega del Miera en
              <strong>La Cavada</strong> a 62 m s. n. m.). Puede arrastrarse directamente sobre <strong>QGIS</strong> o abrirse
              en el visor cartográfico nativo de GitHub.
            </p>
            <div class="btn-group" style="margin-top: 12px;">
              <a href="./data/station.geojson" download="meteoriotuerto_station.geojson" class="btn btn-primary">⬇ Descargar ficha SIG (station.geojson)</a>
              <a href="https://github.com/egofer/meteoriotuerto-web/blob/main/data/station.geojson" target="_blank" rel="noopener noreferrer" class="btn">Ver mapa GeoJSON en GitHub ↗</a>
            </div>
          </div>

          <div class="chronicle-card">
            <h3>2. Contrato y diccionario JSON Schema (<code>schema.json</code>)</h3>
            <p>
              Especificación formal <strong>JSON Schema (Draft 2020-12)</strong> que documenta la estructura de los 12 archivos
              de la API estática, los invariantes físicos de validación y el diccionario completo de las <strong>19 variables
              meteorológicas y bioclimáticas</strong> (unidades en el SI/OMM, precisión decimal, sensores y fórmulas de cálculo).
              Facilita la ingesta directa y validación automática desde cuadernos <strong>Jupyter, Python (<code>pandas</code> /
              <code>geopandas</code>) y R</strong>.
            </p>
            <div class="btn-group" style="margin-top: 12px;">
              <a href="./data/schema.json" download="meteoriotuerto_schema.json" class="btn btn-primary">⬇ Descargar esquema técnico (schema.json)</a>
              <a href="./data/schema.json" target="_blank" rel="noopener" class="btn">Explorar diccionario JSON ↗</a>
            </div>
          </div>
        </div>

        <div class="section-header" style="margin-top: 24px;">
          <div>
            <h3 class="section-title">Descarga completa de productos de datos y repositorio fuente</h3>
            <p class="section-subtitle">Archivos JSON y GeoJSON estáticos generados de forma reproducible y auditada</p>
          </div>
        </div>
        <div class="btn-group">
          <a href="./data/index.json" download="meteoriotuerto_index.json" class="btn btn-primary">⬇ Índice general (index.json)</a>
          <a href="./data/station.geojson" download="meteoriotuerto_station.geojson" class="btn">⬇ Capa SIG (station.geojson)</a>
          <a href="./data/schema.json" download="meteoriotuerto_schema.json" class="btn">⬇ Esquema (schema.json)</a>
          <a href="./data/records.json" download="meteoriotuerto_records.json" class="btn">⬇ Récords e históricos (records.json)</a>
          <a href="./data/comparisons.json" download="meteoriotuerto_comparisons.json" class="btn">⬇ Comparativas (comparisons.json)</a>
          <a href="./data/glossary.json" download="meteoriotuerto_glossary.json" class="btn">⬇ Glosario y conceptos (glossary.json)</a>
          <a href="./data/live.json" download="meteoriotuerto_live.json" class="btn">⬇ Tiempo actual (live.json)</a>
          <a href="https://github.com/egofer/meteoriotuerto/" target="_blank" rel="noopener noreferrer" class="btn">Repositorio CSV original en GitHub ↗</a>
        </div>
      </section>

      <!-- EVO-039: Sensor de frescura, salud y telemetría del pipeline de datos -->
      <section class="section-block" aria-labelledby="sec-pipeline-health">
        <div class="section-header">
          <div>
            <div class="editorial-kicker">MONITORIZACIÓN Y RESILIENCIA DEL ARCHIVO DIGITAL (EVO-039)</div>
            <h3 id="sec-pipeline-health" class="section-title">Sensor de frescura y telemetría de sincronización en la nube</h3>
            <p class="section-subtitle">
              Diagnóstico de salud del flujo de consolidación automática en GitHub Actions y política de ventanas horarias
            </p>
          </div>
        </div>

        <div class="chronicle-grid">
          <div class="chronicle-card">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
              <h3 style="margin:0">Estado del sensor en tiempo real</h3>
              <span class="freshness-status-pill ${computeDataFreshness(idx.series_overview.last_consolidated_date, idx.generated_at).badgeClass}">
                <span class="freshness-dot" aria-hidden="true">●</span>
                <span>${computeDataFreshness(idx.series_overview.last_consolidated_date, idx.generated_at).badgeText}</span>
              </span>
            </div>
            <p style="margin-bottom:12px;font-size:0.92rem;color:var(--txt-secondary)">
              ${escapeHtml(computeDataFreshness(idx.series_overview.last_consolidated_date, idx.generated_at).label)}
            </p>
            <ul style="list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px;font-size:0.88rem">
              <li style="display:flex;justify-content:space-between;border-bottom:1px dashed var(--border-color);padding-bottom:4px">
                <span style="color:var(--txt-secondary)">Último cierre consolidado:</span>
                <strong class="mono">${idx.series_overview.last_consolidated_date}</strong>
              </li>
              <li style="display:flex;justify-content:space-between;border-bottom:1px dashed var(--border-color);padding-bottom:4px">
                <span style="color:var(--txt-secondary)">Días totales observados:</span>
                <strong class="mono">${fmtNum(idx.series_overview.total_observed_days, 0)} días</strong>
              </li>
              <li style="display:flex;justify-content:space-between;border-bottom:1px dashed var(--border-color);padding-bottom:4px">
                <span style="color:var(--txt-secondary)">Compilación atómica:</span>
                <span class="mono" style="font-size:0.8rem">${idx.generated_at || 'No disponible'}</span>
              </li>
              <li style="display:flex;justify-content:space-between;padding-top:2px">
                <span style="color:var(--txt-secondary)">Desfase respecto a hoy:</span>
                <strong class="mono">${computeDataFreshness(idx.series_overview.last_consolidated_date, idx.generated_at).daysDelay} día(s)</strong>
              </li>
            </ul>
          </div>

          <div class="chronicle-card">
            <h3>Arquitectura de reintentos anti-congestión (GitHub Actions)</h3>
            <p style="margin-bottom:10px;font-size:0.9rem">
              Para garantizar que los datos estén al día incluso ante congestión de servidores públicos o demoras en la API de Ecowitt,
              el flujo de trabajo de GitHub Actions utiliza una estrategia <strong>multi-ventana en minutos desfasados</strong>:
            </p>
            <ol style="padding-left:18px;margin:0 0 12px 0;display:flex;flex-direction:column;gap:6px;font-size:0.88rem;color:var(--txt-secondary)">
              <li><strong>06:37 UTC (07:37 / 08:37 local):</strong> Ventana matinal primaria desfasada tras la descarga de 05:00 UTC.</li>
              <li><strong>11:17 UTC:</strong> Ventana de respaldo a media mañana (reintento automático ante incidencias en la primera ventana).</li>
              <li><strong>18:23 UTC:</strong> Ventana vespertina para consolidación previa al anochecer.</li>
              <li><strong>repository_dispatch:</strong> Disparo reactivo instantáneo cuando <code>meteoriotuerto</code> confirma nuevos CSVs.</li>
            </ol>
            <div style="margin-top:12px">
              <a href="https://github.com/egofer/meteoriotuerto-web/actions" target="_blank" rel="noopener noreferrer" class="btn btn-primary" style="font-size:0.85rem">
                Ver telemetría en GitHub Actions ↗
              </a>
            </div>
          </div>
        </div>
      </section>

      <!-- Viñeta de remate tipográfico (EVO-047) -->
      <div class="meteo-vignette" aria-hidden="true">${getMeteoIcon('fleuron', { className: 'meteo-icon-vignette' })}</div>
    `;

    document.getElementById('btn-export-audit-xlsx')?.addEventListener('click', () => {
      exportAuditQualityToExcel(STATE.cache.almanacs, idx.series_overview);
    });

    initTopographyModule();
  }

  /* ------------------------------------------------------------------------
   * Modal interactivo de definiciones y conceptos meteorológicos (EVO-008)
   * ------------------------------------------------------------------------ */
  async function openTermModal(termId) {
    if (!termId) return;
    const glo = await ensureGlossaryLoaded();
    const term = glo.terms.find((t) => t.id === termId);
    if (!term) return;

    const modal = document.getElementById('term-modal');
    const backdrop = document.getElementById('term-modal-backdrop');
    if (!modal || !backdrop) return;

    const category = glo.categories.find((c) => c.id === term.category_id);
    const catBadge = document.getElementById('modal-term-category');
    if (catBadge) {
      catBadge.textContent = category ? `${category.icon} ${category.name}` : term.category_id;
    }

    const titleEl = document.getElementById('modal-term-title');
    if (titleEl) titleEl.textContent = term.term;

    const threshEl = document.getElementById('modal-term-threshold');
    if (threshEl) {
      if (term.threshold) {
        threshEl.hidden = false;
        threshEl.textContent = `Umbral / Criterio: ${term.threshold}`;
      } else {
        threshEl.hidden = true;
      }
    }

    const shortEl = document.getElementById('modal-term-short');
    if (shortEl) shortEl.textContent = term.short_definition;

    const bodyEl = document.getElementById('modal-term-body');
    if (bodyEl) {
      bodyEl.innerHTML = `<p>${escapeHtml(term.full_definition)}</p>`;
    }

    const rioEl = document.getElementById('modal-term-riotuerto');
    if (rioEl) rioEl.textContent = term.riotuerto_context;

    const footerEl = document.getElementById('modal-term-footer');
    const seeAlsoContainer = document.getElementById('modal-term-see-also');
    if (footerEl && seeAlsoContainer) {
      if (term.see_also && term.see_also.length > 0) {
        footerEl.hidden = false;
        seeAlsoContainer.innerHTML = term.see_also.map((saId) => {
          const saTerm = glo.terms.find((t) => t.id === saId);
          const saLabel = saTerm ? saTerm.term : saId;
          return `<button type="button" class="term-chip-link" data-open-term="${escapeHtml(saId)}">↳ ${escapeHtml(saLabel)}</button>`;
        }).join('');
      } else {
        footerEl.hidden = true;
      }
    }

    backdrop.hidden = false;
    modal.setAttribute('open', '');
    document.body.style.overflow = 'hidden';
  }

  function closeTermModal() {
    const modal = document.getElementById('term-modal');
    const backdrop = document.getElementById('term-modal-backdrop');
    if (modal) modal.removeAttribute('open');
    if (backdrop) backdrop.hidden = true;
    document.body.style.overflow = '';
  }

  /* ------------------------------------------------------------------------
   * VISTA 7: GLOSARIO METEOROLÓGICO Y DIVULGATIVO (EVO-008)
   * ------------------------------------------------------------------------ */
  async function renderGlosario() {
    const glo = await ensureGlossaryLoaded();
    const container = document.getElementById('view-glosario');
    if (!container) return;

    const getFilteredGlossaryTerms = () => {
      const activeCat = STATE.glossary.categoryFilter || 'all';
      const query = (STATE.glossary.searchQuery || '').trim().toLowerCase();

      const filteredTerms = glo.terms.filter((t) => {
        if (activeCat !== 'all' && t.category_id !== activeCat) {
          return false;
        }
        if (!query) return true;
        const haystack = [
          t.term,
          t.short_definition,
          t.full_definition,
          t.riotuerto_context,
          t.threshold || '',
          ...(t.aliases || []),
        ].join(' ').toLowerCase();
        return haystack.includes(query);
      });

      filteredTerms.sort((a, b) => a.term.localeCompare(b.term, 'es'));
      return { activeCat, query, filteredTerms };
    };

    const activeCat = STATE.glossary.categoryFilter || 'all';
    const catChipsHtml = [
      `<button type="button" class="glossary-filter-chip ${activeCat === 'all' ? 'active' : ''}" data-cat="all">Todas (${glo.terms.length})</button>`,
      ...glo.categories.map((c) => {
        const count = glo.terms.filter((t) => t.category_id === c.id).length;
        const isActive = activeCat === c.id;
        return `<button type="button" class="glossary-filter-chip ${isActive ? 'active' : ''}" data-cat="${c.id}">${c.icon} ${c.name} (${count})</button>`;
      }),
    ].join('');

    container.innerHTML = `
      <header class="editorial-masthead editorial-hero view-intro" aria-label="Cabecera editorial del glosario meteorológico">
        <div class="editorial-masthead-kicker">
          ${getMeteoIcon('fleuron')} METEORIOTUERTO · GLOSARIO DE CONCEPTOS METEOROLÓGICOS Y TOPOCLIMÁTICOS
        </div>
        <h2 class="editorial-masthead-title view-title" id="glosario-heading">Glosario meteorológico y microclimático de Riotuerto</h2>
        <p class="editorial-masthead-meta view-lead">
          Repertorio de conceptos atmosféricos, biofísicos, estadísticos y orográficos documentados en el valle del río Covadal.
          Todas las definiciones combinan el rigor de los estándares de la Organización Meteorológica Mundial (OMM)
          con el comportamiento real y singular observado en el municipio de Riotuerto.
        </p>
        <div class="intro-stats-strip">
          <div class="stat-badge"><span class="num">${glo.total_terms}</span> conceptos documentados</div>
          <div class="stat-badge"><span class="num">${glo.total_categories}</span> áreas temáticas</div>
          <div class="stat-badge"><span class="num">100 %</span> contextualizado al valle</div>
        </div>
      </header>

      <section class="section-block">
        <div class="glossary-toolbar">
          <div class="glossary-search-wrap">
            <span class="search-icon" aria-hidden="true">🔍</span>
            <input
              type="search"
              id="glossary-search-input"
              class="glossary-search-input"
              placeholder="Buscar por término, sinónimo o fenómeno (ej: Foehn, surada, helada, HDD, IQR)..."
              value="${escapeHtml(STATE.glossary.searchQuery || '')}"
              aria-label="Buscar concepto en el glosario"
            />
            <button type="button" id="btn-clear-glossary-search" class="btn-clear-search" aria-label="Limpiar búsqueda" ${STATE.glossary.searchQuery ? '' : 'hidden'}>✕</button>
          </div>
          <div class="glossary-filter-chips" role="group" aria-label="Filtrar por categoría">
            ${catChipsHtml}
          </div>
        </div>

        <div class="glossary-results-count"></div>

        <div class="glossary-grid" id="glossary-grid"></div>
      </section>

      <!-- Descarga del glosario en formato abierto JSON -->
      <section class="section-block">
        <div class="section-header">
          <div>
            <h3 class="section-title">Datos abiertos del glosario</h3>
            <p class="section-subtitle">Descarga del catálogo enciclopédico estructurado en formato JSON machine-readable</p>
          </div>
        </div>
        <div class="btn-group">
          <a href="./data/glossary.json" download="meteoriotuerto_glossary.json" class="btn btn-primary">⬇ Descargar glosario estructurado (glossary.json)</a>
        </div>
      </section>

      <!-- Viñeta de remate tipográfico (EVO-047) -->
      <div class="meteo-vignette" aria-hidden="true">${getMeteoIcon('fleuron', { className: 'meteo-icon-vignette' })}</div>
    `;

    const searchInput = document.getElementById('glossary-search-input');
    const clearBtn = document.getElementById('btn-clear-glossary-search');
    const resultsCountEl = container.querySelector('.glossary-results-count');
    const gridEl = document.getElementById('glossary-grid');

    function updateGlossaryResults() {
      const { activeCat: curCat, query, filteredTerms } = getFilteredGlossaryTerms();

      if (clearBtn) {
        clearBtn.hidden = !(STATE.glossary.searchQuery && STATE.glossary.searchQuery.length > 0);
      }

      container.querySelectorAll('.glossary-filter-chip').forEach((chip) => {
        chip.classList.toggle('active', chip.getAttribute('data-cat') === curCat);
      });

      if (resultsCountEl) {
        resultsCountEl.innerHTML = `
          Mostrando <strong>${filteredTerms.length}</strong> de <strong>${glo.total_terms}</strong> conceptos
          ${curCat !== 'all' ? `en la categoría seleccionada` : ''}
          ${query ? `para la búsqueda "<em>${escapeHtml(query)}</em>"` : ''}.
        `;
      }

      const termsHtml = filteredTerms.length === 0
        ? `<div class="empty-state" style="grid-column: 1 / -1; padding: 48px 24px; text-align: center;">
             <p style="font-size: 1.1rem; color: var(--txt-muted);">No se han encontrado conceptos coincidentes con la búsqueda <strong>"${escapeHtml(query)}"</strong>.</p>
             <button type="button" class="btn btn-primary" id="btn-reset-glossary-search" style="margin-top: 12px;">Restablecer búsqueda</button>
           </div>`
        : filteredTerms.map((t) => {
            const cat = glo.categories.find((c) => c.id === t.category_id);
            const catLabel = cat ? `${cat.icon} ${cat.name}` : t.category_id;
            return `
              <article class="glossary-card" data-term-id="${escapeHtml(t.id)}">
                <div class="glossary-card-header">
                  <span class="glossary-card-cat">${escapeHtml(catLabel)}</span>
                  ${t.threshold ? `<span class="glossary-card-threshold mono" title="Criterio de umbral">${escapeHtml(t.threshold)}</span>` : ''}
                </div>
                <h3 class="glossary-card-title">${escapeHtml(t.term)}</h3>
                <p class="glossary-card-short">${escapeHtml(t.short_definition)}</p>
                <div class="glossary-card-riotuerto">
                  <span class="riotuerto-mini-tag">🌱 En Riotuerto:</span>
                  <span class="riotuerto-mini-desc">${escapeHtml(t.riotuerto_context)}</span>
                </div>
                <div class="glossary-card-footer">
                  <button type="button" class="btn btn-outline-term" data-open-term="${escapeHtml(t.id)}">
                    Ver definición completa y referencias ↗
                  </button>
                </div>
              </article>
            `;
          }).join('');

      if (gridEl) {
        gridEl.innerHTML = termsHtml;

        const resetBtn = document.getElementById('btn-reset-glossary-search');
        if (resetBtn) {
          resetBtn.addEventListener('click', () => {
            STATE.glossary.searchQuery = '';
            STATE.glossary.categoryFilter = 'all';
            if (searchInput) {
              searchInput.value = '';
              searchInput.focus();
            }
            updateGlossaryResults();
          });
        }

        gridEl.querySelectorAll('[data-open-term]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const tId = btn.getAttribute('data-open-term');
            if (tId) openTermModal(tId);
          });
        });

        gridEl.querySelectorAll('.glossary-card').forEach((card) => {
          card.addEventListener('click', () => {
            const tId = card.getAttribute('data-term-id');
            if (tId) openTermModal(tId);
          });
        });
      }
    }

    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        STATE.glossary.searchQuery = e.target.value;
        updateGlossaryResults();
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        STATE.glossary.searchQuery = '';
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        updateGlossaryResults();
      });
    }

    container.querySelectorAll('.glossary-filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const cat = chip.getAttribute('data-cat');
        STATE.glossary.categoryFilter = cat;
        updateGlossaryResults();
      });
    });

    updateGlossaryResults();
  }

  /* ------------------------------------------------------------------------
   * VISTA 8: EL TIEMPO EN LAS FIESTAS Y TRADICIONES DE RIOTUERTO (EVO-013)
   * ------------------------------------------------------------------------ */
  const FESTIVALS_CATALOG = [
    {
      id: 'san_jose',
      name: 'San José Obrero',
      place: 'Monte',
      type: 'fixed',
      mmdd: '05-01',
      dateLabel: '1 de mayo',
      icon: '🌸',
      description: 'Festividad primaveral del barrio de Monte que abre el calendario anual de fiestas en Riotuerto.',
      culturalNotes: 'Celebración tradicional en la ermita y praderas de Monte con misa solemne, danzas populares y parrillada.'
    },
    {
      id: 'san_juan',
      name: 'San Juan Bautista (Patrón)',
      place: 'La Cavada',
      type: 'fixed',
      mmdd: '06-24',
      dateLabel: '24 de junio',
      icon: '🔥',
      badge: 'Patrón del municipio',
      description: 'Fiesta patronal del municipio de Riotuerto con gran concurrencia popular en La Cavada.',
      culturalNotes: 'San Juan Bautista reúne a todo el vecindario con pasacalles, mercado tradicional, actividades infantiles, verbenas multitudinarias y la clásica hoguera de San Juan la noche víspera junto al río Covadal. Es históricamente la festividad más calurosa del municipio: en 2026 registró el segundo valor más alto de la serie con 41,3 °C.'
    },
    {
      id: 'carmen',
      name: 'Nuestra Señora del Carmen',
      place: 'Barrio de Arriba',
      type: 'fixed',
      mmdd: '07-16',
      dateLabel: '16 de julio',
      icon: '⛵',
      description: 'Festividad mariana y romería tradicional en el Barrio de Arriba.',
      culturalNotes: 'Romería emblemática con devoción vecinal, procesión y danzas tradicionales.'
    },
    {
      id: 'magdalena',
      name: 'Santa María Magdalena',
      place: 'Rucandio',
      type: 'fixed',
      mmdd: '07-22',
      dateLabel: '22 de julio',
      icon: '🏛️',
      description: 'Fiestas patronales del pueblo de Rucandio en un marco arquitectónico señero.',
      culturalNotes: 'Celebración al pie de la monumental iglesia barroca de Santa María Magdalena (Bien de Interés Cultural). Destaca por su procesión con danzantes montañeses, mercado de productos artesanos, romería y comidas populares en la campa.'
    },
    {
      id: 'san_roque',
      name: 'San Roque',
      place: 'Angustina',
      type: 'fixed',
      mmdd: '08-16',
      dateLabel: '16 de agosto',
      icon: '🐕',
      description: 'Romería campestre y festividad tradicional en el pueblo de Angustina.',
      culturalNotes: 'Cita estival muy arraigada con misa y comida campestre cuando el tiempo lo permite.'
    },
    {
      id: 'juventud',
      name: 'Fiesta de la Juventud',
      place: 'La Cavada',
      type: 'rule',
      dateLabel: '3.er sábado de agosto',
      dateRule: 'Tercera semana de agosto (sábado)',
      datesByYear: {
        2022: '2022-08-20',
        2023: '2023-08-19',
        2024: '2024-08-17',
        2025: '2025-08-16',
        2026: '2026-08-15'
      },
      icon: '🎉',
      description: 'Encuentro juvenil y festivo multitudinario en el casco urbano de La Cavada.',
      culturalNotes: 'Organizada por peñas y colectivos jóvenes, congrega pasacalles y charangas, paelladas gigantes, torneos deportivos, descenso de autoslocos, concursos gastronómicos y verbena hasta altas horas de la madrugada aprovechando el apogeo estival.'
    },
    {
      id: 'brigadier',
      name: 'Toma de Posesión del Brigadier Casado Torres',
      place: 'La Cavada (Reales Fábricas de Artillería)',
      type: 'rule',
      dateLabel: '4.º sábado de agosto',
      dateRule: 'Cuarto sábado de agosto',
      datesByYear: {
        2022: '2022-08-27',
        2023: '2023-08-26',
        2024: '2024-08-24',
        2025: '2025-08-23',
        2026: '2026-08-22'
      },
      icon: '⚔️',
      badge: 'Fiesta de Interés Turístico Regional',
      description: 'Recreación histórica militar del siglo XVIII y ciclo cultural de conferencias de 5 días de duración.',
      culturalNotes: 'Conmemora la toma de posesión del Brigadier Fernando Casado de Torres en 1787 al mando de la Real Fábrica de Cañones de La Cavada. Declarada Fiesta de Interés Turístico Regional de Cantabria, incluye desfile de tropas con uniformes de época dieciochesca, salva de artillería con un cañón naval de tiro real de 48 libras y tamborrada infantil.'
    },
    {
      id: 'san_cipriano',
      name: 'San Cipriano',
      place: 'Barrio de Arriba',
      type: 'fixed',
      mmdd: '09-16',
      dateLabel: '16 de septiembre',
      icon: '🍂',
      description: 'Romería que despide el ciclo de fiestas veraniegas en el Barrio de Arriba.',
      culturalNotes: 'Jornada costumbrista de hermandad vecinal previa al equinoccio de otoño, con misa solemne, procesión, romería amenizada con pitu y tambor y danzantes bailando danzas tradicionales de palos y varas.'
    }
  ];

  function getFestivalYearRecord(fest, year, almanacs) {
    const alm = almanacs[year];
    const ds = alm?.daily_series;
    const isoDate = fest.type === 'fixed' ? `${year}-${fest.mmdd}` : fest.datesByYear[year];
    if (!ds || !isoDate) return { year, isoDate, hasData: false };

    const pos = ds.dates.indexOf(isoDate);
    if (pos === -1 || ds.temp_mean[pos] === null || ds.temp_mean[pos] === undefined) {
      return { year, isoDate, hasData: false };
    }

    const tmean = ds.temp_mean[pos];
    const tmax = ds.temp_max[pos];
    const tmin = ds.temp_min[pos];
    const tamp = ds.temp_amp[pos];
    const rain = ds.rain_daily[pos] ?? 0;
    const gust = ds.wind_gust[pos];
    const wdir = ds.wind_dir[pos];
    const hum = ds.humidity_mean[pos];

    let badgeText = '⛅ Seco y agradable';
    let badgeClass = 'fest-badge-dry';
    if (rain >= 60.0) {
      badgeText = '⛈️ Lluvia torrencial';
      badgeClass = 'fest-badge-rain';
    } else if (rain >= 30.0) {
      badgeText = '🌧️ Lluvia muy fuerte';
      badgeClass = 'fest-badge-rain';
    } else if (rain >= 10.0) {
      badgeText = '🌧️ Lluvia abundante';
      badgeClass = 'fest-badge-rain';
    } else if (rain >= 2.0) {
      badgeText = '🌦️ Lluvia moderada';
      badgeClass = 'fest-badge-rain';
    } else if (rain > 0.5) {
      badgeText = '🌦️ Lluvia débil';
      badgeClass = 'fest-badge-rain';
    } else if (tmax >= 35.0) {
      badgeText = '🔥 Calor extremo / Surada';
      badgeClass = 'fest-badge-heat';
    } else if (tmax >= 28.0) {
      badgeText = '☀️ Caluroso y soleado';
      badgeClass = 'fest-badge-heat';
    }

    return {
      year,
      isoDate,
      hasData: true,
      tmean,
      tmax,
      tmin,
      tamp,
      rain,
      gust,
      wdir,
      sector: degToSector(wdir),
      hum,
      badgeText,
      badgeClass
    };
  }

  function computeFestivalStats(fest, almanacs) {
    const years = getAvailableYears();
    const records = years.map((y) => getFestivalYearRecord(fest, y, almanacs)).filter((r) => r.hasData);
    if (records.length === 0) return null;

    const tmaxList = records.map((r) => r.tmax).filter((v) => v !== null && v !== undefined);
    const tminList = records.map((r) => r.tmin).filter((v) => v !== null && v !== undefined);
    const tmeanList = records.map((r) => r.tmean).filter((v) => v !== null && v !== undefined);
    const rainList = records.map((r) => r.rain);
    const gustList = records.map((r) => r.gust).filter((v) => v !== null && v !== undefined);

    const avgTmax = tmaxList.reduce((a, b) => a + b, 0) / tmaxList.length;
    const avgTmin = tminList.reduce((a, b) => a + b, 0) / tminList.length;
    const avgTmean = tmeanList.reduce((a, b) => a + b, 0) / tmeanList.length;
    const avgRain = rainList.reduce((a, b) => a + b, 0) / rainList.length;

    const rainDays = rainList.filter((r) => r >= 0.2).length;
    const rainProbPct = (rainDays / records.length) * 100;

    const maxTmaxRecord = records.reduce((max, r) => (r.tmax > (max?.tmax ?? -999) ? r : max), null);
    const maxRainRecord = records.reduce((max, r) => (r.rain > (max?.rain ?? -999) ? r : max), null);
    const maxGustRecord = records.reduce((max, r) => ((r.gust || 0) > (max?.gust ?? -999) ? r : max), null);

    return {
      fest,
      records,
      avgTmax,
      avgTmin,
      avgTmean,
      avgRain,
      rainDays,
      totalObservedYears: records.length,
      rainProbPct,
      maxTmaxRecord,
      maxRainRecord,
      maxGustRecord
    };
  }

  function exportFestivalsToExcel(almanacs) {
    const festStatsList = FESTIVALS_CATALOG.map((f) => computeFestivalStats(f, almanacs)).filter(Boolean);

    // Hoja 1: Resumen comparativo de festividades
    const summaryHeaders = [
      'Festividad', 'Localidad', 'Fecha canónica / Regla', 'T. máx. media (°C)',
      'T. mín. media (°C)', 'T. media global (°C)', 'Probabilidad de lluvia (%)',
      'Lluvia media (mm)', 'Récord T. máx. (°C)', 'Año récord calor',
      'Lluvia máx. (mm)', 'Año lluvia máx.', 'Racha máx. (km/h)'
    ];
    const summaryRows = [summaryHeaders];

    festStatsList.forEach((fs) => {
      summaryRows.push([
        fs.fest.name,
        fs.fest.place,
        fs.fest.dateLabel || fs.fest.dateRule,
        roundNum(fs.avgTmax, 1),
        roundNum(fs.avgTmin, 1),
        roundNum(fs.avgTmean, 1),
        roundNum(fs.rainProbPct, 1),
        roundNum(fs.avgRain, 1),
        roundNum(fs.maxTmaxRecord?.tmax, 1),
        fs.maxTmaxRecord?.year || '—',
        roundNum(fs.maxRainRecord?.rain, 1),
        fs.maxRainRecord?.year || '—',
        roundNum(fs.maxGustRecord?.gust, 1)
      ]);
    });

    // Hoja 2: Serie histórica detallada por fiesta y año
    const detailHeaders = [
      'Festividad', 'Localidad', 'Año', 'Fecha ISO', 'T. media (°C)',
      'T. máx. (°C)', 'T. mín. (°C)', 'Amplitud (ΔT, °C)', 'Lluvia (mm)',
      'Racha máx. (km/h)', 'Dirección viento', 'Humedad media (%)', 'Calificación sinóptica'
    ];
    const detailRows = [detailHeaders];

    festStatsList.forEach((fs) => {
      fs.records.forEach((r) => {
        detailRows.push([
          fs.fest.name,
          fs.fest.place,
          r.year,
          r.isoDate,
          roundNum(r.tmean, 1),
          roundNum(r.tmax, 1),
          roundNum(r.tmin, 1),
          roundNum(r.tamp, 1),
          roundNum(r.rain, 1),
          roundNum(r.gust, 1),
          r.sector || '—',
          roundNum(r.hum, 0),
          r.badgeText.replace(/^[^\wáéíóúÁÉÍÓÚñÑ]+/, '').trim()
        ]);
      });
    });

    // Hoja 3: Ficha metodológica y etnográfica
    const metaHeaders = ['Clave', 'Información'];
    const metaRows = [
      metaHeaders,
      ['Título', 'El tiempo en las festividades y tradiciones de Riotuerto (2022–2026)'],
      ['Estación', 'Barrio de Arriba (Riotuerto, Cantabria, 115 m s. n. m.)'],
      ['Periodo de observación', '2022–2026 (5 años documentados)'],
      ['Criterio de lluvia', 'Precipitación acumulada diaria ≥ 0,2 mm'],
      ['Aviso metodológico', 'Los datos proceden de la estación meteorológica de Barrio de Arriba. Al ser un valle de relieve accidentado, pueden registrarse ligeras diferencias térmicas o de viento en cotas altas como Monte o Rucandio.'],
      ['Fecha de exportación', new Date().toISOString()]
    ];

    exportWorkbookToXLSX({
      'Resumen_Festividades': summaryRows,
      'Historico_2022_2026': detailRows,
      'Ficha_Metodologica': metaRows
    }, 'meteoriotuerto_fiestas_tradiciones_2022_2026.xlsx');
  }

  /* ------------------------------------------------------------------------
   * VISTA UNIFICADA: RIOTUERTO COTIDIANO (LABORES Y FIESTAS)
   * ------------------------------------------------------------------------ */
  async function renderCotidiano(param, subparam) {
    const almanacs = await ensureAllAlmanacsLoaded();
    const container = document.getElementById('view-cotidiano') || document.getElementById('view-fiestas');
    if (!container) return;

    // Determinar la subpestaña activa: 'labores' o 'fiestas'
    let activeTab = 'labores';
    let targetFestId = STATE.festivalSelectedId || 'san_juan';

    if (param === 'fiestas' || param === 'tradiciones') {
      activeTab = 'fiestas';
      if (subparam && FESTIVALS_CATALOG.some((f) => f.id === subparam)) {
        targetFestId = subparam;
      }
    } else if (param && FESTIVALS_CATALOG.some((f) => f.id === param)) {
      activeTab = 'fiestas';
      targetFestId = param;
    } else if (param === 'labores') {
      activeTab = 'labores';
      if (subparam && getAvailableYears().includes(Number(subparam))) {
        STATE.cotidianoYear = Number(subparam);
      }
    }

    STATE.cotidianoTab = activeTab;
    STATE.festivalSelectedId = targetFestId;

    const years = getAvailableYears();
    const selYear = STATE.cotidianoYear && years.includes(Number(STATE.cotidianoYear))
      ? Number(STATE.cotidianoYear)
      : (STATE.selectedYear && years.includes(Number(STATE.selectedYear)) ? Number(STATE.selectedYear) : 2025);
    STATE.cotidianoYear = selYear;
    const alm = almanacs[selYear] || almanacs[2025] || almanacs[2024];

    // Cálculos para la pestaña de labores cotidianas
    const dd = alm.stats?.degree_days || { hdd_15_5: 0, cdd_21_0: 0, gdd_10_0: 0 };
    const stA = alm.stats?.atmosphere_and_solar || {};
    const stP = alm.stats?.precipitation || {};
    const validMonths = (alm.monthly || []).filter((m) => m.valid_days > 0);
    const maxHddMonthObj = validMonths.reduce((prev, curr) => (curr.hdd_15_5 || 0) > (prev?.hdd_15_5 || 0) ? curr : prev, null);
    const maxHddStr = maxHddMonthObj && maxHddMonthObj.hdd_15_5 > 0 ? `${maxHddMonthObj.name} (${fmtNum(maxHddMonthObj.hdd_15_5, 1)} HDD)` : '—';
    const maxGddMonthObj = validMonths.reduce((prev, curr) => (curr.gdd_10_0 || 0) > (prev?.gdd_10_0 || 0) ? curr : prev, null);
    const maxGddStr = maxGddMonthObj && maxGddMonthObj.gdd_10_0 > 0 ? `${maxGddMonthObj.name} (${fmtNum(maxGddMonthObj.gdd_10_0, 1)} GDD)` : '—';
    const vegDaysCount = alm.daily_series?.temp_mean
      ? alm.daily_series.temp_mean.filter((t) => t !== null && t !== undefined && t >= 10.0).length
      : '—';
    const autMonths = (alm.monthly || []).filter((m) => [9, 10, 11].includes(m.month) && m.valid_days > 0);
    const autRain = autMonths.reduce((sum, m) => sum + (m.rain_total || 0), 0);
    const autRainDays = autMonths.reduce((sum, m) => sum + (m.rain_days_02 || 0), 0);

    // Calendario fenológico del año seleccionado
    const pheno = computePhenologicalCalendar(alm.daily_series);
    const phenoRowsHtml = PHENOLOGY_EVENTS.map((ev) => {
      const iso = pheno[ev.key];
      let dateHtml = '';
      let diagHtml = '';
      if (iso) {
        dateHtml = `<span class="pheno-badge-date">${fmtDateLinkES(iso, false)}</span>`;
        const [iy, im, id] = iso.slice(0, 10).split('-').map(Number);
        const dUTC = Date.UTC(iy, im - 1, id);
        const startOfYearUTC = Date.UTC(iy, 0, 1);
        const dayOfYear = Math.round((dUTC - startOfYearUTC) / 86400000) + 1;
        const diff = dayOfYear - ev.refDayOfYear;
        if (diff <= -5) {
          diagHtml = `<span class="pheno-tag-early">Adelantada (${Math.abs(diff)} d.)</span>`;
        } else if (diff >= 5) {
          diagHtml = `<span class="pheno-tag-late">Retrasada (+${diff} d.)</span>`;
        } else {
          diagHtml = `<span class="pheno-tag-ontime">En fecha habitual</span>`;
        }
      } else {
        if (alm.year === 2026) {
          dateHtml = `<span class="pheno-badge-pending">Pendiente (cierre de año)</span>`;
          diagHtml = `<span style="font-size:0.75rem; color:var(--txt-muted)">En curso</span>`;
        } else {
          dateHtml = `<span class="pheno-badge-pending">No alcanzado</span>`;
          diagHtml = `<span style="font-size:0.75rem; color:var(--txt-muted)">Sin registro continuo</span>`;
        }
      }
      return `
        <tr>
          <td>
            <strong>${ev.icon} ${escapeHtml(ev.name)}</strong>
            <span style="display:block; font-size:0.78rem; color:var(--txt-muted); margin-top:2px">${escapeHtml(ev.subtitle)}</span>
          </td>
          <td style="font-size:0.82rem; color:var(--txt-secondary)">${escapeHtml(ev.criteria)}</td>
          <td>${dateHtml}</td>
          <td style="font-size:0.85rem">${escapeHtml(ev.typicalDate)}</td>
          <td>${diagHtml}</td>
        </tr>
      `;
    }).join('');

    // Histórico multianual de labores cotidianas (2022-2026)
    const phenoByYear = {};
    years.forEach((y) => {
      phenoByYear[y] = computePhenologicalCalendar(almanacs[y]?.daily_series);
    });
    const phenoCompRowsHtml = PHENOLOGY_EVENTS.map((ev) => {
      const yearCells = years.map((y) => {
        const val = phenoByYear[y]?.[ev.key];
        if (val) {
          return `<td><span class="pheno-badge-date">${fmtDateLinkES(val, false)}</span></td>`;
        }
        if (y === 2026) {
          return `<td><span class="pheno-badge-pending">Pendiente</span></td>`;
        }
        return `<td><span class="pheno-badge-pending">—</span></td>`;
      }).join('');
      return `
        <tr>
          <td>
            <strong>${ev.icon} ${escapeHtml(ev.name)}</strong>
            <span style="display:block; font-size:0.78rem; color:var(--txt-muted); margin-top:2px">${escapeHtml(ev.subtitle)}</span>
          </td>
          <td style="font-size:0.82rem; color:var(--txt-secondary)">${escapeHtml(ev.criteria)}</td>
          ${yearCells}
          <td style="font-size:0.85rem"><strong>${escapeHtml(ev.typicalDate)}</strong></td>
        </tr>
      `;
    }).join('');

    // Botones selectores de año para labores
    const yearButtonsHtml = years.map((y) => {
      const isCur = y === selYear;
      return `<button type="button" class="year-pill ${isCur ? 'active' : ''}" data-cotidiano-year="${y}">${y}${y === 2026 ? ' *' : ''}</button>`;
    }).join('');

    // Cálculos para la pestaña de Fiestas locales
    const festStatsList = FESTIVALS_CATALOG.map((f) => computeFestivalStats(f, almanacs)).filter(Boolean);
    const activeStat = festStatsList.find((s) => s.fest.id === STATE.festivalSelectedId) || festStatsList[0];
    const f = activeStat.fest;

    const tabsHtml = FESTIVALS_CATALOG.map((item) => {
      const isActive = item.id === f.id;
      return `
        <button type="button" class="festival-tab-btn ${isActive ? 'active' : ''}" data-fest-id="${item.id}" role="tab" aria-selected="${isActive}">
          <span>${item.icon} ${escapeHtml(item.name)}</span>
          <span class="festival-tab-date">${escapeHtml(item.dateLabel)} · ${escapeHtml(item.place)}</span>
        </button>
      `;
    }).join('');

    const detailRowsHtml = activeStat.records.map((r) => {
      return `
        <tr>
          <td><strong>${r.year}</strong></td>
          <td><span class="mono">${fmtDateLinkES(r.isoDate, false)}</span></td>
          <td class="num">${fmtNum(r.tmean, 1)} °C</td>
          <td class="num"><strong>${fmtNum(r.tmax, 1)} °C</strong></td>
          <td class="num">${fmtNum(r.tmin, 1)} °C</td>
          <td class="num">${fmtNum(r.tamp, 1)} °C</td>
          <td class="num">${r.rain > 0 ? `<strong>${fmtNum(r.rain, 1)} mm</strong>` : '<span style="color:var(--txt-muted)">0,0 mm</span>'}</td>
          <td class="num">${r.gust !== null ? `${fmtNum(r.gust, 1)} km/h (${r.sector || '—'})` : '—'}</td>
          <td class="num">${r.hum !== null ? `${fmtNum(r.hum, 0)} %` : '—'}</td>
          <td><span class="${r.badgeClass}">${escapeHtml(r.badgeText)}</span></td>
        </tr>
      `;
    }).join('');

    const summaryRowsHtml = festStatsList.map((fs) => {
      const isCur = fs.fest.id === f.id;
      const rainBadgeClass = fs.rainProbPct <= 25 ? 'fest-badge-dry' : (fs.rainProbPct >= 50 ? 'fest-badge-rain' : '');
      return `
        <tr style="${isCur ? 'background: rgba(37,99,235,0.06); font-weight: 600;' : ''}">
          <td>
            <a href="#cotidiano/fiestas/${fs.fest.id}" class="data-link" data-jump-fest="${fs.fest.id}">
              ${fs.fest.icon} ${escapeHtml(fs.fest.name)}
            </a>
            ${fs.fest.badge ? `<span style="display:block; font-size:0.75rem; color:var(--txt-muted); font-weight:normal;">${escapeHtml(fs.fest.badge)}</span>` : ''}
          </td>
          <td>${escapeHtml(fs.fest.place)}</td>
          <td>${escapeHtml(fs.fest.dateLabel)}</td>
          <td class="num">${fmtNum(fs.avgTmax, 1)} °C</td>
          <td class="num">${fmtNum(fs.avgTmin, 1)} °C</td>
          <td class="num"><span class="${rainBadgeClass}">${fmtNum(fs.rainProbPct, 0)} %</span> (${fs.rainDays}/${fs.totalObservedYears})</td>
          <td class="num">${fmtNum(fs.avgRain, 1)} mm</td>
          <td class="num"><strong>${fmtNum(fs.maxTmaxRecord?.tmax, 1)} °C</strong> <span style="font-size:0.75rem; color:var(--txt-muted);">(${fs.maxTmaxRecord?.year})</span></td>
        </tr>
      `;
    }).join('');

    container.innerHTML = `
      <header class="editorial-masthead editorial-hero" aria-label="Cabecera editorial de Riotuerto cotidiano">
        <div class="editorial-masthead-kicker">
          ${getMeteoIcon('fleuron')} METEORIOTUERTO · CUADERNO AGROCLIMÁTICO Y CALENDARIO FENOLÓGICO DEL VALLE
        </div>
        <h2 id="cotidiano-heading" class="editorial-masthead-title section-title">Riotuerto cotidiano</h2>
        <p class="editorial-masthead-meta section-subtitle">
          El tiempo al servicio de nuestros vecinos: pautas claras para las tareas cotidianas del hogar, la huerta y los prados, junto con la memoria climática de nuestras ocho fiestas patronales
        </p>
      </header>

      <section class="section-block" style="padding-bottom: 0;">
        <!-- Subnavegación de la sección -->
        <div class="cotidiano-nav-wrap">
          <div class="cotidiano-subnav" role="tablist" aria-label="Secciones de Riotuerto cotidiano">
            <button type="button" class="cotidiano-subnav-btn ${activeTab === 'labores' ? 'active' : ''}" data-cotidiano-tab="labores" role="tab" aria-selected="${activeTab === 'labores'}">
              <span aria-hidden="true">${getMeteoIcon('sun')}</span> Labores y vida cotidiana
            </button>
            <button type="button" class="cotidiano-subnav-btn ${activeTab === 'fiestas' ? 'active' : ''}" data-cotidiano-tab="fiestas" role="tab" aria-selected="${activeTab === 'fiestas'}">
              <span aria-hidden="true">${getMeteoIcon('fleuron')}</span> Fiestas y tradiciones locales
            </button>
          </div>
        </div>
      </section>

      <!-- SUBPESTAÑA 1: LABORES Y VIDA COTIDIANA -->
      <div id="cotidiano-tab-labores" ${activeTab !== 'labores' ? 'hidden' : ''}>
        <section class="section-block" style="padding-top: 6px;">
          <!-- Selector de año -->
          <div class="cotidiano-year-bar">
            <div>
              <span style="font-weight: 700; font-size: 0.95rem; color: var(--txt-primary);">Año de consulta para labores cotidianas:</span>
              <span style="font-size: 0.85rem; color: var(--txt-muted); display: block;">Consulte cómo influyó el clima en cada ejercicio agrario del municipio</span>
            </div>
            <div class="year-pills" role="group" aria-label="Seleccionar año de consulta para labores">
              ${yearButtonsHtml}
            </div>
          </div>

          <!-- Guía práctica con las 6 tarjetas -->
          <div class="practical-guide-box" style="margin-top: 0;">
            <div class="practical-guide-header">
              <span class="guide-badge">🚜 Guía práctica para vecinos (${alm.year})</span>
              <h3 class="guide-title">Orientación para el hogar, la huerta y el campo</h3>
              <p class="guide-subtitle">
                Cómo trasladar los registros de temperatura, humedad, lluvia y sol del año ${alm.year} a las decisiones y tareas habituales en Riotuerto
              </p>
            </div>
            <div class="practical-cards-grid">
              <div class="practical-card">
                <div class="practical-card-media">
                  <picture>
                    <source srcset="./assets/img/labor-calefaccion-lena.webp" type="image/webp">
                    <img src="./assets/img/labor-calefaccion-lena.jpg" alt="Acopio de leña y calefacción en vivienda tradicional montañesa" class="practical-card-img" loading="lazy" width="800" height="450">
                  </picture>
                </div>
                <div class="practical-card-top">
                  <span class="practical-card-icon">🔥</span>
                  <div>
                    <h5 class="practical-card-title">Calefacción y acopio de leña / pellets</h5>
                    <span class="practical-card-meta">Basado en Grados Día de Calefacción (HDD)</span>
                  </div>
                </div>
                <p class="practical-card-body">
                  Cada punto de HDD refleja demanda térmica de las viviendas. Permite planificar el acopio de combustible y saber cuándo arrancar la caldera en otoño al encadenarse días con más de 4–5 HDD (medias diarias por debajo de 11 °C). En primavera, cuando los HDD caen persistentemente por debajo de 2 HDD/día, es el momento idóneo para pasar la caldera a modo solo agua caliente (ACS).
                </p>
                <div class="practical-card-stat">
                  Demanda en ${alm.year}: <strong>${fmtNum(dd.hdd_15_5, 1)} HDD</strong> (Mes pico: ${maxHddStr})
                </div>
              </div>

              <div class="practical-card">
                <div class="practical-card-media">
                  <picture>
                    <source srcset="./assets/img/labor-robot-cortacesped.webp" type="image/webp">
                    <img src="./assets/img/labor-robot-cortacesped.jpg" alt="Robot cortacésped trabajando sobre pradera verde cuidada" class="practical-card-img" loading="lazy" width="800" height="450">
                  </picture>
                </div>
                <div class="practical-card-top">
                  <span class="practical-card-icon">🤖</span>
                  <div>
                    <h5 class="practical-card-title">Robots cortacésped e invernada de aperos</h5>
                    <span class="practical-card-meta">Basado en el Cero Vegetativo (10,0 °C)</span>
                  </div>
                </div>
                <p class="practical-card-body">
                  El césped y las praderas detienen su crecimiento activo por debajo de 10,0 °C. Indica cuándo retirar a resguardo los robots cortacésped y aperos para invernar a finales de otoño (protegiendo baterías y evitando apelmazar el terreno enfangado) y cuándo volver a ponerlos en marcha en primavera al consolidarse medias diarias &gt;10 °C de forma regular.
                </p>
                <div class="practical-card-stat">
                  Jornadas de crecimiento biológico (&ge;10 °C): <strong>${vegDaysCount} días</strong>
                </div>
              </div>

              <div class="practical-card">
                <div class="practical-card-media">
                  <picture>
                    <source srcset="./assets/img/labor-siega-forraje.webp" type="image/webp">
                    <img src="./assets/img/labor-siega-forraje.jpg" alt="Tractor agrícola realizando la siega de hierba para forraje en praderas" class="practical-card-img" loading="lazy" width="800" height="450">
                  </picture>
                </div>
                <div class="practical-card-top">
                  <span class="practical-card-icon">🚜</span>
                  <div>
                    <h5 class="practical-card-title">Siega de prados y cortes de forraje</h5>
                    <span class="practical-card-meta">Basado en Grados Día Agrícolas (GDD)</span>
                  </div>
                </div>
                <p class="practical-card-body">
                  Las praderas trasmeranas (raigrás, trébol y festuca) acumulan grados día para alcanzar su punto óptimo de biomasa y digestibilidad. El primer corte de forraje suele programarse al alcanzar ~200–250 GDD desde marzo, buscando ventanas sinópticas de 3 a 4 jornadas consecutivas secas con viento sur o brisa de ladera para garantizar un buen curado o ensilado.
                </p>
                <div class="practical-card-stat">
                  Energía biológica acumulada en ${alm.year}: <strong>${fmtNum(dd.gdd_10_0, 1)} GDD</strong> (Pico: ${maxGddStr})
                </div>
              </div>

              <div class="practical-card">
                <div class="practical-card-media">
                  <picture>
                    <source srcset="./assets/img/labor-huerta-tratamientos.webp" type="image/webp">
                    <img src="./assets/img/labor-huerta-tratamientos.jpg" alt="Huerta tradicional con tomateras y cultivos hortícolas cuidados" class="practical-card-img" loading="lazy" width="800" height="450">
                  </picture>
                </div>
                <div class="practical-card-top">
                  <span class="practical-card-icon">🍅</span>
                  <div>
                    <h5 class="practical-card-title">Huerta y sulfatos contra plagas (mildiu y oídio)</h5>
                    <span class="practical-card-meta">Combinación de Temperatura + Humedad relativa</span>
                  </div>
                </div>
                <p class="practical-card-body">
                  Las esporas de hongos proliferan cuando la temperatura media supera los 10–12 °C (crecimiento activo) combinada con humedad relativa sostenida (&gt;85 %) o rocío matinal denso tras jornadas de lluvia. Este indicador señala las fechas críticas para aplicar tratamientos preventivos de cobre o azufre en tomateras y frutales antes de que aparezcan las manchas foliares.
                </p>
                <div class="practical-card-stat">
                  Humedad media anual: <strong>${fmtNum(stA.humidity_mean_pct, 1)} %</strong> · Precipitación: <strong>${fmtNum(stP.total_mm, 1)} mm</strong>
                </div>
              </div>

              <div class="practical-card">
                <div class="practical-card-media">
                  <picture>
                    <source srcset="./assets/img/labor-setas-micologia.webp" type="image/webp">
                    <img src="./assets/img/labor-setas-micologia.jpg" alt="Setas silvestres boletus edulis brotando en robledal y castañar húmedo" class="practical-card-img" loading="lazy" width="800" height="450">
                  </picture>
                </div>
                <div class="practical-card-top">
                  <span class="practical-card-icon">🍄</span>
                  <div>
                    <h5 class="practical-card-title">Temporada de setas y eclosión micológica</h5>
                    <span class="practical-card-meta">Humedad del suelo + Ventanas térmicas en monte</span>
                  </div>
                </div>
                <p class="practical-card-body">
                  Las setas de otoño en los robledales, castañares y pinares de Riotuerto (boletus, cantarelas y senderuelas) requieren una secuencia precisa: un «riego abundante previo» (&gt;40–50 mm acumulados) seguido de 7 a 10 días de temperaturas medias templadas (11–17 °C) sin suradas resecantes que marchiten el micelio. Permite seguir las mejores semanas para la recogida en el monte antes de las primeras heladas invernales.
                </p>
                <div class="practical-card-stat">
                  Lluvia otoñal (sep.–nov.): <strong>${fmtNum(autRain, 1)} mm</strong> (${autRainDays} días con lluvia)
                </div>
              </div>

              <div class="practical-card">
                <div class="practical-card-media">
                  <picture>
                    <source srcset="./assets/img/labor-solar-fotovoltaica.webp" type="image/webp">
                    <img src="./assets/img/labor-solar-fotovoltaica.jpg" alt="Paneles solares fotovoltaicos sobre tejado de teja tradicional para autoconsumo" class="practical-card-img" loading="lazy" width="800" height="450">
                  </picture>
                </div>
                <div class="practical-card-top">
                  <span class="practical-card-icon">☀️</span>
                  <div>
                    <h5 class="practical-card-title">Autoconsumo solar fotovoltaico y térmico</h5>
                    <span class="practical-card-meta">Radiación solar global + Horas de sol</span>
                  </div>
                </div>
                <p class="practical-card-body">
                  Para viviendas y explotaciones con placas solares en tejados o cubiertas. La persistente nubosidad orográfica matinal del fondo de valle modula la captación invernal, pero en primavera y verano y con viento sur la radiación supera los 950–1.050 W/m². Permite estimar el balance energético estacional, dimensionar baterías o acumuladores de agua y maximizar el autoconsumo en horas centrales.
                </p>
                <div class="practical-card-stat">
                  Horas de sol anuales: <strong>${stA.estimated_sunshine_hours !== null && stA.estimated_sunshine_hours !== undefined ? `${fmtNum(stA.estimated_sunshine_hours, 0)} h` : '—'}</strong> (Pico: ${stA.solar_max_wm2 !== null && stA.solar_max_wm2 !== undefined ? `${fmtNum(stA.solar_max_wm2, 1)} W/m²` : '—'})
                </div>
              </div>
            </div>

            <!-- Calendario fenológico y agroclimático del año seleccionado -->
            <div class="phenology-box">
              <div class="phenology-header">
                <h4 style="margin: 0 0 4px 0; font-size: 1.15rem; font-family: var(--font-serif); color: var(--txt-primary);">
                  Calendario fenológico y agroclimático de Riotuerto (${alm.year})
                </h4>
                <p style="margin: 0; font-size: 0.85rem; color: var(--txt-muted);">
                  Fechas exactas del año en que se alcanzaron los umbrales bioclimáticos para calderas, siegas, robots cortacésped, huerta y setas frente a la media habitual
                </p>
              </div>
              <div class="table-responsive">
                <table class="data-table">
                  <caption class="table-caption">Calendario fenológico y agroclimático de labores cotidianas en ${alm.year}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Labor o actividad cotidiana</th>
                      <th scope="col">Criterio agroclimático</th>
                      <th scope="col">Fecha observada en ${alm.year}</th>
                      <th scope="col">Fecha media habitual</th>
                      <th scope="col">Diagnóstico</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${phenoRowsHtml}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <!-- Calendario histórico multianual de labores -->
        <section class="section-block" aria-labelledby="sec-pheno-multi-title">
          <div class="section-header">
            <div>
              <div class="editorial-kicker">FENOLOGÍA Y RITMOS DEL VALLE · SERIE 2022–2026</div>
              <h3 id="sec-pheno-multi-title" class="section-title">Calendario histórico de labores cotidianas y agroclimatología</h3>
              <p class="section-subtitle">
                Comparativa interanual de fechas exactas en que se alcanzaron los umbrales biofísicos para calderas, huertas, siegas, robots cortacésped y setas
              </p>
            </div>
            <div>
              <button type="button" id="btn-export-phenology-cotidiano-xlsx" class="btn btn-excel">
                ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Descargar calendario agroclimático (.xlsx)
              </button>
            </div>
          </div>

          <div class="table-responsive">
            <table class="data-table">
              <caption class="table-caption">Comparativa interanual de fechas de labores cotidianas y agroclimatología (2022–${Math.max(...years)})</caption>
              <thead>
                <tr>
                  <th scope="col">Labor o actividad cotidiana</th>
                  <th scope="col">Criterio agroclimático</th>
                  ${years.map((y) => `<th scope="col">${y}${isProvisionalYear(y) ? ' (Avance)' : ''}</th>`).join('')}
                  <th scope="col">Fecha media habitual</th>
                </tr>
              </thead>
              <tbody>
                ${phenoCompRowsHtml}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- SUBPESTAÑA 2: FIESTAS Y TRADICIONES LOCALES -->
      <div id="cotidiano-tab-fiestas" ${activeTab !== 'fiestas' ? 'hidden' : ''}>
        <section class="section-block" style="padding-top: 6px;">
          <div class="section-header">
            <div>
              <div class="editorial-kicker">COSTUMBRISMO Y METEOROLOGÍA DE RIOTUERTO · SERIE 2022–2026</div>
              <h3 id="fiestas-heading" class="section-title">El tiempo en las festividades y tradiciones del municipio</h3>
              <p class="section-subtitle">
                Crónica meteorológica retrospectiva, estabilidad y extremos históricos en las 8 celebraciones patronales y eventos de Riotuerto
              </p>
            </div>
            <div class="btn-group">
              <button type="button" class="btn btn-primary btn-excel" id="btn-export-festivals-xlsx">
                ${getMeteoIcon('download', { className: 'meteo-icon-sm' })} Descargar monografía de festividades (.xlsx)
              </button>
            </div>
          </div>

          <!-- Selector de festividades -->
          <div class="festivals-tabs-wrap" role="tablist" aria-label="Festividades de Riotuerto">
            ${tabsHtml}
          </div>

          <!-- Tarjeta Hero de la festividad seleccionada -->
          <div class="festival-card-hero">
            <div class="festival-hero-header">
              <span class="festival-hero-icon">${f.icon}</span>
              <div>
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <h3 class="festival-hero-title">${escapeHtml(f.name)}</h3>
                  ${f.badge ? `<span class="badge badge-complete">${escapeHtml(f.badge)}</span>` : ''}
                </div>
                <div class="festival-hero-place">
                  📍 <strong>${escapeHtml(f.place)}</strong> · ${f.dateRule ? `Regla: ${escapeHtml(f.dateRule)}` : `Fecha fija: ${escapeHtml(f.dateLabel)}`}
                </div>
              </div>
            </div>

            <p class="festival-chronicle-p">
              ${escapeHtml(f.culturalNotes)}
            </p>

            <div class="festival-stats-strip">
              <div class="fest-stat-box">
                <div class="fest-stat-label">T. Media histórica</div>
                <div class="fest-stat-val">${fmtNum(activeStat.avgTmean, 1)} °C</div>
              </div>
              <div class="fest-stat-box">
                <div class="fest-stat-label">T. Máxima media</div>
                <div class="fest-stat-val">${fmtNum(activeStat.avgTmax, 1)} °C</div>
              </div>
              <div class="fest-stat-box">
                <div class="fest-stat-label">T. Mínima media</div>
                <div class="fest-stat-val">${fmtNum(activeStat.avgTmin, 1)} °C</div>
              </div>
              <div class="fest-stat-box">
                <div class="fest-stat-label">Probabilidad de lluvia</div>
                <div class="fest-stat-val">${fmtNum(activeStat.rainProbPct, 0)} %</div>
              </div>
              <div class="fest-stat-box">
                <div class="fest-stat-label">Récord de calor</div>
                <div class="fest-stat-val" style="color:#dc2626">${fmtNum(activeStat.maxTmaxRecord?.tmax, 1)} °C <span style="font-size:0.75rem; color:var(--txt-muted);">(${activeStat.maxTmaxRecord?.year})</span></div>
              </div>
              <div class="fest-stat-box">
                <div class="fest-stat-label">Lluvia máxima 24 h</div>
                <div class="fest-stat-val" style="color:#2563eb">${fmtNum(activeStat.maxRainRecord?.rain, 1)} mm <span style="font-size:0.75rem; color:var(--txt-muted);">(${activeStat.maxRainRecord?.year})</span></div>
              </div>
            </div>

            <!-- Tabla histórica de los 5 años -->
            <div class="table-responsive">
              <table class="data-table">
                <caption class="table-caption">Comportamiento meteorológico histórico registrado durante la fiesta de ${escapeHtml(f.name)} (2022–2026)</caption>
                <thead>
                  <tr>
                    <th scope="col">Año</th>
                    <th scope="col">Fecha observada</th>
                    <th scope="col" class="num">T. media</th>
                    <th scope="col" class="num">T. máx.</th>
                    <th scope="col" class="num">T. mín.</th>
                    <th scope="col" class="num">Amplitud (ΔT)</th>
                    <th scope="col" class="num">Lluvia (24 h)</th>
                    <th scope="col" class="num">Racha máx.</th>
                    <th scope="col" class="num">Humedad media</th>
                    <th scope="col">Calificación sinóptica</th>
                  </tr>
                </thead>
                <tbody>
                  ${detailRowsHtml}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <!-- Cuadro comparativo de las 8 festividades -->
        <section class="section-block" aria-labelledby="sec-all-fest-title">
          <div class="section-header">
            <div>
              <h3 id="sec-all-fest-title" class="section-title">Cuadro sinóptico comparativo de las fiestas municipales</h3>
              <p class="section-subtitle">
                Resumen interanual conjunto para planificar visitas, romerías y actos al aire libre en Riotuerto
              </p>
            </div>
          </div>

          <div class="table-responsive">
            <table class="data-table">
              <caption class="table-caption">Cuadro sinóptico comparativo del clima histórico en las 8 fiestas de Riotuerto</caption>
              <thead>
                <tr>
                  <th scope="col">Festividad</th>
                  <th scope="col">Localidad</th>
                  <th scope="col">Fecha habitual</th>
                  <th scope="col" class="num">T. máx. media</th>
                  <th scope="col" class="num">T. mín. media</th>
                  <th scope="col" class="num">Probabilidad de lluvia</th>
                  <th scope="col" class="num">Lluvia media</th>
                  <th scope="col" class="num">Récord T. máx.</th>
                </tr>
              </thead>
              <tbody>
                ${summaryRowsHtml}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- Viñeta de remate tipográfico (EVO-047) -->
      <div class="meteo-vignette" aria-hidden="true">${getMeteoIcon('fleuron', { className: 'meteo-icon-vignette' })}</div>
    `;

    // 1. Listeners para alternar entre subpestañas 'labores' y 'fiestas'
    container.querySelectorAll('.cotidiano-subnav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-cotidiano-tab');
        if (tab === 'fiestas') {
          window.location.hash = '#cotidiano/fiestas';
        } else {
          window.location.hash = '#cotidiano/labores';
        }
      });
    });

    // 2. Selector de año para labores
    container.querySelectorAll('[data-cotidiano-year]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const y = Number(btn.getAttribute('data-cotidiano-year'));
        if (y) {
          STATE.cotidianoYear = y;
          renderCotidiano('labores', String(y));
        }
      });
    });

    // 3. Exportar Excel fenológico en labores cotidianas
    document.getElementById('btn-export-phenology-cotidiano-xlsx')?.addEventListener('click', () => {
      exportPhenologyCalendarToExcel(almanacs);
    });

    // 4. Selector de festividad
    container.querySelectorAll('.festival-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const festId = btn.getAttribute('data-fest-id');
        if (festId) {
          STATE.festivalSelectedId = festId;
          window.location.hash = `#cotidiano/fiestas/${festId}`;
        }
      });
    });

    // 5. Enlaces de salto en la tabla comparativa de fiestas
    container.querySelectorAll('[data-jump-fest]').forEach((link) => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const festId = link.getAttribute('data-jump-fest');
        if (festId) {
          STATE.festivalSelectedId = festId;
          window.location.hash = `#cotidiano/fiestas/${festId}`;
        }
      });
    });

    // 6. Exportar Excel de festividades
    document.getElementById('btn-export-festivals-xlsx')?.addEventListener('click', () => {
      exportFestivalsToExcel(almanacs);
    });
  }

  /* ------------------------------------------------------------------------
   * Delegación de compatibilidad para enlaces antiguos a #fiestas
   * ------------------------------------------------------------------------ */
  async function renderFiestas(param) {
    return renderCotidiano('fiestas', param);
  }

  /* ------------------------------------------------------------------------
   * Enrutador SPA basado en Hash (#portada, #cotidiano, #almanaque/2025, etc.)
   * EVO-031: Enlaces profundos bidireccionales cruzados y parámetros de consulta
   * ------------------------------------------------------------------------ */
  function parseHashRoute() {
    const raw = (window.location.hash || '#portada').replace(/^#/, '');
    const [hashPath, queryStr] = raw.split('?');
    const parts = hashPath.split('/');
    let route = parts[0] || 'portada';
    let param = parts[1] || null;
    let subparam = parts[2] || null;
    let extraparam = parts[3] || null;

    const queryParams = {};
    if (queryStr) {
      queryStr.split('&').forEach((pair) => {
        const [k, v] = pair.split('=');
        if (k) queryParams[decodeURIComponent(k)] = decodeURIComponent(v || '');
      });
    }

    // Ficha diaria enlazable: #dia/AAAA-MM-DD -> #explorador/AAAA-MM-DD/AAAA-MM-DD
    if (route === 'dia') {
      route = 'explorador';
      if (param && /^\d{4}-\d{2}-\d{2}$/.test(param)) {
        subparam = param;
      }
    }

    // Compatibilidad y redirección para #fiestas -> #cotidiano/fiestas
    if (route === 'fiestas') {
      route = 'cotidiano';
      subparam = param;
      param = 'fiestas';
    }

    // Compatibilidad para #analisis -> redirige por defecto a #explorador (EVO-030)
    if (route === 'analisis') {
      if (param && ['explorador', 'comparativas', 'metodologia', 'glosario'].includes(param)) {
        route = param;
        param = subparam;
        subparam = null;
      } else {
        route = 'explorador';
      }
    }

    const validRoutes = ['portada', 'cotidiano', 'almanaque', 'explorador', 'records', 'comparativas', 'fiestas', 'metodologia', 'glosario', 'analisis'];
    return {
      route: validRoutes.includes(route) ? route : 'portada',
      param,
      subparam,
      extraparam,
      queryParams,
    };
  }

  /* ------------------------------------------------------------------------
   * MEJ-005 / EVO-037: Actualización dinámica de document.title y metadatos SEO / Open Graph
   * ------------------------------------------------------------------------ */
  function updateDocumentMetadata(route, param, subparam, idx) {
    let title = 'MeteoRiotuerto — Anuario climatológico de Riotuerto';
    let desc = 'Archivo histórico, anuario estadístico y notario del clima del municipio de Riotuerto (Barrio de Arriba, Cantabria, 115 m s. n. m.). Observaciones, anuarios meteorológicos, récords, comparativas y metodología.';
    let url = 'https://egofer.github.io/meteoriotuerto-web/';
    let imageRel = 'assets/img/og/og-portada.jpg';
    let imageAlt = 'MeteoRiotuerto — Notario del clima y archivo meteorológico de Barrio de Arriba (Cantabria)';

    const metaLastConsDate = STATE.cache.index?.series_overview?.last_consolidated_date || '2026-11-21';
    const metaLastMonthIdx = parseInt(metaLastConsDate.split('-')[1], 10) - 1;
    const metaLastMonthName = (MONTH_NAMES_ES[metaLastMonthIdx] || 'Noviembre').toLowerCase();

    const YEAR_EDITORIAL_HEADLINES = {
      2022: 'Año cálido y seco con estío prolongado y marcadas suradas otoñales',
      2023: 'Grandes contrastes: el temporal Fien (509,8 mm en enero) y acusada sequía estival',
      2024: 'Récord absoluto de calor (42,1 °C) y temporales atlánticos de viento sur',
      2025: 'Pluviosidad abundante y gran regularidad estacional en el valle',
      2026: `Avance provisional del año en curso (registro consolidado hasta ${metaLastMonthName})`,
    };

    if (route === 'almanaque') {
      const availYears = getAvailableYears();
      const targetYear = param && availYears.includes(Number(param))
        ? Number(param)
        : STATE.selectedYear || 2025;
      url = `https://egofer.github.io/meteoriotuerto-web/#almanaque/${targetYear}`;
      imageRel = `assets/img/og/og-almanaque-${targetYear}.jpg`;
      imageAlt = `Anuario meteorológico de Riotuerto ${targetYear} — Barrio de Arriba (Cantabria)`;
      const headline = YEAR_EDITORIAL_HEADLINES[targetYear] || `Anuario climatológico de ${targetYear}`;

      if (subparam) {
        const mMatch = subparam.match(/^mes-(\d{1,2})$/i) || subparam.match(/^(\d{1,2})$/);
        if (mMatch) {
          const mIdx = parseInt(mMatch[1], 10) - 1;
          const mName = MONTH_NAMES_ES[mIdx] || subparam;
          title = `Anuario Riotuerto ${targetYear} — ${mName} | MeteoRiotuerto`;
          desc = `Observaciones meteorológicas, temperaturas, precipitación y viento en Riotuerto (Cantabria) durante ${mName} de ${targetYear}.`;
          url = `https://egofer.github.io/meteoriotuerto-web/#almanaque/${targetYear}/${subparam}`;
        } else {
          title = `Anuario meteorológico de Riotuerto ${targetYear} | MeteoRiotuerto`;
          desc = `Anuario de ${targetYear} en Barrio de Arriba (Riotuerto): ${headline}. Climograma, efemérides, rosa de vientos y tablas.`;
        }
      } else {
        title = `Almanaque meteorológico de Riotuerto ${targetYear} | MeteoRiotuerto`;
        desc = `Anuario de ${targetYear} en Barrio de Arriba (Riotuerto): ${headline}. Climograma, efemérides, rosa de vientos y tablas mensuales.`;
      }
    } else if (route === 'records') {
      url = 'https://egofer.github.io/meteoriotuerto-web/#records';
      imageRel = 'assets/img/og/og-records.jpg';
      imageAlt = 'Grandes acontecimientos y récords meteorológicos de Riotuerto';
      if (param === 'episodio' && subparam) {
        title = `Episodio meteorológico extremo en Riotuerto (${subparam}) | MeteoRiotuerto`;
        desc = `Crónica instrumental del episodio meteorológico documentado en Riotuerto (Cantabria).`;
        url = `https://egofer.github.io/meteoriotuerto-web/#records/episodio/${subparam}`;
      } else if (param === 'rankings') {
        title = 'Rankings históricos y Top 10 meteorológico de Riotuerto | MeteoRiotuerto';
        desc = 'Clasificaciones históricas Top 10 de calor, frío, precipitación diaria y rachas de viento en Riotuerto (2022–2026).';
        url = 'https://egofer.github.io/meteoriotuerto-web/#records/rankings';
      } else if (param === 'absolutos') {
        title = 'Récords absolutos registrados en Riotuerto | MeteoRiotuerto';
        desc = 'Techos y suelos meteorológicos históricos verificados por la estación de Barrio de Arriba en Riotuerto (Cantabria).';
        url = 'https://egofer.github.io/meteoriotuerto-web/#records/absolutos';
      } else {
        title = 'Acontecimientos extremos y récords de Riotuerto | MeteoRiotuerto';
        desc = 'Catálogo de grandes temporales, efemérides mensuales, olas de calor y récords históricos documentados en Riotuerto.';
      }
    } else if (route === 'cotidiano' || route === 'fiestas') {
      if (route === 'fiestas' || param === 'fiestas') {
        title = 'El tiempo en las fiestas y tradiciones de Riotuerto | MeteoRiotuerto';
        desc = 'Memoria y probabilidad meteorológica en las 8 fiestas tradicionales de Riotuerto (San Cipriano, San Juan, San Roque y más).';
        url = 'https://egofer.github.io/meteoriotuerto-web/#fiestas';
        imageRel = 'assets/img/og/og-cotidiano.jpg';
        imageAlt = 'El tiempo en las fiestas tradicionales de Riotuerto';
      } else {
        title = 'Riotuerto cotidiano: labores del campo, huerta y hogar | MeteoRiotuerto';
        desc = 'Información práctica agroclimática para el vecindario: calefacción, siega de prados, alertas de mildiu, setas y placas solares.';
        url = 'https://egofer.github.io/meteoriotuerto-web/#cotidiano';

        const laborImgs = {
          calefaccion: 'assets/img/labor-calefaccion-lena.jpg',
          robot: 'assets/img/labor-robot-cortacesped.jpg',
          'robot-cortacesped': 'assets/img/labor-robot-cortacesped.jpg',
          siega: 'assets/img/labor-siega-forraje.jpg',
          'siega-forraje': 'assets/img/labor-siega-forraje.jpg',
          huerta: 'assets/img/labor-huerta-tratamientos.jpg',
          mildiu: 'assets/img/labor-huerta-tratamientos.jpg',
          setas: 'assets/img/labor-setas-micologia.jpg',
          micologia: 'assets/img/labor-setas-micologia.jpg',
          solar: 'assets/img/labor-solar-fotovoltaica.jpg',
          fotovoltaica: 'assets/img/labor-solar-fotovoltaica.jpg',
        };
        const subKey = (subparam || param || '').toLowerCase();
        if (laborImgs[subKey]) {
          imageRel = laborImgs[subKey];
          imageAlt = `Labor agroclimática tradicional en Riotuerto: ${subKey}`;
        } else {
          imageRel = 'assets/img/og/og-cotidiano.jpg';
          imageAlt = 'Riotuerto cotidiano: labores del campo, huerta y hogar';
        }
      }
    } else if (route === 'explorador') {
      if (param && /^\d{4}-\d{2}-\d{2}$/.test(param) && (!subparam || subparam === param)) {
        title = `Ficha diaria: ${fmtDateES(param)} | MeteoRiotuerto`;
        desc = `Observaciones meteorológicas completas del ${fmtDateES(param)} en Barrio de Arriba (Riotuerto, Cantabria) y comparativa interanual.`;
        url = `https://egofer.github.io/meteoriotuerto-web/#dia/${param}`;
      } else {
        title = 'Explorador interactivo de series meteorológicas de Riotuerto | MeteoRiotuerto';
        desc = 'Herramienta científica de consulta, filtrado y descarga de series diarias de temperatura, lluvia, viento y presión (2022–2026).';
        url = 'https://egofer.github.io/meteoriotuerto-web/#explorador';
      }
      imageRel = 'assets/img/og/og-explorador.jpg';
      imageAlt = 'Explorador de series meteorológicas y multianuales de Riotuerto';
    } else if (route === 'comparativas') {
      title = 'Comparativas interanuales del clima de Riotuerto (2022–2026) | MeteoRiotuerto';
      desc = 'Comparador interanual, cara a cara (head-to-head), matrices plurianuales y balance hídrico de la estación de Barrio de Arriba.';
      url = 'https://egofer.github.io/meteoriotuerto-web/#comparativas';
      imageRel = 'assets/img/og/og-comparativas.jpg';
      imageAlt = 'Comparativas interanuales y balance hídrico de Riotuerto';
    } else if (route === 'metodologia') {
      title = 'Metodología, instrumentación y calidad de datos | MeteoRiotuerto';
      desc = 'Ficha técnica de la estación en Barrio de Arriba, control de calidad instrumental y catálogo de datos abiertos en GeoJSON y JSON Schema.';
      url = 'https://egofer.github.io/meteoriotuerto-web/#metodologia';
      imageRel = 'assets/img/og/og-metodologia.jpg';
      imageAlt = 'Metodología, instrumentación y datos abiertos de Riotuerto';
    } else if (route === 'glosario') {
      title = 'Glosario meteorológico de Riotuerto y Cantabria | MeteoRiotuerto';
      desc = 'Definiciones claras y divulgativas de conceptos meteorológicos, bioclimáticos y sinópticos aplicados al valle de Riotuerto.';
      url = 'https://egofer.github.io/meteoriotuerto-web/#glosario';
      imageRel = 'assets/img/og/og-glosario.jpg';
      imageAlt = 'Glosario meteorológico y microclima de Riotuerto';
    }

    document.title = title;

    const fullImageUrl = `https://egofer.github.io/meteoriotuerto-web/${imageRel}`;

    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', desc);

    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', title);

    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', desc);

    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute('content', url);

    const ogImg = document.querySelector('meta[property="og:image"]');
    if (ogImg) ogImg.setAttribute('content', fullImageUrl);
    const ogImgSec = document.querySelector('meta[property="og:image:secure_url"]');
    if (ogImgSec) ogImgSec.setAttribute('content', fullImageUrl);
    const ogImgAlt = document.querySelector('meta[property="og:image:alt"]');
    if (ogImgAlt) ogImgAlt.setAttribute('content', imageAlt);

    const twTitle = document.querySelector('meta[name="twitter:title"]');
    if (twTitle) twTitle.setAttribute('content', title);

    const twDesc = document.querySelector('meta[name="twitter:description"]');
    if (twDesc) twDesc.setAttribute('content', desc);

    const twImg = document.querySelector('meta[name="twitter:image"]');
    if (twImg) twImg.setAttribute('content', fullImageUrl);
    const twImgAlt = document.querySelector('meta[name="twitter:image:alt"]');
    if (twImgAlt) twImgAlt.setAttribute('content', imageAlt);
  }

  async function handleRouteChange() {
    const { route, param, subparam, extraparam, queryParams } = parseHashRoute();
    STATE.route = route;

    // Actualizar pestaña activa en el menú principal (EVO-030: 5 pilares temáticos)
    const ANALISIS_ROUTES = ['explorador', 'comparativas', 'metodologia', 'glosario', 'analisis'];
    document.querySelectorAll('#main-nav .nav-link').forEach((link) => {
      const r = link.getAttribute('data-route');
      let isAct = false;
      if (r === 'portada' && route === 'portada') isAct = true;
      else if (r === 'almanaque' && route === 'almanaque') isAct = true;
      else if (r === 'records' && route === 'records') isAct = true;
      else if (r === 'cotidiano' && (route === 'cotidiano' || route === 'fiestas')) isAct = true;
      else if (r === 'analisis' && ANALISIS_ROUTES.includes(route)) isAct = true;
      else if (r === route) isAct = true;

      link.classList.toggle('active', isAct);
      if (isAct) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    });

    // Actualizar subenlace activo en desplegables de Almanaques y Análisis
    document.querySelectorAll('#main-nav .nav-dropdown-link').forEach((sublink) => {
      const subRoute = sublink.getAttribute('data-route-sub');
      const href = sublink.getAttribute('href') || '';
      let isSubAct = false;
      if (route === 'almanaque' && param && href.includes(`almanaque/${param}`)) {
        isSubAct = true;
      } else if (subRoute && subRoute === route) {
        isSubAct = true;
      }
      sublink.classList.toggle('active-sub', isSubAct);
    });

    // Cerrar menú móvil si estaba desplegado al cambiar de ruta por hash
    const mainNavEl = document.getElementById('main-nav');
    const navToggleEl = document.getElementById('nav-toggle');
    if (mainNavEl && mainNavEl.classList.contains('nav-open')) {
      mainNavEl.classList.remove('nav-open');
      if (navToggleEl) {
        navToggleEl.setAttribute('aria-expanded', 'false');
        navToggleEl.classList.remove('active');
      }
    }

    // Ocultar todas las secciones y destruir gráficos previos
    destroyChartsInPrefix('');
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.hidden = true;
    });

    const loadingEl = document.getElementById('app-loading');
    const errorEl = document.getElementById('app-error');
    if (errorEl) errorEl.hidden = true;
    if (loadingEl) loadingEl.hidden = false;

    let scrollToTarget = null;

    try {
      const idx = await ensureIndexLoaded();
      const availYears = getAvailableYears();
      const periodRangeEl = document.getElementById('header-period-range');
      if (periodRangeEl && availYears.length > 0) {
        periodRangeEl.textContent = `${availYears[0]} — ${availYears[availYears.length - 1]}`;
      }
      const totalDaysEl = document.getElementById('header-total-days');
      if (totalDaysEl) {
        totalDaysEl.textContent = `${fmtNum(idx.series_overview.total_observed_days, 0)} días observados · Act. ${fmtDateES(idx.series_overview.last_consolidated_date, false)}`;
      }

      // EVO-039: Sensor de frescura y telemetría en cabecera
      const freshness = computeDataFreshness(idx.series_overview.last_consolidated_date, idx.generated_at);
      const freshnessPill = document.getElementById('header-freshness-pill');
      const freshnessText = document.getElementById('header-freshness-text');
      if (freshnessPill && freshnessText) {
        freshnessPill.className = `freshness-status-pill ${freshness.badgeClass}`;
        freshnessPill.title = freshness.label;
        freshnessText.textContent = freshness.badgeText;
      }

      const stampEl = document.getElementById('footer-build-stamp');
      if (stampEl) {
        stampEl.textContent = `Compilación de datos: ${idx.generated_at} · ${freshness.badgeText}`;
      }

      if (route === 'portada') {
        await renderPortada();
      } else if (route === 'cotidiano' || route === 'fiestas') {
        await renderCotidiano(param, subparam);
      } else if (route === 'almanaque') {
        const targetYear = param && availYears.includes(Number(param))
          ? Number(param)
          : STATE.selectedYear || 2025;
        await renderAlmanaque(targetYear, subparam || '');

        // EVO-031: Deep link a mes o celda del calendario
        if (subparam) {
          const mMatch = subparam.match(/^mes-(\d{1,2})$/i) || subparam.match(/^(\d{1,2})$/);
          if (mMatch) {
            const mNum = String(parseInt(mMatch[1], 10)).padStart(2, '0');
            scrollToTarget = document.getElementById(`mes-${targetYear}-${mNum}`);
          } else if (subparam.startsWith('cal-') || subparam.includes('-')) {
            const dateId = subparam.startsWith('cal-') ? subparam : `cal-cell-${subparam}`;
            scrollToTarget = document.getElementById(dateId);
          }
        }
      } else if (route === 'explorador') {
        // EVO-031: Preconfigurar explorador desde deep links (#dia/AAAA-MM-DD o #explorador/...)
        let openedSingleDay = false;
        if (param && param.match(/^\d{4}-\d{2}-\d{2}$/)) {
          STATE.explorer.dateFrom = param;
          STATE.explorer.dateTo = (subparam && subparam.match(/^\d{4}-\d{2}-\d{2}$/)) ? subparam : param;
          STATE.explorer.yearFilter = 'all';
          STATE.explorer.monthFilter = 'all';
          STATE.explorer.condition = 'all';
          STATE.explorer.page = 1;
          openedSingleDay = (STATE.explorer.dateFrom === STATE.explorer.dateTo);
          if (extraparam && EXPLORER_VARIABLES[extraparam]) {
            STATE.explorer.variable = extraparam;
          }
        }
        if (queryParams.from && queryParams.from.match(/^\d{4}-\d{2}-\d{2}$/)) {
          STATE.explorer.dateFrom = queryParams.from;
        }
        if (queryParams.to && queryParams.to.match(/^\d{4}-\d{2}-\d{2}$/)) {
          STATE.explorer.dateTo = queryParams.to;
        }
        if (queryParams.var && EXPLORER_VARIABLES[queryParams.var]) {
          STATE.explorer.variable = queryParams.var;
        }
        await renderExplorador();
        if (openedSingleDay) {
          scrollToTarget = document.getElementById('explorer-single-day-card');
        }
      } else if (route === 'records') {
        await renderRecords();
        // EVO-031 & EVO-048: Deep link a episodio, ranking, crónicas o extremos
        if (param === 'episodio' && subparam) {
          scrollToTarget = document.getElementById(`episode-${subparam}`) || document.getElementById(`episode-card-${subparam}`) || document.getElementById('extreme-episodes-section');
        } else if (param === 'episodios') {
          if (subparam && ['heatwave', 'coldwave', 'wet_spell', 'dry_spell', 'foehn_spell'].includes(subparam)) {
            STATE.episodes.filterType = subparam;
            const btn = document.querySelector(`.episodes-filter-btn[data-type="${subparam}"]`);
            if (btn) btn.click();
          }
          scrollToTarget = document.getElementById('extreme-episodes-section');
        } else if (param === 'rankings') {
          if (subparam) {
            STATE.recordsRankingKey = subparam;
            const sel = document.getElementById('select-ranking-cat');
            if (sel) {
              sel.value = subparam;
              sel.dispatchEvent(new Event('change'));
            }
          }
          scrollToTarget = document.getElementById('sec-rankings') || document.getElementById('ranking-table-body')?.closest('.section-block');
        } else if (param === 'absolutos') {
          scrollToTarget = document.getElementById('sec-abs-records');
        } else if (param === 'cronicas' || param === 'acontecimientos') {
          scrollToTarget = document.getElementById('sec-major-events');
        } else if (param === 'mensuales') {
          scrollToTarget = document.getElementById('sec-monthly-records');
        }
      } else if (route === 'comparativas') {
        await renderComparativas();
      } else if (route === 'metodologia') {
        await renderMetodologia();
      } else if (route === 'glosario') {
        await renderGlosario();
      }

      if (loadingEl) loadingEl.hidden = true;
      const activeSectionId = (route === 'cotidiano' || route === 'fiestas') ? 'view-cotidiano' : `view-${route}`;
      const activeSection = document.getElementById(activeSectionId);
      if (activeSection) {
        activeSection.hidden = false;
      }

      // MEJ-005: Actualizar dinámicamente document.title y metadatos SEO / Open Graph según la vista activa
      updateDocumentMetadata(route, param, subparam, idx);

      if (scrollToTarget) {
        setTimeout(() => {
          scrollToTarget.scrollIntoView({ behavior: getScrollBehavior(), block: 'center' });
          scrollToTarget.classList.add('table-row-highlight');
        }, 100);
      } else {
        window.scrollTo({ top: 0, behavior: getScrollBehavior() });
      }
    } catch (err) {
      console.error('Error al renderizar vista:', err);
      if (loadingEl) loadingEl.hidden = true;
      if (errorEl) {
        errorEl.hidden = false;
        errorEl.innerHTML = `<strong>Error al cargar los datos del almanaque:</strong> ${escapeHtml(err.message)}. Asegúrese de servir la aplicación desde un servidor web HTTP local o GitHub Pages.`;
      }
    }
  }

  /* ------------------------------------------------------------------------
   * EVO-021 (EVO-F): Registro de Service Worker, PWA y monitor offline
   * ------------------------------------------------------------------------ */
  function initServiceWorkerAndPWA() {
    // 1. Registro del Service Worker
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js')
          .then((reg) => {
            reg.onupdatefound = () => {
              const installingWorker = reg.installing;
              if (installingWorker) {
                installingWorker.onstatechange = () => {
                  if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
                    console.log('[MeteoRiotuerto PWA] Nueva versión disponible en segundo plano.');
                  }
                };
              }
            };
          })
          .catch((err) => {
            console.warn('[MeteoRiotuerto PWA] No se pudo registrar sw.js:', err);
          });
      });
    }

    // 2. Monitor de estado online / offline
    const badge = document.getElementById('offline-badge');
    const badgeText = document.getElementById('offline-badge-text');

    function updateOnlineStatus() {
      if (!badge) return;
      if (!navigator.onLine) {
        badge.classList.remove('online-restored');
        if (badgeText) badgeText.textContent = 'Modo sin conexión';
        badge.hidden = false;
      } else {
        if (!badge.hidden && !badge.classList.contains('online-restored')) {
          badge.classList.add('online-restored');
          if (badgeText) badgeText.textContent = 'Conectado';
          setTimeout(() => {
            badge.hidden = true;
            badge.classList.remove('online-restored');
          }, 3500);
        } else {
          badge.hidden = true;
        }
      }
    }

    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);
    updateOnlineStatus();

    // 3. Soporte de instalación como aplicación PWA (beforeinstallprompt)
    let deferredPrompt = null;
    const installBtn = document.getElementById('btn-pwa-install');

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      if (installBtn) {
        installBtn.hidden = false;
        installBtn.onclick = async () => {
          installBtn.hidden = true;
          if (deferredPrompt) {
            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            console.log('[MeteoRiotuerto PWA] Elección de instalación:', outcome);
            deferredPrompt = null;
          }
        };
      }
    });

    window.addEventListener('appinstalled', () => {
      if (installBtn) installBtn.hidden = true;
      deferredPrompt = null;
      console.log('[MeteoRiotuerto PWA] Aplicación instalada con éxito.');
    });
  }

  /* ------------------------------------------------------------------------
   * Conmutador de tema claro / oscuro
   * ------------------------------------------------------------------------ */
  function updateThemeButtonUI() {
    const icon = document.getElementById('theme-icon');
    const label = document.getElementById('theme-label');
    const mobileIcon = document.getElementById('mobile-theme-icon');
    if (STATE.theme === 'dark') {
      if (icon) icon.textContent = '☀';
      if (label) label.textContent = 'Modo claro';
      if (mobileIcon) mobileIcon.textContent = '☀';
    } else {
      if (icon) icon.textContent = '☾';
      if (label) label.textContent = 'Modo oscuro';
      if (mobileIcon) mobileIcon.textContent = '☾';
    }
  }

  function toggleTheme() {
    STATE.theme = STATE.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', STATE.theme);
    try {
      localStorage.setItem('mr-theme', STATE.theme);
    } catch (e) {}
    updateThemeButtonUI();
    // Re-renderizar la ruta actual para actualizar los colores de los lienzos de Chart.js
    handleRouteChange();
  }

  /* ------------------------------------------------------------------------
   * Inicialización al cargar el DOM
   * ------------------------------------------------------------------------ */
  document.addEventListener('DOMContentLoaded', () => {
    updateThemeButtonUI();
    initServiceWorkerAndPWA();
    document.getElementById('theme-toggle')?.addEventListener('click', toggleTheme);
    document.getElementById('mobile-theme-toggle')?.addEventListener('click', toggleTheme);

    // MEJ-011: Escuchar cambios dinámicos de tema del sistema operativo si no hay preferencia manual fijada
    try {
      const mediaDark = window.matchMedia('(prefers-color-scheme: dark)');
      if (mediaDark && mediaDark.addEventListener) {
        mediaDark.addEventListener('change', (e) => {
          if (!localStorage.getItem('mr-theme')) {
            STATE.theme = e.matches ? 'dark' : 'light';
            document.documentElement.setAttribute('data-theme', STATE.theme);
            updateThemeButtonUI();
            handleRouteChange();
          }
        });
      }
    } catch (e) {}

    // INC-031: Gestión robusta de submenús desplegables (Almanaques anuales y Archivo y Análisis)
    // Elimina el problema de cierre accidental al mover el ratón con búfer de retardo (hover bridge y timer)
    document.querySelectorAll('#main-nav .nav-item-dropdown').forEach((dropdown) => {
      const trigger = dropdown.querySelector('.nav-dropdown-trigger');
      const menu = dropdown.querySelector('.nav-dropdown-menu');
      if (!trigger || !menu) return;

      let closeTimer = null;

      const openDropdown = () => {
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
        dropdown.classList.add('is-open');
        menu.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
      };

      const closeDropdown = (immediate = false) => {
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
        if (immediate) {
          dropdown.classList.remove('is-open');
          menu.classList.remove('is-open');
          trigger.setAttribute('aria-expanded', 'false');
        } else {
          // Búfer de cortesía de 280 ms para permitir desplazamiento diagonal cómodo del ratón
          closeTimer = setTimeout(() => {
            dropdown.classList.remove('is-open');
            menu.classList.remove('is-open');
            trigger.setAttribute('aria-expanded', 'false');
          }, 280);
        }
      };

      dropdown.addEventListener('mouseenter', openDropdown);
      dropdown.addEventListener('mouseleave', () => closeDropdown(false));
      menu.addEventListener('mouseenter', openDropdown);
      menu.addEventListener('mouseleave', () => closeDropdown(false));

      // En escritorio, permitir alternar con clic en el disparador
      trigger.addEventListener('click', (e) => {
        if (window.innerWidth > 768) {
          const isOpen = dropdown.classList.contains('is-open');
          if (isOpen) {
            closeDropdown(true);
          } else {
            openDropdown();
          }
        }
      });

      // Teclado: Escape cierra el submenú y devuelve el foco
      dropdown.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && dropdown.classList.contains('is-open')) {
          e.stopPropagation();
          closeDropdown(true);
          trigger.focus();
        }
      });
    });

    // Cerrar desplegables de escritorio al hacer clic fuera
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#main-nav .nav-item-dropdown')) {
        document.querySelectorAll('#main-nav .nav-item-dropdown.is-open, #main-nav .nav-dropdown-menu.is-open').forEach((el) => {
          el.classList.remove('is-open');
        });
        document.querySelectorAll('#main-nav .nav-dropdown-trigger[aria-expanded="true"]').forEach((trig) => {
          trig.setAttribute('aria-expanded', 'false');
        });
      }
    });

    // Menú de navegación accesible para dispositivos móviles
    const navToggle = document.getElementById('nav-toggle');
    const mainNav = document.getElementById('main-nav');
    if (navToggle && mainNav) {
      navToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = mainNav.classList.toggle('nav-open');
        navToggle.setAttribute('aria-expanded', String(isOpen));
        navToggle.classList.toggle('active', isOpen);
      });

      // Cerrar menú al hacer clic en cualquier enlace (incluyendo submenús de pilares)
      mainNav.querySelectorAll('.nav-link, .nav-dropdown-link').forEach((link) => {
        link.addEventListener('click', () => {
          if (mainNav.classList.contains('nav-open')) {
            mainNav.classList.remove('nav-open');
            navToggle.setAttribute('aria-expanded', 'false');
            navToggle.classList.remove('active');
          }
          // Cerrar también cualquier desplegable de escritorio abierto
          document.querySelectorAll('#main-nav .nav-item-dropdown.is-open, #main-nav .nav-dropdown-menu.is-open').forEach((el) => {
            el.classList.remove('is-open');
          });
          document.querySelectorAll('#main-nav .nav-dropdown-trigger[aria-expanded="true"]').forEach((trig) => {
            trig.setAttribute('aria-expanded', 'false');
          });
        });
      });

      // Cerrar menú al hacer clic fuera
      document.addEventListener('click', (e) => {
        if (mainNav.classList.contains('nav-open') && !mainNav.contains(e.target) && !navToggle.contains(e.target)) {
          mainNav.classList.remove('nav-open');
          navToggle.setAttribute('aria-expanded', 'false');
          navToggle.classList.remove('active');
        }
      });

      // Cerrar menú con la tecla Escape
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && mainNav.classList.contains('nav-open')) {
          mainNav.classList.remove('nav-open');
          navToggle.setAttribute('aria-expanded', 'false');
          navToggle.classList.remove('active');
          navToggle.focus();
        }
      });
    }

    window.addEventListener('hashchange', handleRouteChange);

    // Cerrar modal interactivo de términos
    document.getElementById('modal-term-close')?.addEventListener('click', closeTermModal);
    document.getElementById('term-modal-backdrop')?.addEventListener('click', closeTermModal);

    // Escuchar clics globales en accesos directos con scroll suave y términos contextuales
    document.addEventListener('click', (e) => {
      // EVO-035: Delegación de eventos para exportar gráficos interactivos a imagen PNG con membrete oficial
      const exportBtn = e.target.closest('.btn-chart-export');
      if (exportBtn) {
        e.preventDefault();
        const canvasId = exportBtn.getAttribute('data-export-canvas');
        const customTitle = exportBtn.getAttribute('data-export-title');
        const origHtml = exportBtn.innerHTML;
        exportBtn.disabled = true;
        exportBtn.innerHTML = '<span>✓ Guardada!</span>';
        exportChartWithLetterhead(canvasId, customTitle).finally(() => {
          setTimeout(() => {
            exportBtn.innerHTML = origHtml;
            exportBtn.disabled = false;
          }, 1600);
        });
        return;
      }

      const scrollTrigger = e.target.closest('[data-scroll-to]');
      if (scrollTrigger) {
        const targetId = scrollTrigger.getAttribute('data-scroll-to');
        const targetEl = document.getElementById(targetId);
        if (targetEl && !targetEl.closest('.view-section[hidden]')) {
          e.preventDefault();
          const drawer = targetEl.querySelector('details.portada-drawer') || targetEl.closest('details.portada-drawer');
          if (drawer) drawer.open = true;
          targetEl.scrollIntoView({ behavior: getScrollBehavior(), block: 'start' });
          return;
        }
      }

      const termEl = e.target.closest('.glossary-term');
      if (termEl) {
        e.preventDefault();
        const termId = termEl.getAttribute('data-term');
        if (termId) openTermModal(termId);
        return;
      }
      const chipEl = e.target.closest('[data-open-term]');
      if (chipEl) {
        e.preventDefault();
        const termId = chipEl.getAttribute('data-open-term');
        if (termId) openTermModal(termId);
      }
    });

    // Tecla Escape para cerrar modales y atajos de teclado Alt + 1..5 (pilares) y Alt + Flecha Izq/Der
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeMonthlySheetModal();
        closeTermModal();
        if (mainNav && mainNav.classList.contains('nav-open')) {
          mainNav.classList.remove('nav-open');
          navToggle?.setAttribute('aria-expanded', 'false');
          navToggle?.classList.remove('active');
        }
        return;
      }

      // Atajos de navegación directa para los 5 pilares temáticos: Alt + 1..5 (EVO-030)
      if (e.altKey && ['1', '2', '3', '4', '5'].includes(e.key)) {
        const tag = (e.target && e.target.tagName) || '';
        if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
        e.preventDefault();
        if (e.key === '1') window.location.hash = '#portada';
        else if (e.key === '2') {
          const year = STATE.selectedYear || 2025;
          window.location.hash = `#almanaque/${year}`;
        }
        else if (e.key === '3') window.location.hash = '#records';
        else if (e.key === '4') window.location.hash = '#cotidiano';
        else if (e.key === '5') window.location.hash = '#explorador';
        return;
      }

      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      const tag = (e.target && e.target.tagName) || '';
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
      const { route } = parseHashRoute();
      if (route !== 'almanaque' || !STATE.cache.index) return;
      const years = STATE.cache.index.series_overview.years_available || [];
      const curIdx = years.indexOf(STATE.selectedYear);
      if (curIdx < 0) return;
      const targetIdx = e.key === 'ArrowLeft' ? curIdx - 1 : curIdx + 1;
      if (targetIdx >= 0 && targetIdx < years.length) {
        e.preventDefault();
        window.location.hash = `#almanaque/${years[targetIdx]}`;
      }
    });

    // EVO-037: Botón de compartir nativo con Web Share API o copiado al portapapeles
    const shareBtn = document.getElementById('btn-share-page');
    if (shareBtn) {
      shareBtn.addEventListener('click', async () => {
        const shareData = {
          title: document.title,
          text: document.querySelector('meta[name="description"]')?.getAttribute('content') || document.title,
          url: window.location.href,
        };
        const labelEl = document.getElementById('share-label');
        const origText = labelEl ? labelEl.textContent : 'Compartir';

        if (navigator.share) {
          try {
            await navigator.share(shareData);
            return;
          } catch (err) {
            if (err.name === 'AbortError') return;
          }
        }

        // Fallback: Copiar enlace al portapapeles
        try {
          await navigator.clipboard.writeText(window.location.href);
          if (labelEl) labelEl.textContent = '✓ ¡Copiado!';
          shareBtn.title = '¡Enlace copiado al portapapeles!';
          setTimeout(() => {
            if (labelEl) labelEl.textContent = origText;
            shareBtn.title = 'Compartir enlace';
          }, 2000);
        } catch (clipErr) {
          window.prompt('Copia este enlace para compartir:', window.location.href);
        }
      });
    }

    // EVO-035: Exposición en window para interoperabilidad, pruebas y consola
    window.renderChartExportBtn = renderChartExportBtn;
    window.exportChartWithLetterhead = exportChartWithLetterhead;
    // EVO-039: Exposición del sensor de frescura para pruebas y telemetría
    window.computeDataFreshness = computeDataFreshness;
    // EVO-040: Exposición del exportador de normales del quinquenio
    window.exportQuinquenniumToExcel = exportQuinquenniumToExcel;
    // EVO-038: Exposición de tablas accesibles para interoperabilidad y pruebas WCAG 2.2 AA
    window.renderChartAccessibleTable = renderChartAccessibleTable;
    window.getChartTitleForCanvas = getChartTitleForCanvas;
    // EVO-046: Exposición del generador de lámina de atlas para pruebas
    window.renderChartPlateFooter = renderChartPlateFooter;

    handleRouteChange();
  });
})();

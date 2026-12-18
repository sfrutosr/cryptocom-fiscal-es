/**
 * app.js
 * -----------------------------------------------------------------------------
 * Controlador principal de la interfaz de Crypto.com Fiscal ES.
 *
 * REGLA ESTRICTA DE PRIVACIDAD:
 * - Todo el procesamiento del CSV ocurre exclusivamente en la memoria RAM del navegador.
 * - NUNCA se escribe en localStorage ni sessionStorage salvo que el usuario pulse
 *   explícitamente el botón "Guardar sesión en este navegador".
 * - El botón "Limpiar datos" vacía toda la memoria y borra cualquier sesión guardada.
 */

import { runFifoAnalysis } from './fifoEngine.js';
import {
  TAX_BOXES,
  OP_CATEGORIES,
  formatEur,
  formatCrypto,
  formatDateUtc,
  buildRentaWebClipboardText,
  buildDetailedAuditCsv,
  buildDetailedAuditTxt,
} from './taxMapper.js';

const STORAGE_KEY = 'cdc_fiscal_es_session_v1';
const PAGE_SIZE = 50;

let fileIdCounter = 1;

/**
 * Estado exclusivo en memoria RAM.
 */
const state = {
  loadedFiles: [], // [{ id, fileName, csvText, rows }]
  dedupSkippedCount: 0,
  depositCostMode: 'zero',
  analysis: null,
  selectedYear: null,
  isSessionSaved: false,
  chartInstance: null,
  filters: {
    year: 'ALL',
    currency: 'ALL',
    category: 'ALL',
    taxBox: 'ALL',
    search: '',
  },
  currentPage: 1,
};

/**
 * Referencias a elementos del DOM.
 */
const dom = {
  uploadView: document.getElementById('upload-view'),
  dashboardView: document.getElementById('dashboard-view'),
  headerActions: document.getElementById('header-actions'),
  sessionSavedBadge: document.getElementById('session-saved-badge'),

  dropZone: document.getElementById('drop-zone'),
  globalDropOverlay: document.getElementById('global-drop-overlay'),
  fileInput: document.getElementById('csv-file-input'),
  fileInputTopbar: document.getElementById('csv-file-input-topbar'),
  btnAddCsvTopbar: document.getElementById('btn-add-csv-topbar'),
  btnLoadDemo: document.getElementById('btn-load-demo'),
  btnSaveSession: document.getElementById('btn-save-session'),
  btnClearData: document.getElementById('btn-clear-data'),

  fiscalYearPills: document.getElementById('fiscal-year-pills'),
  fiscalYearSelect: document.getElementById('fiscal-year-select'),
  loadedFilesList: document.getElementById('loaded-files-list'),
  loadedSummaryMeta: document.getElementById('loaded-summary-meta'),
  depositCostMode: document.getElementById('deposit-cost-mode'),

  alertsContainer: document.getElementById('alerts-container'),

  kpiFiatInvested: document.getElementById('kpi-fiat-invested'),
  kpiFiatInvestedSub: document.getElementById('kpi-fiat-invested-sub'),
  kpiPortfolioCost: document.getElementById('kpi-portfolio-cost'),
  kpiPortfolioCostSub: document.getElementById('kpi-portfolio-cost-sub'),
  kpiNetGainLoss: document.getElementById('kpi-net-gain-loss'),
  kpiNetGainLossSub: document.getElementById('kpi-net-gain-loss-sub'),
  kpiTotalRewards: document.getElementById('kpi-total-rewards'),
  kpiTotalRewardsSub: document.getElementById('kpi-total-rewards-sub'),

  currencySummaryTbody: document.getElementById('currency-summary-tbody'),
  currencySummaryTfoot: document.getElementById('currency-summary-tfoot'),

  rentaDisposalsTbody: document.getElementById('renta-disposals-tbody'),
  rentaDisposalsTfoot: document.getElementById('renta-disposals-tfoot'),
  renta0033Total: document.getElementById('renta-0033-total'),
  renta0033List: document.getElementById('renta-0033-list'),
  renta0304Total: document.getElementById('renta-0304-total'),
  renta0304List: document.getElementById('renta-0304-list'),

  btnCopyRenta: document.getElementById('btn-copy-renta'),
  btnExportPdf: document.getElementById('btn-export-pdf'),
  btnExportCsv: document.getElementById('btn-export-csv'),
  btnExportTxt: document.getElementById('btn-export-txt'),

  printYear: document.getElementById('print-year'),
  printGeneratedAt: document.getElementById('print-generated-at'),
  printOpsCount: document.getElementById('print-ops-count'),

  monthlyChartCanvas: document.getElementById('monthly-chart-canvas'),

  historyCountLabel: document.getElementById('history-count-label'),
  filterYear: document.getElementById('filter-year'),
  filterCurrency: document.getElementById('filter-currency'),
  filterCategory: document.getElementById('filter-category'),
  filterTaxbox: document.getElementById('filter-taxbox'),
  filterSearch: document.getElementById('filter-search'),
  btnResetFilters: document.getElementById('btn-reset-filters'),
  historyTbody: document.getElementById('history-tbody'),
  paginationInfo: document.getElementById('pagination-info'),
  btnPrevPage: document.getElementById('btn-prev-page'),
  btnNextPage: document.getElementById('btn-next-page'),

  fifoModal: document.getElementById('fifo-modal'),
  fifoModalTitle: document.getElementById('fifo-modal-title'),
  fifoModalSubtitle: document.getElementById('fifo-modal-subtitle'),
  fifoModalBody: document.getElementById('fifo-modal-body'),
  btnCloseModal: document.getElementById('btn-close-modal'),

  toast: document.getElementById('toast'),
  toastDot: document.getElementById('toast-dot'),
  toastMessage: document.getElementById('toast-message'),
};

/**
 * Escapa texto para evitar inyección HTML al renderizar campos procedentes del CSV.
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Muestra un toast temporal en pantalla.
 */
let toastTimer = null;
function showToast(message, variant = 'success') {
  const colors = {
    success: 'bg-emerald-400',
    info: 'bg-sky-400',
    warning: 'bg-amber-400',
    error: 'bg-rose-400',
  };
  dom.toastDot.className = `w-2 h-2 rounded-full ${colors[variant] || colors.info}`;
  dom.toastMessage.textContent = message;
  dom.toast.classList.remove('hidden');
  dom.toast.classList.add('flex');

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    dom.toast.classList.add('hidden');
    dom.toast.classList.remove('flex');
  }, 3800);
}

/**
 * CSV de demostración realista de Crypto.com (2024–2026) para pruebas inmediatas.
 */
const DEMO_CSV_DATA = `Timestamp (UTC),Transaction Description,Currency,Amount,To Currency,To Amount,Native Currency,Native Amount,Native Amount (in USD),Transaction Kind,Transaction Hash
2026-04-12 10:15:00,Sell BTC -> EUR,BTC,-0.01500000,EUR,1380.00,EUR,1380.00,1490.40,crypto_viban_exchange,0x99a1demo20260412
2026-03-18 08:00:00,Crypto Earn Interest,ETH,0.01450000,,,EUR,46.40,50.11,crypto_earn_interest_paid,
2026-02-21 16:40:22,Card Cashback,CRO,145.50000000,,,EUR,24.74,26.72,referral_card_cashback,
2026-01-15 11:05:10,Buy BTC,BTC,0.01200000,,,EUR,1020.00,1101.60,crypto_purchase,
2025-11-28 19:22:45,CRO -> BTC,CRO,-3500.00000000,BTC,0.00680000,EUR,595.00,642.60,crypto_exchange,0x88b2demo20251128
2025-10-14 09:30:00,Mystery Box Drop (Ejemplo desconocido),CRO,25.00000000,,,EUR,4.25,4.59,super_mystery_drop_v2,
2025-09-20 14:10:00,Sell ETH -> EUR,ETH,-0.25000000,EUR,825.00,EUR,825.00,891.00,crypto_viban_exchange,0x77c3demo20250920
2025-08-15 08:00:00,CRO Stake Rewards,CRO,220.00000000,,,EUR,35.20,38.02,mco_stake_reward,
2025-07-09 12:15:33,Card Rebate: Spotify,CRO,78.50000000,,,EUR,12.56,13.56,reimbursement,
2025-06-12 08:00:00,Crypto Earn Interest,BTC,0.00065000,,,EUR,52.00,56.16,crypto_earn_interest_paid,
2025-05-03 17:44:10,ETH -> SOL,ETH,-0.15000000,SOL,3.20000000,EUR,480.00,518.40,crypto_exchange,0x66d4demo20250503
2025-04-18 10:20:00,Card Cashback,CRO,180.00000000,,,EUR,27.00,29.16,referral_card_cashback,
2025-03-11 09:05:00,Buy ETH (EUR Wallet),EUR,-900.00,ETH,0.30000000,EUR,900.00,972.00,viban_purchase,
2025-02-19 15:00:00,Withdraw SOL to Phantom,SOL,-0.50000000,,,EUR,75.00,81.00,crypto_withdrawal,0x55e5demo20250219
2025-01-10 11:30:00,Buy BTC,BTC,0.02000000,,,EUR,1560.00,1684.80,crypto_purchase,
2024-11-22 18:10:00,Sell BTC -> EUR,BTC,-0.01000000,EUR,790.00,EUR,790.00,853.20,crypto_viban_exchange,0x44f6demo20241122
2024-10-05 08:00:00,Crypto Earn Interest,ETH,0.01100000,,,EUR,28.60,30.89,crypto_earn_interest_paid,
2024-08-19 13:45:00,CRO -> SOL,CRO,-2000.00000000,SOL,1.80000000,EUR,230.00,248.40,crypto_exchange,0x33a7demo20240819
2024-07-02 08:00:00,CRO Stake Rewards,CRO,310.00000000,,,EUR,31.00,33.48,mco_stake_reward,
2024-05-14 20:15:00,Card Cashback,CRO,260.00000000,,,EUR,28.60,30.89,referral_card_cashback,
2024-04-08 09:00:00,Referral Bonus,CRO,200.00000000,,,EUR,25.00,27.00,referral_bonus,
2024-03-15 14:22:10,Buy ETH,ETH,0.50000000,,,EUR,1450.00,1566.00,crypto_purchase,
2024-02-10 10:00:00,Buy CRO,CRO,7000.00000000,,,EUR,630.00,680.40,viban_purchase,
2024-01-20 12:30:00,Deposit BTC from Ledger,BTC,0.00500000,,,EUR,195.00,210.60,crypto_deposit,0x22b8demo20240120
2024-01-05 09:12:00,Buy BTC,BTC,0.03000000,,,EUR,1200.00,1296.00,crypto_purchase,`;

/**
 * Parsea y valida un único archivo CSV de Crypto.com con PapaParse en memoria.
 */
function parseSingleCsvText(csvText, fileName) {
  if (!window.Papa) {
    return { ok: false, error: 'PapaParse no se cargó correctamente desde el CDN.' };
  }

  const parsed = window.Papa.parse(csvText, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });

  if (parsed.errors && parsed.errors.length > 0 && (!parsed.data || parsed.data.length === 0)) {
    return { ok: false, error: `Error al leer «${fileName}»: ${parsed.errors[0].message}` };
  }

  const fields = parsed.meta?.fields || [];
  const hasTimestamp =
    fields.includes('Timestamp (UTC)') || fields.includes('Timestamp') || fields.includes('Date');
  const hasKind = fields.includes('Transaction Kind');

  if (!hasTimestamp || !hasKind) {
    return {
      ok: false,
      error: `«${fileName}» no parece un extracto CSV estándar de Crypto.com (faltan Timestamp (UTC) o Transaction Kind).`,
    };
  }

  return { ok: true, rows: parsed.data };
}

/**
 * Construye una huella determinista de una fila CSV para detectar duplicados
 * cuando el usuario sube varios archivos con fechas solapadas.
 */
function getRowFingerprint(row) {
  const keys = [
    'Timestamp (UTC)',
    'Timestamp',
    'Date',
    'Transaction Kind',
    'Currency',
    'Amount',
    'To Currency',
    'To Amount',
    'Native Currency',
    'Native Amount',
    'Transaction Hash',
    'Transaction Description',
  ];
  return keys.map((k) => String(row?.[k] ?? '').trim()).join('|');
}

/**
 * Combina las filas de múltiples CSV cargados en memoria eliminando filas duplicadas
 * por solapamiento entre archivos (preservando filas genuinamente repetidas dentro de un mismo archivo).
 */
function mergeLoadedFilesRows(files) {
  const globalSeen = new Set();
  const mergedRows = [];
  let dedupSkippedCount = 0;

  for (const fileEntry of files) {
    const localCounts = new Map();
    for (const row of fileEntry.rows) {
      const hasValues = Object.values(row || {}).some((v) => String(v ?? '').trim() !== '');
      if (!hasValues) continue;

      const fp = getRowFingerprint(row);
      const occurrence = localCounts.get(fp) || 0;
      localCounts.set(fp, occurrence + 1);

      const dedupKey = `${fp}#${occurrence}`;
      if (globalSeen.has(dedupKey)) {
        dedupSkippedCount += 1;
      } else {
        globalSeen.add(dedupKey);
        mergedRows.push(row);
      }
    }
  }

  return { mergedRows, dedupSkippedCount };
}

/**
 * Recalcula el motor FIFO combinando todos los archivos CSV cargados en memoria.
 */
function recomputeFromMemory(options = {}) {
  if (state.loadedFiles.length === 0) {
    state.analysis = null;
    state.selectedYear = null;
    state.dedupSkippedCount = 0;
    if (state.chartInstance) {
      state.chartInstance.destroy();
      state.chartInstance = null;
    }
    showUploadView();
    return false;
  }

  const { mergedRows, dedupSkippedCount } = mergeLoadedFilesRows(state.loadedFiles);
  const analysis = runFifoAnalysis(mergedRows, {
    depositCostMode: state.depositCostMode,
  });

  if (analysis.isEmpty) {
    showToast('No se encontraron transacciones válidas en los archivos CSV cargados.', 'warning');
    return false;
  }

  state.analysis = analysis;
  state.dedupSkippedCount = dedupSkippedCount;

  // Mantener el año seleccionado si sigue existiendo y keepYear está activo; si no, ir al último año
  if (!options.keepYear || !analysis.years.includes(state.selectedYear)) {
    state.selectedYear = analysis.years[analysis.years.length - 1];
  }

  if (options.resetFilters !== false) {
    state.filters.year = String(state.selectedYear);
    state.filters.currency = 'ALL';
    state.filters.category = 'ALL';
    state.filters.taxBox = 'ALL';
    state.filters.search = '';
    state.currentPage = 1;
  }

  showDashboardView();
  renderAll();
  return true;
}

/**
 * Añade (o reemplaza) uno o varios archivos CSV en memoria y recalcula el análisis FIFO.
 */
function addCsvEntries(entries, options = {}) {
  const replace = Boolean(options.replace);
  const nextFiles = replace ? [] : [...state.loadedFiles];
  let addedCount = 0;
  let skippedIdenticalCount = 0;
  const errors = [];

  for (const entry of entries) {
    const { fileName, csvText } = entry;
    const isAlreadyLoaded = nextFiles.some(
      (f) => f.fileName === fileName && f.csvText === csvText
    );
    if (isAlreadyLoaded) {
      skippedIdenticalCount += 1;
      continue;
    }

    const parsed = parseSingleCsvText(csvText, fileName);
    if (!parsed.ok) {
      errors.push(parsed.error);
      continue;
    }

    nextFiles.push({
      id: fileIdCounter++,
      fileName,
      csvText,
      rows: parsed.rows,
    });
    addedCount += 1;
  }

  if (errors.length > 0 && addedCount === 0) {
    showToast(errors[0], 'error');
    return { ok: false, addedCount: 0, skippedIdenticalCount, errors };
  }

  if (addedCount === 0 && skippedIdenticalCount > 0) {
    showToast('Ese archivo CSV ya estaba cargado exactamente igual.', 'info');
    return { ok: false, addedCount: 0, skippedIdenticalCount, errors };
  }

  state.loadedFiles = nextFiles;
  const ok = recomputeFromMemory({
    keepYear: Boolean(options.keepYear),
    resetFilters: options.resetFilters !== false,
  });

  if (ok && errors.length > 0) {
    showToast(`Cargados ${addedCount} archivo(s). Aviso: ${errors[0]}`, 'warning');
  }

  return { ok, addedCount, skippedIdenticalCount, errors };
}

/**
 * Elimina un archivo CSV concreto de la memoria y recalcula FIFO con los restantes.
 */
function removeLoadedFile(fileId) {
  const target = state.loadedFiles.find((f) => f.id === fileId);
  if (!target) return;

  state.loadedFiles = state.loadedFiles.filter((f) => f.id !== fileId);
  state.isSessionSaved = false;
  updateSessionSavedBadge();

  if (state.loadedFiles.length === 0) {
    recomputeFromMemory();
    showToast(`Archivo «${target.fileName}» eliminado. No quedan CSV cargados.`, 'info');
    return;
  }

  recomputeFromMemory({ keepYear: true, resetFilters: false });
  showToast(`Archivo «${target.fileName}» eliminado. FIFO recalculado.`, 'info');
}

function showDashboardView() {
  dom.uploadView.classList.add('hidden');
  dom.dashboardView.classList.remove('hidden');
  dom.headerActions.classList.remove('hidden');
  dom.headerActions.classList.add('flex');
  updateSessionSavedBadge();
}

function showUploadView() {
  dom.dashboardView.classList.add('hidden');
  dom.uploadView.classList.remove('hidden');
  dom.headerActions.classList.add('hidden');
  dom.headerActions.classList.remove('flex');
  updateSessionSavedBadge();
}

function updateSessionSavedBadge() {
  if (state.isSessionSaved) {
    dom.sessionSavedBadge.classList.remove('hidden');
    dom.sessionSavedBadge.classList.add('inline-flex');
  } else {
    dom.sessionSavedBadge.classList.add('hidden');
    dom.sessionSavedBadge.classList.remove('inline-flex');
  }
}

/**
 * Renderizado completo del dashboard.
 */
function renderAll() {
  if (!state.analysis || !state.selectedYear) return;

  const year = state.selectedYear;
  const yearData = state.analysis.byYear[year];
  if (!yearData) return;

  // Actualizar etiquetas dinámicas del año seleccionado
  document.querySelectorAll('.js-year-label').forEach((el) => {
    el.textContent = String(year);
  });

  renderYearSelectors();
  renderMetaInfo();
  renderAlerts();
  renderKpis(yearData);
  renderCurrencySummaryTable(yearData);
  renderRentaWebSection(yearData);
  renderMonthlyChart(yearData);
  populateHistoryFilters();
  renderHistoryTable();
  updatePrintReportMetadata();
}

/**
 * Actualiza los metadatos dinámicos de la cabecera exclusiva para impresión / PDF.
 */
function updatePrintReportMetadata() {
  if (!state.analysis || !state.selectedYear) return;
  const year = state.selectedYear;
  const totalOps = state.analysis.totals.totalOperations;
  const yearOps = state.analysis.operations.filter((op) => op.year === year).length;

  if (dom.printYear) {
    dom.printYear.textContent = String(year);
  }
  if (dom.printGeneratedAt) {
    dom.printGeneratedAt.textContent = new Date().toLocaleString('es-ES', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  }
  if (dom.printOpsCount) {
    dom.printOpsCount.textContent =
      state.analysis.years.length > 1
        ? `${yearOps} en ${year} (${totalOps} totales en FIFO)`
        : String(totalOps);
  }
}

function renderYearSelectors() {
  const years = state.analysis.years;
  const selected = state.selectedYear;

  dom.fiscalYearSelect.innerHTML = years
    .map(
      (y) =>
        `<option value="${y}" ${y === selected ? 'selected' : ''}>${y}</option>`
    )
    .join('');

  dom.fiscalYearPills.innerHTML = years
    .map((y) => {
      const active = y === selected;
      const cls = active
        ? 'bg-sky-600 text-white border-sky-500 shadow-sm shadow-sky-600/30'
        : 'bg-surface-850 text-slate-300 border-slate-700 hover:bg-slate-800 hover:text-white';
      return `<button type="button" data-year="${y}" class="js-year-pill px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${cls}">${y}</button>`;
    })
    .join('');

  dom.fiscalYearPills.querySelectorAll('.js-year-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextYear = Number(btn.dataset.year);
      selectFiscalYear(nextYear);
    });
  });
}

function selectFiscalYear(year) {
  if (!state.analysis || !state.analysis.byYear[year]) return;
  state.selectedYear = year;
  state.filters.year = String(year);
  state.currentPage = 1;
  renderAll();
}

function renderMetaInfo() {
  const totalOps = state.analysis.totals.totalOperations;
  const totalCoins = state.analysis.currencies.length;
  const yearSpan =
    state.analysis.years.length > 1
      ? `${state.analysis.years[0]}–${state.analysis.years[state.analysis.years.length - 1]}`
      : String(state.analysis.years[0]);

  const dedupPart =
    state.dedupSkippedCount > 0
      ? ` · ${state.dedupSkippedCount} duplicado(s) omitidos`
      : '';

  dom.loadedSummaryMeta.textContent = `${totalOps} operaciones válidas · ${totalCoins} criptomonedas · Periodo ${yearSpan}${dedupPart}`;

  dom.loadedFilesList.innerHTML = state.loadedFiles
    .map(
      (f) => `
      <span class="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg text-xs bg-surface-850 border border-slate-700/80 text-slate-200">
        <span class="font-mono text-[11px] truncate max-w-[220px]" title="${escapeHtml(f.fileName)}">${escapeHtml(f.fileName)}</span>
        <span class="text-[10px] text-slate-400 num-tabular">(${f.rows.length})</span>
        <button
          type="button"
          data-remove-file-id="${f.id}"
          class="js-remove-file ml-0.5 p-0.5 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-colors"
          title="Quitar este archivo CSV"
          aria-label="Quitar ${escapeHtml(f.fileName)}"
        >
          <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </span>
    `
    )
    .join('');

  dom.loadedFilesList.querySelectorAll('.js-remove-file').forEach((btn) => {
    btn.addEventListener('click', () => {
      removeLoadedFile(Number(btn.dataset.removeFileId));
    });
  });
}

/**
 * Renderiza avisos destacados (Transaction Kind desconocidos, lotes FIFO faltantes, no EUR, depósitos externos).
 */
function renderAlerts() {
  const alerts = [];
  const { unknownKinds, warnings } = state.analysis;

  // 1. Aviso destacado de Transaction Kind desconocidos ("Otros")
  if (unknownKinds.length > 0) {
    const itemsHtml = unknownKinds
      .map(
        (u) =>
          `<li class="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-yellow-500/15 last:border-0">
            <span class="font-mono text-xs text-yellow-200 font-semibold">${escapeHtml(u.kind)}</span>
            <span class="text-xs text-yellow-100/80">
              ${u.count} op. · ${formatEur(u.totalEur)} · Ej.: <em>${escapeHtml(u.sampleDescription)}</em>
            </span>
          </li>`
      )
      .join('');

    alerts.push(`
      <div class="rounded-xl bg-yellow-500/10 border border-yellow-500/35 p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div class="space-y-2 flex-1">
          <div class="flex items-center gap-2 text-yellow-300 font-semibold text-sm">
            <svg class="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
            </svg>
            <span>Se detectaron tipos de operación (<code class="font-mono">Transaction Kind</code>) desconocidos agrupados en «Otros»</span>
          </div>
          <p class="text-xs text-yellow-100/80">
            Estos movimientos no se han sumado automáticamente a ninguna casilla fiscal para evitar errores. Revísalos y añade su regla en <code class="font-mono text-yellow-200">taxMapper.js</code> si procede:
          </p>
          <ul class="bg-black/25 rounded-lg px-3 py-1.5 border border-yellow-500/20">${itemsHtml}</ul>
        </div>
        <button
          type="button"
          id="btn-filter-unknowns"
          class="shrink-0 self-start px-3 py-2 rounded-lg text-xs font-semibold bg-yellow-500/20 hover:bg-yellow-500/30 text-yellow-200 border border-yellow-500/40 transition-colors"
        >
          Ver «Otros» en historial
        </button>
      </div>
    `);
  }

  // 2. Aviso de ventas/permutas sin lotes FIFO suficientes
  const uncoveredInYear = warnings.uncoveredDisposals.filter((u) => u.year === state.selectedYear);
  if (uncoveredInYear.length > 0) {
    const coins = [...new Set(uncoveredInYear.map((u) => u.currency))].join(', ');
    alerts.push(`
      <div class="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 flex items-start gap-3">
        <svg class="w-5 h-5 text-rose-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <div class="text-xs text-rose-200/90 leading-relaxed">
          <strong class="text-rose-200">Historial FIFO incompleto en ${state.selectedYear} (${escapeHtml(coins)}):</strong>
          Hay ${uncoveredInYear.length} transmisión(es) que superan el saldo adquirido previamente en este CSV. Las unidades sin lote de compra se han imputado con coste de adquisición <strong>0,00 €</strong>. Exporta el historial completo desde el primer día o incorpora compras previas de otros exchanges.
        </div>
      </div>
    `);
  }

  // 3. Aviso de filas con Native Currency distinta de EUR
  if (warnings.nonEurRowsCount > 0) {
    alerts.push(`
      <div class="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-start gap-3">
        <svg class="w-5 h-5 text-amber-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <div class="text-xs text-amber-200/90 leading-relaxed">
          <strong>Moneda nativa distinta de EUR:</strong> Se detectaron ${warnings.nonEurRowsCount} filas cuya columna <code class="font-mono">Native Currency</code> no es <code>EUR</code>. Para declarar el IRPF en España, asegúrate de configurar EUR como moneda de visualización en la app de Crypto.com antes de exportar el CSV.
        </div>
      </div>
    `);
  }

  // 4. Nota informativa si hay depósitos o retiradas externas
  if (warnings.externalDepositsCount > 0 || warnings.externalWithdrawalsCount > 0) {
    const modeLabel =
      state.depositCostMode === 'native'
        ? 'valor de mercado en fecha de depósito (estimado)'
        : '0,00 € (criterio conservador hasta verificar factura/compra original)';
    alerts.push(`
      <div class="rounded-xl bg-sky-500/10 border border-sky-500/25 p-3.5 flex items-start gap-3">
        <svg class="w-5 h-5 text-sky-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <div class="text-xs text-sky-200/90 leading-relaxed">
          <strong>Transferencias externas detectadas</strong> (${warnings.externalDepositsCount} depósito(s), ${warnings.externalWithdrawalsCount} retirada(s)):
          No tributan como venta por sí mismas. Actualmente los depósitos externos se valoran en FIFO a <strong>${modeLabel}</strong> (puedes cambiarlo en el selector superior).
        </div>
      </div>
    `);
  }

  if (alerts.length === 0) {
    dom.alertsContainer.classList.add('hidden');
    dom.alertsContainer.innerHTML = '';
  } else {
    dom.alertsContainer.classList.remove('hidden');
    dom.alertsContainer.innerHTML = alerts.join('');

    const btnFilterUnknowns = document.getElementById('btn-filter-unknowns');
    if (btnFilterUnknowns) {
      btnFilterUnknowns.addEventListener('click', () => {
        state.filters.year = 'ALL';
        state.filters.category = 'UNKNOWN';
        state.filters.taxBox = 'ALL';
        state.filters.currency = 'ALL';
        state.filters.search = '';
        state.currentPage = 1;
        syncFilterInputs();
        renderHistoryTable();
        document.getElementById('history-section')?.scrollIntoView({ behavior: 'smooth' });
      });
    }
  }
}

/**
 * Renderiza las 4 tarjetas KPI superiores.
 */
function renderKpis(yearData) {
  const { kpis } = yearData;
  const totalPortfolioCurrent = state.analysis.totals.currentPortfolioCostBasisEur;

  dom.kpiFiatInvested.textContent = formatEur(state.analysis.totals.fiatInvestedAllTimeEur);
  dom.kpiFiatInvestedSub.textContent = `En ${yearData.year}: ${formatEur(kpis.fiatInvestedYearEur)} invertidos en fiat`;

  dom.kpiPortfolioCost.textContent = formatEur(totalPortfolioCurrent);
  dom.kpiPortfolioCostSub.textContent = `Al cierre de ${yearData.year}: ${formatEur(kpis.portfolioCostBasisEndOfYearEur)} coste FIFO`;

  const net = kpis.netGainLossYearEur;
  const sign = net > 0 ? '+' : '';
  dom.kpiNetGainLoss.textContent = `${sign}${formatEur(net)}`;
  dom.kpiNetGainLoss.className = `mt-2.5 text-2xl font-bold num-tabular ${
    net > 0 ? 'text-emerald-400' : net < 0 ? 'text-rose-400' : 'text-slate-200'
  }`;
  dom.kpiNetGainLossSub.textContent =
    yearData.rentaWeb.disposalsByCurrency.length > 0
      ? `${yearData.rentaWeb.disposalsByCurrency.length} moneda(s) transmitidas en ${yearData.year}`
      : `Sin transmisiones en ${yearData.year}`;

  dom.kpiTotalRewards.textContent = formatEur(kpis.totalRewardsYearEur);
  dom.kpiTotalRewardsSub.textContent = `0033: ${formatEur(kpis.box0033TotalEur)} · 0304: ${formatEur(kpis.box0304TotalEur)}`;
}

/**
 * Renderiza la Tabla de Resumen Desglosado por Moneda (en el año seleccionado).
 */
function renderCurrencySummaryTable(yearData) {
  const rows = yearData.currencySummaries;

  if (rows.length === 0) {
    dom.currencySummaryTbody.innerHTML = `
      <tr>
        <td colspan="8" class="py-10 text-center text-sm text-slate-400">
          No hay movimientos ni saldos de criptomonedas en el ejercicio ${yearData.year}.
        </td>
      </tr>
    `;
    dom.currencySummaryTfoot.innerHTML = '';
    return;
  }

  let sumBoughtEur = 0;
  let sumSoldEur = 0;
  let sumFifoCostEur = 0;
  let sumNetGainLossEur = 0;
  let sumRewardsEur = 0;

  dom.currencySummaryTbody.innerHTML = rows
    .map((c) => {
      sumBoughtEur += c.boughtEur;
      sumSoldEur += c.soldEur;
      sumFifoCostEur += c.fifoCostEur;
      sumNetGainLossEur += c.netGainLossEur;
      sumRewardsEur += c.totalRewardsEur;

      const netClass =
        c.netGainLossEur > 0.004
          ? 'text-emerald-400 font-semibold'
          : c.netGainLossEur < -0.004
            ? 'text-rose-400 font-semibold'
            : 'text-slate-400';
      const netPrefix = c.netGainLossEur > 0.004 ? '+' : '';

      const rewardDetailParts = [];
      if (Math.abs(c.earnInterestEur) > 0.004) {
        rewardDetailParts.push(`<span class="text-indigo-300">0033: ${formatEur(c.earnInterestEur)}</span>`);
      }
      if (Math.abs(c.generalRewardEur) > 0.004) {
        rewardDetailParts.push(`<span class="text-amber-300">0304: ${formatEur(c.generalRewardEur)}</span>`);
      }

      return `
        <tr class="hover:bg-slate-800/40 transition-colors">
          <td class="py-3.5 px-4">
            <div class="flex items-center gap-2.5">
              <div class="print-hide-avatar w-8 h-8 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center font-mono text-xs font-bold text-sky-300">
                ${escapeHtml(c.currency.slice(0, 4))}
              </div>
              <div>
                <div class="font-semibold text-white">${escapeHtml(c.currency)}</div>
                <div class="text-[11px] text-slate-500 num-tabular">
                  Coste final: ${formatEur(c.closingCostBasisEur)}
                </div>
              </div>
            </div>
          </td>
          <td class="py-3.5 px-4 text-right num-tabular text-slate-300">
            ${formatCrypto(c.openingBalance)}
          </td>
          <td class="py-3.5 px-4 text-right num-tabular text-white font-medium">
            ${formatCrypto(c.closingBalance)}
          </td>
          <td class="py-3.5 px-4 text-right num-tabular">
            <div class="text-slate-200">${formatEur(c.boughtEur)}</div>
            <div class="text-[11px] text-slate-500">${formatCrypto(c.boughtQty)} ${escapeHtml(c.currency)}</div>
          </td>
          <td class="py-3.5 px-4 text-right num-tabular">
            <div class="text-slate-200">${formatEur(c.soldEur)}</div>
            <div class="text-[11px] text-slate-500">${formatCrypto(c.soldQty)} ${escapeHtml(c.currency)}</div>
          </td>
          <td class="py-3.5 px-4 text-right num-tabular text-slate-300">
            ${c.disposalCount > 0 ? formatEur(c.fifoCostEur) : '<span class="text-slate-600">—</span>'}
          </td>
          <td class="py-3.5 px-4 text-right num-tabular ${netClass}">
            ${c.disposalCount > 0 ? `${netPrefix}${formatEur(c.netGainLossEur)}` : '<span class="text-slate-600 font-normal">—</span>'}
          </td>
          <td class="py-3.5 px-4 text-right num-tabular">
            <div class="${c.totalRewardsEur > 0 ? 'text-emerald-300 font-medium' : 'text-slate-500'}">
              ${Math.abs(c.totalRewardsEur) > 0.004 ? formatEur(c.totalRewardsEur) : '0,00 €'}
            </div>
            ${
              rewardDetailParts.length > 0
                ? `<div class="text-[10px] mt-0.5 flex flex-col items-end gap-0.5">${rewardDetailParts.join('')}</div>`
                : ''
            }
          </td>
        </tr>
      `;
    })
    .join('');

  const totalNetClass =
    sumNetGainLossEur > 0.004
      ? 'text-emerald-400'
      : sumNetGainLossEur < -0.004
        ? 'text-rose-400'
        : 'text-slate-200';
  const totalNetPrefix = sumNetGainLossEur > 0.004 ? '+' : '';

  dom.currencySummaryTfoot.innerHTML = `
    <tr>
      <td colspan="3" class="py-3.5 px-4 text-slate-300">TOTAL EJERCICIO ${yearData.year}</td>
      <td class="py-3.5 px-4 text-right num-tabular text-white">${formatEur(sumBoughtEur)}</td>
      <td class="py-3.5 px-4 text-right num-tabular text-white">${formatEur(sumSoldEur)}</td>
      <td class="py-3.5 px-4 text-right num-tabular text-slate-200">${formatEur(sumFifoCostEur)}</td>
      <td class="py-3.5 px-4 text-right num-tabular ${totalNetClass}">${totalNetPrefix}${formatEur(sumNetGainLossEur)}</td>
      <td class="py-3.5 px-4 text-right num-tabular text-emerald-300">${formatEur(sumRewardsEur)}</td>
    </tr>
  `;
}

/**
 * Renderiza el Bloque de Mapeo para el Borrador de Renta Web (AEAT - España).
 */
function renderRentaWebSection(yearData) {
  const rw = yearData.rentaWeb;

  // 1. Casillas 1800 / 1804 / 1806
  if (rw.disposalsByCurrency.length === 0) {
    dom.rentaDisposalsTbody.innerHTML = `
      <tr>
        <td colspan="5" class="py-6 px-4 text-center text-xs text-slate-400">
          No hay ventas ni permutas de criptomonedas en ${yearData.year}. No es necesario cumplimentar las casillas 1800–1806 para este extracto.
        </td>
      </tr>
    `;
    dom.rentaDisposalsTfoot.innerHTML = '';
  } else {
    dom.rentaDisposalsTbody.innerHTML = rw.disposalsByCurrency
      .map((item) => {
        const isPos = item.netGainLossEur >= 0;
        const netCls = isPos ? 'text-emerald-400' : 'text-rose-400';
        const sign = isPos ? '+' : '';
        return `
          <tr class="hover:bg-slate-800/40 transition-colors">
            <td class="py-3 px-4">
              <span class="inline-flex items-center gap-2 font-semibold text-white">
                <span class="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono text-xs">
                  ${escapeHtml(item.currency)}
                </span>
              </span>
            </td>
            <td class="py-3 px-4 text-right num-tabular text-xs text-slate-300">
              <div>${formatCrypto(item.soldQty)} ${escapeHtml(item.currency)}</div>
              <div class="text-slate-500">${item.operationsCount} transmisión(es)</div>
            </td>
            <td class="py-3 px-4 text-right num-tabular text-white font-medium">
              ${formatEur(item.transmissionEur)}
            </td>
            <td class="py-3 px-4 text-right num-tabular text-slate-200">
              ${formatEur(item.acquisitionFifoEur)}
            </td>
            <td class="py-3 px-4 text-right num-tabular font-semibold ${netCls}">
              ${sign}${formatEur(item.netGainLossEur)}
            </td>
          </tr>
        `;
      })
      .join('');

    const totalIsPos = rw.totalCapitalGainLossEur >= 0;
    const totalCls = totalIsPos ? 'text-emerald-400' : 'text-rose-400';
    const totalSign = totalIsPos ? '+' : '';

    dom.rentaDisposalsTfoot.innerHTML = `
      <tr>
        <td colspan="2" class="py-3 px-4 text-slate-300">TOTAL TRANSMISIONES (Base del Ahorro)</td>
        <td class="py-3 px-4 text-right num-tabular text-white">${formatEur(rw.totalTransmissionEur)}</td>
        <td class="py-3 px-4 text-right num-tabular text-slate-200">${formatEur(rw.totalAcquisitionEur)}</td>
        <td class="py-3 px-4 text-right num-tabular ${totalCls}">${totalSign}${formatEur(rw.totalCapitalGainLossEur)}</td>
      </tr>
    `;
  }

  const renderKindBreakdown = (byKind) => {
    if (!byKind || byKind.length === 0) return '';
    return `
      <div class="pt-2 mt-2 border-t border-slate-800/80 space-y-1">
        <div class="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
          Desglose por Transaction Kind
        </div>
        ${byKind
          .map((k) => {
            const cls = k.eur < 0 ? 'text-rose-300' : 'text-slate-300';
            return `
              <div class="flex items-center justify-between gap-2 text-[11px] px-1">
                <span class="font-mono text-slate-400 truncate" title="${escapeHtml(k.kind)}">
                  ${escapeHtml(k.kind)} <span class="text-slate-500">(${k.count})</span>
                </span>
                <span class="num-tabular ${cls} shrink-0">${formatEur(k.eur)}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  };

  // 2. Casilla 0033 (Base del Ahorro - Staking / Crypto Earn)
  dom.renta0033Total.textContent = formatEur(rw.box0033TotalEur);
  if (rw.box0033Items.length === 0) {
    dom.renta0033List.innerHTML = `<p class="text-slate-500 italic">Sin abonos de staking ni Crypto Earn en ${yearData.year}.</p>`;
  } else {
    dom.renta0033List.innerHTML =
      rw.box0033Items
        .map(
          (item) => `
          <div class="flex items-center justify-between py-1.5 px-2.5 rounded-md bg-surface-900/80 border border-slate-800/80">
            <div class="flex items-center gap-2">
              <span class="font-mono font-semibold text-indigo-300">${escapeHtml(item.currency)}</span>
              <span class="text-slate-400 num-tabular">${formatCrypto(item.qty)} ud. (${item.count} abonos)</span>
            </div>
            <span class="num-tabular font-semibold text-slate-200">${formatEur(item.eur)}</span>
          </div>
        `
        )
        .join('') + renderKindBreakdown(rw.box0033ByKind);
  }

  // 3. Casilla 0304 (Base General - Cashback / Referidos / Airdrops)
  dom.renta0304Total.textContent = formatEur(rw.box0304TotalEur);
  if (rw.box0304Items.length === 0) {
    dom.renta0304List.innerHTML = `<p class="text-slate-500 italic">Sin cashback ni recompensas promocionales en ${yearData.year}.</p>`;
  } else {
    dom.renta0304List.innerHTML =
      rw.box0304Items
        .map(
          (item) => `
          <div class="flex items-center justify-between py-1.5 px-2.5 rounded-md bg-surface-900/80 border border-slate-800/80">
            <div class="flex items-center gap-2">
              <span class="font-mono font-semibold text-amber-300">${escapeHtml(item.currency)}</span>
              <span class="text-slate-400 num-tabular">${formatCrypto(item.qty)} ud. (${item.count} abonos)</span>
            </div>
            <span class="num-tabular font-semibold text-slate-200">${formatEur(item.eur)}</span>
          </div>
        `
        )
        .join('') + renderKindBreakdown(rw.box0304ByKind);
  }
}

/**
 * Renderiza el gráfico mensual de Compras (Fiat EUR) frente a Recompensas/Rendimientos (EUR).
 */
function renderMonthlyChart(yearData) {
  if (!window.Chart) return;
  const { labels, purchasesEur, earnEur, generalRewardEur } = yearData.monthlyStats;

  if (state.chartInstance) {
    state.chartInstance.destroy();
    state.chartInstance = null;
  }

  const isDark = document.documentElement.classList.contains('dark');
  const legendColor = isDark ? '#cbd5e1' : '#0f172a';
  const tickColor = isDark ? '#94a3b8' : '#334155';
  const gridColorX = isDark ? 'rgba(51, 65, 85, 0.25)' : 'rgba(100, 116, 139, 0.22)';
  const gridColorY = isDark ? 'rgba(51, 65, 85, 0.35)' : 'rgba(100, 116, 139, 0.28)';
  const tooltipBg = isDark ? '#0f172a' : '#f4f7fa';
  const tooltipBorder = isDark ? '#334155' : '#94a3b8';
  const tooltipTitle = isDark ? '#f8fafc' : '#0b1220';
  const tooltipBody = isDark ? '#e2e8f0' : '#1e293b';

  const ctx = dom.monthlyChartCanvas.getContext('2d');
  state.chartInstance = new window.Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Compras Fiat (EUR)',
          data: purchasesEur.map((v) => Number(v.toFixed(2))),
          backgroundColor: isDark ? 'rgba(56, 189, 248, 0.75)' : 'rgba(2, 132, 199, 0.8)',
          borderColor: isDark ? 'rgba(56, 189, 248, 1)' : 'rgba(2, 132, 199, 1)',
          borderWidth: 1,
          borderRadius: 5,
          stack: 'purchases',
        },
        {
          label: 'Staking / Earn · Casilla 0033 (EUR)',
          data: earnEur.map((v) => Number(v.toFixed(2))),
          backgroundColor: isDark ? 'rgba(129, 140, 248, 0.85)' : 'rgba(79, 70, 229, 0.85)',
          borderColor: isDark ? 'rgba(129, 140, 248, 1)' : 'rgba(79, 70, 229, 1)',
          borderWidth: 1,
          borderRadius: 5,
          stack: 'rewards',
        },
        {
          label: 'Cashback / Referidos · Casilla 0304 (EUR)',
          data: generalRewardEur.map((v) => Number(v.toFixed(2))),
          backgroundColor: isDark ? 'rgba(251, 191, 36, 0.85)' : 'rgba(217, 119, 6, 0.85)',
          borderColor: isDark ? 'rgba(251, 191, 36, 1)' : 'rgba(217, 119, 6, 1)',
          borderWidth: 1,
          borderRadius: 5,
          stack: 'rewards',
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: 'index',
        intersect: false,
      },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: {
            color: legendColor,
            boxWidth: 12,
            boxHeight: 12,
            padding: 16,
            font: { family: 'Inter, sans-serif', size: 12 },
          },
        },
        tooltip: {
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          borderWidth: 1,
          titleColor: tooltipTitle,
          bodyColor: tooltipBody,
          padding: 10,
          callbacks: {
            label(context) {
              return ` ${context.dataset.label}: ${formatEur(context.parsed.y)}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { color: gridColorX },
          ticks: { color: tickColor, font: { size: 11 } },
        },
        y: {
          beginAtZero: true,
          grid: { color: gridColorY },
          ticks: {
            color: tickColor,
            font: { family: 'JetBrains Mono, monospace', size: 11 },
            callback(value) {
              return `${value} €`;
            },
          },
        },
      },
    },
  });
}

/**
 * Rellena los selectores dinámicos del historial de operaciones.
 */
function populateHistoryFilters() {
  const years = state.analysis.years;
  dom.filterYear.innerHTML =
    `<option value="ALL">Todos los años</option>` +
    years.map((y) => `<option value="${y}">Ejercicio ${y}</option>`).join('');

  const currencies = state.analysis.currencies;
  dom.filterCurrency.innerHTML =
    `<option value="ALL">Todas las monedas</option>` +
    currencies.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

  syncFilterInputs();
}

function syncFilterInputs() {
  dom.filterYear.value = state.filters.year;
  dom.filterCurrency.value = state.filters.currency;
  dom.filterCategory.value = state.filters.category;
  dom.filterTaxbox.value = state.filters.taxBox;
  dom.filterSearch.value = state.filters.search;
}

/**
 * Filtra y renderiza la tabla de historial de operaciones con paginación.
 */
function getFilteredOperations() {
  const { year, currency, category, taxBox, search } = state.filters;
  const q = search.trim().toLowerCase();

  return state.analysis.operations.filter((op) => {
    if (year !== 'ALL' && String(op.year) !== year) return false;
    if (
      currency !== 'ALL' &&
      op.currency !== currency &&
      op.toCurrency !== currency
    ) {
      return false;
    }
    if (category !== 'ALL' && op.category !== category) return false;
    if (taxBox !== 'ALL' && op.taxBox !== taxBox) return false;

    if (q) {
      const haystack = [
        op.description,
        op.currency,
        op.toCurrency,
        op.kind,
        op.hash,
        op.notes,
        formatDateUtc(op.date),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

function renderBaseBadge(taxBoxId) {
  const box = TAX_BOXES[taxBoxId] || TAX_BOXES.NONE;
  if (box.base === 'ahorro') {
    return `
      <div class="flex flex-col items-start gap-1">
        <span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/35">
          Base del Ahorro
        </span>
        <span class="font-mono text-[11px] text-slate-300">Casilla ${escapeHtml(box.code)}</span>
      </div>
    `;
  }
  if (box.base === 'general') {
    return `
      <div class="flex flex-col items-start gap-1">
        <span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/35">
          Base General
        </span>
        <span class="font-mono text-[11px] text-slate-300">Casilla ${escapeHtml(box.code)}</span>
      </div>
    `;
  }
  if (box.base === 'unknown') {
    return `
      <span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-yellow-500/20 text-yellow-300 border border-yellow-500/40">
        Revisar (Otros)
      </span>
    `;
  }
  return `<span class="text-xs text-slate-500">Sin imputación</span>`;
}

function renderHistoryTable() {
  const filtered = getFilteredOperations();
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (state.currentPage > totalPages) state.currentPage = totalPages;

  const startIdx = (state.currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  dom.historyCountLabel.textContent = `${total} de ${state.analysis.operations.length} operaciones`;
  dom.paginationInfo.textContent =
    total === 0
      ? 'Sin resultados'
      : `Mostrando ${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, total)} de ${total} · Página ${state.currentPage} de ${totalPages}`;

  dom.btnPrevPage.disabled = state.currentPage <= 1;
  dom.btnNextPage.disabled = state.currentPage >= totalPages;

  if (pageItems.length === 0) {
    dom.historyTbody.innerHTML = `
      <tr>
        <td colspan="7" class="py-10 text-center text-sm text-slate-400">
          Ninguna operación coincide con los filtros actuales.
        </td>
      </tr>
    `;
    return;
  }

  dom.historyTbody.innerHTML = pageItems
    .map((op) => {
      const catMeta = OP_CATEGORIES[op.category] || OP_CATEGORIES.UNKNOWN;
      let movementHtml = '';

      if (op.category === 'EXCHANGE') {
        movementHtml = `
          <div class="num-tabular text-xs">
            <span class="text-rose-300">-${formatCrypto(op.amount)} ${escapeHtml(op.currency)}</span>
            <span class="text-slate-500 mx-1">→</span>
            <span class="text-emerald-300">+${formatCrypto(op.toAmount)} ${escapeHtml(op.toCurrency)}</span>
          </div>
        `;
      } else if (op.category === 'SELL' || op.category === 'WITHDRAWAL' || op.category === 'REWARD_REVERT') {
        movementHtml = `
          <div class="num-tabular text-xs text-rose-300">
            -${formatCrypto(op.amount)} ${escapeHtml(op.currency)}
          </div>
        `;
      } else if (op.category === 'INTERNAL') {
        const sign = op.rawAmount < 0 ? '-' : '';
        movementHtml = `
          <div class="num-tabular text-xs text-slate-300">
            ${sign}${formatCrypto(op.amount)} ${escapeHtml(op.currency)}
          </div>
        `;
      } else {
        movementHtml = `
          <div class="num-tabular text-xs text-emerald-300">
            +${formatCrypto(op.amount)} ${escapeHtml(op.currency)}
          </div>
        `;
      }

      let fifoResultHtml = '<span class="text-slate-600">—</span>';
      if (op.isTaxableDisposal) {
        const isPos = op.gainLossEur >= 0;
        const cls = isPos ? 'text-emerald-400' : 'text-rose-400';
        const sign = isPos ? '+' : '';
        fifoResultHtml = `
          <div class="num-tabular font-semibold ${cls}">${sign}${formatEur(op.gainLossEur)}</div>
          <div class="text-[10px] text-slate-500 num-tabular">Coste FIFO: ${formatEur(op.fifoCostEur)}</div>
        `;
      } else if (op.taxBox === 'BOX_0033') {
        fifoResultHtml = `<div class="num-tabular text-indigo-300 font-medium">+${formatEur(op.eurValue)}</div>`;
      } else if (op.taxBox === 'BOX_0304') {
        const signed = op.category === 'REWARD_REVERT' ? -op.eurValue : op.eurValue;
        fifoResultHtml = `<div class="num-tabular text-amber-300 font-medium">${signed >= 0 ? '+' : ''}${formatEur(signed)}</div>`;
      }

      return `
        <tr class="hover:bg-slate-800/40 transition-colors">
          <td class="py-3 px-4 whitespace-nowrap num-tabular text-xs text-slate-300">
            ${escapeHtml(formatDateUtc(op.date))}
          </td>
          <td class="py-3 px-4">
            <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${catMeta.badgeClass}">
              ${escapeHtml(catMeta.label)}
            </span>
            <div class="font-mono text-[10px] text-slate-500 mt-1">${escapeHtml(op.kind)}</div>
          </td>
          <td class="py-3 px-4">
            ${movementHtml}
            <div class="text-[11px] text-slate-400 truncate max-w-[260px]" title="${escapeHtml(op.description)}">
              ${escapeHtml(op.description || '—')}
            </div>
          </td>
          <td class="py-3 px-4 text-right whitespace-nowrap num-tabular text-slate-200">
            ${formatEur(op.eurValue)}
          </td>
          <td class="py-3 px-4 whitespace-nowrap">
            ${renderBaseBadge(op.taxBox)}
          </td>
          <td class="py-3 px-4 text-right whitespace-nowrap">
            ${fifoResultHtml}
          </td>
          <td class="py-3 px-4 text-right whitespace-nowrap">
            <button
              type="button"
              data-op-id="${op.id}"
              class="js-open-fifo-modal px-2.5 py-1 rounded-md text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 transition-colors"
            >
              ${op.isTaxableDisposal ? 'Lotes FIFO' : 'Inspeccionar'}
            </button>
          </td>
        </tr>
      `;
    })
    .join('');

  dom.historyTbody.querySelectorAll('.js-open-fifo-modal').forEach((btn) => {
    btn.addEventListener('click', () => {
      const opId = Number(btn.dataset.opId);
      const op = state.analysis.operations.find((item) => item.id === opId);
      if (op) openFifoModal(op);
    });
  });
}

/**
 * Abre el modal con el desglose completo y lotes FIFO de una operación.
 */
function openFifoModal(op) {
  const catMeta = OP_CATEGORIES[op.category] || OP_CATEGORIES.UNKNOWN;
  const boxMeta = TAX_BOXES[op.taxBox] || TAX_BOXES.NONE;

  dom.fifoModalTitle.textContent = `${catMeta.label} · ${op.currency}${op.toCurrency && op.category === 'EXCHANGE' ? ` → ${op.toCurrency}` : ''}`;
  dom.fifoModalSubtitle.textContent = `${formatDateUtc(op.date)} UTC · Kind: ${op.kind}`;

  let lotsSectionHtml = '';
  if (op.isTaxableDisposal) {
    const isPos = op.gainLossEur >= 0;
    const lotsRows = (op.matchedLots || [])
      .map(
        (lot) => `
        <tr class="border-t border-slate-800 text-xs">
          <td class="py-2 px-3 num-tabular text-slate-300">${escapeHtml(formatDateUtc(lot.acquiredDate))}</td>
          <td class="py-2 px-3 text-slate-300">${escapeHtml(lot.source)}</td>
          <td class="py-2 px-3 text-right num-tabular text-slate-200">${formatCrypto(lot.qty)}</td>
          <td class="py-2 px-3 text-right num-tabular text-slate-400">${formatEur(lot.unitCostEur)}</td>
          <td class="py-2 px-3 text-right num-tabular text-white font-medium">${formatEur(lot.costEur)}</td>
        </tr>
      `
      )
      .join('');

    lotsSectionHtml = `
      <div class="grid grid-cols-3 gap-3">
        <div class="p-3 rounded-lg bg-surface-850 border border-slate-800">
          <div class="text-[11px] text-slate-400">Valor transmisión (1804)</div>
          <div class="text-base font-bold text-white num-tabular mt-0.5">${formatEur(op.transmissionValueEur)}</div>
        </div>
        <div class="p-3 rounded-lg bg-surface-850 border border-slate-800">
          <div class="text-[11px] text-slate-400">Coste FIFO (1806)</div>
          <div class="text-base font-bold text-slate-200 num-tabular mt-0.5">${formatEur(op.fifoCostEur)}</div>
        </div>
        <div class="p-3 rounded-lg bg-surface-850 border border-slate-800">
          <div class="text-[11px] text-slate-400">Resultado neto</div>
          <div class="text-base font-bold num-tabular mt-0.5 ${isPos ? 'text-emerald-400' : 'text-rose-400'}">
            ${isPos ? '+' : ''}${formatEur(op.gainLossEur)}
          </div>
        </div>
      </div>

      <div class="rounded-xl border border-slate-800 overflow-hidden">
        <div class="px-3 py-2 bg-surface-850 text-xs font-semibold text-slate-300">
          Lotes FIFO consumidos (${op.matchedLots.length})
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="text-[10px] uppercase text-slate-500 bg-surface-900">
                <th class="py-2 px-3">Fecha adquisición</th>
                <th class="py-2 px-3">Origen</th>
                <th class="py-2 px-3 text-right">Unidades</th>
                <th class="py-2 px-3 text-right">Coste unit.</th>
                <th class="py-2 px-3 text-right">Coste imputado</th>
              </tr>
            </thead>
            <tbody>
              ${lotsRows || `<tr><td colspan="5" class="py-3 px-3 text-xs text-slate-500 text-center">Sin lotes previos encontrados.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
      ${
        op.uncoveredQty > 1e-10
          ? `<div class="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              <strong>Atención:</strong> Faltaron ${formatCrypto(op.uncoveredQty)} ${escapeHtml(op.currency)} en el historial previo del CSV (imputadas a coste 0,00 €).
            </div>`
          : ''
      }
    `;
  }

  dom.fifoModalBody.innerHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
      <div class="p-3 rounded-lg bg-surface-850 border border-slate-800 space-y-1">
        <div class="text-slate-400">Descripción CSV</div>
        <div class="text-slate-100 font-medium">${escapeHtml(op.description || '—')}</div>
      </div>
      <div class="p-3 rounded-lg bg-surface-850 border border-slate-800 space-y-1">
        <div class="text-slate-400">Imputación AEAT</div>
        <div class="text-slate-100 font-medium">${escapeHtml(boxMeta.baseLabel)} · Casilla ${escapeHtml(boxMeta.code)}</div>
      </div>
      <div class="p-3 rounded-lg bg-surface-850 border border-slate-800 space-y-1">
        <div class="text-slate-400">Valor de mercado (Nativo)</div>
        <div class="text-slate-100 num-tabular font-medium">${formatEur(op.eurValue)} (${escapeHtml(op.nativeCurrency)})</div>
      </div>
      <div class="p-3 rounded-lg bg-surface-850 border border-slate-800 space-y-1">
        <div class="text-slate-400">Transaction Hash</div>
        <div class="text-slate-300 font-mono break-all text-[11px]">${escapeHtml(op.hash || 'No proporcionado')}</div>
      </div>
    </div>
    ${
      op.notes
        ? `<div class="p-3 rounded-lg bg-sky-500/10 border border-sky-500/25 text-xs text-sky-200">${escapeHtml(op.notes)}</div>`
        : ''
    }
    ${lotsSectionHtml}
  `;

  dom.fifoModal.classList.remove('hidden');
  dom.fifoModal.classList.add('flex');
}

function closeFifoModal() {
  dom.fifoModal.classList.add('hidden');
  dom.fifoModal.classList.remove('flex');
}

/**
 * Descarga un archivo generado en memoria (CSV o TXT) sin pasar por ningún servidor.
 */
function triggerDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Copia texto al portapapeles con fallback seguro.
 */
async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
}

/**
 * Lee un archivo como texto UTF-8 devolviendo una promesa.
 */
function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => resolve(String(event.target?.result || ''));
    reader.onerror = () => reject(new Error(`No se pudo leer «${file.name}».`));
    reader.readAsText(file, 'UTF-8');
  });
}

/**
 * Lee uno o varios archivos CSV seleccionados/arrastrados por el usuario (solo en RAM).
 */
async function handleFilesUpload(fileList, options = {}) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length === 0) return;

  try {
    const entries = await Promise.all(
      files.map(async (file) => ({
        fileName: file.name,
        csvText: await readFileAsText(file),
      }))
    );

    const hadFilesBefore = state.loadedFiles.length > 0 && !options.replace;
    const result = addCsvEntries(entries, {
      replace: Boolean(options.replace),
      keepYear: hadFilesBefore,
    });

    if (result.ok) {
      // Al cargar o añadir archivos NO se guarda automáticamente en localStorage
      state.isSessionSaved = false;
      updateSessionSavedBadge();

      if (result.errors.length === 0) {
        const dedupMsg =
          state.dedupSkippedCount > 0
            ? ` · ${state.dedupSkippedCount} fila(s) duplicadas omitidas`
            : '';
        const verb = hadFilesBefore ? 'añadido(s) y combinado(s)' : 'procesado(s)';
        showToast(
          `${result.addedCount} archivo(s) CSV ${verb} en memoria (${state.loadedFiles.length} en total${dedupMsg}).`,
          'success'
        );
      }
    }
  } catch (err) {
    showToast(err.message || 'No se pudieron leer los archivos seleccionados.', 'error');
  }
}

/**
 * Guarda explícitamente la sesión en localStorage (únicamente cuando el usuario pulsa el botón).
 */
function saveSessionToBrowser() {
  if (state.loadedFiles.length === 0) return;
  try {
    const payload = {
      files: state.loadedFiles.map((f) => ({
        fileName: f.fileName,
        csvText: f.csvText,
      })),
      depositCostMode: state.depositCostMode,
      selectedYear: state.selectedYear,
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    state.isSessionSaved = true;
    updateSessionSavedBadge();
    showToast(
      `Sesión (${state.loadedFiles.length} CSV) guardada en este navegador. Pulsa «Limpiar datos» para borrarla.`,
      'info'
    );
  } catch (err) {
    showToast('No se pudo guardar en localStorage (los archivos pueden superar la cuota del navegador).', 'error');
  }
}

/**
 * Vacía absolutamente toda la memoria en RAM y elimina cualquier rastro en almacenamiento local.
 */
function clearAllData() {
  state.loadedFiles = [];
  state.dedupSkippedCount = 0;
  state.analysis = null;
  state.selectedYear = null;
  state.isSessionSaved = false;
  state.depositCostMode = 'zero';
  state.currentPage = 1;
  state.filters = {
    year: 'ALL',
    currency: 'ALL',
    category: 'ALL',
    taxBox: 'ALL',
    search: '',
  };

  if (state.chartInstance) {
    state.chartInstance.destroy();
    state.chartInstance = null;
  }

  const existingPrintFrame = document.getElementById('pdf-print-frame');
  if (existingPrintFrame) {
    existingPrintFrame.remove();
  }

  dom.fileInput.value = '';
  dom.fileInputTopbar.value = '';
  dom.depositCostMode.value = 'zero';
  dom.loadedFilesList.innerHTML = '';
  dom.currencySummaryTbody.innerHTML = '';
  dom.currencySummaryTfoot.innerHTML = '';
  dom.rentaDisposalsTbody.innerHTML = '';
  dom.rentaDisposalsTfoot.innerHTML = '';
  dom.historyTbody.innerHTML = '';
  dom.alertsContainer.innerHTML = '';

  try {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.clear();
  } catch (_) {
    // Ignorar errores en navegadores con almacenamiento bloqueado
  }

  closeFifoModal();
  showUploadView();
  showToast('Todos los datos financieros han sido eliminados de la memoria y del navegador.', 'success');
}

/**
 * Restaura una sesión únicamente si el usuario la guardó explícitamente antes.
 * Compatible tanto con sesiones multi-archivo como con sesiones antiguas de un solo archivo.
 */
function tryRestoreExplicitSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved) return;

    let entries = [];
    if (Array.isArray(saved.files) && saved.files.length > 0) {
      entries = saved.files.filter((f) => f && f.csvText);
    } else if (saved.rawCsvText) {
      entries = [{ fileName: saved.fileName || 'sesion_guardada.csv', csvText: saved.rawCsvText }];
    }

    if (entries.length === 0) return;

    state.depositCostMode = saved.depositCostMode === 'native' ? 'native' : 'zero';
    dom.depositCostMode.value = state.depositCostMode;
    state.selectedYear = saved.selectedYear || null;

    const result = addCsvEntries(entries, {
      replace: true,
      keepYear: Boolean(saved.selectedYear),
    });

    if (result.ok) {
      state.isSessionSaved = true;
      updateSessionSavedBadge();
      showToast(
        `Sesión guardada restaurada (${entries.length} CSV) desde este navegador.`,
        'info'
      );
    }
  } catch (_) {
    // Si el almacenamiento está corrupto o bloqueado, iniciar limpio
  }
}

/**
 * Inicialización de listeners y eventos.
 */
function initEventListeners() {
  // Repintar gráfico cuando el selector de tema cambia entre modo oscuro y claro
  window.addEventListener('themechange', () => {
    if (state.analysis && state.selectedYear && state.analysis.byYear[state.selectedYear]) {
      renderMonthlyChart(state.analysis.byYear[state.selectedYear]);
    }
  });

  // Carga de uno o varios archivos por selector
  dom.fileInput.addEventListener('change', (e) => {
    handleFilesUpload(e.target.files, { replace: false });
    e.target.value = '';
  });
  dom.fileInputTopbar.addEventListener('change', (e) => {
    handleFilesUpload(e.target.files, { replace: false });
    e.target.value = '';
  });

  // Accesibilidad por teclado en el botón "Añadir CSV(s)" de la barra superior
  if (dom.btnAddCsvTopbar) {
    dom.btnAddCsvTopbar.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        dom.fileInputTopbar.click();
      }
    });
  }

  // Zona Drag & Drop (clic + teclado Enter/Espacio + arrastrar y soltar)
  dom.dropZone.addEventListener('click', (e) => {
    if (e.target !== dom.fileInput) {
      dom.fileInput.click();
    }
  });
  dom.dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      dom.fileInput.click();
    }
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    dom.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dom.dropZone.classList.add('drop-zone-active');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    dom.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dom.dropZone.classList.remove('drop-zone-active');
    });
  });

  dom.dropZone.addEventListener('drop', (e) => {
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) handleFilesUpload(files, { replace: false });
  });

  // Drag & Drop global cuando ya estás viendo el dashboard (añade y combina más CSVs)
  let globalDragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (dom.dashboardView.classList.contains('hidden')) return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    globalDragDepth += 1;
    dom.globalDropOverlay.classList.remove('hidden');
    dom.globalDropOverlay.classList.add('flex');
  });

  window.addEventListener('dragover', (e) => {
    if (dom.dashboardView.classList.contains('hidden')) return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });

  window.addEventListener('dragleave', (e) => {
    if (dom.dashboardView.classList.contains('hidden')) return;
    globalDragDepth = Math.max(0, globalDragDepth - 1);
    if (globalDragDepth === 0) {
      dom.globalDropOverlay.classList.add('hidden');
      dom.globalDropOverlay.classList.remove('flex');
    }
  });

  window.addEventListener('drop', (e) => {
    if (dom.dashboardView.classList.contains('hidden')) return;
    if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    globalDragDepth = 0;
    dom.globalDropOverlay.classList.add('hidden');
    dom.globalDropOverlay.classList.remove('flex');
    handleFilesUpload(e.dataTransfer.files, { replace: false });
  });

  // Botón CSV de demostración
  dom.btnLoadDemo.addEventListener('click', () => {
    const result = addCsvEntries(
      [{ fileName: 'ejemplo_cryptocom_2024_2026.csv', csvText: DEMO_CSV_DATA }],
      { replace: true }
    );
    if (result.ok) {
      state.isSessionSaved = false;
      updateSessionSavedBadge();
      showToast('Extracto de ejemplo cargado en memoria (2024–2026).', 'info');
    }
  });

  // Privacidad: Guardar sesión explícitamente / Limpiar datos
  dom.btnSaveSession.addEventListener('click', saveSessionToBrowser);
  dom.btnClearData.addEventListener('click', clearAllData);

  // Selector de año fiscal
  dom.fiscalYearSelect.addEventListener('change', (e) => {
    selectFiscalYear(Number(e.target.value));
  });

  // Modo de valoración de depósitos externos
  dom.depositCostMode.addEventListener('change', (e) => {
    state.depositCostMode = e.target.value === 'native' ? 'native' : 'zero';
    recomputeFromMemory({ keepYear: true, resetFilters: false });
    showToast('Cálculo FIFO actualizado con el nuevo criterio para depósitos externos.', 'info');
  });

/**
 * Genera el documento HTML autocontenido del dosier fiscal A4 para imprimir a PDF.
 * No depende de Tailwind CDN ni del tema activo (siempre blanco, alto contraste y sin elementos web).
 */
function buildPrintablePdfHtml(yearData, year, totalOps, yearOps, multiYear) {
  const rw = yearData.rentaWeb;
  const generatedAt = new Date().toLocaleString('es-ES', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  const opsLabel = multiYear ? `${yearOps} en ${year} (${totalOps} totales FIFO)` : String(totalOps);

  const disposalsRows =
    rw.disposalsByCurrency.length === 0
      ? `<tr><td colspan="5" class="muted center">Sin transmisiones (ventas o permutas) registradas en el ejercicio ${year}.</td></tr>`
      : rw.disposalsByCurrency
          .map((item) => {
            const cls = item.netGainLossEur >= 0 ? 'pos' : 'neg';
            const sign = item.netGainLossEur >= 0 ? '+' : '';
            return `
              <tr>
                <td><span class="coin-tag">${escapeHtml(item.currency)}</span></td>
                <td class="num right">${formatCrypto(item.soldQty)} ${escapeHtml(item.currency)}<br><span class="sub">${item.operationsCount} transmisión(es)</span></td>
                <td class="num right strong">${formatEur(item.transmissionEur)}</td>
                <td class="num right">${formatEur(item.acquisitionFifoEur)}</td>
                <td class="num right strong ${cls}">${sign}${formatEur(item.netGainLossEur)}</td>
              </tr>
            `;
          })
          .join('');

  const disposalsFoot =
    rw.disposalsByCurrency.length === 0
      ? ''
      : `
        <tfoot>
          <tr>
            <td colspan="2">TOTAL TRANSMISIONES (Base del Ahorro)</td>
            <td class="num right">${formatEur(rw.totalTransmissionEur)}</td>
            <td class="num right">${formatEur(rw.totalAcquisitionEur)}</td>
            <td class="num right ${rw.totalCapitalGainLossEur >= 0 ? 'pos' : 'neg'}">${rw.totalCapitalGainLossEur >= 0 ? '+' : ''}${formatEur(rw.totalCapitalGainLossEur)}</td>
          </tr>
        </tfoot>
      `;

  const renderRewardItems = (items, byKind, emptyText) => {
    if (!items || items.length === 0) {
      return `<p class="muted italic">${escapeHtml(emptyText)}</p>`;
    }
    const coinList = items
      .map(
        (it) => `
        <div class="list-row">
          <span><strong>${escapeHtml(it.currency)}</strong> · <span class="num">${formatCrypto(it.qty)} ud. (${it.count})</span></span>
          <span class="num strong">${formatEur(it.eur)}</span>
        </div>
      `
      )
      .join('');
    const kindList =
      byKind && byKind.length > 0
        ? `
          <div class="kind-block">
            <div class="kind-title">Desglose por Transaction Kind</div>
            ${byKind
              .map(
                (k) => `
                <div class="kind-row">
                  <span class="mono">${escapeHtml(k.kind)} (${k.count})</span>
                  <span class="num ${k.eur < 0 ? 'neg' : ''}">${formatEur(k.eur)}</span>
                </div>
              `
              )
              .join('')}
          </div>
        `
        : '';
    return coinList + kindList;
  };

  let sumBought = 0;
  let sumSold = 0;
  let sumFifo = 0;
  let sumNet = 0;
  let sumRew = 0;

  const summaryRows =
    yearData.currencySummaries.length === 0
      ? `<tr><td colspan="8" class="muted center">Sin movimientos ni saldos en ${year}.</td></tr>`
      : yearData.currencySummaries
          .map((c) => {
            sumBought += c.boughtEur;
            sumSold += c.soldEur;
            sumFifo += c.fifoCostEur;
            sumNet += c.netGainLossEur;
            sumRew += c.totalRewardsEur;

            const netCls = c.netGainLossEur > 0.004 ? 'pos' : c.netGainLossEur < -0.004 ? 'neg' : 'muted';
            const netSign = c.netGainLossEur > 0.004 ? '+' : '';
            const rewSubs = [];
            if (Math.abs(c.earnInterestEur) > 0.004) rewSubs.push(`0033: ${formatEur(c.earnInterestEur)}`);
            if (Math.abs(c.generalRewardEur) > 0.004) rewSubs.push(`0304: ${formatEur(c.generalRewardEur)}`);

            return `
              <tr>
                <td>
                  <strong>${escapeHtml(c.currency)}</strong><br>
                  <span class="sub num">Coste final: ${formatEur(c.closingCostBasisEur)}</span>
                </td>
                <td class="num right">${formatCrypto(c.openingBalance)}</td>
                <td class="num right strong">${formatCrypto(c.closingBalance)}</td>
                <td class="num right">${formatEur(c.boughtEur)}<br><span class="sub">${formatCrypto(c.boughtQty)} ${escapeHtml(c.currency)}</span></td>
                <td class="num right">${formatEur(c.soldEur)}<br><span class="sub">${formatCrypto(c.soldQty)} ${escapeHtml(c.currency)}</span></td>
                <td class="num right">${c.disposalCount > 0 ? formatEur(c.fifoCostEur) : '—'}</td>
                <td class="num right strong ${netCls}">${c.disposalCount > 0 ? `${netSign}${formatEur(c.netGainLossEur)}` : '—'}</td>
                <td class="num right">
                  <span class="${c.totalRewardsEur > 0.004 ? 'pos strong' : 'muted'}">${Math.abs(c.totalRewardsEur) > 0.004 ? formatEur(c.totalRewardsEur) : '0,00 €'}</span>
                  ${rewSubs.length > 0 ? `<br><span class="sub">${rewSubs.join(' · ')}</span>` : ''}
                </td>
              </tr>
            `;
          })
          .join('');

  const summaryFoot =
    yearData.currencySummaries.length === 0
      ? ''
      : `
        <tfoot>
          <tr>
            <td colspan="3">TOTAL EJERCICIO ${year}</td>
            <td class="num right">${formatEur(sumBought)}</td>
            <td class="num right">${formatEur(sumSold)}</td>
            <td class="num right">${formatEur(sumFifo)}</td>
            <td class="num right ${sumNet > 0.004 ? 'pos' : sumNet < -0.004 ? 'neg' : ''}">${sumNet > 0.004 ? '+' : ''}${formatEur(sumNet)}</td>
            <td class="num right pos">${formatEur(sumRew)}</td>
          </tr>
        </tfoot>
      `;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Informe_Fiscal_CryptoCom_IRPF_${year}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #e2e8f0;
      color: #111827;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
      font-size: 9pt;
      line-height: 1.38;
    }
    .print-toolbar {
      background: #0f172a;
      color: #f8fafc;
      padding: 10px 18px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      border-bottom: 1px solid #334155;
      font-size: 13px;
    }
    .print-toolbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .btn-print-primary {
      background: #0284c7;
      color: #ffffff;
      border: 1px solid #38bdf8;
      border-radius: 8px;
      padding: 7px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-print-primary:hover { background: #0369a1; }
    .btn-print-secondary {
      background: #1e293b;
      color: #e2e8f0;
      border: 1px solid #475569;
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }
    .btn-print-secondary:hover { background: #334155; }
    .a4-sheet {
      max-width: 210mm;
      margin: 18px auto 28px auto;
      padding: 14mm;
      background: #ffffff;
      box-shadow: 0 8px 30px rgba(15, 23, 42, 0.14);
      border-radius: 6px;
    }
    .badge, .card-head, .coin-tag, .total-box, table.data-table th, table.data-table tfoot td {
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }
    @media print {
      html, body {
        background: #ffffff !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .no-print { display: none !important; }
      .a4-sheet {
        max-width: none !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
        border-radius: 0 !important;
      }
    }
    .doc-header {
      border-bottom: 2px solid #111827;
      padding-bottom: 6px;
      margin-bottom: 10px;
    }
    .doc-header h1 {
      margin: 0 0 2px 0;
      font-size: 14.5pt;
      font-weight: 700;
      color: #111827;
    }
    .doc-subtitle {
      margin: 0 0 4px 0;
      font-size: 10pt;
      font-weight: 600;
      color: #1f2937;
    }
    .doc-meta {
      margin: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 7.8pt;
      color: #4b5563;
    }
    .section {
      border: 1px solid #d1d5db;
      border-radius: 6px;
      margin-bottom: 10px;
      background: #ffffff;
    }
    .section-head {
      padding: 6px 10px;
      border-bottom: 1px solid #d1d5db;
      background: #f9fafb;
      font-size: 10pt;
      font-weight: 700;
      color: #111827;
    }
    .section-body {
      padding: 8px 10px;
    }
    .card {
      border: 1px solid #d1d5db;
      border-radius: 5px;
      margin-bottom: 8px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .card:last-child { margin-bottom: 0; }
    .card-head {
      padding: 6px 10px;
      border-bottom: 1px solid #d1d5db;
      font-size: 8.8pt;
      font-weight: 600;
    }
    .card-head.ahorro { background: #f5f7ff; border-bottom-color: #c7d2fe; }
    .card-head.general { background: #fffbeb; border-bottom-color: #fcd34d; }
    .card-body { padding: 8px 10px; }
    .badge {
      display: inline-block;
      padding: 1.5px 6px;
      border-radius: 4px;
      font-size: 7.5pt;
      font-weight: 700;
      margin-right: 4px;
      vertical-align: middle;
    }
    .badge-ahorro { background: #eef2ff; color: #312e81; border: 1px solid #a5b4fc; }
    .badge-general { background: #fef3c7; color: #78350f; border: 1px solid #f59e0b; }
    .badge-box { background: #ffffff; color: #1f2937; border: 1px solid #cbd5e1; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .coin-tag {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 4px;
      background: #eef2ff;
      color: #312e81;
      border: 1px solid #c7d2fe;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-weight: 700;
      font-size: 8pt;
    }
    .two-col-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      table-layout: fixed;
    }
    .two-col-table > tbody > tr > td {
      width: 50%;
      vertical-align: top;
      padding: 0;
      border: 0;
    }
    .two-col-table > tbody > tr > td:first-child { padding-right: 5px; }
    .two-col-table > tbody > tr > td:last-child { padding-left: 5px; }
    .total-box {
      display: table;
      width: 100%;
      border: 1px solid #d1d5db;
      border-radius: 5px;
      padding: 6px 9px;
      margin: 6px 0 8px 0;
      background: #f9fafb;
    }
    .total-box span { display: table-cell; vertical-align: middle; }
    .total-box .total-val { text-align: right; font-size: 12pt; font-weight: 700; }
    .ahorro-val { color: #312e81; }
    .general-val { color: #78350f; }
    .list-row {
      display: table;
      width: 100%;
      border: 1px solid #e5e7eb;
      border-radius: 4px;
      padding: 4px 7px;
      margin-bottom: 4px;
      font-size: 8pt;
    }
    .list-row > span { display: table-cell; }
    .list-row > span:last-child { text-align: right; }
    .kind-block {
      margin-top: 6px;
      padding-top: 5px;
      border-top: 1px solid #e5e7eb;
    }
    .kind-title {
      font-size: 7pt;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #6b7280;
      font-weight: 700;
      margin-bottom: 3px;
    }
    .kind-row {
      display: table;
      width: 100%;
      font-size: 7.6pt;
      color: #374151;
      margin-bottom: 2px;
    }
    .kind-row > span { display: table-cell; }
    .kind-row > span:last-child { text-align: right; }
    table.data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8pt;
    }
    table.data-table thead { display: table-header-group; }
    table.data-table tfoot { display: table-footer-group; }
    table.data-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    table.data-table th {
      background: #f3f4f6;
      color: #374151;
      font-size: 7pt;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      font-weight: 700;
      padding: 5px 5px;
      border-bottom: 1.5px solid #9ca3af;
      text-align: left;
    }
    table.data-table td {
      padding: 4px 5px;
      border-bottom: 1px solid #e5e7eb;
      vertical-align: top;
    }
    table.data-table tfoot td {
      background: #f9fafb;
      border-top: 1.5px solid #9ca3af;
      border-bottom: 0;
      font-weight: 700;
      color: #111827;
      padding: 6px 5px;
    }
    .num {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .right { text-align: right !important; }
    .center { text-align: center !important; }
    .strong { font-weight: 700; }
    .pos { color: #047857; }
    .neg { color: #be123c; }
    .muted { color: #6b7280; }
    .italic { font-style: italic; font-size: 8pt; margin: 4px 0 0 0; }
    .sub { font-size: 7.2pt; color: #4b5563; font-weight: 400; }
    .desc { margin: 0 0 5px 0; font-size: 7.8pt; color: #374151; }
    .doc-footer {
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px solid #d1d5db;
      font-size: 7.6pt;
      color: #4b5563;
      line-height: 1.4;
      break-inside: avoid;
      page-break-inside: avoid;
    }
  </style>
</head>
<body>
  <div class="print-toolbar no-print">
    <div>
      <strong>Vista previa del Informe Fiscal A4</strong> · Ejercicio ${year}
      <span style="color:#94a3b8;font-size:12px;margin-left:8px;">(Pulsa «Imprimir / Guardar PDF» o Cmd+P)</span>
    </div>
    <div class="print-toolbar-actions">
      <button type="button" class="btn-print-primary" onclick="window.print()">Imprimir / Guardar PDF</button>
      <button type="button" class="btn-print-secondary" onclick="window.close()">Cerrar</button>
    </div>
  </div>
  <div class="a4-sheet">
  <div class="doc-header">
    <h1>Informe Fiscal de Criptomonedas · IRPF España</h1>
    <p class="doc-subtitle">Ejercicio ${year} · Crypto.com Fiscal ES</p>
    <p class="doc-meta">Fecha de generación: ${escapeHtml(generatedAt)} · Método: FIFO · Operaciones procesadas: ${escapeHtml(opsLabel)}</p>
  </div>

  <div class="section">
    <div class="section-head">Resumen para Renta Web (AEAT) · Ejercicio ${year}</div>
    <div class="section-body">
      <div class="card">
        <div class="card-head ahorro">
          <span class="badge badge-ahorro">Base del Ahorro</span>
          <span class="badge badge-box">Casillas 1800 / 1804 / 1806</span>
          Ganancias y Pérdidas Patrimoniales por transmisión de monedas virtuales
        </div>
        <table class="data-table">
          <thead>
            <tr>
              <th>Casilla 1800 · Moneda</th>
              <th class="right">Unidades / Op.</th>
              <th class="right">Casilla 1804 · Transmisión</th>
              <th class="right">Casilla 1806 · Adquisición FIFO</th>
              <th class="right">Ganancia / Pérdida</th>
            </tr>
          </thead>
          <tbody>${disposalsRows}</tbody>
          ${disposalsFoot}
        </table>
      </div>

      <table class="two-col-table">
        <tbody>
          <tr>
            <td>
              <div class="card">
                <div class="card-head ahorro">
                  <span class="badge badge-ahorro">Base del Ahorro</span>
                  <span class="badge badge-box">Casilla 0033</span>
                </div>
                <div class="card-body">
                  <p class="desc"><strong>Rendimientos del Capital Mobiliario</strong> (Staking / Crypto Earn). Fijan coste de adquisición FIFO en fecha de cobro.</p>
                  <div class="total-box">
                    <span class="sub">Total Casilla 0033</span>
                    <span class="total-val num ahorro-val">${formatEur(rw.box0033TotalEur)}</span>
                  </div>
                  ${renderRewardItems(rw.box0033Items, rw.box0033ByKind, `Sin abonos de staking ni Crypto Earn en ${year}.`)}
                </div>
              </div>
            </td>
            <td>
              <div class="card">
                <div class="card-head general">
                  <span class="badge badge-general">Base General</span>
                  <span class="badge badge-box">Casilla 0304</span>
                </div>
                <div class="card-body">
                  <p class="desc"><strong>Ganancias Patrimoniales sin transmisión</strong> (Cashback / Referidos / Airdrops). Fijan coste de adquisición FIFO.</p>
                  <div class="total-box">
                    <span class="sub">Total Casilla 0304</span>
                    <span class="total-val num general-val">${formatEur(rw.box0304TotalEur)}</span>
                  </div>
                  ${renderRewardItems(rw.box0304Items, rw.box0304ByKind, `Sin cashback ni recompensas promocionales en ${year}.`)}
                </div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <div class="section">
    <div class="section-head">Resumen Desglosado por Moneda · Ejercicio ${year}</div>
    <table class="data-table">
      <thead>
        <tr>
          <th>Activo</th>
          <th class="right">Saldo Inicial</th>
          <th class="right">Saldo Final</th>
          <th class="right">Comprado / Adq.</th>
          <th class="right">Vendido / Perm.</th>
          <th class="right">Coste FIFO</th>
          <th class="right">Resultado Neto</th>
          <th class="right">Rendimientos</th>
        </tr>
      </thead>
      <tbody>${summaryRows}</tbody>
      ${summaryFoot}
    </table>
  </div>

  <div class="doc-footer">
    <strong>Nota fiscal orientativa:</strong> En España, el criterio FIFO aplica de forma global por contribuyente para cada criptomoneda en el conjunto de todos sus exchanges y wallets (no solo Crypto.com). Este informe es meramente orientativo y no constituye asesoramiento fiscal oficial; verifica siempre la numeración vigente de casillas en Renta Web (AEAT).
  </div>
  </div>
</body>
</html>`;
}

/**
 * Abre el dosier fiscal limpio en una pestaña dedicada e independiente (100% client-side vía Blob URL).
 * Al ejecutarse en su propia pestaña sin Tailwind CDN ni Chart.js, evita por completo que
 * Safari/WebKit deje la web principal en blanco o vacíe el PDF al abrir el diálogo de impresión.
 */
function printFiscalReportPdf() {
  if (!state.analysis || !state.selectedYear) return;

  const year = state.selectedYear;
  const yearData = state.analysis.byYear[year];
  if (!yearData) return;

  const totalOps = state.analysis.totals.totalOperations;
  const yearOps = state.analysis.operations.filter((op) => op.year === year).length;
  const multiYear = state.analysis.years.length > 1;
  const html = buildPrintablePdfHtml(yearData, year, totalOps, yearOps, multiYear);

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const reportWin = window.open(blobUrl, '_blank');

  if (!reportWin) {
    URL.revokeObjectURL(blobUrl);
    showToast(
      'Tu navegador bloqueó la pestaña del Informe PDF. Permite ventanas emergentes para este sitio y vuelve a intentarlo.',
      'warning'
    );
    return;
  }

  // Liberar el objeto en memoria pasados 5 minutos
  setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 300000);
}

  // Acciones de Renta Web: Copiar / Informe PDF / Descargar CSV / Descargar TXT
  window.addEventListener('beforeprint', updatePrintReportMetadata);

  if (dom.btnExportPdf) {
    dom.btnExportPdf.addEventListener('click', printFiscalReportPdf);
  }

  dom.btnCopyRenta.addEventListener('click', async () => {
    if (!state.analysis || !state.selectedYear) return;
    const yearData = state.analysis.byYear[state.selectedYear];
    const text = buildRentaWebClipboardText(yearData, state.selectedYear);
    try {
      await copyTextToClipboard(text);
      showToast(`Importes de Renta Web (${state.selectedYear}) copiados al portapapeles.`, 'success');
    } catch (_) {
      showToast('No se pudo acceder al portapapeles. Usa la descarga en TXT o CSV.', 'error');
    }
  });

  dom.btnExportCsv.addEventListener('click', () => {
    if (!state.analysis || !state.selectedYear) return;
    const csv = buildDetailedAuditCsv(state.analysis.operationsChronological, state.selectedYear);
    triggerDownload(
      csv,
      `informe_fiscal_cryptocom_${state.selectedYear}.csv`,
      'text/csv;charset=utf-8;'
    );
    showToast(`Informe fiscal CSV de ${state.selectedYear} descargado.`, 'success');
  });

  dom.btnExportTxt.addEventListener('click', () => {
    if (!state.analysis || !state.selectedYear) return;
    const yearData = state.analysis.byYear[state.selectedYear];
    const txt = buildDetailedAuditTxt(
      yearData,
      state.analysis.operationsChronological,
      state.selectedYear
    );
    triggerDownload(
      txt,
      `informe_fiscal_cryptocom_${state.selectedYear}.txt`,
      'text/plain;charset=utf-8;'
    );
    showToast(`Informe fiscal TXT de ${state.selectedYear} descargado.`, 'success');
  });

  // Filtros de la tabla de historial
  const onFilterChange = () => {
    state.filters.year = dom.filterYear.value;
    state.filters.currency = dom.filterCurrency.value;
    state.filters.category = dom.filterCategory.value;
    state.filters.taxBox = dom.filterTaxbox.value;
    state.filters.search = dom.filterSearch.value;
    state.currentPage = 1;
    renderHistoryTable();
  };

  dom.filterYear.addEventListener('change', onFilterChange);
  dom.filterCurrency.addEventListener('change', onFilterChange);
  dom.filterCategory.addEventListener('change', onFilterChange);
  dom.filterTaxbox.addEventListener('change', onFilterChange);
  dom.filterSearch.addEventListener('input', onFilterChange);

  dom.btnResetFilters.addEventListener('click', () => {
    state.filters = {
      year: String(state.selectedYear || 'ALL'),
      currency: 'ALL',
      category: 'ALL',
      taxBox: 'ALL',
      search: '',
    };
    state.currentPage = 1;
    syncFilterInputs();
    renderHistoryTable();
  });

  // Paginación
  dom.btnPrevPage.addEventListener('click', () => {
    if (state.currentPage > 1) {
      state.currentPage -= 1;
      renderHistoryTable();
    }
  });
  dom.btnNextPage.addEventListener('click', () => {
    state.currentPage += 1;
    renderHistoryTable();
  });

  // Modal FIFO
  dom.btnCloseModal.addEventListener('click', closeFifoModal);
  dom.fifoModal.addEventListener('click', (e) => {
    if (e.target === dom.fifoModal) closeFifoModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !dom.fifoModal.classList.contains('hidden')) {
      closeFifoModal();
    }
  });
}

// Arranque de la aplicación
initEventListeners();
tryRestoreExplicitSession();

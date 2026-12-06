/**
 * taxMapper.js
 * -----------------------------------------------------------------------------
 * Clasificador de movimientos de Crypto.com (Transaction Kind) y generador de
 * informes fiscales orientativos para el borrador de Renta Web (IRPF España - AEAT).
 *
 * Todo el procesamiento es 100% client-side en memoria.
 */

export const FIAT_CURRENCIES = new Set([
  'EUR',
  'USD',
  'GBP',
  'AUD',
  'CAD',
  'SGD',
  'CHF',
  'BRL',
  'TRY',
]);

/**
 * Definición de bloques y casillas fiscales de Renta Web (AEAT - España).
 * Nota: La numeración de casillas debe verificarse siempre en la campaña vigente.
 */
export const TAX_BOXES = {
  BOX_1800: {
    id: 'BOX_1800',
    code: '1800 / 1804 / 1806',
    shortCode: '1800-1806',
    base: 'ahorro',
    baseLabel: 'Base del Ahorro',
    title: 'Ganancias y pérdidas patrimoniales por transmisión de monedas virtuales',
  },
  BOX_0033: {
    id: 'BOX_0033',
    code: '0033',
    shortCode: '0033',
    base: 'ahorro',
    baseLabel: 'Base del Ahorro',
    title: 'Rendimientos del capital mobiliario (Staking / Crypto Earn)',
  },
  BOX_0304: {
    id: 'BOX_0304',
    code: '0304',
    shortCode: '0304',
    base: 'general',
    baseLabel: 'Base General',
    title: 'Ganancias patrimoniales que no derivan de transmisión (Cashback / Referidos / Airdrops)',
  },
  NONE: {
    id: 'NONE',
    code: '—',
    shortCode: 'NONE',
    base: 'none',
    baseLabel: 'Sin imputación directa',
    title: 'Operación sin hecho imponible directo en el ejercicio',
  },
  UNKNOWN: {
    id: 'UNKNOWN',
    code: 'Revisar',
    shortCode: 'UNKNOWN',
    base: 'unknown',
    baseLabel: 'Otros (Revisar)',
    title: 'Tipo de movimiento no reconocido automáticamente',
  },
};

/**
 * Categorías normalizadas de operación.
 */
export const OP_CATEGORIES = {
  BUY: { id: 'BUY', label: 'Compra (Fiat)', badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  EXCHANGE: { id: 'EXCHANGE', label: 'Permuta (Crypto)', badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30' },
  SELL: { id: 'SELL', label: 'Venta / Gasto', badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  ACQUIRE_SWAP: { id: 'ACQUIRE_SWAP', label: 'Adquisición (Swap/Dust)', badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
  EARN_INTEREST: { id: 'EARN_INTEREST', label: 'Staking / Earn', badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  REWARD_GENERAL: { id: 'REWARD_GENERAL', label: 'Cashback / Recompensa', badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  REWARD_REVERT: { id: 'REWARD_REVERT', label: 'Devolución Cashback', badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30' },
  DEPOSIT: { id: 'DEPOSIT', label: 'Depósito externo', badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' },
  WITHDRAWAL: { id: 'WITHDRAWAL', label: 'Retirada externa', badgeClass: 'bg-slate-500/20 text-slate-300 border-slate-500/30' },
  INTERNAL: { id: 'INTERNAL', label: 'Interno / Fiat', badgeClass: 'bg-slate-700/40 text-slate-400 border-slate-600/40' },
  UNKNOWN: { id: 'UNKNOWN', label: 'Otros (Desconocido)', badgeClass: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40' },
};

/**
 * Reglas conocidas de Transaction Kind de Crypto.com App.
 * Para añadir un tipo nuevo detectado en "Otros", basta con añadir su entrada aquí.
 */
export const TRANSACTION_KIND_RULES = {
  // Compras con tarjeta / cuenta fiat (vIBAN)
  crypto_purchase: { category: 'BUY', taxBox: 'NONE' },
  viban_purchase: { category: 'BUY', taxBox: 'NONE' },
  recurring_buy_order: { category: 'BUY', taxBox: 'NONE' },

  // Permutas entre criptomonedas (o contra fiat según monedas implicadas)
  crypto_exchange: { category: 'EXCHANGE', taxBox: 'BOX_1800' },

  // Ventas a fiat o pagos/recargas de tarjeta con cripto (hecho imponible transmisión)
  crypto_viban_exchange: { category: 'SELL', taxBox: 'BOX_1800' },
  viban_sell: { category: 'SELL', taxBox: 'BOX_1800' },
  card_top_up: { category: 'SELL', taxBox: 'BOX_1800' },
  crypto_payment: { category: 'SELL', taxBox: 'BOX_1800' },
  dust_conversion_debited: { category: 'SELL', taxBox: 'BOX_1800' },
  crypto_wallet_swap_debited: { category: 'SELL', taxBox: 'BOX_1800' },

  // Lado acreditado de conversiones divididas en dos filas (dust / swaps)
  dust_conversion_credited: { category: 'ACQUIRE_SWAP', taxBox: 'NONE' },
  crypto_wallet_swap_credited: { category: 'ACQUIRE_SWAP', taxBox: 'NONE' },

  // Rendimientos del Capital Mobiliario (Base del Ahorro - Casilla 0033)
  crypto_earn_interest_paid: { category: 'EARN_INTEREST', taxBox: 'BOX_0033' },
  crypto_earn_extra_interest_paid: { category: 'EARN_INTEREST', taxBox: 'BOX_0033' },
  mco_stake_reward: { category: 'EARN_INTEREST', taxBox: 'BOX_0033' },
  staking_reward: { category: 'EARN_INTEREST', taxBox: 'BOX_0033' },
  supercharger_reward_to_app_credited: { category: 'EARN_INTEREST', taxBox: 'BOX_0033' },
  'finance.dpos.non_compound_interest.crypto_wallet': { category: 'EARN_INTEREST', taxBox: 'BOX_0033' },
  'finance.dpos.compound_interest.crypto_wallet': { category: 'EARN_INTEREST', taxBox: 'BOX_0033' },

  // Ganancias Patrimoniales NO derivadas de transmisión (Base General - Casilla 0304)
  referral_card_cashback: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },
  reimbursement: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },
  referral_bonus: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },
  referral_gift: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },
  rewards_platform_deposit_credited: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },
  mission_reward: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },
  campaign_reward: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },
  airdrop: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },
  pay_checkout_reward: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },

  // Reversiones de cashback (reembolsos de compras con tarjeta)
  card_cashback_reverted: { category: 'REWARD_REVERT', taxBox: 'BOX_0304' },
  reimbursement_reverted: { category: 'REWARD_REVERT', taxBox: 'BOX_0304' },

  // Depósitos y retiradas externas de criptomonedas
  crypto_deposit: { category: 'DEPOSIT', taxBox: 'NONE' },
  crypto_withdrawal: { category: 'WITHDRAWAL', taxBox: 'NONE' },

  // Movimientos internos no tributables (bloqueos Earn/Stake o transferencias fiat puras)
  crypto_earn_program_created: { category: 'INTERNAL', taxBox: 'NONE' },
  crypto_earn_program_withdrawn: { category: 'INTERNAL', taxBox: 'NONE' },
  lockup_lock: { category: 'INTERNAL', taxBox: 'NONE' },
  lockup_unlock: { category: 'INTERNAL', taxBox: 'NONE' },
  lockup_upgrade: { category: 'INTERNAL', taxBox: 'NONE' },
  supercharger_deposit: { category: 'INTERNAL', taxBox: 'NONE' },
  supercharger_withdrawal: { category: 'INTERNAL', taxBox: 'NONE' },
  viban_deposit: { category: 'INTERNAL', taxBox: 'NONE' },
  viban_withdrawal: { category: 'INTERNAL', taxBox: 'NONE' },
  fiat_deposit: { category: 'INTERNAL', taxBox: 'NONE' },
  fiat_withdrawal: { category: 'INTERNAL', taxBox: 'NONE' },
  transfer_to_exchange: { category: 'INTERNAL', taxBox: 'NONE' },
  transfer_from_exchange: { category: 'INTERNAL', taxBox: 'NONE' },
  'finance.dpos.staking.crypto_wallet': { category: 'INTERNAL', taxBox: 'NONE' },
  'finance.dpos.unstaking.crypto_wallet': { category: 'INTERNAL', taxBox: 'NONE' },
  'finance.dpos.unstaking_completed.crypto_wallet': { category: 'INTERNAL', taxBox: 'NONE' },
};

export function isFiatCurrency(symbol) {
  if (!symbol) return false;
  return FIAT_CURRENCIES.has(String(symbol).trim().toUpperCase());
}

/**
 * Parsea un valor numérico procedente del CSV de forma segura.
 */
export function parseNumber(value) {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const cleaned = String(value).trim().replace(/\s+/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Parsea la fecha UTC del CSV de Crypto.com ("YYYY-MM-DD HH:MM:SS" o ISO 8601).
 */
export function parseUtcTimestamp(raw) {
  if (!raw) return null;
  const str = String(raw).trim();
  // Formato habitual de Crypto.com: "2024-05-14 09:32:11"
  const isoCandidate = str.includes('T')
    ? (str.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(str) ? str : `${str}Z`)
    : `${str.replace(' ', 'T')}Z`;
  const date = new Date(isoCandidate);
  if (!Number.isNaN(date.getTime())) return date;
  const fallback = new Date(str);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

/**
 * Extrae una columna tolerando pequeñas variaciones de espacios o mayúsculas.
 */
function getField(row, names) {
  for (const name of names) {
    if (row[name] !== undefined && row[name] !== null) {
      return row[name];
    }
  }
  return '';
}

/**
 * Normaliza y clasifica una fila cruda del CSV de Crypto.com.
 */
export function classifyTransaction(rawRow, originalRowIndex) {
  const timestampRaw = String(getField(rawRow, ['Timestamp (UTC)', 'Timestamp', 'Date'])).trim();
  const date = parseUtcTimestamp(timestampRaw);
  const description = String(getField(rawRow, ['Transaction Description', 'Description'])).trim();
  const currency = String(getField(rawRow, ['Currency'])).trim().toUpperCase();
  const amount = parseNumber(getField(rawRow, ['Amount']));
  const toCurrency = String(getField(rawRow, ['To Currency'])).trim().toUpperCase();
  const toAmount = parseNumber(getField(rawRow, ['To Amount']));
  const nativeCurrency = String(getField(rawRow, ['Native Currency'])).trim().toUpperCase() || 'EUR';
  const nativeAmount = parseNumber(getField(rawRow, ['Native Amount']));
  const nativeAmountUsd = parseNumber(getField(rawRow, ['Native Amount (in USD)']));
  const kind = String(getField(rawRow, ['Transaction Kind'])).trim().toLowerCase();
  const hash = String(getField(rawRow, ['Transaction Hash'])).trim();

  const absNativeEur = Math.abs(nativeAmount);
  const rule = TRANSACTION_KIND_RULES[kind];

  let category = rule ? rule.category : 'UNKNOWN';
  let taxBox = rule ? rule.taxBox : 'UNKNOWN';

  // Normalización semántica para operaciones con par origen -> destino
  let primaryCurrency = currency;
  let primaryAmount = Math.abs(amount);
  let secondaryCurrency = toCurrency;
  let secondaryAmount = Math.abs(toAmount);
  let eurValue = absNativeEur;
  let notes = '';

  if (category === 'BUY') {
    // En viban_purchase a veces Currency=EUR (negativo) y To Currency=BTC (positivo)
    if (isFiatCurrency(currency) && toCurrency && !isFiatCurrency(toCurrency)) {
      primaryCurrency = toCurrency;
      primaryAmount = Math.abs(toAmount);
      secondaryCurrency = currency;
      secondaryAmount = Math.abs(amount);
      eurValue = absNativeEur || Math.abs(amount);
    } else if (isFiatCurrency(currency) && !toCurrency) {
      category = 'INTERNAL';
      taxBox = 'NONE';
    }
  } else if (category === 'EXCHANGE') {
    if (isFiatCurrency(currency) && toCurrency && !isFiatCurrency(toCurrency)) {
      // Conversión de fiat a cripto registrada como exchange -> Compra con fiat
      category = 'BUY';
      taxBox = 'NONE';
      primaryCurrency = toCurrency;
      primaryAmount = Math.abs(toAmount);
      secondaryCurrency = currency;
      secondaryAmount = Math.abs(amount);
      eurValue = absNativeEur || Math.abs(amount);
      notes = 'Convertido de fiat a cripto (tratado como compra).';
    } else if (!isFiatCurrency(currency) && isFiatCurrency(toCurrency)) {
      // Conversión de cripto a fiat -> Venta a fiat
      category = 'SELL';
      taxBox = 'BOX_1800';
      primaryCurrency = currency;
      primaryAmount = Math.abs(amount);
      secondaryCurrency = toCurrency;
      secondaryAmount = Math.abs(toAmount);
      eurValue = absNativeEur || Math.abs(toAmount);
      notes = 'Venta de criptomoneda a moneda fiat.';
    } else if (!isFiatCurrency(currency) && toCurrency && !isFiatCurrency(toCurrency)) {
      // Permuta pura entre dos criptomonedas
      category = 'EXCHANGE';
      taxBox = 'BOX_1800';
      notes = `Permuta ${primaryCurrency} → ${secondaryCurrency}: venta FIFO de ${primaryCurrency} + compra de ${secondaryCurrency} a valor de mercado.`;
    }
  } else if (category === 'SELL') {
    if (isFiatCurrency(currency)) {
      // Pago o movimiento estrictamente en fiat (ej. recarga de tarjeta desde saldo EUR)
      category = 'INTERNAL';
      taxBox = 'NONE';
      notes = 'Movimiento en moneda fiat (sin transmisión de criptomoneda).';
    } else if (isFiatCurrency(toCurrency) && eurValue === 0) {
      eurValue = Math.abs(toAmount);
    }
  } else if (category === 'REWARD_GENERAL' && amount < 0) {
    // Por si Crypto.com registra una devolución de cashback con importe negativo sin usar *_reverted
    category = 'REWARD_REVERT';
    notes = 'Importe negativo detectado en recompensa: tratado como reversión (resta en Casilla 0304).';
  } else if (category === 'DEPOSIT' || category === 'WITHDRAWAL') {
    if (isFiatCurrency(currency)) {
      category = 'INTERNAL';
      taxBox = 'NONE';
    }
  }

  return {
    rowIndex: originalRowIndex,
    timestampRaw,
    date,
    year: date ? date.getUTCFullYear() : null,
    month: date ? date.getUTCMonth() : null, // 0..11
    description,
    currency: primaryCurrency,
    rawCurrency: currency,
    rawAmount: amount,
    amount: primaryAmount,
    toCurrency: secondaryCurrency,
    toAmount: secondaryAmount,
    nativeCurrency,
    nativeAmount,
    eurValue,
    nativeAmountUsd,
    kind: kind || '(vacío)',
    hash,
    category,
    taxBox,
    notes,
  };
}

/**
 * Formateadores numéricos estándar para España (es-ES).
 */
const eurFormatter = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const eurPlainFormatter = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const cryptoFormatter = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 8,
});

export function formatEur(value) {
  const num = Number.isFinite(value) ? value : 0;
  return eurFormatter.format(Math.abs(num) < 0.00001 ? 0 : num);
}

export function formatEurPlain(value) {
  const num = Number.isFinite(value) ? value : 0;
  return eurPlainFormatter.format(Math.abs(num) < 0.00001 ? 0 : num);
}

export function formatCrypto(value) {
  const num = Number.isFinite(value) ? value : 0;
  if (Math.abs(num) < 1e-10) return '0';
  return cryptoFormatter.format(num);
}

export function formatDateUtc(date) {
  if (!date) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/**
 * Construye el texto listo para copiar al portapapeles con los importes exactos
 * para trasladar al borrador de Renta Web (AEAT - España).
 */
export function buildRentaWebClipboardText(yearData, year) {
  const rw = yearData.rentaWeb;
  const lines = [
    `====================================================================`,
    `RESUMEN ORIENTATIVO PARA RENTA WEB (IRPF ESPAÑA - EJERCICIO ${year})`,
    `Fuente: Extracto CSV de Crypto.com (Criterio FIFO)`,
    `AVISO: Verifica siempre la numeración exacta de casillas en la campaña vigente de la AEAT.`,
    `====================================================================`,
    ``,
    `1. GANANCIAS Y PÉRDIDAS PATRIMONIALES POR TRANSMISIÓN DE MONEDAS VIRTUALES (BASE DEL AHORRO)`,
    `   [Casilla 1800: Moneda | Casilla 1804: Valor transmisión | Casilla 1806: Valor adquisición FIFO]`,
  ];

  if (rw.disposalsByCurrency.length === 0) {
    lines.push(`   - Sin transmisiones (ventas o permutas) registradas en ${year}.`);
  } else {
    for (const item of rw.disposalsByCurrency) {
      const sign = item.netGainLossEur >= 0 ? '+' : '';
      lines.push(
        `   - ${item.currency} (${item.operationsCount} op.): ` +
          `Casilla 1804 = ${formatEurPlain(item.transmissionEur)} EUR | ` +
          `Casilla 1806 = ${formatEurPlain(item.acquisitionFifoEur)} EUR | ` +
          `Resultado = ${sign}${formatEurPlain(item.netGainLossEur)} EUR`
      );
    }
    const totalSign = rw.totalCapitalGainLossEur >= 0 ? '+' : '';
    lines.push(`   ------------------------------------------------------------------`);
    lines.push(
      `   TOTAL TRANSMISIONES: ` +
        `Transmisión (1804) = ${formatEurPlain(rw.totalTransmissionEur)} EUR | ` +
        `Adquisición FIFO (1806) = ${formatEurPlain(rw.totalAcquisitionEur)} EUR | ` +
        `Resultado Neto = ${totalSign}${formatEurPlain(rw.totalCapitalGainLossEur)} EUR`
    );
  }

  lines.push(``);
  lines.push(`2. RENDIMIENTOS DEL CAPITAL MOBILIARIO - STAKING / CRYPTO EARN (BASE DEL AHORRO)`);
  lines.push(`   Casilla 0033 (Otros rendimientos del capital mobiliario): ${formatEurPlain(rw.box0033TotalEur)} EUR`);
  if (rw.box0033Items.length > 0) {
    for (const item of rw.box0033Items) {
      lines.push(
        `   - ${item.currency}: ${formatCrypto(item.qty)} ${item.currency} = ${formatEurPlain(item.eur)} EUR (${item.count} abonos)`
      );
    }
  } else {
    lines.push(`   - Sin intereses de staking / Crypto Earn en ${year}.`);
  }

  lines.push(``);
  lines.push(`3. GANANCIAS PATRIMONIALES QUE NO DERIVAN DE TRANSMISIÓN - CASHBACK / REFERIDOS (BASE GENERAL)`);
  lines.push(`   Casilla 0304 (Otras ganancias patrimoniales imputables a la base general): ${formatEurPlain(rw.box0304TotalEur)} EUR`);
  if (rw.box0304Items.length > 0) {
    for (const item of rw.box0304Items) {
      lines.push(
        `   - ${item.currency}: ${formatCrypto(item.qty)} ${item.currency} = ${formatEurPlain(item.eur)} EUR (${item.count} abonos)`
      );
    }
  } else {
    lines.push(`   - Sin cashback ni recompensas promocionales en ${year}.`);
  }

  lines.push(``);
  lines.push(`Generado localmente en el navegador (sin envío de datos a servidores externos).`);
  return lines.join('\n');
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[;"\n\r,]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Genera el informe fiscal detallado operación por operación en formato CSV
 * (con separador ';' compatible con Excel en España y UTF-8 BOM).
 */
export function buildDetailedAuditCsv(operations, year) {
  const filtered = operations.filter((op) => op.year === year);
  const headers = [
    'Fecha_UTC',
    'Ejercicio',
    'Categoria',
    'Transaction_Kind',
    'Casilla_AEAT',
    'Base_Imponible',
    'Moneda_Principal',
    'Cantidad_Principal',
    'Moneda_Destino',
    'Cantidad_Destino',
    'Valor_Mercado_EUR',
    'Valor_Transmision_1804_EUR',
    'Coste_Adquisicion_FIFO_1806_EUR',
    'Plusvalia_Minusvalia_EUR',
    'Rendimiento_0033_EUR',
    'Ganancia_No_Transmision_0304_EUR',
    'Detalle_Lotes_FIFO',
    'Descripcion',
    'Transaction_Hash',
  ];

  const rows = [headers.join(';')];

  for (const op of filtered) {
    const boxMeta = TAX_BOXES[op.taxBox] || TAX_BOXES.NONE;
    const catMeta = OP_CATEGORIES[op.category] || OP_CATEGORIES.UNKNOWN;
    const lotsDetail = (op.matchedLots || [])
      .map(
        (l) =>
          `${formatCrypto(l.qty)} ud. (adq. ${formatDateUtc(l.acquiredDate).slice(0, 10)}, coste ${l.costEur.toFixed(2)} EUR, origen ${l.source})`
      )
      .join(' | ');

    const row = [
      formatDateUtc(op.date),
      op.year ?? '',
      catMeta.label,
      op.kind,
      boxMeta.code,
      boxMeta.baseLabel,
      op.currency || '',
      op.amount ? op.amount.toFixed(8).replace('.', ',') : '0',
      op.toCurrency || '',
      op.toAmount ? op.toAmount.toFixed(8).replace('.', ',') : '',
      op.eurValue.toFixed(2).replace('.', ','),
      op.isTaxableDisposal ? op.transmissionValueEur.toFixed(2).replace('.', ',') : '',
      op.isTaxableDisposal ? op.fifoCostEur.toFixed(2).replace('.', ',') : '',
      op.isTaxableDisposal ? op.gainLossEur.toFixed(2).replace('.', ',') : '',
      op.taxBox === 'BOX_0033' ? op.eurValue.toFixed(2).replace('.', ',') : '',
      op.taxBox === 'BOX_0304'
        ? (op.category === 'REWARD_REVERT' ? -op.eurValue : op.eurValue).toFixed(2).replace('.', ',')
        : '',
      lotsDetail + (op.uncoveredQty > 1e-10 ? ` [AVISO: ${formatCrypto(op.uncoveredQty)} ud. sin lote previo -> coste 0 EUR]` : ''),
      op.description,
      op.hash,
    ];

    rows.push(row.map(escapeCsvCell).join(';'));
  }

  return '\uFEFF' + rows.join('\n');
}

/**
 * Genera el informe fiscal completo en texto plano (.txt) con resumen de casillas
 * y desglose operación por operación justificativo ante una comprobación de Hacienda.
 */
export function buildDetailedAuditTxt(yearData, operations, year) {
  const header = buildRentaWebClipboardText(yearData, year);
  const filtered = operations.filter((op) => op.year === year);

  const lines = [
    header,
    ``,
    `====================================================================`,
    `DESGLOSE OPERACIÓN POR OPERACIÓN (EJERCICIO ${year})`,
    `Total movimientos en el ejercicio: ${filtered.length}`,
    `====================================================================`,
    ``,
  ];

  filtered.forEach((op, idx) => {
    const boxMeta = TAX_BOXES[op.taxBox] || TAX_BOXES.NONE;
    const catMeta = OP_CATEGORIES[op.category] || OP_CATEGORIES.UNKNOWN;
    lines.push(
      `#${idx + 1} | ${formatDateUtc(op.date)} UTC | ${catMeta.label} (${op.kind}) | Casilla: ${boxMeta.code} (${boxMeta.baseLabel})`
    );
    lines.push(
      `   Descripción: ${op.description || '—'}${op.hash ? ` | Hash: ${op.hash}` : ''}`
    );

    if (op.category === 'EXCHANGE') {
      lines.push(
        `   Permuta: ${formatCrypto(op.amount)} ${op.currency} → ${formatCrypto(op.toAmount)} ${op.toCurrency} (Valor mercado: ${formatEur(op.eurValue)})`
      );
    } else {
      lines.push(
        `   Movimiento: ${formatCrypto(op.amount)} ${op.currency} (Valor mercado: ${formatEur(op.eurValue)})`
      );
    }

    if (op.isTaxableDisposal) {
      const sign = op.gainLossEur >= 0 ? '+' : '';
      lines.push(
        `   Cálculo FIFO -> Valor transmisión (1804): ${formatEur(op.transmissionValueEur)} | Coste FIFO (1806): ${formatEur(op.fifoCostEur)} | Resultado: ${sign}${formatEur(op.gainLossEur)}`
      );
      if (op.matchedLots && op.matchedLots.length > 0) {
        lines.push(`   Lotes FIFO consumidos:`);
        for (const lot of op.matchedLots) {
          lines.push(
            `      · ${formatCrypto(lot.qty)} ${op.currency} adquiridos el ${formatDateUtc(lot.acquiredDate)} (${lot.source}) -> coste imputado: ${formatEur(lot.costEur)}`
          );
        }
      }
      if (op.uncoveredQty > 1e-10) {
        lines.push(
          `   [!] AVISO: ${formatCrypto(op.uncoveredQty)} ${op.currency} sin lote de adquisición previo en este CSV (coste asignado: 0,00 €).`
        );
      }
    } else if (op.taxBox === 'BOX_0033') {
      lines.push(
        `   Imputación Casilla 0033 (Base del Ahorro): +${formatEur(op.eurValue)} (fijado también como coste FIFO de las nuevas unidades).`
      );
    } else if (op.taxBox === 'BOX_0304') {
      const signed = op.category === 'REWARD_REVERT' ? -op.eurValue : op.eurValue;
      lines.push(
        `   Imputación Casilla 0304 (Base General): ${signed >= 0 ? '+' : ''}${formatEur(signed)} (fijado como ajuste/coste FIFO).`
      );
    }
    lines.push(``);
  });

  return lines.join('\n');
}

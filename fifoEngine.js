/**
 * fifoEngine.js
 * -----------------------------------------------------------------------------
 * Motor de cálculo contable y fiscal bajo criterio FIFO (First-In, First-Out)
 * adaptado a la normativa del IRPF en España (AEAT) para extractos de Crypto.com.
 *
 * Características clave:
 * - Ordenación cronológica estricta (UTC) con desempate seguro (entradas antes que salidas).
 * - Gestión de colas de lotes FIFO independientes por criptomoneda.
 * - Tratamiento fiscal de permutas (crypto_exchange) como transmisión + nueva adquisición.
 * - Imputación de valor de mercado en recepción como coste FIFO para Staking/Earn (0033)
 *   y Cashback/Referidos (0304), evitando la doble imposición en ventas futuras.
 * - Snapshots de saldo inicial y final de cartera para cada año fiscal.
 */

import { classifyTransaction, isFiatCurrency } from './taxMapper.js';

const EPSILON = 1e-10;

const MONTH_LABELS_ES = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

/**
 * Prioridad de desempate cuando dos operaciones ocurren en el mismo segundo exacto.
 * Las adquisiciones/entradas se procesan antes que las salidas/transmisiones.
 */
function getTieBreakPriority(category) {
  switch (category) {
    case 'DEPOSIT':
    case 'BUY':
    case 'ACQUIRE_SWAP':
    case 'EARN_INTEREST':
    case 'REWARD_GENERAL':
      return 1;
    case 'INTERNAL':
      return 2;
    case 'EXCHANGE':
    case 'SELL':
    case 'REWARD_REVERT':
    case 'WITHDRAWAL':
      return 3;
    default:
      return 4;
  }
}

/**
 * Crea un objeto de métricas acumuladas por moneda para un año fiscal.
 */
function createEmptyCurrencyYearStats(currency, openingBalance, openingCostBasisEur) {
  return {
    currency,
    openingBalance,
    openingCostBasisEur,
    closingBalance: openingBalance,
    closingCostBasisEur: openingCostBasisEur,
    boughtQty: 0,
    boughtEur: 0,
    fiatBoughtEur: 0,
    soldQty: 0,
    soldEur: 0,
    fifoCostEur: 0,
    netGainLossEur: 0,
    disposalCount: 0,
    earnInterestQty: 0,
    earnInterestEur: 0,
    earnCount: 0,
    generalRewardQty: 0,
    generalRewardEur: 0,
    generalRewardCount: 0,
    totalRewardsEur: 0,
    depositedQty: 0,
    withdrawnQty: 0,
    hasActivity: false,
  };
}

/**
 * Ejecuta el motor FIFO completo sobre las filas crudas parseadas por PapaParse.
 *
 * @param {Array<Object>} rawRows - Filas crudas del CSV de Crypto.com.
 * @param {Object} [options] - Opciones del motor.
 * @param {'zero'|'native'} [options.depositCostMode='zero'] - Coste asignado a depósitos externos sin historial previo.
 * @returns {Object} Resultado estructurado por año, operaciones enriquecidas y avisos.
 */
export function runFifoAnalysis(rawRows, options = {}) {
  const depositCostMode = options.depositCostMode === 'native' ? 'native' : 'zero';

  // 1. Clasificar y filtrar filas válidas
  const classified = [];
  let skippedInvalidRows = 0;
  let nonEurRowsCount = 0;

  rawRows.forEach((row, index) => {
    // Ignorar filas completamente vacías
    const hasValues = Object.values(row || {}).some((v) => String(v ?? '').trim() !== '');
    if (!hasValues) return;

    const tx = classifyTransaction(row, index + 1);
    if (!tx.date || !tx.year) {
      skippedInvalidRows += 1;
      return;
    }

    if (tx.nativeCurrency && tx.nativeCurrency !== 'EUR') {
      nonEurRowsCount += 1;
    }

    classified.push(tx);
  });

  if (classified.length === 0) {
    return {
      isEmpty: true,
      years: [],
      byYear: {},
      operations: [],
      currencies: [],
      unknownKinds: [],
      warnings: {
        skippedInvalidRows,
        nonEurRowsCount,
        uncoveredDisposals: [],
        externalDepositsCount: 0,
        externalWithdrawalsCount: 0,
      },
      totals: {
        totalOperations: 0,
        fiatInvestedAllTimeEur: 0,
        currentPortfolioCostBasisEur: 0,
      },
    };
  }

  // 2. Ordenar cronológicamente de más antigua a más reciente (estricto para FIFO)
  classified.sort((a, b) => {
    const timeDiff = a.date.getTime() - b.date.getTime();
    if (timeDiff !== 0) return timeDiff;
    const prioDiff = getTieBreakPriority(a.category) - getTieBreakPriority(b.category);
    if (prioDiff !== 0) return prioDiff;
    // Crypto.com exporta de más nueva a más antigua, así que invertimos el rowIndex en empate
    return b.rowIndex - a.rowIndex;
  });

  // 3. Determinar el rango continuo de años fiscales
  const txYears = classified.map((t) => t.year);
  const minYear = Math.min(...txYears);
  const maxYear = Math.max(...txYears);
  const years = [];
  for (let y = minYear; y <= maxYear; y += 1) {
    years.push(y);
  }

  // Agrupar transacciones por año
  const txsByYear = new Map();
  for (const y of years) txsByYear.set(y, []);
  for (const tx of classified) {
    txsByYear.get(tx.year).push(tx);
  }

  // Colas FIFO globales por criptomoneda: Map<currency, Array<Lot>>
  const lotsByCurrency = new Map();
  let lotIdCounter = 1;

  const getQueue = (currency) => {
    if (!lotsByCurrency.has(currency)) {
      lotsByCurrency.set(currency, []);
    }
    return lotsByCurrency.get(currency);
  };

  const getCurrencyBalance = (currency) => {
    const queue = lotsByCurrency.get(currency);
    if (!queue) return 0;
    const sum = queue.reduce((acc, lot) => acc + lot.remainingQty, 0);
    return Math.abs(sum) < EPSILON ? 0 : sum;
  };

  const getCurrencyCostBasis = (currency) => {
    const queue = lotsByCurrency.get(currency);
    if (!queue) return 0;
    const sum = queue.reduce((acc, lot) => acc + lot.remainingQty * lot.unitCostEur, 0);
    return Math.abs(sum) < 1e-6 ? 0 : sum;
  };

  const getTotalPortfolioCostBasis = () => {
    let total = 0;
    for (const currency of lotsByCurrency.keys()) {
      total += getCurrencyCostBasis(currency);
    }
    return total;
  };

  const pushLot = (currency, qty, totalCostEur, date, source, txId) => {
    if (!currency || isFiatCurrency(currency) || qty <= EPSILON) return;
    const queue = getQueue(currency);
    const safeCost = Math.max(0, totalCostEur);
    queue.push({
      id: lotIdCounter++,
      acquiredDate: date,
      originalQty: qty,
      remainingQty: qty,
      unitCostEur: qty > EPSILON ? safeCost / qty : 0,
      source,
      txId,
    });
  };

  /**
   * Consume unidades de la cola FIFO de una moneda.
   * Devuelve el coste FIFO total imputado, el detalle de lotes consumidos y
   * si faltaron unidades (uncoveredQty > 0) por falta de historial previo en el CSV.
   */
  const consumeFifo = (currency, qtyToConsume) => {
    const queue = getQueue(currency);
    let remainingToTake = qtyToConsume;
    let totalCostEur = 0;
    const matchedLots = [];

    while (remainingToTake > EPSILON && queue.length > 0) {
      const oldest = queue[0];
      const take = Math.min(oldest.remainingQty, remainingToTake);
      const costEur = take * oldest.unitCostEur;

      totalCostEur += costEur;
      matchedLots.push({
        lotId: oldest.id,
        acquiredDate: oldest.acquiredDate,
        qty: take,
        unitCostEur: oldest.unitCostEur,
        costEur,
        source: oldest.source,
      });

      oldest.remainingQty -= take;
      remainingToTake -= take;

      if (oldest.remainingQty <= EPSILON) {
        queue.shift();
      }
    }

    const uncoveredQty = remainingToTake > EPSILON ? remainingToTake : 0;
    return { totalCostEur, matchedLots, uncoveredQty };
  };

  /**
   * Para devoluciones de cashback (card_cashback_reverted), retira unidades
   * preferentemente desde el último lote de recompensa o FIFO sin generar venta fiscal.
   */
  const removeRevertedUnits = (currency, qtyToRemove) => {
    const queue = getQueue(currency);
    let remaining = qtyToRemove;
    // Intentar retirar primero de lotes recientes de recompensa para mayor fidelidad
    for (let i = queue.length - 1; i >= 0 && remaining > EPSILON; i -= 1) {
      if (queue[i].source === 'Cashback/Recompensa (0304)') {
        const take = Math.min(queue[i].remainingQty, remaining);
        queue[i].remainingQty -= take;
        remaining -= take;
        if (queue[i].remainingQty <= EPSILON) {
          queue.splice(i, 1);
        }
      }
    }
    // Si aún falta, consumir FIFO normal sin generar hecho imponible
    if (remaining > EPSILON) {
      consumeFifo(currency, remaining);
    }
  };

  // Estructuras de salida globales
  const allOperations = [];
  const byYear = {};
  const unknownKindsMap = new Map();
  const uncoveredDisposals = [];
  const allCurrenciesSet = new Set();

  let externalDepositsCount = 0;
  let externalWithdrawalsCount = 0;
  let fiatInvestedAllTimeEur = 0;
  let opCounter = 1;

  // 4. Procesar año por año manteniendo snapshots exactos de inicio y cierre
  for (const year of years) {
    const yearTxs = txsByYear.get(year) || [];
    const currencyStatsMap = new Map();

    // Inicializar monedas que ya tenían saldo al comienzo del año
    for (const currency of lotsByCurrency.keys()) {
      const openingBal = getCurrencyBalance(currency);
      const openingCost = getCurrencyCostBasis(currency);
      if (openingBal > EPSILON) {
        currencyStatsMap.set(
          currency,
          createEmptyCurrencyYearStats(currency, openingBal, openingCost)
        );
      }
    }

    const ensureCurrencyStats = (currency) => {
      if (!currency || isFiatCurrency(currency)) return null;
      allCurrenciesSet.add(currency);
      if (!currencyStatsMap.has(currency)) {
        currencyStatsMap.set(
          currency,
          createEmptyCurrencyYearStats(
            currency,
            getCurrencyBalance(currency),
            getCurrencyCostBasis(currency)
          )
        );
      }
      return currencyStatsMap.get(currency);
    };

    const monthlyPurchasesEur = new Array(12).fill(0);
    const monthlyRewardsEur = new Array(12).fill(0);
    const monthlyEarnEur = new Array(12).fill(0);
    const monthlyGeneralRewardEur = new Array(12).fill(0);

    const box0033KindMap = new Map();
    const box0304KindMap = new Map();
    const addKindStat = (map, kind, qty, eur) => {
      if (!map.has(kind)) {
        map.set(kind, { kind, count: 0, qty: 0, eur: 0 });
      }
      const item = map.get(kind);
      item.count += 1;
      item.qty += qty;
      item.eur += eur;
    };

    let fiatInvestedYearEur = 0;

    // Procesar cada transacción del año
    for (const tx of yearTxs) {
      const opId = opCounter++;
      const op = {
        ...tx,
        id: opId,
        isTaxableDisposal: false,
        transmissionValueEur: 0,
        fifoCostEur: 0,
        gainLossEur: 0,
        matchedLots: [],
        uncoveredQty: 0,
      };

      const monthIdx = tx.month ?? 0;

      if (tx.category === 'BUY') {
        const stats = ensureCurrencyStats(tx.currency);
        if (stats && tx.amount > EPSILON) {
          pushLot(tx.currency, tx.amount, tx.eurValue, tx.date, 'Compra Fiat', opId);
          stats.boughtQty += tx.amount;
          stats.boughtEur += tx.eurValue;
          stats.fiatBoughtEur += tx.eurValue;
          stats.hasActivity = true;

          fiatInvestedYearEur += tx.eurValue;
          fiatInvestedAllTimeEur += tx.eurValue;
          monthlyPurchasesEur[monthIdx] += tx.eurValue;
        }
      } else if (tx.category === 'ACQUIRE_SWAP') {
        const stats = ensureCurrencyStats(tx.currency);
        if (stats && tx.amount > EPSILON) {
          pushLot(tx.currency, tx.amount, tx.eurValue, tx.date, 'Conversión/Swap', opId);
          stats.boughtQty += tx.amount;
          stats.boughtEur += tx.eurValue;
          stats.hasActivity = true;
        }
      } else if (tx.category === 'EXCHANGE') {
        // Permuta cripto -> cripto:
        // 1) Venta FIFO de la moneda origen al valor de mercado en EUR
        const fromStats = ensureCurrencyStats(tx.currency);
        if (fromStats && tx.amount > EPSILON) {
          const consumed = consumeFifo(tx.currency, tx.amount);
          const transmissionEur = tx.eurValue;
          const gainLossEur = transmissionEur - consumed.totalCostEur;

          op.isTaxableDisposal = true;
          op.transmissionValueEur = transmissionEur;
          op.fifoCostEur = consumed.totalCostEur;
          op.gainLossEur = gainLossEur;
          op.matchedLots = consumed.matchedLots;
          op.uncoveredQty = consumed.uncoveredQty;

          fromStats.soldQty += tx.amount;
          fromStats.soldEur += transmissionEur;
          fromStats.fifoCostEur += consumed.totalCostEur;
          fromStats.netGainLossEur += gainLossEur;
          fromStats.disposalCount += 1;
          fromStats.hasActivity = true;

          if (consumed.uncoveredQty > EPSILON) {
            uncoveredDisposals.push({
              year,
              date: tx.date,
              currency: tx.currency,
              uncoveredQty: consumed.uncoveredQty,
              kind: tx.kind,
              opId,
            });
          }
        }

        // 2) Adquisición simultánea de la moneda destino por ese mismo valor en EUR
        const toStats = ensureCurrencyStats(tx.toCurrency);
        if (toStats && tx.toAmount > EPSILON) {
          pushLot(tx.toCurrency, tx.toAmount, tx.eurValue, tx.date, `Permuta desde ${tx.currency}`, opId);
          toStats.boughtQty += tx.toAmount;
          toStats.boughtEur += tx.eurValue;
          toStats.hasActivity = true;
        }
      } else if (tx.category === 'SELL') {
        const stats = ensureCurrencyStats(tx.currency);
        if (stats && tx.amount > EPSILON) {
          const consumed = consumeFifo(tx.currency, tx.amount);
          const transmissionEur = tx.eurValue;
          const gainLossEur = transmissionEur - consumed.totalCostEur;

          op.isTaxableDisposal = true;
          op.transmissionValueEur = transmissionEur;
          op.fifoCostEur = consumed.totalCostEur;
          op.gainLossEur = gainLossEur;
          op.matchedLots = consumed.matchedLots;
          op.uncoveredQty = consumed.uncoveredQty;

          stats.soldQty += tx.amount;
          stats.soldEur += transmissionEur;
          stats.fifoCostEur += consumed.totalCostEur;
          stats.netGainLossEur += gainLossEur;
          stats.disposalCount += 1;
          stats.hasActivity = true;

          if (consumed.uncoveredQty > EPSILON) {
            uncoveredDisposals.push({
              year,
              date: tx.date,
              currency: tx.currency,
              uncoveredQty: consumed.uncoveredQty,
              kind: tx.kind,
              opId,
            });
          }
        }
      } else if (tx.category === 'EARN_INTEREST') {
        // Casilla 0033 (Base del Ahorro) + nuevo lote FIFO al valor de recepción
        const stats = ensureCurrencyStats(tx.currency);
        if (stats && tx.amount > EPSILON) {
          pushLot(tx.currency, tx.amount, tx.eurValue, tx.date, 'Staking/Earn (0033)', opId);
          stats.earnInterestQty += tx.amount;
          stats.earnInterestEur += tx.eurValue;
          stats.totalRewardsEur += tx.eurValue;
          stats.earnCount += 1;
          stats.hasActivity = true;

          addKindStat(box0033KindMap, tx.kind, tx.amount, tx.eurValue);
          monthlyEarnEur[monthIdx] += tx.eurValue;
          monthlyRewardsEur[monthIdx] += tx.eurValue;
        }
      } else if (tx.category === 'REWARD_GENERAL') {
        // Casilla 0304 (Base General) + nuevo lote FIFO al valor de recepción
        const stats = ensureCurrencyStats(tx.currency);
        if (stats && tx.amount > EPSILON) {
          pushLot(tx.currency, tx.amount, tx.eurValue, tx.date, 'Cashback/Recompensa (0304)', opId);
          stats.generalRewardQty += tx.amount;
          stats.generalRewardEur += tx.eurValue;
          stats.totalRewardsEur += tx.eurValue;
          stats.generalRewardCount += 1;
          stats.hasActivity = true;

          addKindStat(box0304KindMap, tx.kind, tx.amount, tx.eurValue);
          monthlyGeneralRewardEur[monthIdx] += tx.eurValue;
          monthlyRewardsEur[monthIdx] += tx.eurValue;
        }
      } else if (tx.category === 'REWARD_REVERT') {
        const stats = ensureCurrencyStats(tx.currency);
        if (stats && tx.amount > EPSILON) {
          removeRevertedUnits(tx.currency, tx.amount);
          stats.generalRewardQty -= tx.amount;
          stats.generalRewardEur -= tx.eurValue;
          stats.totalRewardsEur -= tx.eurValue;
          stats.hasActivity = true;

          addKindStat(box0304KindMap, tx.kind, -tx.amount, -tx.eurValue);
          monthlyGeneralRewardEur[monthIdx] -= tx.eurValue;
          monthlyRewardsEur[monthIdx] -= tx.eurValue;
        }
      } else if (tx.category === 'DEPOSIT') {
        const stats = ensureCurrencyStats(tx.currency);
        if (stats && tx.amount > EPSILON) {
          const lotCost = depositCostMode === 'native' ? tx.eurValue : 0;
          const lotSource =
            depositCostMode === 'native'
              ? 'Depósito externo (valor estimado)'
              : 'Depósito externo (coste 0 €)';
          pushLot(tx.currency, tx.amount, lotCost, tx.date, lotSource, opId);
          stats.depositedQty += tx.amount;
          stats.hasActivity = true;
          externalDepositsCount += 1;
          op.notes =
            depositCostMode === 'native'
              ? 'Depósito externo valorado a precio de mercado del día de entrada (estimación).'
              : 'Depósito externo registrado con coste FIFO 0 € por defecto (verifica tu coste real de origen).';
        }
      } else if (tx.category === 'WITHDRAWAL') {
        const stats = ensureCurrencyStats(tx.currency);
        if (stats && tx.amount > EPSILON) {
          consumeFifo(tx.currency, tx.amount);
          stats.withdrawnQty += tx.amount;
          stats.hasActivity = true;
          externalWithdrawalsCount += 1;
          op.notes = 'Retirada a wallet externa (traspaso no tributable; recuerda que FIFO es global entre todas tus wallets).';
        }
      } else if (tx.category === 'UNKNOWN') {
        if (!unknownKindsMap.has(tx.kind)) {
          unknownKindsMap.set(tx.kind, {
            kind: tx.kind,
            count: 0,
            totalEur: 0,
            sampleDescription: tx.description || '—',
            currencies: new Set(),
          });
        }
        const entry = unknownKindsMap.get(tx.kind);
        entry.count += 1;
        entry.totalEur += tx.eurValue;
        if (tx.currency) entry.currencies.add(tx.currency);
        op.notes = 'Tipo de operación no reconocido: excluido del cálculo automático hasta revisión.';
      }

      allOperations.push(op);
    }

    // 5. Consolidar saldos finales del año y construir resúmenes de Renta Web
    const currencySummaries = [];
    const disposalsByCurrency = [];
    const box0033Items = [];
    const box0304Items = [];

    let totalTransmissionEur = 0;
    let totalAcquisitionEur = 0;
    let totalCapitalGainLossEur = 0;
    let box0033TotalEur = 0;
    let box0304TotalEur = 0;

    for (const [currency, stats] of currencyStatsMap.entries()) {
      stats.closingBalance = getCurrencyBalance(currency);
      stats.closingCostBasisEur = getCurrencyCostBasis(currency);

      // Mostrar monedas con saldo inicial, saldo final o actividad en el año
      if (
        stats.hasActivity ||
        stats.openingBalance > EPSILON ||
        stats.closingBalance > EPSILON
      ) {
        currencySummaries.push(stats);
      }

      if (stats.disposalCount > 0) {
        disposalsByCurrency.push({
          currency,
          operationsCount: stats.disposalCount,
          soldQty: stats.soldQty,
          transmissionEur: stats.soldEur,
          acquisitionFifoEur: stats.fifoCostEur,
          netGainLossEur: stats.netGainLossEur,
        });
        totalTransmissionEur += stats.soldEur;
        totalAcquisitionEur += stats.fifoCostEur;
        totalCapitalGainLossEur += stats.netGainLossEur;
      }

      if (stats.earnCount > 0 || Math.abs(stats.earnInterestEur) > 1e-6) {
        box0033Items.push({
          currency,
          qty: stats.earnInterestQty,
          eur: stats.earnInterestEur,
          count: stats.earnCount,
        });
        box0033TotalEur += stats.earnInterestEur;
      }

      if (stats.generalRewardCount > 0 || Math.abs(stats.generalRewardEur) > 1e-6) {
        box0304Items.push({
          currency,
          qty: stats.generalRewardQty,
          eur: stats.generalRewardEur,
          count: stats.generalRewardCount,
        });
        box0304TotalEur += stats.generalRewardEur;
      }
    }

    // Ordenar resúmenes por relevancia (actividad fiscal / valor)
    currencySummaries.sort((a, b) => {
      const scoreA = Math.abs(a.netGainLossEur) + a.soldEur + a.boughtEur + a.totalRewardsEur + a.closingCostBasisEur;
      const scoreB = Math.abs(b.netGainLossEur) + b.soldEur + b.boughtEur + b.totalRewardsEur + b.closingCostBasisEur;
      return scoreB - scoreA || a.currency.localeCompare(b.currency);
    });

    disposalsByCurrency.sort((a, b) => b.transmissionEur - a.transmissionEur);
    box0033Items.sort((a, b) => b.eur - a.eur);
    box0304Items.sort((a, b) => b.eur - a.eur);
    const box0033ByKind = Array.from(box0033KindMap.values()).sort((a, b) => Math.abs(b.eur) - Math.abs(a.eur));
    const box0304ByKind = Array.from(box0304KindMap.values()).sort((a, b) => Math.abs(b.eur) - Math.abs(a.eur));

    const portfolioCostBasisEndOfYearEur = getTotalPortfolioCostBasis();

    byYear[year] = {
      year,
      currencySummaries,
      rentaWeb: {
        disposalsByCurrency,
        totalTransmissionEur,
        totalAcquisitionEur,
        totalCapitalGainLossEur,
        box0033TotalEur,
        box0033Items,
        box0033ByKind,
        box0304TotalEur,
        box0304Items,
        box0304ByKind,
      },
      kpis: {
        fiatInvestedYearEur,
        fiatInvestedCumulativeEur: fiatInvestedAllTimeEur,
        portfolioCostBasisEndOfYearEur,
        netGainLossYearEur: totalCapitalGainLossEur,
        totalRewardsYearEur: box0033TotalEur + box0304TotalEur,
        box0033TotalEur,
        box0304TotalEur,
      },
      monthlyStats: {
        labels: MONTH_LABELS_ES,
        purchasesEur: monthlyPurchasesEur,
        rewardsEur: monthlyRewardsEur,
        earnEur: monthlyEarnEur,
        generalRewardEur: monthlyGeneralRewardEur,
      },
    };
  }

  const currentPortfolioCostBasisEur = getTotalPortfolioCostBasis();

  // Convertir unknownKindsMap a array serializable
  const unknownKinds = Array.from(unknownKindsMap.values()).map((u) => ({
    ...u,
    currencies: Array.from(u.currencies),
  }));

  // Devolver operaciones ordenadas de más reciente a más antigua para la tabla de historial
  const operationsDesc = [...allOperations].reverse();

  return {
    isEmpty: false,
    years,
    byYear,
    operations: operationsDesc,
    operationsChronological: allOperations,
    currencies: Array.from(allCurrenciesSet).sort(),
    unknownKinds,
    warnings: {
      skippedInvalidRows,
      nonEurRowsCount,
      uncoveredDisposals,
      externalDepositsCount,
      externalWithdrawalsCount,
    },
    totals: {
      totalOperations: allOperations.length,
      fiatInvestedAllTimeEur,
      currentPortfolioCostBasisEur,
    },
  };
}

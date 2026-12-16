/**
 * Calculadora de Préstamos en Lempiras (L.)
 * Aplicación web instalable (PWA) optimizada para celulares.
 */

const STORAGE_KEY = 'hn_calc_prestamos_guardados_v3';

const state = {
  amount: 50000,
  term: 24,
  termUnit: 'months',        // 'months' | 'years'
  rate: 18,
  rateType: 'annual',        // 'annual' | 'monthly'
  frequency: 'monthly',      // 'monthly' | 'biweekly' | 'weekly'
  startDate: new Date().toISOString().split('T')[0],
  amortSystem: 'french',     // 'french' | 'german'
  insurance: 0,
  insuranceType: 'fixed',    // 'fixed' | 'percent_annual'
  savings: 0,
  commission: 0,
  commissionType: 'percent', // 'percent' | 'fixed'
  commissionMode: 'deducted',// 'deducted' | 'financed'
  income: 0,
  extraAmount: 0,
  extraPeriod: 6,
  extraMode: 'once',         // 'once' | 'recurring'
  showAllRows: false
};

let savedScenarios = [];
try {
  savedScenarios = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  if (!Array.isArray(savedScenarios)) savedScenarios = [];
} catch (e) {
  savedScenarios = [];
}

let lastSimulation = null;
let deferredInstallPrompt = null;

// --- FORMATEO EN LEMPIRAS ---
function formatLempira(value) {
  const num = Number.isFinite(value) ? value : 0;
  return 'L. ' + num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function formatNumberInput(value) {
  const clean = String(value).replace(/[^0-9.]/g, '');
  const parts = clean.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.length > 1 ? `${parts[0]}.${parts[1].slice(0, 2)}` : parts[0];
}

function parseFormattedNumber(str) {
  const num = parseFloat(String(str).replace(/,/g, ''));
  return Number.isFinite(num) ? num : 0;
}

function formatDateShort(dateObj) {
  const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const day = String(dateObj.getDate()).padStart(2, '0');
  const month = months[dateObj.getMonth()];
  const year = String(dateObj.getFullYear()).slice(-2);
  return `${day} ${month} ${year}`;
}

function addPeriodToDate(baseDateStr, stepIndex, frequency) {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  if (frequency === 'monthly') {
    date.setMonth(date.getMonth() + stepIndex);
  } else if (frequency === 'biweekly') {
    date.setDate(date.getDate() + stepIndex * 15);
  } else if (frequency === 'weekly') {
    date.setDate(date.getDate() + stepIndex * 7);
  }
  return date;
}

// --- MOTOR FINANCIERO ---
function getPeriodsConfig() {
  const periodsPerYear = state.frequency === 'monthly' ? 12 : state.frequency === 'biweekly' ? 24 : 52;
  const totalMonths = state.termUnit === 'years' ? state.term * 12 : state.term;
  let totalPeriods = totalMonths;
  if (state.frequency === 'biweekly') totalPeriods = Math.round(totalMonths * 2);
  if (state.frequency === 'weekly') totalPeriods = Math.round(totalMonths * (52 / 12));
  totalPeriods = Math.max(1, totalPeriods);

  const annualRate = state.rateType === 'annual' ? state.rate / 100 : (state.rate * 12) / 100;
  const periodicRate = annualRate / periodsPerYear;

  return { periodsPerYear, totalPeriods, annualRate, periodicRate };
}

function computeSchedule(cfg, withExtra) {
  const { periodsPerYear, totalPeriods, periodicRate } = cfg;

  const commValue = state.commissionType === 'percent'
    ? state.amount * (state.commission / 100)
    : state.commission;

  const financedPrincipal = state.commissionMode === 'financed'
    ? state.amount + commValue
    : state.amount;

  const netDisbursed = state.commissionMode === 'deducted'
    ? Math.max(0, state.amount - commValue)
    : state.amount;

  let balance = financedPrincipal;
  const rows = [];
  let totalInstallmentsSum = 0;
  let totalInterest = 0;
  let totalInsurance = 0;
  let totalSavings = 0;
  let totalPrincipalPaid = 0;

  const calcFrenchPayment = (bal, r, n) => {
    if (n <= 0) return bal;
    if (r === 0) return bal / n;
    return bal * ((r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
  };

  const frenchBasePayment = calcFrenchPayment(balance, periodicRate, totalPeriods);
  const germanFixedPrincipal = financedPrincipal / totalPeriods;

  for (let period = 1; period <= totalPeriods; period++) {
    if (balance <= 0.005) break;

    const interest = balance * periodicRate;
    let scheduledPrincipal = 0;

    if (state.amortSystem === 'german') {
      scheduledPrincipal = Math.min(balance, germanFixedPrincipal);
    } else {
      scheduledPrincipal = Math.min(balance, Math.max(0, frenchBasePayment - interest));
    }

    // Abono extraordinario a capital (siempre reduce plazo)
    let extraApplied = 0;
    if (withExtra && state.extraAmount > 0) {
      const appliesThisPeriod =
        (state.extraMode === 'once' && period === state.extraPeriod) ||
        (state.extraMode === 'recurring' && period >= state.extraPeriod);

      if (appliesThisPeriod) {
        const remainingAfterSched = Math.max(0, balance - scheduledPrincipal);
        extraApplied = Math.min(remainingAfterSched, state.extraAmount);
      }
    }

    let totalPrincipalStep = scheduledPrincipal + extraApplied;
    if (balance - totalPrincipalStep < 0.01) {
      totalPrincipalStep = balance;
    }

    // Seguros (L. fijo / cuota por defecto)
    const insuranceStep = state.insuranceType === 'fixed'
      ? state.insurance
      : balance * ((state.insurance / 100) / periodsPerYear);

    // Aportación / Ahorro por cuota
    const savingsStep = state.savings;

    balance = Math.max(0, balance - totalPrincipalStep);

    const totalInstallment = totalPrincipalStep + interest + insuranceStep + savingsStep;

    totalInstallmentsSum += totalInstallment;
    totalInterest += interest;
    totalInsurance += insuranceStep;
    totalSavings += savingsStep;
    totalPrincipalPaid += totalPrincipalStep;

    rows.push({
      period,
      date: addPeriodToDate(state.startDate, period, state.frequency),
      installment: totalInstallment,
      baseInstallment: scheduledPrincipal + interest,
      principal: totalPrincipalStep,
      extraApplied,
      interest,
      insurance: insuranceStep,
      savings: savingsStep,
      balance
    });
  }

  const upfrontComm = state.commissionMode === 'deducted' ? commValue : 0;
  const totalCreditCost = totalPrincipalPaid + totalInterest + totalInsurance + upfrontComm;

  // Duración en días para comparar tiempo exacto entre distintas frecuencias
  const [sy, sm, sd] = state.startDate.split('-').map(Number);
  const startObj = new Date(sy, (sm || 1) - 1, sd || 1);
  const endObj = rows.length > 0 ? rows[rows.length - 1].date : startObj;
  const durationDays = Math.max(1, Math.round((endObj - startObj) / (1000 * 60 * 60 * 24)));

  return {
    rows,
    financedPrincipal,
    netDisbursed,
    commValue,
    totalInstallmentsSum,
    totalPrincipalPaid,
    totalInterest,
    totalInsurance,
    totalSavings,
    totalCreditCost,
    actualPeriods: rows.length,
    durationDays
  };
}

// --- ACTUALIZACIÓN DE INTERFAZ ---
function updateAll() {
  const cfg = getPeriodsConfig();

  // Equivalencia de tasa
  const eqEl = document.getElementById('rateEquivalenceText');
  if (state.rateType === 'annual') {
    const monthlyEq = (state.rate / 12).toFixed(2);
    eqEl.innerHTML = `Equivale al <strong>${monthlyEq}% mensual</strong> sobre saldo`;
  } else {
    const annualEq = (state.rate * 12).toFixed(2);
    eqEl.innerHTML = `Equivale al <strong>${annualEq}% anual</strong> sobre saldo`;
  }

  // Prefijo de Seguros
  document.getElementById('insurancePrefix').textContent = state.insuranceType === 'fixed' ? 'L.' : '%';

  // Badge de opciones avanzadas
  const hasAdvanced =
    state.amortSystem !== 'french' ||
    state.insurance > 0 ||
    state.savings > 0 ||
    state.commission > 0 ||
    state.income > 0;
  document.getElementById('advancedActiveBadge').classList.toggle('hidden', !hasAdvanced);

  // Ejecutar simulación
  const baseline = computeSchedule(cfg, false);
  const sim = computeSchedule(cfg, true);
  lastSimulation = { cfg, baseline, sim };

  const firstRow = sim.rows[0] || { installment: 0, baseInstallment: 0, insurance: 0, savings: 0 };
  const lastRow = sim.rows[sim.rows.length - 1] || firstRow;

  const freqNames = { monthly: 'Mensual', biweekly: 'Quincenal', weekly: 'Semanal' };
  const sysNames = { french: 'Cuota Nivelada', german: 'Cuota Decreciente' };

  document.getElementById('paymentFrequencyLabel').textContent = `Cuota ${freqNames[state.frequency]}`;
  document.getElementById('stickyFreqLabel').textContent = `Cuota ${freqNames[state.frequency]}`;
  document.getElementById('systemSummaryBadge').textContent = sysNames[state.amortSystem];

  // Monto protagonista
  document.getElementById('heroPaymentAmount').textContent = formatLempira(firstRow.installment);
  document.getElementById('stickyAmount').textContent = formatLempira(firstRow.installment);

  const decNote = document.getElementById('heroDecreasingNote');
  if (state.amortSystem === 'german' && sim.rows.length > 1) {
    decNote.classList.remove('hidden');
    decNote.textContent = `Inicia en ${formatLempira(firstRow.installment)} y baja hasta ${formatLempira(lastRow.installment)}`;
  } else if (state.frequency !== 'monthly') {
    const mult = state.frequency === 'biweekly' ? 2 : 4.3333;
    decNote.classList.remove('hidden');
    decNote.textContent = `Equivalente aprox. de ${formatLempira(firstRow.installment * mult)} al mes`;
  } else {
    decNote.classList.add('hidden');
  }

  // Desglose
  document.getElementById('bdBase').textContent = formatLempira(firstRow.baseInstallment);
  const insWrap = document.getElementById('bdInsuranceWrap');
  const savWrap = document.getElementById('bdSavingsWrap');

  if (firstRow.insurance > 0) {
    insWrap.classList.remove('hidden');
    document.getElementById('bdInsurance').textContent = formatLempira(firstRow.insurance);
  } else {
    insWrap.classList.add('hidden');
  }

  if (firstRow.savings > 0) {
    savWrap.classList.remove('hidden');
    document.getElementById('bdSavings').textContent = formatLempira(firstRow.savings);
  } else {
    savWrap.classList.add('hidden');
  }

  // Semáforo de salud financiera
  const healthBanner = document.getElementById('healthBanner');
  if (state.income > 0) {
    const monthlyEquivalent = state.frequency === 'monthly'
      ? firstRow.installment
      : state.frequency === 'biweekly'
        ? firstRow.installment * 2
        : firstRow.installment * 4.3333;
    const ratio = (monthlyEquivalent / state.income) * 100;

    healthBanner.classList.remove('hidden', 'status-green', 'status-amber', 'status-red');
    document.getElementById('healthRatioBadge').textContent = `${ratio.toFixed(1)}% de tu ingreso`;

    if (ratio <= 30) {
      healthBanner.classList.add('status-green');
      document.getElementById('healthTitle').textContent = 'Cuota Saludable';
      document.getElementById('healthDesc').textContent = 'Representa menos del 30% de tu ingreso mensual.';
    } else if (ratio <= 40) {
      healthBanner.classList.add('status-amber');
      document.getElementById('healthTitle').textContent = 'Nivel de Precaución';
      document.getElementById('healthDesc').textContent = 'Compromete entre el 30% y 40% de tu ingreso.';
    } else {
      healthBanner.classList.add('status-red');
      document.getElementById('healthTitle').textContent = 'Cuota Muy Alta';
      document.getElementById('healthDesc').textContent = 'Supera el 40% de tu ingreso mensual.';
    }
  } else {
    healthBanner.classList.add('hidden');
  }

  // KPIs Secundarios
  document.getElementById('kpiTotalInterest').textContent = formatLempira(sim.totalInterest);
  document.getElementById('kpiTotalPaid').textContent = formatLempira(sim.totalCreditCost);

  const thirdBox = document.getElementById('kpiThirdBox');
  const thirdLabel = document.getElementById('kpiThirdLabel');
  const thirdValue = document.getElementById('kpiThirdValue');

  if (sim.totalSavings > 0) {
    thirdBox.classList.add('highlight-savings');
    thirdLabel.textContent = 'Tu Ahorro Acumulado';
    thirdValue.textContent = formatLempira(sim.totalSavings);
  } else {
    thirdBox.classList.remove('highlight-savings');
    thirdLabel.textContent = 'Neto a Recibir';
    thirdValue.textContent = formatLempira(sim.netDisbursed);
  }

  document.getElementById('kpiCountLabel').textContent = `${sim.actualPeriods} cuotas`;
  document.getElementById('kpiEndDate').textContent = lastRow.date ? formatDateShort(lastRow.date) : '--';

  // Gráfico Donut SVG
  updateDonutChart(sim);

  // Simular Abono a Capital (pestaña independiente + aviso en tabla)
  const extraBanner = document.getElementById('extraSavingsBanner');
  const btnClearExtra = document.getElementById('btnClearExtra');
  const tableExtraNotice = document.getElementById('tableExtraNotice');

  if (state.extraAmount > 0) {
    btnClearExtra.classList.remove('hidden');
    tableExtraNotice.classList.remove('hidden');
    const savedMoney = Math.max(0, baseline.totalInterest - sim.totalInterest);
    const savedPeriods = Math.max(0, baseline.actualPeriods - sim.actualPeriods);
    extraBanner.classList.remove('hidden');
    document.getElementById('extraSavingsText').innerHTML =
      `Ahorras <strong>${formatLempira(savedMoney)}</strong> en intereses` +
      (savedPeriods > 0 ? ` y reduces <strong>${savedPeriods} cuota(s)</strong>.` : '.');

    document.getElementById('extraCompareMini').innerHTML = `
      <div>
        <span style="display:block;color:#475569;">Sin abono:</span>
        <strong>${baseline.actualPeriods} cuotas</strong> (${formatLempira(baseline.totalInterest)} int.)
      </div>
      <div>
        <span style="display:block;color:#006B30;">Con abono:</span>
        <strong>${sim.actualPeriods} cuotas</strong> (${formatLempira(sim.totalInterest)} int.)
      </div>
    `;
  } else {
    btnClearExtra.classList.add('hidden');
    tableExtraNotice.classList.add('hidden');
    extraBanner.classList.add('hidden');
  }

  // Tabla de Pagos
  renderAmortizationTable(sim);
}

function updateDonutChart(sim) {
  const circumference = 2 * Math.PI * 46;
  const principalVal = state.amount;
  const interestAndFeesVal = Math.max(0, sim.totalCreditCost - principalVal);
  const savingsVal = sim.totalSavings;
  const grandTotal = Math.max(1, principalVal + interestAndFeesVal + savingsVal);

  const pShare = principalVal / grandTotal;
  const iShare = interestAndFeesVal / grandTotal;
  const sShare = savingsVal / grandTotal;

  const pLen = pShare * circumference;
  const iLen = iShare * circumference;
  const sLen = sShare * circumference;

  const ringP = document.getElementById('ringPrincipal');
  const ringI = document.getElementById('ringInterest');
  const ringS = document.getElementById('ringSavings');

  ringP.style.strokeDasharray = `${pLen} ${circumference}`;
  ringP.style.strokeDashoffset = 0;

  ringI.style.strokeDasharray = `${iLen} ${circumference}`;
  ringI.style.strokeDashoffset = -pLen;

  ringS.style.strokeDasharray = `${sLen} ${circumference}`;
  ringS.style.strokeDashoffset = -(pLen + iLen);

  document.getElementById('donutCapitalPct').textContent = `${Math.round(pShare * 100)}%`;
  document.getElementById('legendPrincipalPct').textContent = `${(pShare * 100).toFixed(1)}%`;
  document.getElementById('legendInterestPct').textContent = `${(iShare * 100).toFixed(1)}%`;

  const savRow = document.getElementById('legendSavingsRow');
  if (savingsVal > 0) {
    savRow.classList.remove('hidden');
    document.getElementById('legendSavingsPct').textContent = `${(sShare * 100).toFixed(1)}%`;
  } else {
    savRow.classList.add('hidden');
  }
}

function renderAmortizationTable(sim) {
  const tbody = document.getElementById('amortTableBody');
  const tfoot = document.getElementById('amortTableFoot');
  const limit = state.showAllRows ? sim.rows.length : Math.min(12, sim.rows.length);
  const visibleRows = sim.rows.slice(0, limit);

  tbody.innerHTML = visibleRows.map(r => {
    const extraBadge = r.extraApplied > 0
      ? `<span class="badge-extra-row">+${formatLempira(r.extraApplied)}</span>`
      : '';
    return `
      <tr class="${r.extraApplied > 0 ? 'row-extra' : ''}">
        <td><strong>${r.period}</strong></td>
        <td>${formatDateShort(r.date)}</td>
        <td class="text-right"><strong>${formatLempira(r.installment)}</strong></td>
        <td class="text-right">${formatLempira(r.principal)}${extraBadge}</td>
        <td class="text-right">${formatLempira(r.interest)}</td>
        <td class="text-right">${formatLempira(r.insurance)}</td>
        <td class="text-right">${formatLempira(r.savings)}</td>
        <td class="text-right">${formatLempira(r.balance)}</td>
      </tr>
    `;
  }).join('');

  // Fila de sumatoria total al final: Cuota, Capital, Interés y Ahorro (sin suma en Seguro ni Saldo)
  tfoot.innerHTML = `
    <tr>
      <td></td>
      <td>Total</td>
      <td class="text-right">${formatLempira(sim.totalInstallmentsSum)}</td>
      <td class="text-right">${formatLempira(sim.totalPrincipalPaid)}</td>
      <td class="text-right">${formatLempira(sim.totalInterest)}</td>
      <td class="text-right"></td>
      <td class="text-right">${formatLempira(sim.totalSavings)}</td>
      <td class="text-right"></td>
    </tr>
  `;

  const expandWrap = document.getElementById('tableExpandWrap');
  const expandBtn = document.getElementById('btnToggleAllRows');
  if (sim.rows.length > 12) {
    expandWrap.classList.remove('hidden');
    expandBtn.textContent = state.showAllRows
      ? 'Mostrar primeras 12 cuotas'
      : `Ver todas las cuotas (${sim.rows.length})`;
  } else {
    expandWrap.classList.add('hidden');
  }
}

// --- PRÉSTAMOS GUARDADOS, EVALUACIÓN Y TABLA DE COMPARACIÓN ---
function persistScenarios() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(savedScenarios));
  } catch (e) {
    console.warn('No se pudo guardar en memoria local:', e);
  }
}

function getEvaluatedAndSortedScenarios() {
  const items = savedScenarios.map((s, originalIndex) => {
    const durationDays = s.durationDays || (s.rawState ? s.rawState.term * 30 : 365);
    return { ...s, originalIndex, durationDays, badges: [], bestRank: 99 };
  });

  if (items.length >= 2) {
    const minTotalPaid = Math.min(...items.map(i => i.totalPaid));
    const minInstallment = Math.min(...items.map(i => i.installment));
    const minDuration = Math.min(...items.map(i => i.durationDays));

    items.forEach(item => {
      // Prioridad 1: Más Económico
      if (Math.abs(item.totalPaid - minTotalPaid) < 0.01) {
        item.badges.push({ label: 'Más Económico', cls: 'badge-eval-eco', rank: 1 });
      }
      // Prioridad 2: Cuota más baja
      if (Math.abs(item.installment - minInstallment) < 0.01) {
        item.badges.push({ label: 'Cuota más baja', cls: 'badge-eval-quota', rank: 2 });
      }
      // Prioridad 3: Menos tiempo
      if (item.durationDays === minDuration) {
        item.badges.push({ label: 'Menos tiempo', cls: 'badge-eval-time', rank: 3 });
      }
      item.bestRank = item.badges.length > 0 ? Math.min(...item.badges.map(b => b.rank)) : 99;
    });

    // Ordenar: primero quien tenga 3 o 2 de las 3 marcas, y en empate por prioridad:
    // 1. Más Económico, 2. Cuota más baja, 3. Menos tiempo
    items.sort((a, b) => {
      if (b.badges.length !== a.badges.length) {
        return b.badges.length - a.badges.length;
      }
      if (a.bestRank !== b.bestRank) {
        return a.bestRank - b.bestRank;
      }
      return a.totalPaid - b.totalPaid;
    });
  }

  return items;
}

function renderCompareTab() {
  document.getElementById('compareCounter').textContent = savedScenarios.length;
  const emptyEl = document.getElementById('compareEmptyState');
  const listEl = document.getElementById('savedCardsList');
  const matrixSec = document.getElementById('compareMatrixSection');
  const wrapEl = document.getElementById('compareTableWrap');
  const clearBtn = document.getElementById('btnClearScenarios');

  if (savedScenarios.length === 0) {
    emptyEl.classList.remove('hidden');
    listEl.innerHTML = '';
    matrixSec.classList.add('hidden');
    clearBtn.classList.add('hidden');
    return;
  }

  emptyEl.classList.add('hidden');
  clearBtn.classList.remove('hidden');

  const evaluatedList = getEvaluatedAndSortedScenarios();

  // Tarjetas individuales (sin "Sistema:" y con cuota fija en 1 sola línea)
  listEl.innerHTML = evaluatedList.map((s) => {
    const badgesHtml = s.badges.length > 0
      ? `<div class="saved-badges-wrap">${s.badges.map(b => `<span class="badge-eval ${b.cls}">${b.label}</span>`).join('')}</div>`
      : '';

    return `
      <article class="saved-item-card ${s.badges.length > 0 ? 'is-best' : ''}">
        <div class="saved-item-top">
          <div class="saved-title-col">
            <h4 class="saved-item-title">${s.name}</h4>
            ${badgesHtml}
          </div>
          <div class="saved-item-quota">
            <span class="saved-quota-lbl">Cuota ${s.freqName || ''}</span>
            <span class="saved-quota-val tabular">${formatLempira(s.installment)}</span>
          </div>
        </div>

        <div class="saved-specs-grid tabular">
          <div>Cantidad: <strong>${formatLempira(s.amount)}</strong></div>
          <div>Plazo: <strong>${s.termLabel}</strong></div>
          <div>Tasa: <strong>${s.rateLabel}</strong></div>
          <div>Total Intereses: <strong>${formatLempira(s.totalInterest)}</strong></div>
          <div>Total a Pagar: <strong>${formatLempira(s.totalPaid)}</strong></div>
          ${s.insurance > 0 ? `<div>Seguros: <strong>${s.insuranceType === 'fixed' ? formatLempira(s.insurance) + '/cuota' : s.insurance + '% anual'}</strong></div>` : ''}
          ${s.totalSavings > 0 ? `<div>Ahorro final: <strong>${formatLempira(s.totalSavings)}</strong></div>` : ''}
        </div>

        <div class="saved-item-actions">
          <button type="button" class="btn btn-soft-primary btn-xs" onclick="loadSavedScenario(${s.originalIndex})">
            Revisar en calculadora
          </button>
          <button type="button" class="btn-link" onclick="removeScenario(${s.originalIndex})">
            Eliminar
          </button>
        </div>
      </article>
    `;
  }).join('');

  // Tabla de Comparación lado a lado (sin fila "Sistema" y con ajuste de texto para ver las 3 opciones juntas)
  if (evaluatedList.length >= 2) {
    matrixSec.classList.remove('hidden');
    const colWidth = `${(75 / evaluatedList.length).toFixed(2)}%`;
    const colgroupHtml = `
      <colgroup>
        <col class="col-metric" />
        ${evaluatedList.map(() => `<col style="width: ${colWidth};" />`).join('')}
      </colgroup>
    `;

    const headers = evaluatedList.map(s => `
      <th>
        <div>${s.name}</div>
        ${s.badges.map(b => `<span class="badge-eval ${b.cls}" style="margin-top:3px;">${b.label}</span>`).join(' ')}
      </th>
    `).join('');

    wrapEl.innerHTML = `
      <table class="compare-table tabular">
        ${colgroupHtml}
        <thead>
          <tr>
            <th>Dato</th>
            ${headers}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Cantidad</strong></td>
            ${evaluatedList.map(s => `<td>${formatLempira(s.amount)}</td>`).join('')}
          </tr>
          <tr>
            <td><strong>Plazo</strong></td>
            ${evaluatedList.map(s => `<td>${s.termLabel}</td>`).join('')}
          </tr>
          <tr>
            <td><strong>Tasa</strong></td>
            ${evaluatedList.map(s => `<td>${s.rateLabel}</td>`).join('')}
          </tr>
          <tr>
            <td><strong>Cuota</strong></td>
            ${evaluatedList.map(s => `<td><strong>${formatLempira(s.installment)}</strong></td>`).join('')}
          </tr>
          <tr>
            <td><strong>Intereses</strong></td>
            ${evaluatedList.map(s => `<td>${formatLempira(s.totalInterest)}</td>`).join('')}
          </tr>
          <tr>
            <td><strong>Total Pagar</strong></td>
            ${evaluatedList.map(s => `<td><strong>${formatLempira(s.totalPaid)}</strong></td>`).join('')}
          </tr>
          <tr>
            <td><strong>Ahorro</strong></td>
            ${evaluatedList.map(s => `<td>${formatLempira(s.totalSavings)}</td>`).join('')}
          </tr>
        </tbody>
      </table>
    `;
  } else {
    matrixSec.classList.add('hidden');
  }
}

window.loadSavedScenario = function(index) {
  const item = savedScenarios[index];
  if (!item || !item.rawState) return;
  Object.assign(state, item.rawState);
  syncInputsFromState();
  updateAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(`Cargado: ${item.name}`);
};

window.removeScenario = function(index) {
  savedScenarios.splice(index, 1);
  persistScenarios();
  renderCompareTab();
  showToast('Préstamo eliminado');
};

function saveCurrentScenario() {
  if (!lastSimulation) return;
  if (savedScenarios.length >= 3) {
    showToast('Ya tienes 3 opciones guardadas. Elimina una para guardar otra.');
    switchTab('compareTab');
    return;
  }

  const freqNames = { monthly: 'Mensual', biweekly: 'Quincenal', weekly: 'Semanal' };
  const firstRow = lastSimulation.sim.rows[0] || { installment: 0 };
  const nextNumber = savedScenarios.length + 1;

  savedScenarios.push({
    id: Date.now(),
    name: `Préstamo #${nextNumber} (${formatLempira(state.amount)})`,
    freqName: freqNames[state.frequency],
    amount: state.amount,
    termLabel: `${lastSimulation.sim.actualPeriods} cuotas (${freqNames[state.frequency]})`,
    rateLabel: `${state.rate}% ${state.rateType === 'annual' ? 'anual' : 'mensual'}`,
    installment: firstRow.installment,
    totalInterest: lastSimulation.sim.totalInterest,
    totalPaid: lastSimulation.sim.totalCreditCost,
    totalSavings: lastSimulation.sim.totalSavings,
    durationDays: lastSimulation.sim.durationDays,
    insurance: state.insurance,
    insuranceType: state.insuranceType,
    rawState: { ...state }
  });

  persistScenarios();
  renderCompareTab();
  showToast('Guardado en "Guardados" para comparar');
}

// --- UTILIDADES DE UI ---
function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
}

function setDetailsCardExpanded(expanded) {
  const toggleBtn = document.getElementById('btnToggleDetailsCard');
  const bodyEl = document.getElementById('detailsTabsBody');
  if (!toggleBtn || !bodyEl) return;
  toggleBtn.setAttribute('aria-expanded', String(expanded));
  bodyEl.hidden = !expanded;
}

function switchTab(tabId) {
  setDetailsCardExpanded(true);
  document.querySelectorAll('.tab-btn').forEach(btn => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active);
  });
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('hidden', panel.id !== tabId);
  });
}

function syncInputsFromState() {
  document.getElementById('amountInput').value = state.amount ? formatNumberInput(state.amount) : '';
  document.getElementById('termInput').value = state.term;
  document.getElementById('rateInput').value = state.rate;
  document.getElementById('startDateInput').value = state.startDate;
  document.getElementById('insuranceInput').value = state.insurance;
  document.getElementById('insuranceType').value = state.insuranceType;
  document.getElementById('savingsInput').value = state.savings;
  document.getElementById('commissionInput').value = state.commission;
  document.getElementById('commissionType').value = state.commissionType;
  document.getElementById('incomeInput').value = state.income || '';
  document.getElementById('extraAmountInput').value = state.extraAmount || '';
  document.getElementById('extraPeriodInput').value = state.extraPeriod;
  document.getElementById('extraModeSelect').value = state.extraMode;

  document.querySelectorAll('[data-term-unit]').forEach(b => b.classList.toggle('active', b.dataset.termUnit === state.termUnit));
  document.querySelectorAll('[data-rate-type]').forEach(b => b.classList.toggle('active', b.dataset.rateType === state.rateType));
  document.querySelectorAll('[data-freq]').forEach(b => b.classList.toggle('active', b.dataset.freq === state.frequency));
  document.querySelectorAll('.system-option').forEach(opt => {
    const isMatch = opt.dataset.system === state.amortSystem;
    opt.classList.toggle('active', isMatch);
    opt.querySelector('input').checked = isMatch;
  });
  document.querySelectorAll('input[name="commissionMode"]').forEach(r => {
    r.checked = r.value === state.commissionMode;
  });
}

// --- PWA SERVICE WORKER & INSTALACIÓN ---
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const installBtn = document.getElementById('btnInstallApp');
  if (installBtn) installBtn.classList.remove('hidden');
});

// --- EVENT LISTENERS ---
document.addEventListener('DOMContentLoaded', () => {
  syncInputsFromState();
  updateAll();
  renderCompareTab();

  // Botón instalar app (PWA)
  const installBtn = document.getElementById('btnInstallApp');
  if (installBtn) {
    installBtn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        installBtn.classList.add('hidden');
      }
      deferredInstallPrompt = null;
    });
  }

  // Desplegar / contraer detalles de la cuota
  const toggleResBtn = document.getElementById('btnToggleResultDetails');
  const resDetailsBody = document.getElementById('resultDetailsCollapsible');
  const toggleResLabel = document.getElementById('toggleResultLabel');
  toggleResBtn.addEventListener('click', () => {
    const expanded = toggleResBtn.getAttribute('aria-expanded') === 'true';
    toggleResBtn.setAttribute('aria-expanded', String(!expanded));
    resDetailsBody.hidden = expanded;
    toggleResLabel.textContent = expanded ? 'Ver detalle' : 'Ocultar detalle';
  });

  // Cantidad a solicitar
  const amountInput = document.getElementById('amountInput');
  amountInput.addEventListener('input', (e) => {
    const raw = parseFormattedNumber(e.target.value);
    state.amount = Math.max(0, raw);
    e.target.value = e.target.value ? formatNumberInput(e.target.value) : '';
    updateAll();
  });

  // 5 Chips rápidos de cantidad
  document.querySelectorAll('.chip[data-amount]').forEach(chip => {
    chip.addEventListener('click', () => {
      state.amount = Number(chip.dataset.amount);
      amountInput.value = formatNumberInput(state.amount);
      updateAll();
    });
  });

  // Plazo y unidad
  document.getElementById('termInput').addEventListener('input', (e) => {
    state.term = Math.max(1, Number(e.target.value) || 1);
    updateAll();
  });

  document.querySelectorAll('[data-term-unit]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.termUnit = btn.dataset.termUnit;
      document.querySelectorAll('[data-term-unit]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      updateAll();
    });
  });

  // Tasa y periodicidad
  document.getElementById('rateInput').addEventListener('input', (e) => {
    state.rate = Math.max(0, Number(e.target.value) || 0);
    updateAll();
  });

  document.querySelectorAll('[data-rate-type]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.rateType = btn.dataset.rateType;
      document.querySelectorAll('[data-rate-type]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      updateAll();
    });
  });

  // Frecuencia
  document.querySelectorAll('[data-freq]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.frequency = btn.dataset.freq;
      document.querySelectorAll('[data-freq]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      updateAll();
    });
  });

  // Fecha
  document.getElementById('startDateInput').addEventListener('change', (e) => {
    if (e.target.value) {
      state.startDate = e.target.value;
      updateAll();
    }
  });

  // Acordeón avanzado
  const accTrigger = document.getElementById('accordionToggle');
  const accBody = document.getElementById('advancedContent');
  accTrigger.addEventListener('click', () => {
    const expanded = accTrigger.getAttribute('aria-expanded') === 'true';
    accTrigger.setAttribute('aria-expanded', String(!expanded));
    accBody.hidden = expanded;
  });

  // Sistema de amortización
  document.querySelectorAll('.system-option').forEach(opt => {
    opt.addEventListener('click', () => {
      state.amortSystem = opt.dataset.system;
      document.querySelectorAll('.system-option').forEach(o => o.classList.remove('active'));
      opt.classList.add('active');
      updateAll();
    });
  });

  // Seguros, ahorro, comisión e ingreso
  document.getElementById('insuranceInput').addEventListener('input', (e) => {
    state.insurance = Math.max(0, Number(e.target.value) || 0);
    updateAll();
  });
  document.getElementById('insuranceType').addEventListener('change', (e) => {
    state.insuranceType = e.target.value;
    updateAll();
  });
  document.getElementById('savingsInput').addEventListener('input', (e) => {
    state.savings = Math.max(0, Number(e.target.value) || 0);
    updateAll();
  });
  document.getElementById('commissionInput').addEventListener('input', (e) => {
    state.commission = Math.max(0, Number(e.target.value) || 0);
    updateAll();
  });
  document.getElementById('commissionType').addEventListener('change', (e) => {
    state.commissionType = e.target.value;
    updateAll();
  });
  document.querySelectorAll('input[name="commissionMode"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      state.commissionMode = e.target.value;
      updateAll();
    });
  });
  document.getElementById('incomeInput').addEventListener('input', (e) => {
    state.income = Math.max(0, Number(e.target.value) || 0);
    updateAll();
  });

  // Simular Abono a Capital
  document.getElementById('extraAmountInput').addEventListener('input', (e) => {
    state.extraAmount = Math.max(0, Number(e.target.value) || 0);
    updateAll();
  });
  document.getElementById('extraPeriodInput').addEventListener('input', (e) => {
    state.extraPeriod = Math.max(1, Number(e.target.value) || 1);
    updateAll();
  });
  document.getElementById('extraModeSelect').addEventListener('change', (e) => {
    state.extraMode = e.target.value;
    updateAll();
  });

  const clearExtraAction = () => {
    state.extraAmount = 0;
    document.getElementById('extraAmountInput').value = '';
    updateAll();
  };
  document.getElementById('btnClearExtra').addEventListener('click', clearExtraAction);
  document.getElementById('btnClearExtraFromTable').addEventListener('click', clearExtraAction);
  document.getElementById('btnGoToTable').addEventListener('click', () => switchTab('amortizationTab'));

  // Expandir tabla
  document.getElementById('btnToggleAllRows').addEventListener('click', () => {
    state.showAllRows = !state.showAllRows;
    if (lastSimulation) renderAmortizationTable(lastSimulation.sim);
  });

  // Tabs y botón flecha para desplegar / contraer Apartado 4
  const toggleDetailsCardBtn = document.getElementById('btnToggleDetailsCard');
  if (toggleDetailsCardBtn) {
    toggleDetailsCardBtn.addEventListener('click', () => {
      const expanded = toggleDetailsCardBtn.getAttribute('aria-expanded') === 'true';
      setDetailsCardExpanded(!expanded);
    });
  }

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Acciones
  document.getElementById('btnSaveScenario').addEventListener('click', saveCurrentScenario);
  const quickSaveBtn = document.getElementById('btnQuickSaveScenario');
  if (quickSaveBtn) {
    quickSaveBtn.addEventListener('click', saveCurrentScenario);
  }

  document.getElementById('btnClearScenarios').addEventListener('click', () => {
    savedScenarios = [];
    persistScenarios();
    renderCompareTab();
    showToast('Lista de préstamos borrada');
  });

  document.getElementById('btnCopyWhatsapp').addEventListener('click', () => {
    if (!lastSimulation) return;
    const sim = lastSimulation.sim;
    const first = sim.rows[0] || { installment: 0 };
    const freqNames = { monthly: 'Mensual', biweekly: 'Quincenal', weekly: 'Semanal' };

    const text = [
      `📊 *CÁLCULO DE PRÉSTAMO*`,
      `• *Cantidad:* ${formatLempira(state.amount)}`,
      `• *Plazo:* ${sim.actualPeriods} cuotas (${freqNames[state.frequency]})`,
      `• *Tasa:* ${state.rate}% ${state.rateType === 'annual' ? 'anual' : 'mensual'}`,
      `• *Cuota ${freqNames[state.frequency]}:* ${formatLempira(first.installment)}`,
      `• *Total intereses:* ${formatLempira(sim.totalInterest)}`,
      sim.totalSavings > 0 ? `• *Ahorro acumulado:* ${formatLempira(sim.totalSavings)}` : null,
      `• *Total a pagar:* ${formatLempira(sim.totalCreditCost)}`
    ].filter(Boolean).join('\n');

    navigator.clipboard.writeText(text).then(() => {
      showToast('Resumen copiado para compartir');
    }).catch(() => {
      showToast('No se pudo copiar automáticamente');
    });
  });

  document.getElementById('btnPrint').addEventListener('click', () => window.print());

  document.getElementById('btnScrollToResults').addEventListener('click', () => {
    document.getElementById('resultsSection').scrollIntoView({ behavior: 'smooth' });
  });

  const resetBtn = document.getElementById('btnReset');
  if (resetBtn) resetBtn.addEventListener('click', () => {
    Object.assign(state, {
      amount: 50000,
      term: 24,
      termUnit: 'months',
      rate: 18,
      rateType: 'annual',
      frequency: 'monthly',
      startDate: new Date().toISOString().split('T')[0],
      amortSystem: 'french',
      insurance: 0,
      insuranceType: 'fixed',
      savings: 0,
      commission: 0,
      commissionType: 'percent',
      commissionMode: 'deducted',
      income: 0,
      extraAmount: 0,
      extraPeriod: 6,
      extraMode: 'once',
      showAllRows: false
    });
    syncInputsFromState();
    updateAll();
    showToast('Valores restablecidos');
  });
});

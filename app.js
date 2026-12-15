/**
 * Calculadora de Préstamos en Lempiras (L.)
 * Diseño transparente, educativo y compatible con modelo cooperativo.
 */

const state = {
  amount: 50000,
  term: 24,
  termUnit: 'months',      // 'months' | 'years'
  rate: 18,
  rateType: 'annual',      // 'annual' | 'monthly'
  frequency: 'monthly',    // 'monthly' | 'biweekly' | 'weekly'
  startDate: new Date().toISOString().split('T')[0],
  amortSystem: 'french',   // 'french' | 'german' | 'flat'
  insurance: 0,
  insuranceType: 'percent_annual', // 'percent_annual' | 'fixed'
  savings: 0,
  commission: 0,
  commissionType: 'percent',       // 'percent' | 'fixed'
  commissionMode: 'deducted',      // 'deducted' | 'financed'
  income: 0,
  extraAmount: 0,
  extraPeriod: 6,
  extraMode: 'once',       // 'once' | 'recurring'
  extraGoal: 'reduce_term',// 'reduce_term' | 'reduce_payment'
  showAllRows: false
};

let savedScenarios = JSON.parse(localStorage.getItem('hn_loan_scenarios') || '[]');
let lastSimulation = null;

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
  const year = dateObj.getFullYear();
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
  const { periodsPerYear, totalPeriods, annualRate, periodicRate } = cfg;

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
  let totalInterest = 0;
  let totalInsurance = 0;
  let totalSavings = 0;
  let totalPrincipalPaid = 0;

  // Cálculo inicial de cuota base
  const calcFrenchPayment = (bal, r, n) => {
    if (n <= 0) return bal;
    if (r === 0) return bal / n;
    return bal * ((r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
  };

  let frenchBasePayment = calcFrenchPayment(balance, periodicRate, totalPeriods);
  const germanFixedPrincipal = financedPrincipal / totalPeriods;
  const flatTotalInterest = financedPrincipal * annualRate * (totalPeriods / periodsPerYear);
  const flatPeriodicInterest = flatTotalInterest / totalPeriods;
  const flatPeriodicPrincipal = financedPrincipal / totalPeriods;

  for (let period = 1; period <= totalPeriods; period++) {
    if (balance <= 0.005) break;

    let interest = 0;
    let scheduledPrincipal = 0;

    if (state.amortSystem === 'french') {
      interest = balance * periodicRate;
      scheduledPrincipal = Math.min(balance, Math.max(0, frenchBasePayment - interest));
    } else if (state.amortSystem === 'german') {
      interest = balance * periodicRate;
      scheduledPrincipal = Math.min(balance, germanFixedPrincipal);
    } else {
      // Tasa plana (flat)
      interest = flatPeriodicInterest;
      scheduledPrincipal = Math.min(balance, flatPeriodicPrincipal);
    }

    // Abono extraordinario a capital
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

    // Seguro
    const insuranceStep = state.insuranceType === 'percent_annual'
      ? balance * ((state.insurance / 100) / periodsPerYear)
      : state.insurance;

    // Ahorro / Aportación cooperativa
    const savingsStep = state.savings;

    balance = Math.max(0, balance - totalPrincipalStep);

    // Si eligió "Reducir cuota" tras un abono extraordinario en sistema francés
    if (withExtra && extraApplied > 0 && state.extraGoal === 'reduce_payment' && state.amortSystem === 'french' && balance > 0) {
      const remainingPeriods = totalPeriods - period;
      frenchBasePayment = calcFrenchPayment(balance, periodicRate, remainingPeriods);
    }

    const totalInstallment = totalPrincipalStep + interest + insuranceStep + savingsStep;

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

  return {
    rows,
    financedPrincipal,
    netDisbursed,
    commValue,
    totalInterest,
    totalInsurance,
    totalSavings,
    totalCreditCost,
    actualPeriods: rows.length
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

  // Badge de opciones avanzadas
  const hasAdvanced =
    state.amortSystem !== 'french' ||
    state.insurance > 0 ||
    state.savings > 0 ||
    state.commission > 0 ||
    state.income > 0;
  document.getElementById('advancedActiveBadge').classList.toggle('hidden', !hasAdvanced);

  // Ejecutar simulación base y simulación con abono extra
  const baseline = computeSchedule(cfg, false);
  const sim = computeSchedule(cfg, true);
  lastSimulation = { cfg, baseline, sim };

  const firstRow = sim.rows[0] || { installment: 0, baseInstallment: 0, insurance: 0, savings: 0 };
  const lastRow = sim.rows[sim.rows.length - 1] || firstRow;

  // Etiquetas de frecuencia y sistema
  const freqNames = { monthly: 'Mensual', biweekly: 'Quincenal', weekly: 'Semanal' };
  const sysNames = { french: 'Cuota Nivelada', german: 'Cuota Decreciente', flat: 'Tasa Plana (Flat)' };

  document.getElementById('paymentFrequencyLabel').textContent = `Cuota ${freqNames[state.frequency]} Estimada`;
  document.getElementById('stickyFreqLabel').textContent = `Cuota ${freqNames[state.frequency]}`;
  document.getElementById('systemSummaryBadge').textContent = sysNames[state.amortSystem];

  // Monto protagonista
  document.getElementById('heroPaymentAmount').textContent = formatLempira(firstRow.installment);
  document.getElementById('stickyAmount').textContent = formatLempira(firstRow.installment);

  const decNote = document.getElementById('heroDecreasingNote');
  if (state.amortSystem === 'german' && sim.rows.length > 1) {
    decNote.classList.remove('hidden');
    decNote.textContent = `Inicia en ${formatLempira(firstRow.installment)} y baja hasta ${formatLempira(lastRow.installment)} en la última cuota`;
  } else if (state.frequency !== 'monthly') {
    const mult = state.frequency === 'biweekly' ? 2 : 4.3333;
    decNote.classList.remove('hidden');
    decNote.textContent = `Equivalente aproximado de ${formatLempira(firstRow.installment * mult)} al mes`;
  } else {
    decNote.classList.add('hidden');
  }

  // Desglose de cuota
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
      document.getElementById('healthTitle').textContent = 'Salud Financiera: Cuota Saludable';
      document.getElementById('healthDesc').textContent = 'Tu cuota está dentro del límite recomendado (menos del 30% de tus ingresos).';
    } else if (ratio <= 40) {
      healthBanner.classList.add('status-amber');
      document.getElementById('healthTitle').textContent = 'Salud Financiera: Nivel de Precaución';
      document.getElementById('healthDesc').textContent = 'La cuota compromete entre el 30% y 40% de tu ingreso. Evalúa un plazo mayor.';
    } else {
      healthBanner.classList.add('status-red');
      document.getElementById('healthTitle').textContent = 'Alerta: Riesgo de Sobreendeudamiento';
      document.getElementById('healthDesc').textContent = 'Supera el 40% de tus ingresos mensuales. Podría presionar tu flujo de efectivo.';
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
    thirdLabel.textContent = 'Monto Neto a Recibir';
    thirdValue.textContent = formatLempira(sim.netDisbursed);
  }

  document.getElementById('kpiCountLabel').textContent = `${sim.actualPeriods} cuotas`;
  document.getElementById('kpiEndDate').textContent = lastRow.date ? formatDateShort(lastRow.date) : '--';

  // Gráfico Donut SVG
  updateDonutChart(sim);

  // Banner Abono Extraordinario
  const extraBanner = document.getElementById('extraSavingsBanner');
  const btnClearExtra = document.getElementById('btnClearExtra');
  if (state.extraAmount > 0) {
    btnClearExtra.classList.remove('hidden');
    const savedMoney = Math.max(0, baseline.totalInterest - sim.totalInterest);
    const savedPeriods = Math.max(0, baseline.actualPeriods - sim.actualPeriods);
    extraBanner.classList.remove('hidden');
    document.getElementById('extraSavingsText').innerHTML =
      `Con este abono ahorras <strong>${formatLempira(savedMoney)}</strong> en intereses` +
      (savedPeriods > 0 ? ` y reduces el plazo en <strong>${savedPeriods} cuota(s)</strong>.` : '.');
  } else {
    btnClearExtra.classList.add('hidden');
    extraBanner.classList.add('hidden');
  }

  // Tabla de Amortización
  renderAmortizationTable(sim);
}

function updateDonutChart(sim) {
  const circumference = 2 * Math.PI * 46; // ~289.03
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
  const limit = state.showAllRows ? sim.rows.length : Math.min(12, sim.rows.length);
  const visibleRows = sim.rows.slice(0, limit);

  tbody.innerHTML = visibleRows.map(r => {
    const extraCharges = r.insurance + r.savings;
    const extraBadge = r.extraApplied > 0
      ? `<span class="badge-extra-row">+${formatLempira(r.extraApplied)} extra</span>`
      : '';
    return `
      <tr class="${r.extraApplied > 0 ? 'row-extra' : ''}">
        <td><strong>${r.period}</strong></td>
        <td>${formatDateShort(r.date)}</td>
        <td class="text-right"><strong>${formatLempira(r.installment)}</strong></td>
        <td class="text-right">${formatLempira(r.principal)}${extraBadge}</td>
        <td class="text-right">${formatLempira(r.interest)}</td>
        <td class="text-right">${formatLempira(extraCharges)}</td>
        <td class="text-right">${formatLempira(r.balance)}</td>
      </tr>
    `;
  }).join('');

  const expandWrap = document.getElementById('tableExpandWrap');
  const expandBtn = document.getElementById('btnToggleAllRows');
  if (sim.rows.length > 12) {
    expandWrap.classList.remove('hidden');
    expandBtn.textContent = state.showAllRows
      ? 'Mostrar solo las primeras 12 cuotas'
      : `Ver todas las cuotas (${sim.rows.length} en total)`;
  } else {
    expandWrap.classList.add('hidden');
  }
}

// --- COMPARADOR DE ESCENARIOS ---
function renderCompareTab() {
  document.getElementById('compareCounter').textContent = savedScenarios.length;
  const emptyEl = document.getElementById('compareEmptyState');
  const wrapEl = document.getElementById('compareTableWrap');
  const clearBtn = document.getElementById('btnClearScenarios');

  if (savedScenarios.length === 0) {
    emptyEl.classList.remove('hidden');
    wrapEl.classList.add('hidden');
    clearBtn.classList.add('hidden');
    return;
  }

  emptyEl.classList.add('hidden');
  wrapEl.classList.remove('hidden');
  clearBtn.classList.remove('hidden');

  const minTotal = Math.min(...savedScenarios.map(s => s.totalPaid));

  const headers = savedScenarios.map((s, idx) => `
    <th>
      ${s.name}
      ${s.totalPaid === minTotal && savedScenarios.length > 1 ? '<span class="compare-best-pill">Más económico</span>' : ''}
      <br/><button type="button" class="btn-link" onclick="removeScenario(${idx})">Eliminar</button>
    </th>
  `).join('');

  wrapEl.innerHTML = `
    <table class="compare-table tabular">
      <thead>
        <tr>
          <th>Concepto</th>
          ${headers}
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>Monto solicitado</strong></td>
          ${savedScenarios.map(s => `<td>${formatLempira(s.amount)}</td>`).join('')}
        </tr>
        <tr>
          <td><strong>Plazo y frecuencia</strong></td>
          ${savedScenarios.map(s => `<td>${s.termLabel}</td>`).join('')}
        </tr>
        <tr>
          <td><strong>Tasa declarada</strong></td>
          ${savedScenarios.map(s => `<td>${s.rateLabel}</td>`).join('')}
        </tr>
        <tr>
          <td><strong>Sistema</strong></td>
          ${savedScenarios.map(s => `<td>${s.systemLabel}</td>`).join('')}
        </tr>
        <tr>
          <td><strong>Cuota estimada</strong></td>
          ${savedScenarios.map(s => `<td><strong>${formatLempira(s.installment)}</strong></td>`).join('')}
        </tr>
        <tr>
          <td><strong>Total Intereses</strong></td>
          ${savedScenarios.map(s => `<td>${formatLempira(s.totalInterest)}</td>`).join('')}
        </tr>
        <tr>
          <td><strong>Total a Pagar</strong></td>
          ${savedScenarios.map(s => `<td><strong>${formatLempira(s.totalPaid)}</strong></td>`).join('')}
        </tr>
        <tr>
          <td><strong>Ahorro acumulado</strong></td>
          ${savedScenarios.map(s => `<td>${formatLempira(s.totalSavings)}</td>`).join('')}
        </tr>
      </tbody>
    </table>
  `;
}

window.removeScenario = function(index) {
  savedScenarios.splice(index, 1);
  localStorage.setItem('hn_loan_scenarios', JSON.stringify(savedScenarios));
  renderCompareTab();
};

function saveCurrentScenario(customName) {
  if (!lastSimulation) return;
  if (savedScenarios.length >= 3) {
    savedScenarios.shift();
  }
  const sysNames = { french: 'Cuota Nivelada', german: 'Cuota Decreciente', flat: 'Tasa Plana (Flat)' };
  const freqNames = { monthly: 'Mensual', biweekly: 'Quincenal', weekly: 'Semanal' };
  const firstRow = lastSimulation.sim.rows[0] || { installment: 0 };

  savedScenarios.push({
    name: customName || `Opción ${savedScenarios.length + 1}`,
    amount: state.amount,
    termLabel: `${lastSimulation.sim.actualPeriods} cuotas (${freqNames[state.frequency]})`,
    rateLabel: `${state.rate}% ${state.rateType === 'annual' ? 'anual' : 'mensual'}`,
    systemLabel: sysNames[state.amortSystem],
    installment: firstRow.installment,
    totalInterest: lastSimulation.sim.totalInterest,
    totalPaid: lastSimulation.sim.totalCreditCost,
    totalSavings: lastSimulation.sim.totalSavings
  });

  localStorage.setItem('hn_loan_scenarios', JSON.stringify(savedScenarios));
  renderCompareTab();
  showToast('Escenario guardado en el Comparador');
}

function loadCoopVsBankDemo() {
  savedScenarios = [];
  // Escenario 1: Cooperativa (18% anual sobre saldo insoluto, cuota nivelada)
  state.amount = 50000;
  state.term = 24;
  state.termUnit = 'months';
  state.rate = 18;
  state.rateType = 'annual';
  state.frequency = 'monthly';
  state.amortSystem = 'french';
  state.insurance = 0;
  state.savings = 100;
  state.commission = 0;
  syncInputsFromState();
  updateAll();
  saveCurrentScenario('1. Cooperativa (18% s/saldo + ahorro)');

  // Escenario 2: Financiera comercial (1.5% mensual = 18% nominal, pero Tasa Plana Flat + 3% comisión)
  state.amortSystem = 'flat';
  state.savings = 0;
  state.commission = 3;
  state.commissionType = 'percent';
  state.commissionMode = 'deducted';
  syncInputsFromState();
  updateAll();
  saveCurrentScenario('2. Financiera (18% Tasa Plana + 3% com.)');

  // Abrir pestaña de comparación
  switchTab('compareTab');
  showToast('Ejemplo cargado: mira la diferencia real en intereses');
}

// --- UTILIDADES DE UI ---
function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => toast.classList.remove('show'), 3000);
}

function switchTab(tabId) {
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
  document.getElementById('amountInput').value = formatNumberInput(state.amount);
  document.getElementById('amountSlider').value = Math.min(1000000, Math.max(1000, state.amount));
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

  document.querySelectorAll('[data-term-unit]').forEach(b => b.classList.toggle('active', b.dataset.termUnit === state.termUnit));
  document.querySelectorAll('[data-rate-type]').forEach(b => b.classList.toggle('active', b.dataset.rateType === state.rateType));
  document.querySelectorAll('[data-freq]').forEach(b => b.classList.toggle('active', b.dataset.freq === state.frequency));
  document.querySelectorAll('.system-option').forEach(opt => {
    const isMatch = opt.dataset.system === state.amortSystem;
    opt.classList.toggle('active', isMatch);
    opt.querySelector('input').checked = isMatch;
  });
}

// --- EVENT LISTENERS ---
document.addEventListener('DOMContentLoaded', () => {
  syncInputsFromState();
  updateAll();
  renderCompareTab();

  // Monto texto + slider
  const amountInput = document.getElementById('amountInput');
  const amountSlider = document.getElementById('amountSlider');

  amountInput.addEventListener('input', (e) => {
    const raw = parseFormattedNumber(e.target.value);
    state.amount = Math.max(0, raw);
    e.target.value = formatNumberInput(e.target.value);
    if (state.amount <= 1000000) amountSlider.value = state.amount;
    updateAll();
  });

  amountSlider.addEventListener('input', (e) => {
    state.amount = Number(e.target.value);
    amountInput.value = formatNumberInput(state.amount);
    updateAll();
  });

  // Chips rápidos de monto
  document.querySelectorAll('.chip[data-amount]').forEach(chip => {
    chip.addEventListener('click', () => {
      state.amount = Number(chip.dataset.amount);
      amountInput.value = formatNumberInput(state.amount);
      amountSlider.value = state.amount;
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

  // Seguro, ahorro, comisión e ingreso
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

  // Abono extraordinario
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
  document.getElementById('extraGoalSelect').addEventListener('change', (e) => {
    state.extraGoal = e.target.value;
    updateAll();
  });
  document.getElementById('btnClearExtra').addEventListener('click', () => {
    state.extraAmount = 0;
    document.getElementById('extraAmountInput').value = '';
    updateAll();
  });

  // Expandir tabla
  document.getElementById('btnToggleAllRows').addEventListener('click', () => {
    state.showAllRows = !state.showAllRows;
    if (lastSimulation) renderAmortizationTable(lastSimulation.sim);
  });

  // Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Acciones: Guardar, Copiar WhatsApp, Imprimir, Demo y Reset
  document.getElementById('btnSaveScenario').addEventListener('click', () => saveCurrentScenario());
  document.getElementById('btnDemoCoopVsBank').addEventListener('click', loadCoopVsBankDemo);
  document.getElementById('btnLoadComparisonExample').addEventListener('click', loadCoopVsBankDemo);

  document.getElementById('btnClearScenarios').addEventListener('click', () => {
    savedScenarios = [];
    localStorage.removeItem('hn_loan_scenarios');
    renderCompareTab();
  });

  document.getElementById('btnCopyWhatsapp').addEventListener('click', () => {
    if (!lastSimulation) return;
    const sim = lastSimulation.sim;
    const first = sim.rows[0] || { installment: 0 };
    const freqNames = { monthly: 'Mensual', biweekly: 'Quincenal', weekly: 'Semanal' };
    const sysNames = { french: 'Cuota Nivelada', german: 'Cuota Decreciente', flat: 'Tasa Plana (Flat)' };

    const text = [
      `📊 *SIMULACIÓN DE PRÉSTAMO*`,
      `• *Monto:* ${formatLempira(state.amount)}`,
      `• *Plazo:* ${sim.actualPeriods} cuotas (${freqNames[state.frequency]})`,
      `• *Tasa:* ${state.rate}% ${state.rateType === 'annual' ? 'anual' : 'mensual'} (${sysNames[state.amortSystem]})`,
      `• *Cuota estimada:* ${formatLempira(first.installment)}`,
      `• *Total intereses:* ${formatLempira(sim.totalInterest)}`,
      sim.totalSavings > 0 ? `• *Ahorro acumulado al final:* ${formatLempira(sim.totalSavings)}` : null,
      `• *Total a pagar:* ${formatLempira(sim.totalCreditCost)}`
    ].filter(Boolean).join('\n');

    navigator.clipboard.writeText(text).then(() => {
      showToast('¡Cotización copiada! Lista para pegar en WhatsApp');
    }).catch(() => {
      showToast('No se pudo copiar automáticamente');
    });
  });

  document.getElementById('btnPrint').addEventListener('click', () => window.print());

  document.getElementById('btnScrollToResults').addEventListener('click', () => {
    document.querySelector('.panel-results').scrollIntoView({ behavior: 'smooth' });
  });

  document.getElementById('btnReset').addEventListener('click', () => {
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
      insuranceType: 'percent_annual',
      savings: 0,
      commission: 0,
      commissionType: 'percent',
      commissionMode: 'deducted',
      income: 0,
      extraAmount: 0,
      extraPeriod: 6,
      extraMode: 'once',
      extraGoal: 'reduce_term',
      showAllRows: false
    });
    syncInputsFromState();
    updateAll();
    showToast('Valores restablecidos');
  });
});

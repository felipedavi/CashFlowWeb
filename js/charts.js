// CashFlow Web - Gráficos e análises (paridade completa com ChartFragment.kt)

import {
  DEFAULT_BANK_ACCOUNT,
  compareBanks,
  escapeHtml,
  formatCurrency,
  formatYearMonthProjectionFull,
  formatYearMonthShort,
  shiftYearMonth
} from './utils.js';

// Plugin Chart.js para desenhar texto central no gráfico de rosca (igual centerText do MPAndroidChart)
const centerTextPlugin = {
  id: 'centerText',
  afterDraw(chart) {
    const opts = chart.options.plugins?.centerText;
    if (!opts || !opts.lines || !opts.lines.length) return;
    const { ctx, chartArea } = chart;
    if (!chartArea) return;

    const cx = (chartArea.left + chartArea.right) / 2;
    const cy = (chartArea.top + chartArea.bottom) / 2;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lines = opts.lines;
    const lineHeight = 20;
    const startY = cy - ((lines.length - 1) * lineHeight) / 2;

    lines.forEach((line, idx) => {
      ctx.font = idx === 0
        ? '500 13px "Segoe UI", system-ui, sans-serif'
        : '700 16px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = idx === 0 ? '#64748B' : (opts.valueColor || '#0F172A');
      ctx.fillText(line, cx, startY + idx * lineHeight);
    });
    ctx.restore();
  }
};

if (window.Chart) {
  window.Chart.register(centerTextPlugin);
}

export class ChartsController {
  constructor() {
    this.instances = {
      balance: null,
      categories: null,
      comparison: null,
      projection: null
    };
    this.activeTab = 'progress';
  }

  destroyChart(key) {
    if (this.instances[key]) {
      this.instances[key].destroy();
      this.instances[key] = null;
    }
  }

  setTab(tabName) {
    this.activeTab = tabName;
    const sections = document.querySelectorAll('[data-chart-section]');
    const showAll = tabName === 'all';

    sections.forEach((el) => {
      const key = el.getAttribute('data-chart-section');
      el.classList.toggle('hidden', !showAll && key !== tabName);
    });

    const grid = document.getElementById('chartsGrid');
    if (grid) {
      grid.classList.toggle('charts-grid-all', showAll);
    }

    document.querySelectorAll('#chartTabs .tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    // Redimensiona gráficos visíveis após alternar aba
    requestAnimationFrame(() => {
      Object.values(this.instances).forEach((ch) => {
        if (ch) ch.resize();
      });
    });
  }

  renderAll({ currentMonth, monthTransactions, prevTransactions, futureExpenses, configuredBudget }) {
    const totalIncome = monthTransactions
      .filter((t) => t.transactionType)
      .reduce((acc, t) => acc + t.monetaryValue, 0);
    const totalExpense = monthTransactions
      .filter((t) => !t.transactionType)
      .reduce((acc, t) => acc + t.monetaryValue, 0);

    const effectiveBudget = totalIncome > configuredBudget ? totalIncome : configuredBudget;

    const spentByCategory = {
      Necessidades: 0,
      Desejos: 0,
      Investimentos: 0
    };

    monthTransactions
      .filter((t) => !t.transactionType)
      .forEach((t) => {
        const cat = (t.category || '').trim();
        if (Object.prototype.hasOwnProperty.call(spentByCategory, cat)) {
          spentByCategory[cat] += t.monetaryValue;
        } else if (cat.toLowerCase() === 'investimento') {
          spentByCategory.Investimentos += t.monetaryValue;
        }
      });

    this.renderProgress503020(spentByCategory, effectiveBudget, configuredBudget, totalIncome);
    this.renderBalancePie(totalIncome, totalExpense);
    this.renderBankAccounts(prevTransactions, monthTransactions);
    this.renderProjection(currentMonth, futureExpenses);
    this.renderCategoriesPie(spentByCategory, totalExpense);
    this.renderComparisonBar(spentByCategory, effectiveBudget);
    this.setTab(this.activeTab);
  }

  renderProgress503020(spent, effectiveBudget, configuredBudget, totalIncome) {
    const container = document.getElementById('progress503020Container');
    const infoEl = document.getElementById('budgetBasisNote');
    if (!container) return;

    if (infoEl) {
      if (effectiveBudget <= 0) {
        infoEl.textContent = 'Defina seu Orçamento Mensal em Configurações ou registre receitas no mês para acompanhar a regra 50-30-20.';
      } else if (totalIncome > configuredBudget) {
        infoEl.textContent = `Base efetiva de cálculo: ${formatCurrency(effectiveBudget)} (receitas do mês superam o orçamento configurado de ${formatCurrency(configuredBudget)}).`;
      } else {
        infoEl.textContent = `Base efetiva de cálculo: ${formatCurrency(effectiveBudget)} (orçamento mensal configurado).`;
      }
    }

    if (effectiveBudget <= 0) {
      container.innerHTML = `<div class="chart-empty">Sem orçamento ou receitas cadastradas neste mês para calcular os limites 50–30–20.</div>`;
      return;
    }

    const items = [
      { key: 'Necessidades', pctLabel: '50%', ratio: 0.5, color: '#2196F3' },
      { key: 'Desejos', pctLabel: '30%', ratio: 0.3, color: '#FFC107' },
      { key: 'Investimentos', pctLabel: '20%', ratio: 0.2, color: '#9C27B0' }
    ];

    container.innerHTML = items.map((item) => {
      const value = spent[item.key] || 0;
      const limit = effectiveBudget * item.ratio;
      const pctOfTotal = effectiveBudget > 0 ? (value / effectiveBudget) * 100 : 0;
      const pctOfLimit = limit > 0 ? Math.min(100, (value / limit) * 100) : 0;
      const remaining = limit - value;
      const exceeded = value > limit;
      const barColor = exceeded ? '#EF4444' : item.color;
      const statusText = remaining >= 0
        ? `Resta ${formatCurrency(remaining)}`
        : `Ultrapassou ${formatCurrency(Math.abs(remaining))}`;

      return `
        <div class="progress-block">
          <div class="progress-header">
            <div class="progress-title">
              <span class="cat-dot" style="background:${item.color}"></span>
              <strong>${item.key}</strong>
              <span class="progress-target-badge">${item.pctLabel}</span>
            </div>
            <div class="progress-values">
              <strong>${formatCurrency(value)}</strong> / ${formatCurrency(limit)}
              <span class="muted">(${pctOfTotal.toFixed(1).replace('.', ',')}% do total)</span>
            </div>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pctOfLimit.toFixed(1)}%; background:${barColor};"></div>
          </div>
          <div class="progress-footer ${exceeded ? 'text-danger' : 'text-muted'}">
            <span>${statusText}</span>
            <span>${limit > 0 ? Math.round((value / limit) * 100) : 0}% do limite</span>
          </div>
        </div>
      `;
    }).join('');
  }

  renderBalancePie(income, expense) {
    this.destroyChart('balance');
    const canvas = document.getElementById('chartBalancePie');
    const emptyEl = document.getElementById('chartBalanceEmpty');
    if (!canvas) return;

    const labels = [];
    const data = [];
    const colors = [];

    if (income > 0) {
      labels.push('Receitas');
      data.push(income);
      colors.push('#4CAF50');
    }
    if (expense > 0) {
      labels.push('Despesas');
      data.push(expense);
      colors.push('#F44336');
    }

    if (!data.length) {
      canvas.classList.add('hidden');
      emptyEl?.classList.remove('hidden');
      return;
    }

    canvas.classList.remove('hidden');
    emptyEl?.classList.add('hidden');

    const total = income + expense;
    const net = income - expense;

    this.instances.balance = new window.Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{
          data,
          backgroundColor: colors,
          borderColor: '#FFFFFF',
          borderWidth: 3,
          hoverOffset: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { padding: 18, usePointStyle: true, font: { size: 13 } }
          },
          centerText: {
            lines: ['Saldo Mensal', formatCurrency(net)],
            valueColor: net >= 0 ? '#16A34A' : '#DC2626'
          },
          tooltip: {
            callbacks: {
              label(ctx) {
                const v = Number(ctx.raw) || 0;
                const pct = total > 0 ? ((v / total) * 100).toFixed(1).replace('.', ',') : '0,0';
                return ` ${ctx.label}: ${formatCurrency(v)} (${pct}%)`;
              }
            }
          }
        }
      }
    });
  }

  renderBankAccounts(prevTransactions, monthTransactions) {
    const container = document.getElementById('bankAccountsBalancesContainer');
    if (!container) return;

    const allUntilNow = [...prevTransactions, ...monthTransactions];
    const map = new Map();

    allUntilNow.forEach((t) => {
      const bank = (t.bankAccount || '').trim() || DEFAULT_BANK_ACCOUNT;
      const delta = t.transactionType ? t.monetaryValue : -t.monetaryValue;
      map.set(bank, (map.get(bank) || 0) + delta);
    });

    if (map.size === 0) {
      container.innerHTML = `<div class="chart-empty">Nenhuma transação registrada até este mês.</div>`;
      return;
    }

    const sortedBanks = Array.from(map.keys()).sort(compareBanks);
    const totalPositive = sortedBanks.reduce((sum, k) => {
      const v = map.get(k) || 0;
      return v > 0 ? sum + v : sum;
    }, 0) || 1;

    const grandTotal = sortedBanks.reduce((sum, k) => sum + (map.get(k) || 0), 0);

    container.innerHTML = sortedBanks.map((bank) => {
      const bal = map.get(bank) || 0;
      const pct = bal > 0 ? Math.min(100, (bal / totalPositive) * 100) : 0;
      const isPositive = bal >= 0;

      return `
        <div class="progress-block">
          <div class="progress-header">
            <div class="progress-title">
              <strong>${escapeHtml(bank)}</strong>
            </div>
            <div class="progress-values ${isPositive ? 'text-success' : 'text-danger'}">
              <strong>${formatCurrency(bal)}</strong>
            </div>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pct.toFixed(1)}%; background:${isPositive ? '#4CAF50' : '#EF4444'};"></div>
          </div>
        </div>
      `;
    }).join('') + `
      <div class="bank-total-summary">
        <span>Saldo Consolidado (todas as contas)</span>
        <strong class="${grandTotal >= 0 ? 'text-success' : 'text-danger'}">${formatCurrency(grandTotal)}</strong>
      </div>
    `;
  }

  renderProjection(currentMonth, futureExpenses) {
    this.destroyChart('projection');
    const summaryEl = document.getElementById('projectionSummaryText');
    const detailsEl = document.getElementById('projectionDetailsContainer');
    const canvas = document.getElementById('chartProjectionBar');
    const emptyEl = document.getElementById('chartProjectionEmpty');

    const nextMonths = [1, 2, 3, 4, 5, 6].map((offset) => shiftYearMonth(currentMonth, offset));
    const projections = nextMonths.map((ym) => {
      const items = futureExpenses.filter((t) => t.paymentDate && t.paymentDate.startsWith(ym));
      const totalAmount = items.reduce((sum, t) => sum + t.monetaryValue, 0);
      return {
        yearMonth: ym,
        monthLabel: formatYearMonthShort(ym),
        totalAmount,
        transactions: items
      };
    });

    const nextMonthFullLabel = formatYearMonthProjectionFull(nextMonths[0]);
    const nextMonthTotal = projections[0]?.totalAmount || 0;
    const hasAny = projections.some((p) => p.totalAmount > 0);

    if (summaryEl) {
      summaryEl.innerHTML = hasAny
        ? `Com base nas parcelas e compromissos ativos, seu gasto mínimo em <strong>${escapeHtml(nextMonthFullLabel)}</strong> será de <strong>${formatCurrency(nextMonthTotal)}</strong>.`
        : 'Nenhuma parcela futura ativa nos próximos 6 meses.';
    }

    if (canvas) {
      if (!hasAny) {
        canvas.classList.add('hidden');
        emptyEl?.classList.remove('hidden');
      } else {
        canvas.classList.remove('hidden');
        emptyEl?.classList.add('hidden');

        this.instances.projection = new window.Chart(canvas.getContext('2d'), {
          type: 'bar',
          data: {
            labels: projections.map((p) => p.monthLabel),
            datasets: [{
              label: 'Compromissos Futuros',
              data: projections.map((p) => p.totalAmount),
              backgroundColor: '#2E7D32',
              borderRadius: 6,
              maxBarThickness: 48
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { display: false },
              tooltip: {
                callbacks: {
                  label: (ctx) => ` Compromissos: ${formatCurrency(ctx.raw)}`
                }
              }
            },
            scales: {
              y: {
                beginAtZero: true,
                ticks: {
                  callback: (val) => formatCurrency(val)
                }
              },
              x: {
                grid: { display: false }
              }
            }
          }
        });
      }
    }

    if (detailsEl) {
      const active = projections.filter((p) => p.totalAmount > 0);
      if (!active.length) {
        detailsEl.innerHTML = `<div class="chart-empty">Nenhuma parcela futura ativa nos próximos 6 meses.</div>`;
      } else {
        detailsEl.innerHTML = active.map((p) => {
          const itemsHtml = p.transactions.map((t) => {
            const desc = t.isInstallment && t.installmentCurrent != null && t.installmentTotal != null
              ? `${t.description} (Par. ${t.installmentCurrent}/${t.installmentTotal})`
              : t.description;
            return `
              <li class="projection-item">
                <span>${escapeHtml(desc)} <small class="muted">(${escapeHtml(t.bankAccount)})</small></span>
                <strong>${formatCurrency(t.monetaryValue)}</strong>
              </li>
            `;
          }).join('');

          return `
            <div class="projection-month-card">
              <div class="projection-month-header">
                <strong>${escapeHtml(p.monthLabel)}</strong>
                <strong class="projection-month-total">${formatCurrency(p.totalAmount)}</strong>
              </div>
              <ul class="projection-items-list">${itemsHtml}</ul>
            </div>
          `;
        }).join('');
      }
    }
  }

  renderCategoriesPie(spent, totalExpenses) {
    this.destroyChart('categories');
    const canvas = document.getElementById('chartCategoriesPie');
    const emptyEl = document.getElementById('chartCategoriesEmpty');
    if (!canvas) return;

    const defs = [
      { key: 'Necessidades', color: '#2196F3' },
      { key: 'Desejos', color: '#FFC107' },
      { key: 'Investimentos', color: '#9C27B0' }
    ];

    const labels = [];
    const data = [];
    const colors = [];

    defs.forEach((d) => {
      const val = spent[d.key] || 0;
      if (val > 0) {
        labels.push(d.key);
        data.push(val);
        colors.push(d.color);
      }
    });

    if (!data.length) {
      canvas.classList.add('hidden');
      emptyEl?.classList.remove('hidden');
      return;
    }

    canvas.classList.remove('hidden');
    emptyEl?.classList.add('hidden');

    this.instances.categories = new window.Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{
          data,
          backgroundColor: colors,
          borderColor: '#FFFFFF',
          borderWidth: 3,
          hoverOffset: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { padding: 18, usePointStyle: true, font: { size: 13 } }
          },
          centerText: {
            lines: ['Total Despesas', formatCurrency(totalExpenses)],
            valueColor: '#0F172A'
          },
          tooltip: {
            callbacks: {
              label(ctx) {
                const v = Number(ctx.raw) || 0;
                const pct = totalExpenses > 0 ? ((v / totalExpenses) * 100).toFixed(1).replace('.', ',') : '0,0';
                return ` ${ctx.label}: ${formatCurrency(v)} (${pct}%)`;
              }
            }
          }
        }
      }
    });
  }

  renderComparisonBar(spent, effectiveBudget) {
    this.destroyChart('comparison');
    const canvas = document.getElementById('chartComparisonBar');
    const emptyEl = document.getElementById('chartComparisonEmpty');
    if (!canvas) return;

    if (effectiveBudget <= 0) {
      canvas.classList.add('hidden');
      emptyEl?.classList.remove('hidden');
      return;
    }

    canvas.classList.remove('hidden');
    emptyEl?.classList.add('hidden');

    this.instances.comparison = new window.Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: ['Necessidades', 'Desejos', 'Investimentos'],
        datasets: [
          {
            label: 'Gasto Real',
            data: [
              spent.Necessidades || 0,
              spent.Desejos || 0,
              spent.Investimentos || 0
            ],
            backgroundColor: '#FF5722',
            borderRadius: 6,
            maxBarThickness: 44
          },
          {
            label: 'Limite (50-30-20)',
            data: [
              effectiveBudget * 0.5,
              effectiveBudget * 0.3,
              effectiveBudget * 0.2
            ],
            backgroundColor: '#3F51B5',
            borderRadius: 6,
            maxBarThickness: 44
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: { padding: 16, usePointStyle: true }
          },
          tooltip: {
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: ${formatCurrency(ctx.raw)}`
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: {
              callback: (val) => formatCurrency(val)
            }
          },
          x: {
            grid: { display: false }
          }
        }
      }
    });
  }
}

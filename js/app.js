// CashFlow Web — Controlador Principal (Cliente Web Local compatível com CashFlowDev v3.0.0)

import { CashFlowDatabase } from './db.js';
import { ChartsController } from './charts.js';
import {
  exportSqlResultToCSV,
  exportTransactionsToCSV,
  importTransactionsFromCSV
} from './csv.js';
import {
  DEFAULT_BANKS,
  DEFAULT_BANK_ACCOUNT,
  DEFAULT_ISSUE_DATE_ISO,
  addMonthsIso,
  attachCurrencyMask,
  compareBanks,
  currentYearMonth,
  downloadBlob,
  escapeHtml,
  formatBackupTimestamp,
  formatBytes,
  formatCurrency,
  formatYearMonthLong,
  isoToBrDate,
  parseCurrency,
  shiftYearMonth,
  todayIso
} from './utils.js';

const BUDGET_STORAGE_KEY = 'cashflow_monthly_budget';

const VIEW_TITLES = {
  transactions: 'Fluxo Mensal',
  spreadsheet: 'Planilha Geral (PC)',
  charts: 'Gráficos & 50–30–20',
  sqlite: 'Banco SQLite & SQL',
  settings: 'Configurações & Backup'
};

class CashFlowApp {
  constructor() {
    this.db = new CashFlowDatabase();
    this.charts = new ChartsController();

    this.state = {
      activeView: 'transactions',
      currentMonth: currentYearMonth(),
      selectedBankAccounts: new Set(),
      issueDateFilterMode: 'ALL',
      monthlySearch: '',
      sortDateType: 'PAYMENT_DATE',
      sortOrder: 'DATE_DESCENDING',
      // Planilha Geral
      sheetSearch: '',
      sheetType: 'ALL',
      sheetBank: 'ALL',
      sheetCategory: 'ALL',
      sheetDateFrom: '',
      sheetDateTo: '',
      sheetSortKey: 'paymentDate',
      sheetSortDir: 'desc',
      sheetSelectedIds: new Set(),
      // SQL
      lastSqlResult: null,
      // CSV import mode ('merge' | 'replace')
      pendingCsvImportMode: 'merge',
      // Modal edit/clone
      editingTransaction: null
    };
  }

  async start() {
    try {
      this.db.onPersistChange = () => this.updateDiskSyncUI();
      await this.db.init();
      this.bindEvents();
      this.loadBudgetInput();
      this.refreshAll();
      await this.checkServerHealth();
      this.updateDiskSyncUI();
    } catch (err) {
      console.error(err);
      this.showToast(`Erro ao inicializar banco SQLite: ${err.message}`, 'error');
    }
  }

  getConfiguredBudget() {
    const raw = Number(localStorage.getItem(BUDGET_STORAGE_KEY));
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }

  setConfiguredBudget(val) {
    localStorage.setItem(BUDGET_STORAGE_KEY, String(val));
  }

  loadBudgetInput() {
    const input = document.getElementById('inputMonthlyBudget');
    if (input) {
      input.value = formatCurrency(this.getConfiguredBudget());
    }
  }

  // ===================== EVENTOS =====================

  bindEvents() {
    // Navegação Sidebar
    document.querySelectorAll('#sidebarNav .nav-item').forEach((btn) => {
      btn.addEventListener('click', () => this.switchView(btn.dataset.view));
    });

    // Atalhos de arquivo (Sidebar & Topbar)
    document.getElementById('quickOpenDb').addEventListener('click', () => this.triggerDbOpen());
    document.getElementById('quickSaveDb').addEventListener('click', () => this.exportDatabase());
    document.getElementById('quickImportCsv').addEventListener('click', () => this.triggerCsvOpen('merge'));
    document.getElementById('quickExportCsv').addEventListener('click', () => this.exportAllCsv());
    document.getElementById('btnShutdownServer').addEventListener('click', () => this.confirmShutdownServer());
    document.getElementById('topbarOpenDbBtn').addEventListener('click', () => {
      document.getElementById('hiddenAnyFileInput').click();
    });

    // Botão Nova Transação
    document.getElementById('btnNewTransaction').addEventListener('click', () => this.openTransactionModal());

    // Inputs de arquivo ocultos
    document.getElementById('hiddenDbInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) this.handleDbFile(file);
    });

    document.getElementById('hiddenCsvInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) this.handleCsvFile(file, this.state.pendingCsvImportMode);
    });

    document.getElementById('hiddenAnyFileInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) this.handleAnyDroppedFile(file);
    });

    // Drag & Drop global para .db e .csv
    let dragCounter = 0;
    const dropOverlay = document.getElementById('dropOverlay');
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragCounter++;
      dropOverlay.classList.remove('hidden');
    });
    window.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) dropOverlay.classList.add('hidden');
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragCounter = 0;
      dropOverlay.classList.add('hidden');
      const file = e.dataTransfer?.files?.[0];
      if (file) this.handleAnyDroppedFile(file);
    });

    // Fluxo Mensal: navegação de mês
    document.getElementById('btnPrevMonth').addEventListener('click', () => this.changeMonth(-1));
    document.getElementById('btnNextMonth').addEventListener('click', () => this.changeMonth(1));
    document.getElementById('btnGoCurrentMonth').addEventListener('click', () => this.goToCurrentMonth());
    document.getElementById('btnQuickCharts').addEventListener('click', () => this.switchView('charts'));

    // Fluxo Mensal: busca, ordenação e filtros
    document.getElementById('monthlySearchInput').addEventListener('input', (e) => {
      this.state.monthlySearch = e.target.value.trim();
      this.renderMonthlyView();
    });
    document.getElementById('sortDateType').addEventListener('change', (e) => {
      this.state.sortDateType = e.target.value;
      this.renderMonthlyView();
    });
    document.getElementById('sortOrderSelect').addEventListener('change', (e) => {
      this.state.sortOrder = e.target.value;
      this.renderMonthlyView();
    });
    document.getElementById('btnToggleFilterPanel').addEventListener('click', () => {
      document.getElementById('monthlyFilterPanel').classList.toggle('hidden');
    });
    document.getElementById('btnClearMonthlyFilters').addEventListener('click', () => {
      this.state.selectedBankAccounts.clear();
      this.state.issueDateFilterMode = 'ALL';
      this.state.monthlySearch = '';
      document.getElementById('monthlySearchInput').value = '';
      this.renderMonthlyView();
    });
    document.querySelectorAll('#issueDateFilterChips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.state.issueDateFilterMode = chip.dataset.issueMode;
        this.renderMonthlyView();
      });
    });

    // Planilha Geral (PC)
    document.getElementById('sheetSearchInput').addEventListener('input', (e) => {
      this.state.sheetSearch = e.target.value.trim();
      this.renderSpreadsheetView();
    });
    document.getElementById('sheetTypeFilter').addEventListener('change', (e) => {
      this.state.sheetType = e.target.value;
      this.renderSpreadsheetView();
    });
    document.getElementById('sheetBankFilter').addEventListener('change', (e) => {
      this.state.sheetBank = e.target.value;
      this.renderSpreadsheetView();
    });
    document.getElementById('sheetCategoryFilter').addEventListener('change', (e) => {
      this.state.sheetCategory = e.target.value;
      this.renderSpreadsheetView();
    });
    document.getElementById('sheetDateFrom').addEventListener('change', (e) => {
      this.state.sheetDateFrom = e.target.value;
      this.renderSpreadsheetView();
    });
    document.getElementById('sheetDateTo').addEventListener('change', (e) => {
      this.state.sheetDateTo = e.target.value;
      this.renderSpreadsheetView();
    });
    document.getElementById('btnClearSheetFilters').addEventListener('click', () => {
      this.state.sheetSearch = '';
      this.state.sheetType = 'ALL';
      this.state.sheetBank = 'ALL';
      this.state.sheetCategory = 'ALL';
      this.state.sheetDateFrom = '';
      this.state.sheetDateTo = '';
      document.getElementById('sheetSearchInput').value = '';
      document.getElementById('sheetTypeFilter').value = 'ALL';
      document.getElementById('sheetBankFilter').value = 'ALL';
      document.getElementById('sheetCategoryFilter').value = 'ALL';
      document.getElementById('sheetDateFrom').value = '';
      document.getElementById('sheetDateTo').value = '';
      this.renderSpreadsheetView();
    });
    document.querySelectorAll('th[data-sheet-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sheetSort;
        if (this.state.sheetSortKey === key) {
          this.state.sheetSortDir = this.state.sheetSortDir === 'asc' ? 'desc' : 'asc';
        } else {
          this.state.sheetSortKey = key;
          this.state.sheetSortDir = key === 'paymentDate' || key === 'monetaryValue' ? 'desc' : 'asc';
        }
        this.renderSpreadsheetView();
      });
    });
    document.getElementById('sheetSelectAll').addEventListener('change', (e) => {
      const checked = e.target.checked;
      document.querySelectorAll('.sheet-row-check').forEach((cb) => {
        cb.checked = checked;
        const id = Number(cb.dataset.id);
        if (checked) this.state.sheetSelectedIds.add(id);
        else this.state.sheetSelectedIds.delete(id);
      });
      this.updateSheetBulkButtons();
    });
    document.getElementById('btnDeleteSelectedRows').addEventListener('click', () => this.confirmBulkDelete());
    document.getElementById('btnExportFilteredCsv').addEventListener('click', () => this.exportFilteredSheetCsv());

    // Gráficos
    document.getElementById('btnChartsPrevMonth').addEventListener('click', () => this.changeMonth(-1));
    document.getElementById('btnChartsNextMonth').addEventListener('click', () => this.changeMonth(1));
    document.getElementById('btnChartsCurrentMonth').addEventListener('click', () => this.goToCurrentMonth());
    document.querySelectorAll('#chartTabs .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => this.charts.setTab(btn.dataset.tab));
    });

    // SQLite & SQL Inspector
    document.getElementById('sqlOpenFolderBtn').addEventListener('click', () => this.openDataFolder());
    document.getElementById('sqlOpenDbBtn').addEventListener('click', () => this.triggerDbOpen());
    document.getElementById('sqlExportDbBtn').addEventListener('click', () => this.exportDatabase());
    document.getElementById('btnRunSql').addEventListener('click', () => this.runInspectorQuery());
    document.getElementById('btnExportSqlCsv').addEventListener('click', () => this.exportSqlQueryCsv());
    document.getElementById('sqlQueryInput').addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        this.runInspectorQuery();
      }
    });
    document.querySelectorAll('#sqlPresetsBar .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.getElementById('sqlQueryInput').value = chip.dataset.sql;
        this.runInspectorQuery();
      });
    });

    // Configurações + Máscara monetária em tempo real (igual CurrencyTextWatcher.kt)
    const budgetInput = document.getElementById('inputMonthlyBudget');
    attachCurrencyMask(budgetInput, { allowZero: true });
    attachCurrencyMask(document.getElementById('txAmount'), { allowZero: false });
    attachCurrencyMask(document.getElementById('calcTotalInput'), { allowZero: false });

    document.getElementById('btnSaveBudget').addEventListener('click', () => {
      const val = parseCurrency(budgetInput.value);
      if (!Number.isFinite(val) || val < 0) {
        this.showToast('Informe um valor válido para o orçamento.', 'error');
        return;
      }
      this.setConfiguredBudget(val);
      budgetInput.value = formatCurrency(val);
      this.showToast('Orçamento salvo com sucesso!', 'success');
      this.renderChartsView();
    });
    document.getElementById('settingsExportCsv').addEventListener('click', () => this.exportAllCsv());
    document.getElementById('settingsImportCsvMerge').addEventListener('click', () => this.triggerCsvOpen('merge'));
    document.getElementById('settingsImportCsvReplace').addEventListener('click', () => this.triggerCsvOpen('replace'));
    document.getElementById('settingsImportDb').addEventListener('click', () => this.triggerDbOpen());
    document.getElementById('settingsExportDb').addEventListener('click', () => this.exportDatabase());
    document.getElementById('settingsOpenDataFolder').addEventListener('click', () => this.openDataFolder());
    document.getElementById('settingsDeleteAll').addEventListener('click', () => this.confirmDeleteAll());
    document.getElementById('settingsAbout').addEventListener('click', () => this.showAboutModal());

    // Modal de Transação
    document.getElementById('btnCloseTxModal').addEventListener('click', () => this.closeTransactionModal());
    document.getElementById('btnCancelTxModal').addEventListener('click', () => this.closeTransactionModal());
    document.getElementById('txTypeIncome').addEventListener('change', () => this.syncTransactionTypeUI());
    document.getElementById('txTypeExpense').addEventListener('change', () => this.syncTransactionTypeUI());
    document.getElementById('txIsInstallment').addEventListener('change', (e) => {
      document.getElementById('txInstallmentFields').classList.toggle('hidden', !e.target.checked);
    });
    document.getElementById('btnOpenInstallmentCalc').addEventListener('click', () => this.openCalcModal());
    document.getElementById('btnCloneFromEdit').addEventListener('click', () => {
      if (this.state.editingTransaction) {
        const cloneSource = { ...this.state.editingTransaction };
        this.openTransactionModal({ cloneFrom: cloneSource });
      }
    });
    document.getElementById('txForm').addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleTransactionFormSubmit();
    });

    // Modal Calculadora de Parcela
    document.getElementById('btnCloseCalcModal').addEventListener('click', () => this.closeCalcModal());
    document.getElementById('btnCancelCalc').addEventListener('click', () => this.closeCalcModal());
    document.getElementById('btnApplyCalc').addEventListener('click', () => this.applyCalcValue());

    // Modal Genérico
    document.getElementById('btnCloseDialog').addEventListener('click', () => this.closeDialog());

    // Atalhos de teclado
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeCalcModal();
        this.closeDialog();
        this.closeTransactionModal();
        return;
      }
      const tag = document.activeElement?.tagName;
      if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
        const anyModalOpen = !document.getElementById('transactionModal').classList.contains('hidden') ||
          !document.getElementById('dialogModal').classList.contains('hidden');
        if (!anyModalOpen) {
          e.preventDefault();
          this.openTransactionModal();
        }
      }
    });
  }

  // ===================== NAVEGAÇÃO & ATUALIZAÇÃO GLOBAL =====================

  switchView(viewName) {
    this.state.activeView = viewName;
    document.getElementById('topbarTitle').textContent = VIEW_TITLES[viewName] || 'Fluxo de Caixa';

    document.querySelectorAll('#sidebarNav .nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `view-${viewName}`);
    });

    if (viewName === 'transactions') this.renderMonthlyView();
    if (viewName === 'spreadsheet') this.renderSpreadsheetView();
    if (viewName === 'charts') this.renderChartsView();
    if (viewName === 'sqlite') this.renderSqliteView();
  }

  changeMonth(delta) {
    this.state.currentMonth = shiftYearMonth(this.state.currentMonth, delta);
    this.renderMonthlyView();
    if (this.state.activeView === 'charts') {
      this.renderChartsView();
    }
  }

  goToCurrentMonth() {
    this.state.currentMonth = currentYearMonth();
    this.renderMonthlyView();
    if (this.state.activeView === 'charts') {
      this.renderChartsView();
    }
  }

  refreshAll() {
    this.updateSidebarStatus();
    this.updateBankDatalist();
    this.renderMonthlyView();
    if (this.state.activeView === 'spreadsheet') this.renderSpreadsheetView();
    if (this.state.activeView === 'charts') this.renderChartsView();
    if (this.state.activeView === 'sqlite') this.renderSqliteView();
  }

  updateSidebarStatus() {
    const count = this.db.getCount();
    const diag = this.db.getDatabaseDiagnostics();
    document.getElementById('sidebarDbName').textContent = diag.sourceName;
    document.getElementById('sidebarDbMeta').textContent =
      `${count} ${count === 1 ? 'transação' : 'transações'} • v${diag.userVersion} • ${formatBytes(diag.bytesSize)}`;
    this.updateDiskSyncUI();
  }

  updateDiskSyncUI() {
    const el = document.getElementById('sidebarDiskSync');
    const settingsDesc = document.getElementById('settingsDiskPathDesc');
    const ds = this.db.diskStatus;

    if (settingsDesc && ds.dbPath) {
      settingsDesc.innerHTML =
        `Salvo automaticamente a cada alteração em <code>${escapeHtml(ds.dbPath)}</code> (cópia anterior em <code>cashflow.backup.db</code>).`;
    }

    if (!el) return;
    if (ds.lastError) {
      el.className = 'db-disk-sync warn';
      el.textContent = `Aviso disco: ${ds.lastError}`;
      return;
    }
    if (ds.enabled && ds.lastSavedAt) {
      const dt = new Date(ds.lastSavedAt);
      const timeStr = Number.isNaN(dt.getTime())
        ? ''
        : dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      el.className = 'db-disk-sync';
      el.textContent = timeStr
        ? `Salvo em data/cashflow.db • ${timeStr} ✓`
        : 'Salvo em data/cashflow.db ✓';
    } else if (ds.enabled) {
      el.className = 'db-disk-sync';
      el.textContent = 'Pronto para salvar em data/cashflow.db';
    } else {
      el.className = 'db-disk-sync warn';
      el.textContent = 'Salvo apenas no navegador';
    }
  }

  updateBankDatalist() {
    const saved = this.db.getDistinctBanks();
    const allBanks = Array.from(new Set([...DEFAULT_BANKS, ...saved])).sort(compareBanks);
    const dl = document.getElementById('bankAccountDatalist');
    if (dl) {
      dl.innerHTML = allBanks.map((b) => `<option value="${escapeHtml(b)}"></option>`).join('');
    }
    const sheetBankSelect = document.getElementById('sheetBankFilter');
    if (sheetBankSelect) {
      const prevVal = this.state.sheetBank;
      sheetBankSelect.innerHTML = `<option value="ALL">Conta: Todas</option>` +
        allBanks.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
      if (allBanks.includes(prevVal)) sheetBankSelect.value = prevVal;
      else {
        sheetBankSelect.value = 'ALL';
        this.state.sheetBank = 'ALL';
      }
    }
  }

  // ===================== VIEW 1: FLUXO MENSAL =====================

  renderMonthlyView() {
    const ym = this.state.currentMonth;
    const formattedMonth = formatYearMonthLong(ym);
    document.getElementById('currentMonthLabel').textContent = formattedMonth;
    document.getElementById('chartsMonthLabel').textContent = formattedMonth;

    const nowYm = currentYearMonth();
    const hasPrev = ym > nowYm || this.db.hasTransactionsBefore(`${ym}-01`);
    const nextYm = shiftYearMonth(ym, 1);
    const hasNext = ym < nowYm || this.db.hasTransactionsAfter(`${nextYm}-01`);

    ['btnPrevMonth', 'btnChartsPrevMonth'].forEach((id) => {
      document.getElementById(id).disabled = !hasPrev;
    });
    ['btnNextMonth', 'btnChartsNextMonth'].forEach((id) => {
      document.getElementById(id).disabled = !hasNext;
    });

    const monthTransactions = this.db.getTransactionsByMonth(ym);
    const prevTransactions = this.db.getPreviousTransactions(ym);

    // Chips dinâmicos de contas presentes no mês
    const monthBanks = Array.from(
      new Set(monthTransactions.map((t) => t.bankAccount).filter(Boolean))
    ).sort(compareBanks);

    // Remove da seleção contas que não existem no mês atual apenas visualmente? Mantemos seleção se usuário quiser, mas exibimos chips das contas do mês + selecionadas
    const chipBanks = Array.from(new Set([...monthBanks, ...this.state.selectedBankAccounts])).sort(compareBanks);
    const bankChipsEl = document.getElementById('bankFilterChips');
    if (chipBanks.length === 0) {
      bankChipsEl.innerHTML = `<span class="muted" style="font-size:12.5px;">Nenhuma conta neste mês</span>`;
    } else {
      bankChipsEl.innerHTML = chipBanks.map((bank) => {
        const active = this.state.selectedBankAccounts.has(bank) ? 'active' : '';
        return `<button type="button" class="chip ${active}" data-bank="${escapeHtml(bank)}">${escapeHtml(bank)}</button>`;
      }).join('');
      bankChipsEl.querySelectorAll('.chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          const b = chip.dataset.bank;
          if (this.state.selectedBankAccounts.has(b)) this.state.selectedBankAccounts.delete(b);
          else this.state.selectedBankAccounts.add(b);
          this.renderMonthlyView();
        });
      });
    }

    // Atualiza chips de Data de Emissão
    document.querySelectorAll('#issueDateFilterChips .chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.issueMode === this.state.issueDateFilterMode);
    });

    // Cálculo de KPIs exatamente como TransactionViewModel.kt (respeita selectedBankAccounts)
    const selected = this.state.selectedBankAccounts;
    const matchesBank = (t) => selected.size === 0 || selected.has(t.bankAccount);

    const prevBalance = prevTransactions
      .filter(matchesBank)
      .reduce((acc, t) => acc + (t.transactionType ? t.monetaryValue : -t.monetaryValue), 0);

    const monthIncomeItems = monthTransactions.filter((t) => t.transactionType && matchesBank(t));
    const monthExpenseItems = monthTransactions.filter((t) => !t.transactionType && matchesBank(t));

    const totalIncome = monthIncomeItems.reduce((acc, t) => acc + t.monetaryValue, 0);
    const totalExpense = monthExpenseItems.reduce((acc, t) => acc + t.monetaryValue, 0);
    const accumulatedBalance = prevBalance + totalIncome - totalExpense;
    const monthNet = totalIncome - totalExpense;

    const kpiBalanceEl = document.getElementById('kpiBalance');
    kpiBalanceEl.textContent = formatCurrency(accumulatedBalance);
    kpiBalanceEl.className = `kpi-value ${accumulatedBalance >= 0 ? 'text-success' : 'text-danger'}`;
    document.getElementById('kpiPrevBalance').textContent = `Saldo anterior: ${formatCurrency(prevBalance)}`;

    document.getElementById('kpiIncome').textContent = formatCurrency(totalIncome);
    document.getElementById('kpiIncomeCount').textContent =
      `${monthIncomeItems.length} ${monthIncomeItems.length === 1 ? 'lançamento' : 'lançamentos'} no mês`;

    document.getElementById('kpiExpense').textContent = formatCurrency(totalExpense);
    document.getElementById('kpiExpenseCount').textContent =
      `${monthExpenseItems.length} ${monthExpenseItems.length === 1 ? 'lançamento' : 'lançamentos'} no mês`;

    const kpiNetEl = document.getElementById('kpiMonthNet');
    kpiNetEl.textContent = formatCurrency(monthNet);
    kpiNetEl.className = `kpi-value ${monthNet >= 0 ? 'text-success' : 'text-danger'}`;

    // Filtragem da lista (conta, data de emissão, busca rápida)
    const q = this.state.monthlySearch.toLowerCase();
    const filtered = monthTransactions.filter((t) => {
      if (!matchesBank(t)) return false;
      if (this.state.issueDateFilterMode === 'DEFAULT_ONLY' && !t.issueDate.startsWith('1900')) return false;
      if (this.state.issueDateFilterMode === 'NON_DEFAULT_ONLY' && t.issueDate.startsWith('1900')) return false;
      if (q) {
        const hay = `${t.description} ${t.payerPayee} ${t.bankAccount} ${t.category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const counterLabel = filtered.length === 1 ? '1 resultado' : `${filtered.length} resultados`;
    document.getElementById('monthlyFilterCounter').textContent = counterLabel;

    // Agrupamento e ordenação (igual TransactionFragment.renderTransactions)
    const listEl = document.getElementById('monthlyTransactionsList');
    if (filtered.length === 0) {
      const hasAnyInDb = this.db.getCount() > 0;
      listEl.innerHTML = `
        <div class="empty-state">
          <h3>Ops!!!</h3>
          <p>${hasAnyInDb ? 'Nenhuma transação encontrada para este mês ou filtro.' : 'Sem transações cadastradas. Cadastre uma nova ou abra seu backup .db / .csv do celular.'}</p>
          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
            <button class="btn btn-primary" id="emptyNewBtn">+ Nova Transação</button>
            <button class="btn btn-secondary" id="emptyOpenDbBtn">Abrir Backup .db / CSV</button>
          </div>
        </div>
      `;
      document.getElementById('emptyNewBtn').addEventListener('click', () => this.openTransactionModal());
      document.getElementById('emptyOpenDbBtn').addEventListener('click', () => {
        document.getElementById('hiddenAnyFileInput').click();
      });
      return;
    }

    const groups = new Map();
    filtered.forEach((t) => {
      const dateKey = this.state.sortDateType === 'ISSUE_DATE'
        ? t.issueDate
        : (t.paymentDate || t.issueDate);
      if (!groups.has(dateKey)) groups.set(dateKey, []);
      groups.get(dateKey).push(t);
    });

    const dateKeys = Array.from(groups.keys());
    const order = this.state.sortOrder;
    dateKeys.sort((a, b) => {
      if (order === 'DATE_ASCENDING') return a.localeCompare(b);
      if (order === 'DATE_DESCENDING') return b.localeCompare(a);
      if (order === 'AMOUNT_DESCENDING') {
        const maxA = Math.max(...groups.get(a).map((x) => x.monetaryValue));
        const maxB = Math.max(...groups.get(b).map((x) => x.monetaryValue));
        return maxB - maxA;
      }
      if (order === 'AMOUNT_ASCENDING') {
        const minA = Math.min(...groups.get(a).map((x) => x.monetaryValue));
        const minB = Math.min(...groups.get(b).map((x) => x.monetaryValue));
        return minA - minB;
      }
      return b.localeCompare(a);
    });

    listEl.innerHTML = dateKeys.map((dateKey) => {
      const items = [...groups.get(dateKey)];
      items.sort((x, y) => order === 'AMOUNT_ASCENDING'
        ? x.monetaryValue - y.monetaryValue
        : y.monetaryValue - x.monetaryValue
      );

      const groupTotal = items.reduce((s, t) => s + (t.transactionType ? t.monetaryValue : -t.monetaryValue), 0);

      const cardsHtml = items.map((t) => {
        const title = t.isInstallment && t.installmentCurrent != null && t.installmentTotal != null
          ? `${t.description} - Par. ${t.installmentCurrent}/${t.installmentTotal}`
          : t.description;
        const typeCls = t.transactionType ? 'income' : 'expense';
        const catBadge = this.renderCategoryBadge(t.category);
        const displayDate = isoToBrDate(t.paymentDate || t.issueDate);
        const issueHint = !t.issueDate.startsWith('1900') ? ` • Emissão ${isoToBrDate(t.issueDate)}` : '';

        return `
          <div class="tx-card" data-tx-id="${t.id}">
            <div class="tx-stripe ${typeCls}"></div>
            <div class="tx-main">
              <div class="tx-desc">${escapeHtml(title)}</div>
              <div class="tx-meta">
                <span>${escapeHtml(t.payerPayee)}</span>
                <span class="badge badge-bank">${escapeHtml(t.bankAccount)}</span>
                ${catBadge}
              </div>
            </div>
            <div class="tx-right">
              <div class="tx-amount ${typeCls}">${t.transactionType ? '+' : '−'} ${formatCurrency(t.monetaryValue)}</div>
              <div class="tx-date-sub">${displayDate}${issueHint}</div>
            </div>
            <div class="tx-actions">
              <button class="tx-action-btn edit" data-action="edit" data-id="${t.id}" title="Editar">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              </button>
              <button class="tx-action-btn clone" data-action="clone" data-id="${t.id}" title="Clonar Transação">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              </button>
              <button class="tx-action-btn delete" data-action="delete" data-id="${t.id}" title="Remover Transação">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
              </button>
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="date-group">
          <div class="date-group-header">
            <span>${isoToBrDate(dateKey)}</span>
            <span class="${groupTotal >= 0 ? 'text-success' : 'text-danger'}">${groupTotal >= 0 ? '+' : ''}${formatCurrency(groupTotal)}</span>
          </div>
          <div class="date-group-items">${cardsHtml}</div>
        </div>
      `;
    }).join('');

    // Listeners dos cards
    listEl.querySelectorAll('.tx-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('[data-action]');
        const id = Number(card.dataset.txId);
        const tx = this.db.getTransactionById(id);
        if (!tx) return;

        if (actionBtn) {
          e.stopPropagation();
          const act = actionBtn.dataset.action;
          if (act === 'edit') this.openTransactionModal({ editTx: tx });
          if (act === 'clone') this.openTransactionModal({ cloneFrom: tx });
          if (act === 'delete') this.confirmDeleteTransaction(tx);
        } else {
          this.openTransactionModal({ editTx: tx });
        }
      });
    });
  }

  renderCategoryBadge(category) {
    if (!category) return '';
    if (category === 'Necessidades') return `<span class="badge badge-cat-needs">Necessidades</span>`;
    if (category === 'Desejos') return `<span class="badge badge-cat-wants">Desejos</span>`;
    if (category === 'Investimentos' || category === 'Investimento') {
      return `<span class="badge badge-cat-inv">Investimentos</span>`;
    }
    return `<span class="badge badge-installment">${escapeHtml(category)}</span>`;
  }

  // ===================== VIEW 2: PLANILHA GERAL (PC) =====================

  getFilteredSheetTransactions() {
    const all = this.db.getAllTransactions();
    const q = this.state.sheetSearch.toLowerCase();

    const filtered = all.filter((t) => {
      if (this.state.sheetType === 'INCOME' && !t.transactionType) return false;
      if (this.state.sheetType === 'EXPENSE' && t.transactionType) return false;
      if (this.state.sheetBank !== 'ALL' && t.bankAccount !== this.state.sheetBank) return false;
      if (this.state.sheetCategory === 'NONE' && t.category) return false;
      if (
        this.state.sheetCategory !== 'ALL' &&
        this.state.sheetCategory !== 'NONE' &&
        t.category !== this.state.sheetCategory
      ) {
        return false;
      }
      if (this.state.sheetDateFrom && (t.paymentDate || '') < this.state.sheetDateFrom) return false;
      if (this.state.sheetDateTo && (t.paymentDate || '') > this.state.sheetDateTo) return false;
      if (q) {
        const hay = `${t.description} ${t.payerPayee} ${t.bankAccount} ${t.category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const key = this.state.sheetSortKey;
    const dir = this.state.sheetSortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      let va = a[key];
      let vb = b[key];
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
      if (typeof va === 'boolean' && typeof vb === 'boolean') return (Number(va) - Number(vb)) * dir;
      return String(va ?? '').localeCompare(String(vb ?? ''), 'pt-BR') * dir;
    });

    return filtered;
  }

  renderSpreadsheetView() {
    const rows = this.getFilteredSheetTransactions();
    const sumIncome = rows.filter((t) => t.transactionType).reduce((s, t) => s + t.monetaryValue, 0);
    const sumExpense = rows.filter((t) => !t.transactionType).reduce((s, t) => s + t.monetaryValue, 0);
    const net = sumIncome - sumExpense;

    document.getElementById('sheetResultLabel').innerHTML =
      `<strong>${rows.length}</strong> ${rows.length === 1 ? 'transação' : 'transações'}`;
    document.getElementById('sheetSumIncome').textContent = formatCurrency(sumIncome);
    document.getElementById('sheetSumExpense').textContent = formatCurrency(sumExpense);
    const netEl = document.getElementById('sheetSumNet');
    netEl.textContent = formatCurrency(net);
    netEl.className = net >= 0 ? 'text-success' : 'text-danger';

    // Limpa IDs selecionados que não existem mais
    const visibleIds = new Set(rows.map((r) => r.id));
    for (const id of Array.from(this.state.sheetSelectedIds)) {
      if (!visibleIds.has(id)) this.state.sheetSelectedIds.delete(id);
    }
    document.getElementById('sheetSelectAll').checked =
      rows.length > 0 && rows.every((r) => this.state.sheetSelectedIds.has(r.id));
    this.updateSheetBulkButtons();

    const tbody = document.getElementById('sheetTableBody');
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; padding:32px;" class="muted">Nenhuma transação encontrada com os filtros atuais.</td></tr>`;
      return;
    }

    tbody.innerHTML = rows.map((t) => {
      const checked = this.state.sheetSelectedIds.has(t.id) ? 'checked' : '';
      const desc = t.isInstallment && t.installmentCurrent != null && t.installmentTotal != null
        ? `${t.description} <span class="badge badge-installment">Par. ${t.installmentCurrent}/${t.installmentTotal}</span>`
        : escapeHtml(t.description);
      const issueLabel = t.issueDate.startsWith('1900') ? '<span class="muted">01/01/1900</span>' : isoToBrDate(t.issueDate);

      return `
        <tr>
          <td><input type="checkbox" class="sheet-row-check" data-id="${t.id}" ${checked} /></td>
          <td><strong>${isoToBrDate(t.paymentDate)}</strong></td>
          <td>${issueLabel}</td>
          <td>${t.isInstallment ? `${escapeHtml(t.description)} <span class="badge badge-installment">${t.installmentCurrent}/${t.installmentTotal}</span>` : desc}</td>
          <td>${escapeHtml(t.payerPayee)}</td>
          <td><span class="badge badge-bank">${escapeHtml(t.bankAccount)}</span></td>
          <td>${this.renderCategoryBadge(t.category) || '<span class="muted">—</span>'}</td>
          <td><span class="badge ${t.transactionType ? 'badge-income' : 'badge-expense'}">${t.transactionType ? 'Receita' : 'Despesa'}</span></td>
          <td style="text-align:right; font-weight:700;" class="${t.transactionType ? 'text-success' : ''}">${formatCurrency(t.monetaryValue)}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="btn btn-sm" data-sheet-act="edit" data-id="${t.id}">Editar</button>
            <button class="btn btn-sm" data-sheet-act="clone" data-id="${t.id}" title="Clonar">Clonar</button>
            <button class="btn btn-sm btn-danger-outline" data-sheet-act="delete" data-id="${t.id}" title="Excluir">✕</button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.sheet-row-check').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = Number(cb.dataset.id);
        if (cb.checked) this.state.sheetSelectedIds.add(id);
        else this.state.sheetSelectedIds.delete(id);
        this.updateSheetBulkButtons();
      });
    });

    tbody.querySelectorAll('[data-sheet-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tx = this.db.getTransactionById(Number(btn.dataset.id));
        if (!tx) return;
        const act = btn.dataset.sheetAct;
        if (act === 'edit') this.openTransactionModal({ editTx: tx });
        if (act === 'clone') this.openTransactionModal({ cloneFrom: tx });
        if (act === 'delete') this.confirmDeleteTransaction(tx);
      });
    });
  }

  updateSheetBulkButtons() {
    const count = this.state.sheetSelectedIds.size;
    const btn = document.getElementById('btnDeleteSelectedRows');
    document.getElementById('selectedRowsCount').textContent = String(count);
    btn.classList.toggle('hidden', count === 0);
  }

  confirmBulkDelete() {
    const ids = Array.from(this.state.sheetSelectedIds);
    if (!ids.length) return;
    this.showDialog({
      title: 'Excluir transações selecionadas',
      bodyHtml: `<p>Deseja remover permanentemente <strong>${ids.length}</strong> transação(ões) selecionada(s)?</p>`,
      buttons: [
        { label: 'Cancelar', className: 'btn', onClick: () => this.closeDialog() },
        {
          label: 'Remover',
          className: 'btn btn-danger',
          onClick: async () => {
            await this.db.deleteMany(ids);
            this.state.sheetSelectedIds.clear();
            this.closeDialog();
            this.showToast(`${ids.length} transação(ões) removida(s).`, 'success');
            this.refreshAll();
          }
        }
      ]
    });
  }

  exportFilteredSheetCsv() {
    const rows = this.getFilteredSheetTransactions();
    const csv = exportTransactionsToCSV(rows);
    const filename = `cashflow_filtrado_${formatBackupTimestamp()}.csv`;
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename);
    this.showToast(`Exportadas ${rows.length} transações para ${filename}`, 'success');
  }

  // ===================== VIEW 3: GRÁFICOS =====================

  renderChartsView() {
    const ym = this.state.currentMonth;
    const nextMonthStart = `${shiftYearMonth(ym, 1)}-01`;
    this.charts.renderAll({
      currentMonth: ym,
      monthTransactions: this.db.getTransactionsByMonth(ym),
      prevTransactions: this.db.getPreviousTransactions(ym),
      futureExpenses: this.db.getFutureExpensesFrom(nextMonthStart),
      configuredBudget: this.getConfiguredBudget()
    });
  }

  // ===================== VIEW 4: INSPETOR SQLITE =====================

  renderSqliteView() {
    const diag = this.db.getDatabaseDiagnostics();
    const periodText = diag.minDate && diag.maxDate
      ? `${isoToBrDate(diag.minDate)} a ${isoToBrDate(diag.maxDate)}`
      : 'Sem registros';

    const compatText = diag.isFromAndroidFile
      ? 'Android Room preservado ✓'
      : 'Banco Web Local (CSV 100% compatível)';

    document.getElementById('sqliteDiagnosticsGrid').innerHTML = `
      <div class="diag-stat"><span>Origem / Arquivo</span><strong>${escapeHtml(diag.sourceName)}</strong></div>
      <div class="diag-stat"><span>Arquivo em Disco</span><strong>${escapeHtml(this.db.diskStatus.dbPath || 'data/cashflow.db')}</strong></div>
      <div class="diag-stat"><span>Versão do Schema</span><strong>PRAGMA user_version = ${diag.userVersion}${diag.migratedFromVersion ? ` (migrado da v${diag.migratedFromVersion})` : ''}</strong></div>
      <div class="diag-stat"><span>Tamanho do Banco</span><strong>${formatBytes(diag.bytesSize)}</strong></div>
      <div class="diag-stat"><span>Total de Transações</span><strong>${diag.totalTransactions}</strong></div>
      <div class="diag-stat"><span>Período</span><strong>${periodText}</strong></div>
      <div class="diag-stat"><span>Compatibilidade</span><strong>${compatText}</strong></div>
    `;

    document.getElementById('sqliteTablesList').innerHTML = diag.tables.map((tbl) => `
      <div>
        <strong>${escapeHtml(tbl.name)}</strong> <span class="muted">(${tbl.rowCount} linhas)</span>
        <pre class="schema-code">${escapeHtml(tbl.sql)}</pre>
      </div>
    `).join('');
  }

  runInspectorQuery() {
    const sql = document.getElementById('sqlQueryInput').value;
    const statusEl = document.getElementById('sqlStatusText');
    const headEl = document.getElementById('sqlResultHead');
    const bodyEl = document.getElementById('sqlResultBody');
    const exportBtn = document.getElementById('btnExportSqlCsv');

    try {
      const t0 = performance.now();
      const res = this.db.runReadOnlyQuery(sql);
      const elapsed = (performance.now() - t0).toFixed(1);
      this.state.lastSqlResult = res;

      if (!res.columns.length) {
        headEl.innerHTML = '';
        bodyEl.innerHTML = `<tr><td style="padding:20px; text-align:center;" class="muted">Consulta executada sem linhas retornadas.</td></tr>`;
        statusEl.textContent = `0 linhas (${elapsed} ms)`;
        exportBtn.classList.add('hidden');
        return;
      }

      headEl.innerHTML = `<tr>${res.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr>`;
      const maxDisplay = 500;
      const slice = res.values.slice(0, maxDisplay);
      bodyEl.innerHTML = slice.map((row) =>
        `<tr>${row.map((val) => `<td>${val == null ? '<span class="muted">NULL</span>' : escapeHtml(val)}</td>`).join('')}</tr>`
      ).join('');

      statusEl.textContent = res.values.length > maxDisplay
        ? `${res.values.length} linhas (exibindo primeiras ${maxDisplay}) • ${elapsed} ms`
        : `${res.values.length} linha(s) • ${elapsed} ms`;
      exportBtn.classList.remove('hidden');
    } catch (err) {
      this.state.lastSqlResult = null;
      exportBtn.classList.add('hidden');
      statusEl.textContent = `Erro: ${err.message}`;
      this.showToast(err.message, 'error');
    }
  }

  exportSqlQueryCsv() {
    if (!this.state.lastSqlResult || !this.state.lastSqlResult.columns.length) return;
    const { columns, values } = this.state.lastSqlResult;
    const csv = exportSqlResultToCSV(columns, values);
    const filename = `cashflow_sql_${formatBackupTimestamp()}.csv`;
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename);
    this.showToast(`Resultado exportado para ${filename}`, 'success');
  }

  // ===================== MODAL ADICIONAR / EDITAR / CLONAR =====================

  openTransactionModal({ editTx = null, cloneFrom = null } = {}) {
    const modal = document.getElementById('transactionModal');
    const titleEl = document.getElementById('txModalTitle');
    const submitBtn = document.getElementById('btnSubmitTxModal');
    const cloneBtn = document.getElementById('btnCloneFromEdit');
    const isInstCheck = document.getElementById('txIsInstallment');
    const instFields = document.getElementById('txInstallmentFields');
    const instCur = document.getElementById('txInstallmentCurrent');
    const instTot = document.getElementById('txInstallmentTotal');
    const calcBtn = document.getElementById('btnOpenInstallmentCalc');

    document.getElementById('txForm').reset();
    this.state.editingTransaction = editTx;

    // Reseta estados de disabled
    isInstCheck.disabled = false;
    instCur.disabled = false;
    instTot.disabled = false;
    calcBtn.classList.remove('hidden');

    if (editTx) {
      titleEl.textContent = 'Editar Transação';
      submitBtn.textContent = 'Atualizar';
      cloneBtn.classList.remove('hidden');

      document.getElementById('txId').value = String(editTx.id);
      document.getElementById('txTypeIncome').checked = editTx.transactionType;
      document.getElementById('txTypeExpense').checked = !editTx.transactionType;
      document.getElementById('txPayerPayee').value = editTx.payerPayee;
      document.getElementById('txDescription').value = editTx.description;
      document.getElementById('txIssueDate').value = editTx.issueDate;
      document.getElementById('txPaymentDate').value = editTx.paymentDate || '';
      document.getElementById('txAmount').value = formatCurrency(editTx.monetaryValue);
      document.getElementById('txBankAccount').value = editTx.bankAccount || DEFAULT_BANK_ACCOUNT;

      if (editTx.category === 'Necessidades') document.getElementById('txCatNeeds').checked = true;
      if (editTx.category === 'Desejos') document.getElementById('txCatWants').checked = true;
      if (editTx.category === 'Investimentos' || editTx.category === 'Investimento') {
        document.getElementById('txCatInvestments').checked = true;
      }

      if (editTx.isInstallment) {
        isInstCheck.checked = true;
        isInstCheck.disabled = true;
        instFields.classList.remove('hidden');
        instCur.value = editTx.installmentCurrent ?? '';
        instTot.value = editTx.installmentTotal ?? '';
        instCur.disabled = true;
        instTot.disabled = true;
        calcBtn.classList.add('hidden');
      } else {
        isInstCheck.checked = false;
        instFields.classList.add('hidden');
      }
    } else if (cloneFrom) {
      // Replica TransactionAddFragment.populateFromTransaction
      titleEl.textContent = 'Clonar Transação';
      submitBtn.textContent = 'Salvar';
      cloneBtn.classList.add('hidden');

      document.getElementById('txId').value = '';
      document.getElementById('txTypeIncome').checked = cloneFrom.transactionType;
      document.getElementById('txTypeExpense').checked = !cloneFrom.transactionType;
      document.getElementById('txPayerPayee').value = cloneFrom.payerPayee;
      document.getElementById('txDescription').value = cloneFrom.description;
      document.getElementById('txIssueDate').value = todayIso();
      document.getElementById('txPaymentDate').value = '';
      document.getElementById('txAmount').value = formatCurrency(cloneFrom.monetaryValue);
      document.getElementById('txBankAccount').value = cloneFrom.bankAccount || DEFAULT_BANK_ACCOUNT;

      if (cloneFrom.category === 'Necessidades') document.getElementById('txCatNeeds').checked = true;
      if (cloneFrom.category === 'Desejos') document.getElementById('txCatWants').checked = true;
      if (cloneFrom.category === 'Investimentos' || cloneFrom.category === 'Investimento') {
        document.getElementById('txCatInvestments').checked = true;
      }

      isInstCheck.checked = false;
      instFields.classList.add('hidden');
    } else {
      titleEl.textContent = 'Adicionar Transação';
      submitBtn.textContent = 'Salvar';
      cloneBtn.classList.add('hidden');

      document.getElementById('txId').value = '';
      document.getElementById('txTypeExpense').checked = true;
      document.getElementById('txIssueDate').value = todayIso();
      // Se usuário está visualizando o mês atual, preenche hoje; senão, dia 01 do mês visualizado
      const defaultPayDate = this.state.currentMonth === currentYearMonth()
        ? todayIso()
        : `${this.state.currentMonth}-01`;
      document.getElementById('txPaymentDate').value = defaultPayDate;
      document.getElementById('txBankAccount').value = DEFAULT_BANK_ACCOUNT;
      isInstCheck.checked = false;
      instFields.classList.add('hidden');
    }

    this.syncTransactionTypeUI();
    modal.classList.remove('hidden');
    document.getElementById('txPayerPayee').focus();
  }

  closeTransactionModal() {
    document.getElementById('transactionModal').classList.add('hidden');
    this.state.editingTransaction = null;
  }

  syncTransactionTypeUI() {
    const isIncome = document.getElementById('txTypeIncome').checked;
    document.getElementById('lblTxPayerPayee').textContent = isIncome ? 'Pagador' : 'Recebedor';
    document.getElementById('lblTxPaymentDate').textContent = isIncome ? 'Recebimento' : 'Vencimento';
    document.getElementById('txCategorySection').classList.toggle('hidden', isIncome);
    if (isIncome) {
      document.querySelectorAll('input[name="txCategory"]').forEach((r) => { r.checked = false; });
    }
  }

  async handleTransactionFormSubmit() {
    const isIncome = document.getElementById('txTypeIncome').checked;
    const payerPayee = document.getElementById('txPayerPayee').value.trim();
    const description = document.getElementById('txDescription').value.trim();
    const issueDate = document.getElementById('txIssueDate').value || DEFAULT_ISSUE_DATE_ISO;
    const paymentDate = document.getElementById('txPaymentDate').value;
    const monetaryValue = parseCurrency(document.getElementById('txAmount').value);
    const bankAccount = document.getElementById('txBankAccount').value.trim() || DEFAULT_BANK_ACCOUNT;
    const categoryRadio = document.querySelector('input[name="txCategory"]:checked');
    const category = isIncome ? null : (categoryRadio ? categoryRadio.value : null);

    if (!payerPayee || !description || !paymentDate) {
      this.showToast('Preencha todos os campos obrigatórios.', 'error');
      return;
    }
    if (!Number.isFinite(monetaryValue) || monetaryValue <= 0) {
      this.showToast('Informe um valor maior que zero.', 'error');
      return;
    }
    if (!isIncome && !category) {
      this.showToast('Selecione uma categoria para despesas (50–30–20).', 'error');
      return;
    }

    // Modo Edição
    if (this.state.editingTransaction) {
      const updated = {
        ...this.state.editingTransaction,
        payerPayee,
        description,
        issueDate,
        paymentDate,
        monetaryValue,
        transactionType: isIncome,
        category,
        bankAccount
      };
      await this.db.update(updated);
      this.closeTransactionModal();
      this.showToast('Transação atualizada com sucesso!', 'success');
      this.refreshAll();
      return;
    }

    // Modo Inserção
    const isInstallment = document.getElementById('txIsInstallment').checked;
    if (isInstallment) {
      const cur = Number.parseInt(document.getElementById('txInstallmentCurrent').value, 10);
      const tot = Number.parseInt(document.getElementById('txInstallmentTotal').value, 10);
      if (!Number.isInteger(cur) || !Number.isInteger(tot) || cur <= 0 || tot <= 0 || cur > tot) {
        this.showToast('Preencha corretamente as parcelas (Atual ≤ Final).', 'error');
        return;
      }

      const saveInstallments = async (saveAll) => {
        if (saveAll) {
          const list = [];
          for (let i = cur; i <= tot; i++) {
            const offset = i - cur;
            list.push({
              payerPayee,
              description,
              issueDate,
              paymentDate: addMonthsIso(paymentDate, offset),
              monetaryValue,
              transactionType: isIncome,
              isInstallment: true,
              installmentCurrent: i,
              installmentTotal: tot,
              category,
              bankAccount
            });
          }
          await this.db.insertMany(list);
          this.showToast(`${list.length} parcelas salvas com sucesso!`, 'success');
        } else {
          await this.db.insert({
            payerPayee,
            description,
            issueDate,
            paymentDate,
            monetaryValue,
            transactionType: isIncome,
            isInstallment: true,
            installmentCurrent: cur,
            installmentTotal: cur === tot ? tot : cur,
            category,
            bankAccount
          });
          this.showToast('Parcela salva com sucesso!', 'success');
        }
        this.closeDialog();
        this.closeTransactionModal();
        this.refreshAll();
      };

      if (cur === tot) {
        await saveInstallments(false);
      } else {
        this.showDialog({
          title: 'Salvar parcelas',
          bodyHtml: `<p>Deseja salvar automaticamente todas as parcelas de <strong>${cur}/${tot}</strong> até <strong>${tot}/${tot}</strong> (avançando 1 mês por parcela)?</p>`,
          buttons: [
            { label: 'Não (apenas esta)', className: 'btn', onClick: () => saveInstallments(false) },
            { label: 'Sim, salvar todas', className: 'btn btn-primary', onClick: () => saveInstallments(true) }
          ]
        });
      }
      return;
    }

    await this.db.insert({
      payerPayee,
      description,
      issueDate,
      paymentDate,
      monetaryValue,
      transactionType: isIncome,
      isInstallment: false,
      installmentCurrent: null,
      installmentTotal: null,
      category,
      bankAccount
    });
    this.closeTransactionModal();
    this.showToast('Transação adicionada com sucesso!', 'success');
    this.refreshAll();
  }

  // Calculadora de parcela (igual TransactionAddFragment.showCalculatorDialog)
  openCalcModal() {
    const tot = Number.parseInt(document.getElementById('txInstallmentTotal').value, 10);
    if (!Number.isInteger(tot) || tot <= 0) {
      this.showToast('Preencha o número final de parcelas primeiro.', 'warning');
      return;
    }
    document.getElementById('calcModalMessage').textContent =
      `Digite o valor total para dividir por ${tot} parcelas:`;
    const input = document.getElementById('calcTotalInput');
    input.value = '';
    document.getElementById('calcModal').classList.remove('hidden');
    input.focus();
  }

  closeCalcModal() {
    document.getElementById('calcModal').classList.add('hidden');
  }

  applyCalcValue() {
    const tot = Number.parseInt(document.getElementById('txInstallmentTotal').value, 10) || 1;
    const totalValue = parseCurrency(document.getElementById('calcTotalInput').value);
    if (!Number.isFinite(totalValue) || totalValue <= 0) {
      this.showToast('Informe um valor total válido.', 'error');
      return;
    }
    const perInstallment = Math.round((totalValue / tot) * 100) / 100;
    document.getElementById('txAmount').value = formatCurrency(perInstallment);
    this.closeCalcModal();
  }

  confirmDeleteTransaction(tx) {
    this.showDialog({
      title: 'Remoção de transação',
      bodyHtml: `<p>Deseja remover a transação <strong>${escapeHtml(tx.description)}</strong> (${formatCurrency(tx.monetaryValue)}) da lista?</p>`,
      buttons: [
        { label: 'Cancelar', className: 'btn', onClick: () => this.closeDialog() },
        {
          label: 'Remover',
          className: 'btn btn-danger',
          onClick: async () => {
            await this.db.delete(tx.id);
            this.closeDialog();
            this.showToast('Transação removida.', 'success');
            this.refreshAll();
          }
        }
      ]
    });
  }

  // ===================== ARQUIVOS SQLITE (.db) E CSV =====================

  triggerDbOpen() {
    document.getElementById('hiddenDbInput').click();
  }

  triggerCsvOpen(mode = 'merge') {
    this.state.pendingCsvImportMode = mode;
    document.getElementById('hiddenCsvInput').click();
  }

  handleAnyDroppedFile(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.csv') || name.endsWith('.txt')) {
      this.handleCsvFile(file, 'merge');
    } else {
      this.handleDbFile(file);
    }
  }

  async handleDbFile(file) {
    try {
      const buffer = await file.arrayBuffer();
      await this.db.loadFromBytes(new Uint8Array(buffer), file.name);
      const count = this.db.getCount();

      // Posiciona no mês mais recente se o mês atual não tiver transações
      if (this.db.getTransactionsByMonth(this.state.currentMonth).length === 0 && count > 0) {
        const diag = this.db.getDatabaseDiagnostics();
        if (diag.maxDate) {
          this.state.currentMonth = diag.maxDate.slice(0, 7);
        }
      }

      const migratedNote = this.db.meta.migratedFromVersion
        ? ` (migrado automaticamente da v${this.db.meta.migratedFromVersion} para v6)`
        : '';
      this.showToast(`Banco "${file.name}" carregado com ${count} transações${migratedNote}!`, 'success');
      this.refreshAll();
    } catch (err) {
      console.error(err);
      this.showToast(`Falha ao restaurar banco (.db): ${err.message}`, 'error');
    }
  }

  exportDatabase() {
    try {
      const bytes = this.db.exportBytes();
      const filename = `cashflow_backup_${formatBackupTimestamp()}.db`;
      downloadBlob(new Blob([bytes], { type: 'application/x-sqlite3' }), filename);
      this.showToast(`Backup (${filename}) exportado com sucesso!`, 'success');
    } catch (err) {
      console.error(err);
      this.showToast('Falha ao exportar backup do banco de dados.', 'error');
    }
  }

  exportAllCsv() {
    const all = this.db.getAllTransactions();
    const csv = exportTransactionsToCSV(all);
    const filename = `cashflow_backup_${formatBackupTimestamp()}.csv`;
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename);
    this.showToast(`Backup CSV exportado (${all.length} transações)!`, 'success');
  }

  async handleCsvFile(file, mode = 'merge') {
    try {
      const text = await file.text();
      const result = importTransactionsFromCSV(text);

      if (result.transactions.length === 0 && result.warnings.length === 0) {
        this.showToast('Falha na importação: o arquivo CSV é inválido ou está vazio.', 'error');
        return;
      }

      if (mode === 'replace' && result.transactions.length > 0) {
        await this.db.deleteAll();
      }
      if (result.transactions.length > 0) {
        await this.db.insertMany(result.transactions);
        if (this.db.getTransactionsByMonth(this.state.currentMonth).length === 0) {
          const diag = this.db.getDatabaseDiagnostics();
          if (diag.maxDate) this.state.currentMonth = diag.maxDate.slice(0, 7);
        }
      }

      this.refreshAll();

      if (result.warnings.length > 0) {
        const listHtml = result.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('');
        this.showDialog({
          title: 'Aviso na importação',
          bodyHtml: `
            <p><strong>${result.transactions.length}</strong> transação(ões) importada(s) com sucesso.</p>
            <p class="muted" style="margin-bottom:4px;">As seguintes linhas foram ignoradas por estarem fora do padrão:</p>
            <ul class="warnings-list">${listHtml}</ul>
          `,
          buttons: [{ label: 'OK', className: 'btn btn-primary', onClick: () => this.closeDialog() }]
        });
      } else {
        this.showToast(`${result.transactions.length} transação(ões) importada(s) com sucesso!`, 'success');
      }
    } catch (err) {
      console.error(err);
      this.showToast(`Erro ao importar CSV: ${err.message}`, 'error');
    }
  }

  confirmDeleteAll() {
    this.showDialog({
      title: 'Zerar dados?',
      bodyHtml: `<p>Isso apagará todas as suas <strong>${this.db.getCount()}</strong> transações permanentemente. Deseja continuar?</p>`,
      buttons: [
        { label: 'Cancelar', className: 'btn', onClick: () => this.closeDialog() },
        {
          label: 'Sim, apagar',
          className: 'btn btn-danger',
          onClick: async () => {
            await this.db.deleteAll();
            this.closeDialog();
            this.showToast('Todos os dados foram removidos.', 'success');
            this.refreshAll();
          }
        }
      ]
    });
  }

  showAboutModal() {
    const year = new Date().getFullYear();
    this.showDialog({
      title: 'Fluxo de Caixa do MEI',
      bodyHtml: `
        <p style="margin-top:0;"><strong>Cliente Web Local — Compatível com CashFlowDev v3.0.0</strong></p>
        <p style="font-size:13.5px; color:var(--text-secondary); line-height:1.6;">
          © 2022–${year} Krosky Technology<br/>
          Todos os direitos reservados.<br/>
          contato@felipedavi.com
        </p>
        <p style="font-size:12.5px; color:var(--text-muted); margin-bottom:0;">
          Motor SQLite local via WebAssembly (sql.js) + Gráficos (Chart.js). Suporte completo a arquivos <code>.db</code> (Room v4/v5/v6) e <code>.csv</code> do aplicativo Android.
        </p>
      `,
      buttons: [{ label: 'OK', className: 'btn btn-primary', onClick: () => this.closeDialog() }]
    });
  }

  // ===================== CONTROLE DO SERVIDOR LOCAL =====================

  async checkServerHealth() {
    const dot = document.getElementById('serverStatusDot');
    const label = document.getElementById('serverStatusLabel');
    const btn = document.getElementById('btnShutdownServer');
    if (!dot || !label || !btn) return;

    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        dot.className = 'server-dot online';
        label.textContent = `Servidor :${data.port || location.port}`;
        btn.disabled = false;
        btn.classList.remove('hidden');
        if (data.diskPersistence) {
          this.db.diskStatus.enabled = true;
          if (data.dbPath) this.db.diskStatus.dbPath = data.dbPath;
          if (data.backupPath) this.db.diskStatus.backupPath = data.backupPath;
          if (data.lastModified && !this.db.diskStatus.lastSavedAt) {
            this.db.diskStatus.lastSavedAt = data.lastModified;
          }
          this.updateDiskSyncUI();
        }
        return;
      }
    } catch {}

    // Outro servidor HTTP simples sem endpoint de shutdown
    dot.className = 'server-dot online';
    label.textContent = 'Servidor Local';
    btn.classList.add('hidden');
  }

  async openDataFolder() {
    try {
      const res = await fetch('/api/open-data-folder', { method: 'POST' });
      if (res.ok) {
        this.showToast('Pasta data/ aberta no Windows Explorer.', 'success');
      } else {
        this.showToast('Não foi possível abrir a pasta no servidor atual.', 'warning');
      }
    } catch {
      this.showToast('Recurso disponível quando o cliente roda pelo server.ps1.', 'warning');
    }
  }

  confirmShutdownServer() {
    this.showDialog({
      title: 'Desligar servidor local?',
      bodyHtml: `
        <p style="margin-top:0;">Deseja encerrar o servidor local do Fluxo de Caixa agora?</p>
        <p class="muted" style="font-size:12.5px; margin-bottom:0;">
          Seus dados já estão salvos automaticamente no navegador. Para ligar novamente depois, basta abrir <code>Iniciar CashFlow Web.bat</code>.
        </p>
      `,
      buttons: [
        { label: 'Cancelar', className: 'btn', onClick: () => this.closeDialog() },
        {
          label: 'Desligar Servidor',
          className: 'btn btn-danger',
          onClick: () => this.shutdownServer()
        }
      ]
    });
  }

  async shutdownServer() {
    const dot = document.getElementById('serverStatusDot');
    const label = document.getElementById('serverStatusLabel');
    const btn = document.getElementById('btnShutdownServer');

    try {
      await fetch('/api/shutdown', { method: 'POST' });
    } catch {}

    if (dot) dot.className = 'server-dot offline';
    if (label) label.textContent = 'Servidor Desligado';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Desligado';
    }

    this.showDialog({
      title: 'Servidor desligado',
      bodyHtml: `
        <p style="margin-top:0;">O servidor local foi encerrado com sucesso.</p>
        <p class="muted" style="font-size:13px; margin-bottom:0;">
          Você já pode fechar esta aba. Quando quiser usar novamente, dê duplo clique em <strong>Iniciar CashFlow Web.bat</strong>.
        </p>
      `,
      buttons: [{ label: 'OK', className: 'btn btn-primary', onClick: () => this.closeDialog() }]
    });
  }

  // ===================== DIALOG & TOAST HELPERS =====================

  showDialog({ title, bodyHtml, buttons = [] }) {
    document.getElementById('dialogTitle').textContent = title;
    document.getElementById('dialogBody').innerHTML = bodyHtml;
    const footer = document.getElementById('dialogFooter');
    footer.innerHTML = '';
    buttons.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = b.className || 'btn';
      btn.textContent = b.label;
      btn.addEventListener('click', b.onClick);
      footer.appendChild(btn);
    });
    document.getElementById('dialogModal').classList.remove('hidden');
  }

  closeDialog() {
    document.getElementById('dialogModal').classList.add('hidden');
  }

  showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 3600);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new CashFlowApp();
  window.__cashflowApp = app;
  app.start();
});

// CashFlow Web - Camada SQLite (sql.js WASM) compatível com Room v4/v5/v6 do CashFlowDev
// Persiste automaticamente em disco (data/cashflow.db via servidor local) e também em IndexedDB.

import {
  DEFAULT_BANK_ACCOUNT,
  DEFAULT_ISSUE_DATE_ISO,
  compareBanks,
  normalizeIsoDate
} from './utils.js';

const IDB_NAME = 'CashFlowWebStorage';
const IDB_STORE = 'sqlite_files';
const IDB_KEY_DB = 'active_db_bytes';
const IDB_KEY_META = 'active_db_meta';

const CREATE_SCHEMA_V6_SQL = `
  CREATE TABLE IF NOT EXISTS transaction_table (
    transaction_id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    payerPayee TEXT NOT NULL,
    description TEXT NOT NULL,
    issue_date TEXT NOT NULL DEFAULT '1900-01-01',
    payment_date TEXT,
    monetary_value REAL NOT NULL,
    transaction_type INTEGER NOT NULL,
    is_installment INTEGER NOT NULL,
    installment_current INTEGER,
    installment_total INTEGER,
    category TEXT,
    bank_account TEXT NOT NULL DEFAULT 'Carteira'
  );
  PRAGMA user_version = 6;
`;

function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet(key, value) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('Falha ao salvar no IndexedDB:', err);
  }
}

function encodeMetaHeader(meta) {
  try {
    const json = JSON.stringify(meta);
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin);
  } catch {
    return '';
  }
}

function decodeMetaHeader(b64) {
  if (!b64) return null;
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

async function serverLoadDb() {
  try {
    const res = await fetch('/api/db', { cache: 'no-store' });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength < 16) return null;
    const meta = decodeMetaHeader(res.headers.get('X-CashFlow-Meta'));
    return { bytes: new Uint8Array(buf), meta };
  } catch {
    return null;
  }
}

async function serverSaveDb(bytes, meta) {
  try {
    const headers = { 'Content-Type': 'application/octet-stream' };
    const metaHeader = encodeMetaHeader(meta);
    if (metaHeader) headers['X-CashFlow-Meta'] = metaHeader;
    const res = await fetch('/api/db', {
      method: 'PUT',
      headers,
      body: bytes
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const info = await res.json();
    return { ok: true, ...info };
  } catch (err) {
    console.warn('Falha ao salvar banco em disco no servidor local:', err);
    return { ok: false, error: err.message };
  }
}

function rowToTransaction(row) {
  return {
    id: Number(row.transaction_id),
    payerPayee: String(row.payerPayee ?? ''),
    description: String(row.description ?? ''),
    issueDate: normalizeIsoDate(row.issue_date) || DEFAULT_ISSUE_DATE_ISO,
    paymentDate: normalizeIsoDate(row.payment_date),
    monetaryValue: Number(row.monetary_value) || 0,
    transactionType: Number(row.transaction_type) === 1,
    isInstallment: Number(row.is_installment) === 1,
    installmentCurrent: row.installment_current != null ? Number(row.installment_current) : null,
    installmentTotal: row.installment_total != null ? Number(row.installment_total) : null,
    category: row.category != null && String(row.category).trim() !== '' ? String(row.category) : null,
    bankAccount: row.bank_account != null && String(row.bank_account).trim() !== ''
      ? String(row.bank_account)
      : DEFAULT_BANK_ACCOUNT
  };
}

export class CashFlowDatabase {
  constructor() {
    this.SQL = null;
    this.db = null;
    this.meta = {
      sourceName: 'Banco Local (Novo)',
      isFromAndroidFile: false,
      originalUserVersion: 6,
      migratedFromVersion: null,
      lastSavedAt: null
    };
    this.diskStatus = {
      enabled: false,
      dbPath: 'data/cashflow.db',
      backupPath: 'data/cashflow.backup.db',
      lastSavedAt: null,
      lastError: null
    };
    this.onPersistChange = null;
  }

  async init() {
    if (typeof window.initSqlJs !== 'function') {
      throw new Error('Biblioteca sql.js não carregada. Verifique a pasta vendor/.');
    }
    this.SQL = await window.initSqlJs({
      locateFile: (file) => `./vendor/${file}`
    });

    // 1. Tenta carregar primeiro do disco (data/cashflow.db salvo pelo servidor local)
    const diskData = await serverLoadDb();
    const savedBytes = await idbGet(IDB_KEY_DB);
    const savedMeta = await idbGet(IDB_KEY_META);

    if (diskData && diskData.bytes.byteLength >= 16) {
      try {
        await this.loadFromBytes(diskData.bytes, diskData.meta?.sourceName || 'cashflow.db', {
          preserveMeta: diskData.meta || null,
          skipPersist: true
        });
        this.diskStatus.enabled = true;
        this.diskStatus.lastSavedAt = this.meta.lastSavedAt || new Date().toISOString();

        // Proteção: se o arquivo em disco estiver com 0 transações mas o IndexedDB tiver dados, recupera do IndexedDB
        if (this.getCount() === 0 && savedBytes && savedBytes.byteLength >= 16) {
          const prevDb = this.db;
          try {
            await this.loadFromBytes(new Uint8Array(savedBytes), savedMeta?.sourceName || 'Banco Local', {
              preserveMeta: savedMeta,
              skipPersist: true
            });
            if (this.getCount() > 0) {
              const saved = await serverSaveDb(this.exportBytes(), this.meta);
              if (saved.ok) {
                this.diskStatus.enabled = true;
                this.diskStatus.dbPath = saved.dbPath || this.diskStatus.dbPath;
                this.diskStatus.lastSavedAt = saved.savedAt || new Date().toISOString();
              }
              return;
            }
          } catch {
            this.db = prevDb;
          }
        }

        await idbSet(IDB_KEY_DB, diskData.bytes);
        await idbSet(IDB_KEY_META, this.meta);
        return;
      } catch (err) {
        console.warn('Não foi possível restaurar banco do disco, tentando IndexedDB:', err);
      }
    }

    // 2. Fallback / migração automática: restaura do IndexedDB do navegador e sincroniza com o disco
    if (savedBytes && savedBytes.byteLength >= 16) {
      try {
        await this.loadFromBytes(new Uint8Array(savedBytes), savedMeta?.sourceName || 'Banco Local', {
          preserveMeta: savedMeta,
          skipPersist: true
        });
        const saved = await serverSaveDb(this.exportBytes(), this.meta);
        if (saved.ok) {
          this.diskStatus.enabled = true;
          this.diskStatus.dbPath = saved.dbPath || this.diskStatus.dbPath;
          this.diskStatus.lastSavedAt = saved.savedAt || new Date().toISOString();
        }
        return;
      } catch (err) {
        console.warn('Não foi possível restaurar banco do IndexedDB, criando novo:', err);
      }
    }

    // 3. Novo banco vazio (só grava em disco na primeira alteração ou importação)
    this.createEmptyDatabase('Banco Local (Novo)');
    await idbSet(IDB_KEY_DB, this.exportBytes());
    await idbSet(IDB_KEY_META, this.meta);
  }

  createEmptyDatabase(sourceName = 'Banco Local (Novo)') {
    if (this.db) {
      try { this.db.close(); } catch {}
    }
    this.db = new this.SQL.Database();
    this.db.run(CREATE_SCHEMA_V6_SQL);
    this.meta = {
      sourceName,
      isFromAndroidFile: false,
      originalUserVersion: 6,
      migratedFromVersion: null,
      lastSavedAt: new Date().toISOString()
    };
  }

  /**
   * Carrega um arquivo SQLite (.db) binário (ex: backup do CashFlowDev Android v4, v5 ou v6).
   * Valida o header "SQLite format 3", checa a tabela transaction_table e migra v4/v5 -> v6 automaticamente.
   */
  async loadFromBytes(uint8Array, sourceName = 'backup.db', options = {}) {
    if (!uint8Array || uint8Array.byteLength < 16) {
      throw new Error('Arquivo muito pequeno para ser um banco SQLite válido.');
    }

    const header = new TextDecoder('ascii').decode(uint8Array.slice(0, 15));
    if (header !== 'SQLite format 3') {
      throw new Error('Cabeçalho inválido: este arquivo não é um banco de dados SQLite 3.');
    }

    const candidateDb = new this.SQL.Database(uint8Array);

    try {
      // Verifica se existe transaction_table
      const tableCheck = candidateDb.exec(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='transaction_table'"
      );
      if (!tableCheck.length || !tableCheck[0].values.length) {
        candidateDb.close();
        throw new Error("A tabela 'transaction_table' do CashFlowDev não foi encontrada neste arquivo .db.");
      }

      const uvRes = candidateDb.exec('PRAGMA user_version');
      const userVersion = uvRes.length && uvRes[0].values.length ? Number(uvRes[0].values[0][0]) : 0;

      const colsRes = candidateDb.exec('PRAGMA table_info(transaction_table)');
      const cols = new Set(colsRes[0].values.map((r) => String(r[1])));

      let migratedFrom = null;

      // Migração v4 -> v5 (adiciona bank_account)
      if (!cols.has('bank_account')) {
        candidateDb.run(
          "ALTER TABLE transaction_table ADD COLUMN bank_account TEXT NOT NULL DEFAULT 'Carteira'"
        );
        migratedFrom = migratedFrom ?? (userVersion || 4);
      }

      // Migração v5 -> v6 (renomeia date -> payment_date e adiciona issue_date)
      if (cols.has('date') && !cols.has('payment_date')) {
        candidateDb.run('ALTER TABLE transaction_table RENAME COLUMN date TO payment_date');
        if (!cols.has('issue_date')) {
          candidateDb.run(
            "ALTER TABLE transaction_table ADD COLUMN issue_date TEXT NOT NULL DEFAULT '1900-01-01'"
          );
        }
        candidateDb.run('PRAGMA user_version = 6');
        migratedFrom = migratedFrom ?? (userVersion || 5);
      } else if (!cols.has('issue_date')) {
        candidateDb.run(
          "ALTER TABLE transaction_table ADD COLUMN issue_date TEXT NOT NULL DEFAULT '1900-01-01'"
        );
        migratedFrom = migratedFrom ?? userVersion;
      }

      const hasRoomMaster = candidateDb.exec(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='room_master_table'"
      ).length > 0;

      if (this.db) {
        try { this.db.close(); } catch {}
      }
      this.db = candidateDb;

      if (options.preserveMeta) {
        this.meta = {
          ...options.preserveMeta,
          originalUserVersion: userVersion
        };
      } else {
        this.meta = {
          sourceName,
          isFromAndroidFile: hasRoomMaster,
          originalUserVersion: userVersion,
          migratedFromVersion: migratedFrom,
          lastSavedAt: new Date().toISOString()
        };
      }

      if (!options.skipPersist) {
        await this.persist();
      }
    } catch (err) {
      try { candidateDb.close(); } catch {}
      throw err;
    }
  }

  exportBytes() {
    return this.db.export();
  }

  async persist() {
    this.meta.lastSavedAt = new Date().toISOString();
    const bytes = this.exportBytes();
    const [, , diskRes] = await Promise.all([
      idbSet(IDB_KEY_DB, bytes),
      idbSet(IDB_KEY_META, this.meta),
      serverSaveDb(bytes, this.meta)
    ]);

    if (diskRes && diskRes.ok) {
      this.diskStatus.enabled = true;
      this.diskStatus.dbPath = diskRes.dbPath || this.diskStatus.dbPath;
      this.diskStatus.backupPath = diskRes.backupPath || this.diskStatus.backupPath;
      this.diskStatus.lastSavedAt = diskRes.savedAt || this.meta.lastSavedAt;
      this.diskStatus.lastError = null;
    } else if (diskRes) {
      this.diskStatus.lastError = diskRes.error || 'Erro ao gravar em disco';
    }

    if (typeof this.onPersistChange === 'function') {
      this.onPersistChange(this.diskStatus);
    }
  }

  // Helpers internos de consulta
  _queryObjects(sql, params = []) {
    const stmt = this.db.prepare(sql);
    const results = [];
    try {
      stmt.bind(params);
      while (stmt.step()) {
        results.push(stmt.getAsObject());
      }
    } finally {
      stmt.free();
    }
    return results;
  }

  _queryScalar(sql, params = []) {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      if (stmt.step()) {
        const row = stmt.get();
        return row[0];
      }
      return null;
    } finally {
      stmt.free();
    }
  }

  // ===== CRUD & Queries equivalentes ao TransactionDAO.kt =====

  getAllTransactions() {
    const rows = this._queryObjects(
      'SELECT * FROM transaction_table ORDER BY payment_date DESC, transaction_id DESC'
    );
    return rows.map(rowToTransaction);
  }

  getTransactionById(id) {
    const rows = this._queryObjects(
      'SELECT * FROM transaction_table WHERE transaction_id = ?',
      [Number(id)]
    );
    return rows.length ? rowToTransaction(rows[0]) : null;
  }

  getTransactionsByMonth(monthPrefix) {
    const rows = this._queryObjects(
      'SELECT * FROM transaction_table WHERE payment_date LIKE ? ORDER BY payment_date DESC, transaction_id DESC',
      [`${monthPrefix}%`]
    );
    return rows.map(rowToTransaction);
  }

  getPreviousTransactions(monthPrefix) {
    const rows = this._queryObjects(
      'SELECT * FROM transaction_table WHERE payment_date < ?',
      [`${monthPrefix}-01`]
    );
    return rows.map(rowToTransaction);
  }

  getFutureExpensesFrom(startDateIso) {
    const rows = this._queryObjects(
      'SELECT * FROM transaction_table WHERE payment_date >= ? AND transaction_type = 0 ORDER BY payment_date ASC',
      [startDateIso]
    );
    return rows.map(rowToTransaction);
  }

  hasTransactionsBefore(dateIso) {
    const val = this._queryScalar(
      'SELECT EXISTS(SELECT 1 FROM transaction_table WHERE payment_date < ?)',
      [dateIso]
    );
    return Number(val) === 1;
  }

  hasTransactionsAfter(dateIso) {
    const val = this._queryScalar(
      'SELECT EXISTS(SELECT 1 FROM transaction_table WHERE payment_date >= ?)',
      [dateIso]
    );
    return Number(val) === 1;
  }

  getDistinctBanks() {
    const rows = this._queryObjects(
      'SELECT DISTINCT bank_account FROM transaction_table WHERE bank_account IS NOT NULL AND TRIM(bank_account) != ""'
    );
    return rows.map((r) => String(r.bank_account).trim()).sort(compareBanks);
  }

  getCount() {
    return Number(this._queryScalar('SELECT COUNT(*) FROM transaction_table') || 0);
  }

  async insert(t, { skipPersist = false } = {}) {
    this.db.run(
      `INSERT INTO transaction_table
        (payerPayee, description, issue_date, payment_date, monetary_value, transaction_type, is_installment, installment_current, installment_total, category, bank_account)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        t.payerPayee.trim(),
        t.description.trim(),
        normalizeIsoDate(t.issueDate) || DEFAULT_ISSUE_DATE_ISO,
        normalizeIsoDate(t.paymentDate),
        Number(t.monetaryValue),
        t.transactionType ? 1 : 0,
        t.isInstallment ? 1 : 0,
        t.isInstallment && t.installmentCurrent != null ? Number(t.installmentCurrent) : null,
        t.isInstallment && t.installmentTotal != null ? Number(t.installmentTotal) : null,
        t.category ? String(t.category) : null,
        (t.bankAccount || '').trim() || DEFAULT_BANK_ACCOUNT
      ]
    );
    const id = Number(this._queryScalar('SELECT last_insert_rowid()'));
    if (!skipPersist) await this.persist();
    return id;
  }

  async insertMany(list) {
    this.db.run('BEGIN TRANSACTION');
    try {
      for (const t of list) {
        await this.insert(t, { skipPersist: true });
      }
      this.db.run('COMMIT');
    } catch (err) {
      try { this.db.run('ROLLBACK'); } catch {}
      throw err;
    }
    await this.persist();
  }

  async update(t) {
    this.db.run(
      `UPDATE transaction_table SET
        payerPayee = ?,
        description = ?,
        issue_date = ?,
        payment_date = ?,
        monetary_value = ?,
        transaction_type = ?,
        is_installment = ?,
        installment_current = ?,
        installment_total = ?,
        category = ?,
        bank_account = ?
       WHERE transaction_id = ?`,
      [
        t.payerPayee.trim(),
        t.description.trim(),
        normalizeIsoDate(t.issueDate) || DEFAULT_ISSUE_DATE_ISO,
        normalizeIsoDate(t.paymentDate),
        Number(t.monetaryValue),
        t.transactionType ? 1 : 0,
        t.isInstallment ? 1 : 0,
        t.isInstallment && t.installmentCurrent != null ? Number(t.installmentCurrent) : null,
        t.isInstallment && t.installmentTotal != null ? Number(t.installmentTotal) : null,
        t.category ? String(t.category) : null,
        (t.bankAccount || '').trim() || DEFAULT_BANK_ACCOUNT,
        Number(t.id)
      ]
    );
    await this.persist();
  }

  async delete(id) {
    this.db.run('DELETE FROM transaction_table WHERE transaction_id = ?', [Number(id)]);
    await this.persist();
  }

  async deleteMany(ids) {
    if (!ids.length) return;
    this.db.run('BEGIN TRANSACTION');
    try {
      for (const id of ids) {
        this.db.run('DELETE FROM transaction_table WHERE transaction_id = ?', [Number(id)]);
      }
      this.db.run('COMMIT');
    } catch (err) {
      try { this.db.run('ROLLBACK'); } catch {}
      throw err;
    }
    await this.persist();
  }

  async deleteAll() {
    this.db.run('DELETE FROM transaction_table');
    try {
      this.db.run("DELETE FROM sqlite_sequence WHERE name = 'transaction_table'");
    } catch {
      // sqlite_sequence pode não existir se nunca houve insert
    }
    await this.persist();
  }

  // ===== Inspetor SQLite para gestão avançada no PC =====

  getDatabaseDiagnostics() {
    const tablesRes = this.db.exec(
      "SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name"
    );
    const tables = tablesRes.length
      ? tablesRes[0].values.map(([name, sql]) => {
          let rowCount = 0;
          try {
            rowCount = Number(this._queryScalar(`SELECT COUNT(*) FROM "${String(name).replace(/"/g, '""')}"`) || 0);
          } catch {}
          return { name: String(name), sql: String(sql || ''), rowCount };
        })
      : [];

    const userVersion = Number(this._queryScalar('PRAGMA user_version') || 0);
    const bytesSize = this.exportBytes().byteLength;

    let dateRange = { minDate: null, maxDate: null };
    try {
      const range = this._queryObjects(
        'SELECT MIN(payment_date) AS minDate, MAX(payment_date) AS maxDate FROM transaction_table'
      );
      if (range.length) {
        dateRange = {
          minDate: normalizeIsoDate(range[0].minDate),
          maxDate: normalizeIsoDate(range[0].maxDate)
        };
      }
    } catch {}

    return {
      sourceName: this.meta.sourceName,
      isFromAndroidFile: this.meta.isFromAndroidFile,
      userVersion,
      migratedFromVersion: this.meta.migratedFromVersion,
      bytesSize,
      totalTransactions: this.getCount(),
      minDate: dateRange.minDate,
      maxDate: dateRange.maxDate,
      tables
    };
  }

  /**
   * Executa consulta SQL somente leitura (SELECT / PRAGMA / EXPLAIN / WITH) no inspetor.
   */
  runReadOnlyQuery(sql) {
    const trimmed = (sql || '').trim();
    if (!trimmed) {
      throw new Error('Digite uma consulta SQL.');
    }
    if (!/^(SELECT|PRAGMA|EXPLAIN|WITH)\b/i.test(trimmed)) {
      throw new Error('Por segurança, o Inspetor SQL permite apenas consultas de leitura (SELECT, PRAGMA, WITH, EXPLAIN).');
    }
    const results = this.db.exec(trimmed);
    if (!results.length) {
      return { columns: [], values: [] };
    }
    return {
      columns: results[0].columns,
      values: results[0].values
    };
  }
}

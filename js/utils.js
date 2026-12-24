// CashFlow Web - Utilitários de moeda, datas, bancos e formatação (pt-BR)

export const DEFAULT_ISSUE_DATE_ISO = '1900-01-01';
export const DEFAULT_BANK_ACCOUNT = 'Carteira';
export const DEFAULT_BANKS = ['Carteira', 'Flash', 'Nubank', 'Mercado Pago', 'Inter'];
export const EXPENSE_CATEGORIES = ['Necessidades', 'Desejos', 'Investimentos'];

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export function formatCurrency(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 'R$ 0,00';
  return brlFormatter.format(num);
}

/**
 * Converte entradas monetárias flexíveis do PC ("R$ 1.250,90", "1250,90", "1250.90", "1250")
 * para número float. Retorna NaN se inválido.
 */
export function parseCurrency(input) {
  if (typeof input === 'number') return input;
  if (input == null) return NaN;
  let str = String(input).trim();
  if (!str) return NaN;

  // Remove símbolo R$, espaços e caracteres invisíveis
  str = str.replace(/R\$/gi, '').replace(/\s+/g, '');

  // Se contém vírgula e ponto, assume formato brasileiro: 1.234,56
  if (str.includes(',') && str.includes('.')) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato US: 1,234.56
      str = str.replace(/,/g, '');
    }
  } else if (str.includes(',')) {
    // Ex: 1234,56
    str = str.replace(',', '.');
  } else {
    // Apenas ponto(s): se houver múltiplos pontos, remove como separador de milhar
    const dotCount = (str.match(/\./g) || []).length;
    if (dotCount > 1) {
      str = str.replace(/\./g, '');
    }
  }

  const parsed = Number(str);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : NaN;
}

/**
 * Normaliza datas vindas do SQLite ("2026-03-15" ou "1900-01-01T00:00:00Z") para "YYYY-MM-DD".
 */
export function normalizeIsoDate(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (s.length < 10) return null;
  const iso = s.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  return iso;
}

export function isoToBrDate(iso) {
  const clean = normalizeIsoDate(iso);
  if (!clean) return '';
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
}

export function brDateToIso(br) {
  if (!br) return null;
  const s = String(br).trim();
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function currentYearMonth() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function shiftYearMonth(ym, deltaMonths) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${ny}-${nm}`;
}

/**
 * Replica java.time.LocalDate.plusMonths (clamping no último dia do mês destino).
 */
export function addMonthsIso(isoDate, monthsToAdd) {
  const clean = normalizeIsoDate(isoDate);
  if (!clean) return null;
  const [y, m, d] = clean.split('-').map(Number);
  const targetFirst = new Date(Date.UTC(y, m - 1 + monthsToAdd, 1));
  const ty = targetFirst.getUTCFullYear();
  const tm = targetFirst.getUTCMonth(); // 0-indexed
  const lastDayOfMonth = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfMonth);
  return `${String(ty).padStart(4, '0')}-${String(tm + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function formatYearMonthLong(ym) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1, 1);
  const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(dt);
  const cap = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  return `${cap} / ${y}`;
}

export function formatYearMonthProjectionFull(ym) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1, 1);
  const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(dt);
  const cap = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  return `${cap}/${y}`;
}

export function formatYearMonthShort(ym) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1, 1);
  const raw = new Intl.DateTimeFormat('pt-BR', { month: 'short' }).format(dt).replace('.', '');
  const cap = raw.charAt(0).toUpperCase() + raw.slice(1);
  return `${cap}/${String(y).slice(-2)}`;
}

export function formatBackupTimestamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/**
 * Ordenador de contas bancárias idêntico ao TransactionViewModel.kt.
 */
export function compareBanks(b1, b2) {
  const t1 = (b1 || '').trim();
  const t2 = (b2 || '').trim();
  const idx1 = DEFAULT_BANKS.findIndex((b) => b.toLowerCase() === t1.toLowerCase());
  const idx2 = DEFAULT_BANKS.findIndex((b) => b.toLowerCase() === t2.toLowerCase());
  if (idx1 !== -1 && idx2 !== -1) return idx1 - idx2;
  if (idx1 !== -1) return -1;
  if (idx2 !== -1) return 1;
  return t1.localeCompare(t2, 'pt-BR', { sensitivity: 'base' });
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 150);
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Aplica máscara monetária em tempo real (R$ 0,00) equivalente ao CurrencyTextWatcher.kt do Android.
 * Digitação desloca os centavos da direita para a esquerda; colagem de valores formatados
 * (ex: "1250,50", "1250.50", "R$ 1.250,50") também é interpretada corretamente.
 */
export function attachCurrencyMask(inputEl, { allowZero = false } = {}) {
  if (!inputEl) return;

  const formatDigitsAsCurrency = (raw) => {
    const digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return allowZero ? formatCurrency(0) : '';
    const value = Number(digits) / 100;
    if (!Number.isFinite(value) || value === 0) {
      return allowZero ? formatCurrency(0) : '';
    }
    return formatCurrency(value);
  };

  inputEl.addEventListener('input', () => {
    const formatted = formatDigitsAsCurrency(inputEl.value);
    inputEl.value = formatted;
    // Mantém cursor no final para digitação contínua fluida
    try {
      inputEl.setSelectionRange(formatted.length, formatted.length);
    } catch {}
  });

  inputEl.addEventListener('paste', (e) => {
    const pasted = (e.clipboardData || window.clipboardData)?.getData('text');
    if (!pasted) return;
    const trimmed = pasted.trim();
    // Se o texto colado já tiver separador decimal ou R$, interpreta como valor completo
    if (/[.,]|R\$/i.test(trimmed)) {
      const parsed = parseCurrency(trimmed);
      if (Number.isFinite(parsed) && parsed >= 0) {
        e.preventDefault();
        const formatted = parsed === 0 && !allowZero ? '' : formatCurrency(parsed);
        inputEl.value = formatted;
        try {
          inputEl.setSelectionRange(formatted.length, formatted.length);
        } catch {}
      }
    }
  });
}


// CashFlow Web - Port fiel do CSVHelper.kt (100% compatível com o app Android CashFlowDev)

import {
  DEFAULT_BANK_ACCOUNT,
  DEFAULT_ISSUE_DATE_ISO,
  brDateToIso,
  isoToBrDate,
  normalizeIsoDate
} from './utils.js';

const DELIMITER = ';';
const VALID_EXPENSE_CATEGORIES = ['Necessidades', 'Desejos', 'Investimentos', 'Investimento'];

export const CSV_HEADER = [
  'payerPayee',
  'description',
  'issueDate',
  'paymentDate',
  'monetaryValue',
  'transactionType',
  'isInstallment',
  'installmentCurrent',
  'installmentTotal',
  'category',
  'bankAccount'
].join(DELIMITER);

function escapeCSV(value) {
  const str = String(value ?? '');
  if (str.includes(DELIMITER) || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function parseCSVLine(line) {
  const tokens = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && i + 1 < line.length && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === DELIMITER && !inQuotes) {
      tokens.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  tokens.push(current);
  return tokens;
}

/**
 * Exporta transações exatamente no formato do CSVHelper.kt do app Android.
 */
export function exportTransactionsToCSV(transactions) {
  const rows = transactions.map((t) => {
    const issueIso = normalizeIsoDate(t.issueDate) || DEFAULT_ISSUE_DATE_ISO;
    const issueDateStr = issueIso === DEFAULT_ISSUE_DATE_ISO ? '' : isoToBrDate(issueIso);
    const paymentDateStr = t.paymentDate ? isoToBrDate(t.paymentDate) : '';

    return [
      escapeCSV(t.payerPayee),
      escapeCSV(t.description),
      issueDateStr,
      paymentDateStr,
      String(t.monetaryValue),
      String(Boolean(t.transactionType)),
      String(Boolean(t.isInstallment)),
      t.installmentCurrent != null ? String(t.installmentCurrent) : '',
      t.installmentTotal != null ? String(t.installmentTotal) : '',
      escapeCSV(t.category ?? ''),
      escapeCSV(t.bankAccount || DEFAULT_BANK_ACCOUNT)
    ].join(DELIMITER);
  });

  if (rows.length === 0) {
    return `${CSV_HEADER}\n`;
  }
  return `${CSV_HEADER}\n${rows.join('\n')}\n`;
}

/**
 * Importa transações de uma string CSV seguindo exatamente as regras e mensagens de validação do CSVHelper.kt.
 */
export function importTransactionsFromCSV(csvText) {
  const transactions = [];
  const warnings = [];

  if (!csvText || typeof csvText !== 'string') {
    return { transactions, warnings };
  }

  // Remove BOM UTF-8 caso o CSV tenha sido salvo pelo Excel
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);

  // Linha 0 é cabeçalho (lineNumber = 1)
  for (let idx = 1; idx < lines.length; idx++) {
    const lineNumber = idx + 1;
    const line = lines[idx];
    if (!line || !line.trim()) continue;

    const tokens = parseCSVLine(line);
    if (tokens.length < 6) {
      warnings.push(`Linha ${lineNumber}: quantidade de colunas insuficiente.`);
      continue;
    }

    const payerPayee = tokens[0].trim();
    const description = tokens[1].trim();
    const issueDateStr = tokens[2].trim();
    const paymentDateStr = tokens[3].trim();
    const valueStr = tokens[4].trim();
    const typeStr = tokens[5].trim().toLowerCase();

    // 1. Pagador/Recebedor
    if (!payerPayee) {
      warnings.push(`Linha ${lineNumber}: campo pagador/recebedor está vazio.`);
      continue;
    }

    // 2. Data de Emissão (opcional; vazio assume 1900-01-01)
    let issueDate = DEFAULT_ISSUE_DATE_ISO;
    if (issueDateStr) {
      const parsedIssue = brDateToIso(issueDateStr);
      if (!parsedIssue) {
        warnings.push(`Linha ${lineNumber}: data de emissão '${issueDateStr}' inválida (esperado dd/MM/yyyy).`);
        continue;
      }
      issueDate = parsedIssue;
    }

    // 3. Data de Vencimento/Recebimento (obrigatória)
    if (!paymentDateStr) {
      warnings.push(`Linha ${lineNumber}: data de vencimento/recebimento é obrigatória e está vazia.`);
      continue;
    }
    const paymentDate = brDateToIso(paymentDateStr);
    if (!paymentDate) {
      warnings.push(`Linha ${lineNumber}: data de vencimento/recebimento '${paymentDateStr}' inválida (esperado dd/MM/yyyy).`);
      continue;
    }

    // 4. Valor monetário (aceita ponto padrão Kotlin e também vírgula decimal caso editado no Excel BR)
    const normalizedValStr = valueStr.includes(',') && !valueStr.includes('.')
      ? valueStr.replace(',', '.')
      : valueStr;
    const monetaryValue = Number(normalizedValStr);
    if (!Number.isFinite(monetaryValue) || monetaryValue <= 0) {
      warnings.push(`Linha ${lineNumber}: valor '${valueStr}' inválido.`);
      continue;
    }

    // 5. Tipo da transação (true = Receita, false = Despesa)
    let transactionType;
    if (typeStr === 'true') {
      transactionType = true;
    } else if (typeStr === 'false') {
      transactionType = false;
    } else {
      warnings.push(`Linha ${lineNumber}: tipo de transação '${typeStr}' inválido (use true ou false).`);
      continue;
    }

    // 6. Parcelamento
    const isInstallment = tokens.length > 6 && tokens[6].trim().toLowerCase() === 'true';
    const rawCurrent = tokens.length > 7 && tokens[7].trim() !== '' ? Number.parseInt(tokens[7].trim(), 10) : null;
    const rawTotal = tokens.length > 8 && tokens[8].trim() !== '' ? Number.parseInt(tokens[8].trim(), 10) : null;
    const installmentCurrent = Number.isInteger(rawCurrent) ? rawCurrent : null;
    const installmentTotal = Number.isInteger(rawTotal) ? rawTotal : null;

    if (
      isInstallment &&
      (installmentCurrent == null || installmentTotal == null || installmentCurrent <= 0 || installmentTotal <= 0)
    ) {
      warnings.push(`Linha ${lineNumber}: dados de parcelamento inválidos.`);
      continue;
    }

    // 7. Categoria
    const rawCategory = tokens.length > 9 ? tokens[9].trim() : '';
    let category = null;
    if (!transactionType) {
      const matched = VALID_EXPENSE_CATEGORIES.find(
        (c) => c.toLowerCase() === rawCategory.toLowerCase()
      );
      if (!matched) {
        const motivo = rawCategory ? `'${rawCategory}'` : 'vazia';
        warnings.push(
          `Linha ${lineNumber}: categoria ${motivo} inválida para despesa (use Necessidades, Desejos ou Investimentos).`
        );
        continue;
      }
      category = matched.toLowerCase() === 'investimento' ? 'Investimentos' : matched;
    } else {
      category = rawCategory || null;
    }

    // 8. Conta Bancária
    const bankAccount = tokens.length > 10 && tokens[10].trim()
      ? tokens[10].trim()
      : DEFAULT_BANK_ACCOUNT;

    transactions.push({
      id: 0,
      payerPayee,
      description,
      issueDate,
      paymentDate,
      monetaryValue,
      transactionType,
      isInstallment,
      installmentCurrent,
      installmentTotal,
      category,
      bankAccount
    });
  }

  return { transactions, warnings };
}

/**
 * Exporta o resultado genérico de qualquer consulta SQL para CSV (delimitador ';').
 */
export function exportSqlResultToCSV(columns, values) {
  const header = columns.map(escapeCSV).join(DELIMITER);
  const rows = values.map((row) => row.map((cell) => escapeCSV(cell == null ? '' : cell)).join(DELIMITER));
  return `${header}\n${rows.join('\n')}\n`;
}

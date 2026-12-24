# Fluxo de Caixa do MEI — Cliente Web Local

Cliente web local desenvolvido para gestão no PC com total compatibilidade com o aplicativo Android **[CashFlowDev](https://github.com/felipedavi/CashFlowDev)** (v3.0.0, Room v4/v5/v6 e CSV `;`).

Funciona **100% offline e localmente** no Windows, sem precisar instalar Node.js ou Python.

## Como ligar e desligar o servidor

- **Ligar:** dê um duplo clique em **`Iniciar CashFlow Web.bat`**. O servidor inicia silenciosamente em segundo plano e abre o cliente automaticamente em `http://127.0.0.1:8765/`. Se já estiver ligado, apenas reabre a página no navegador.
- **Desligar:** você pode desligar de duas formas:
  1. Clicando no botão **Desligar** no canto inferior esquerdo da própria interface web (dentro do card *SQLite Ativo*); ou
  2. Dando um duplo clique em **`Parar CashFlow Web.bat`**.

> **Persistência automática em disco:** toda alteração é gravada automaticamente em `data/cashflow.db` (com cópia de segurança da versão anterior em `data/cashflow.backup.db` + cópia espelho no IndexedDB do navegador). Assim, ligar/desligar o servidor, trocar de navegador ou limpar o cache não apaga seus dados. Você também pode abrir a pasta `data/` direto pela interface ou exportar `.db` e `.csv` quando quiser.

## Recursos incluídos

- **Fluxo Mensal**: seletor de mês, saldo acumulado (incluindo saldo anterior), receitas, despesas, filtros por conta bancária e data de emissão (`01/01/1900` vs diferente), busca rápida, ordenação por vencimento/emissão ou valor, criação/edição/clonagem/exclusão de transações, parcelamento automático e calculadora de parcela.
- **Planilha Geral (PC)**: visualização em tabela completa de todas as transações de todos os meses, filtros combinados, ordenação por coluna, exclusão em lote e exportação CSV do recorte filtrado.
- **Gráficos & 50–30–20**: todas as 7 visões do app Android — Progresso (50–30–20), Balanço Mensal, Saldo por Conta, Projeção de 6 Meses, Categorias, Comparativo (Gasto x Limite) e Todos.
- **Leitura e Backup SQLite (`.db`)**:
  - Arraste e solte um arquivo `.db` (ou clique em **Abrir .db**) exportado do Android CashFlowDev.
  - Migração automática em memória para bancos antigos (v4/v5 → v6).
  - Preserva `room_master_table` para que você possa editar no PC, clicar em **Salvar .db** e restaurar de volta no aplicativo Android.
  - **Inspetor SQLite & Console SQL** integrado (somente leitura) com consultas prontas e exportação do resultado em CSV.
- **Importação e Exportação CSV**:
  - 100% compatível com o `CSVHelper.kt` (delimitador `;`, datas `dd/MM/yyyy`, validação por linha com relatório de avisos).
  - Opção de **Mesclar** ou **Substituir** ao importar CSV.

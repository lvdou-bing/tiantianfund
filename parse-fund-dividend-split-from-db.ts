declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  stdout: { write(chunk: string): void };
  stderr: { write(chunk: string): void };
  exitCode?: number;
};

declare function require(name: "pg"): {
  Client: new (config: { connectionString: string }) => PgClient;
};

declare function fetch(input: string, init?: {
  headers?: Record<string, string>;
}): Promise<{
  ok: boolean;
  status: number;
  statusText: string;
  text(): Promise<string>;
}>;

declare function setTimeout(callback: () => void, delay: number): unknown;

const { Client } = require("pg");

type PgRow = Record<string, unknown>;

type PgQueryResult<T extends PgRow = PgRow> = {
  rows: T[];
};

type PgClient = {
  connect(): Promise<void>;
  end(): Promise<void>;
  query<T extends PgRow = PgRow>(sql: string, params?: unknown[]): Promise<PgQueryResult<T>>;
};

type FundRecord = {
  fundCode: string;
  fundName: string;
  fundType: string | null;
};

type CliOptions = {
  connectionString: string | null;
  source: string;
  fundType: string | null;
  fundCode: string | null;
  limit: number | null;
  offset: number;
};

type DistributionRecord = {
  eventType: "dividend" | "split";
  yearLabel: string;
  recordDate: string;
  exDate: string | null;
  payDate: string | null;
  rawValueText: string;
  splitTypeText: string | null;
  cashDividendPerShare: number | null;
  splitRatioText: string | null;
  splitRatioFrom: number | null;
  splitRatioTo: number | null;
};

type DistributionPageResult = {
  sourceUrl: string;
  records: DistributionRecord[];
  dividendCount: number;
  splitCount: number;
};

const DEFAULT_SOURCE = "eastmoney";
const DEFAULT_DELAY_MIN_MS = 1000;
const DEFAULT_DELAY_MAX_MS = 10000;

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));

  if (!options.connectionString) {
    throw new Error("DATABASE_URL or --database-url is required.");
  }

  const funds = await loadFundsFromDb(
    options.connectionString,
    options.source,
    options.fundType,
    options.fundCode,
    options.limit,
    options.offset,
  );

  if (funds.length === 0) {
    throw new Error("No funds matched the current database filters.");
  }

  const client = new Client({ connectionString: options.connectionString });
  await client.connect();

  let importedFunds = 0;
  let importedRecords = 0;
  const failures: Array<{ fundCode: string; message: string }> = [];

  try {
    for (let index = 0; index < funds.length; index += 1) {
      const fund = funds[index];
      const progressPrefix = `[${index + 1}/${funds.length}] ${fund.fundCode}`;
      const shouldWaitBeforeNextRequest = index < funds.length - 1;

      try {
        process.stderr.write(`${progressPrefix} fetching fhsp page\n`);
        const page = await fetchFhspPage(fund.fundCode);
        const parsed = parseFhspPage(page.html, page.sourceUrl);

        if (parsed.records.length === 0) {
          process.stderr.write(`${progressPrefix} no distribution rows found\n`);
          continue;
        }

        await writeDistributionRecordsWithClient(client, fund, parsed);
        importedFunds += 1;
        importedRecords += parsed.records.length;
        process.stderr.write(
          `${progressPrefix} imported ${parsed.dividendCount} dividends and ${parsed.splitCount} splits\n`,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push({ fundCode: fund.fundCode, message });
        process.stderr.write(`${progressPrefix} failed: ${message}\n`);
      } finally {
        if (shouldWaitBeforeNextRequest) {
          const delayMs = randomDelay(DEFAULT_DELAY_MIN_MS, DEFAULT_DELAY_MAX_MS);
          process.stderr.write(`${progressPrefix} waiting ${delayMs}ms before next request\n`);
          await delay(delayMs);
        }
      }
    }
  } finally {
    await client.end();
  }

  process.stdout.write(
    JSON.stringify(
      {
        source: options.source,
        fundType: options.fundType,
        totalFunds: funds.length,
        importedFunds,
        importedRecords,
        failedFunds: failures.length,
        failures,
      },
      null,
      2,
    ) + "\n",
  );
}

function parseArgs(argv: string[]): CliOptions {
  let connectionString = process.env.DATABASE_URL ?? null;
  let source = DEFAULT_SOURCE;
  let fundType: string | null = null;
  let fundCode: string | null = null;
  let limit: number | null = null;
  let offset = 0;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === "--database-url") {
      const nextArgument = argv[index + 1];

      if (!nextArgument) {
        throw new Error("Missing value for --database-url");
      }

      connectionString = nextArgument;
      index += 1;
      continue;
    }

    if (argument.startsWith("--database-url=")) {
      connectionString = argument.slice("--database-url=".length);
      continue;
    }

    if (argument === "--source") {
      const nextArgument = argv[index + 1];

      if (!nextArgument) {
        throw new Error("Missing value for --source");
      }

      source = nextArgument;
      index += 1;
      continue;
    }

    if (argument.startsWith("--source=")) {
      source = argument.slice("--source=".length);
      continue;
    }

    if (argument === "--fund-type") {
      const nextArgument = argv[index + 1];

      if (!nextArgument) {
        throw new Error("Missing value for --fund-type");
      }

      fundType = nextArgument;
      index += 1;
      continue;
    }

    if (argument.startsWith("--fund-type=")) {
      fundType = argument.slice("--fund-type=".length);
      continue;
    }

    if (argument === "--fund-code") {
      const nextArgument = argv[index + 1];

      if (!nextArgument) {
        throw new Error("Missing value for --fund-code");
      }

      fundCode = nextArgument;
      index += 1;
      continue;
    }

    if (argument.startsWith("--fund-code=")) {
      fundCode = argument.slice("--fund-code=".length);
      continue;
    }

    if (argument === "--limit") {
      const nextArgument = argv[index + 1];

      if (!nextArgument) {
        throw new Error("Missing value for --limit");
      }

      limit = parsePositiveInteger(nextArgument, "--limit");
      index += 1;
      continue;
    }

    if (argument.startsWith("--limit=")) {
      limit = parsePositiveInteger(argument.slice("--limit=".length), "--limit");
      continue;
    }

    if (argument === "--offset") {
      const nextArgument = argv[index + 1];

      if (!nextArgument) {
        throw new Error("Missing value for --offset");
      }

      offset = parseNonNegativeInteger(nextArgument, "--offset");
      index += 1;
      continue;
    }

    if (argument.startsWith("--offset=")) {
      offset = parseNonNegativeInteger(argument.slice("--offset=".length), "--offset");
      continue;
    }

    if (argument.startsWith("--")) {
      throw new Error(`Unknown option: ${argument}`);
    }
  }

  return {
    connectionString,
    source,
    fundType,
    fundCode,
    limit,
    offset,
  };
}

async function loadFundsFromDb(
  connectionString: string,
  source: string,
  fundType: string | null,
  fundCode: string | null,
  limit: number | null,
  offset: number,
): Promise<FundRecord[]> {
  const client = new Client({ connectionString });
  await client.connect();

  try {
    const params: unknown[] = [source];
    let sql = `
      select
        fund_code as "fundCode",
        fund_name as "fundName",
        fund_type as "fundType"
      from fund
      where source = $1
    `;

    if (fundType) {
      params.push(fundType);
      sql += ` and fund_type = $${params.length}`;
    }

    if (fundCode) {
      params.push(fundCode);
      sql += ` and fund_code = $${params.length}`;
    }

    sql += " order by fund_code asc";

    if (limit !== null) {
      params.push(limit);
      sql += ` limit $${params.length}`;
    }

    if (offset > 0) {
      params.push(offset);
      sql += ` offset $${params.length}`;
    }

    const result = await client.query<FundRecord>(sql, params);
    return result.rows;
  } finally {
    await client.end();
  }
}

async function fetchFhspPage(fundCode: string): Promise<{ sourceUrl: string; html: string }> {
  const sourceUrl = `https://fundf10.eastmoney.com/fhsp_${fundCode}.html`;
  const response = await fetch(sourceUrl, {
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      Referer: `https://fundf10.eastmoney.com/fhsp_${fundCode}.html`,
      "User-Agent": "Mozilla/5.0",
    },
  });

  if (!response.ok) {
    throw new Error(`Unable to fetch fhsp page for ${fundCode}: ${response.status} ${response.statusText}`);
  }

  const html = await response.text();

  if (!html.includes("分红送配") && !html.includes("拆分详情")) {
    throw new Error(`Unexpected fhsp response for ${fundCode}.`);
  }

  return {
    sourceUrl,
    html,
  };
}

function parseFhspPage(html: string, sourceUrl: string): DistributionPageResult {
  const dividendRecords = parseDividendRecords(html);
  const splitRecords = parseSplitRecords(html);

  return {
    sourceUrl,
    records: [...dividendRecords, ...splitRecords],
    dividendCount: dividendRecords.length,
    splitCount: splitRecords.length,
  };
}

function parseDividendRecords(html: string): DistributionRecord[] {
  const tbody = extractTableBody(html, "cfxq");

  if (!tbody) {
    return [];
  }

  const records: DistributionRecord[] = [];

  for (const cells of parseTableRows(tbody, 5)) {
    records.push({
      eventType: "dividend",
      yearLabel: cleanText(cells[0]),
      recordDate: parseDateText(cells[1], "dividend record date"),
      exDate: parseOptionalDateText(cells[2]),
      payDate: parseOptionalDateText(cells[4]),
      rawValueText: cleanText(cells[3]),
      splitTypeText: null,
      cashDividendPerShare: parseCashDividendAmount(cells[3]),
      splitRatioText: null,
      splitRatioFrom: null,
      splitRatioTo: null,
    });
  }

  return records;
}

function parseSplitRecords(html: string): DistributionRecord[] {
  const tbody = extractTableBody(html, "fhxq");

  if (!tbody) {
    return [];
  }

  const records: DistributionRecord[] = [];

  for (const cells of parseTableRows(tbody, 4)) {
    const splitTypeText = cleanText(cells[2]);
    const splitRatioText = cleanText(cells[3]);

    records.push({
      eventType: "split",
      yearLabel: cleanText(cells[0]),
      recordDate: parseDateText(cells[1], "split date"),
      exDate: null,
      payDate: null,
      rawValueText: `${splitTypeText} ${splitRatioText}`.trim(),
      splitTypeText,
      cashDividendPerShare: null,
      splitRatioText,
      splitRatioFrom: parseSplitRatioComponent(splitRatioText, 0),
      splitRatioTo: parseSplitRatioComponent(splitRatioText, 1),
    });
  }

  return records;
}

function extractTableBody(html: string, tableClass: "cfxq" | "fhxq"): string | null {
  const pattern = new RegExp(
    `<table[^>]*class=['"]w782 comm ${tableClass}['"][^>]*>[\\s\\S]*?<tbody>([\\s\\S]*?)<\\/tbody>[\\s\\S]*?<\\/table>`,
  );
  const match = html.match(pattern);
  return match?.[1] ?? null;
}

function parseTableRows(tbodyHtml: string, expectedColumns: number): string[][] {
  const rowPattern = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
  const cellPattern = /<td[^>]*>([\s\S]*?)<\/td>/g;
  const rows: string[][] = [];

  for (const match of tbodyHtml.matchAll(rowPattern)) {
    const rowHtml = match[1];
    const cells = Array.from(rowHtml.matchAll(cellPattern), (cellMatch) => cellMatch[1]);

    if (cells.length >= expectedColumns) {
      rows.push(cells);
    }
  }

  return rows;
}

function cleanText(value: string): string {
  return decodeHtmlEntities(value)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function parseDateText(value: string, label: string): string {
  const normalized = cleanText(value);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw new Error(`Unable to parse ${label} from value: ${normalized}`);
  }

  return normalized;
}

function parseOptionalDateText(value: string): string | null {
  const normalized = cleanText(value);

  if (!normalized || normalized === "--") {
    return null;
  }

  return parseDateText(normalized, "date");
}

function parseCashDividendAmount(value: string): number | null {
  const normalized = cleanText(value);

  if (!normalized || normalized === "--") {
    return null;
  }

  const match = normalized.match(/-?\d+(?:\.\d+)?/);

  if (!match?.[0]) {
    return null;
  }

  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseSplitRatioComponent(value: string, index: 0 | 1): number | null {
  const normalized = cleanText(value);
  const match = normalized.match(/^(\d+(?:\.\d+)?):\s*(\d+(?:\.\d+)?)$/);

  if (!match) {
    return null;
  }

  const rawValue = index === 0 ? match[1] : match[2];
  const parsed = Number(rawValue);
  return Number.isFinite(parsed) ? parsed : null;
}

async function writeDistributionRecordsWithClient(
  client: PgClient,
  fund: FundRecord,
  result: DistributionPageResult,
): Promise<void> {
  await client.query("begin");

  try {
    const fundId = await upsertFund(client, fund.fundCode, fund.fundName, fund.fundType);

    const eventTypes: string[] = [];
    const yearLabels: string[] = [];
    const recordDates: string[] = [];
    const exDates: Array<string | null> = [];
    const payDates: Array<string | null> = [];
    const rawValueTexts: string[] = [];
    const splitTypeTexts: Array<string | null> = [];
    const cashDividendPerShares: Array<number | null> = [];
    const splitRatioTexts: Array<string | null> = [];
    const splitRatioFroms: Array<number | null> = [];
    const splitRatioTos: Array<number | null> = [];

    for (const record of result.records) {
      eventTypes.push(record.eventType);
      yearLabels.push(record.yearLabel);
      recordDates.push(record.recordDate);
      exDates.push(record.exDate);
      payDates.push(record.payDate);
      rawValueTexts.push(record.rawValueText);
      splitTypeTexts.push(record.splitTypeText);
      cashDividendPerShares.push(record.cashDividendPerShare);
      splitRatioTexts.push(record.splitRatioText);
      splitRatioFroms.push(record.splitRatioFrom);
      splitRatioTos.push(record.splitRatioTo);
    }

    await client.query(
      `insert into fund_distribution_record (
        fund_id,
        event_type,
        year_label,
        record_date,
        ex_date,
        pay_date,
        raw_value_text,
        split_type_text,
        cash_dividend_per_share,
        split_ratio_text,
        split_ratio_from,
        split_ratio_to,
        source,
        source_url,
        updated_at
      )
      select
        $1,
        rows.event_type,
        rows.year_label,
        rows.record_date,
        rows.ex_date,
        rows.pay_date,
        rows.raw_value_text,
        rows.split_type_text,
        rows.cash_dividend_per_share,
        rows.split_ratio_text,
        rows.split_ratio_from,
        rows.split_ratio_to,
        'eastmoney',
        $2,
        now()
      from unnest(
        $3::varchar[],
        $4::text[],
        $5::date[],
        $6::date[],
        $7::date[],
        $8::text[],
        $9::text[],
        $10::numeric[],
        $11::text[],
        $12::numeric[],
        $13::numeric[]
      ) as rows(
        event_type,
        year_label,
        record_date,
        ex_date,
        pay_date,
        raw_value_text,
        split_type_text,
        cash_dividend_per_share,
        split_ratio_text,
        split_ratio_from,
        split_ratio_to
      )
      on conflict (fund_id, event_type, record_date, source)
      do update set
        year_label = excluded.year_label,
        ex_date = excluded.ex_date,
        pay_date = excluded.pay_date,
        raw_value_text = excluded.raw_value_text,
        split_type_text = excluded.split_type_text,
        cash_dividend_per_share = excluded.cash_dividend_per_share,
        split_ratio_text = excluded.split_ratio_text,
        split_ratio_from = excluded.split_ratio_from,
        split_ratio_to = excluded.split_ratio_to,
        source_url = excluded.source_url,
        updated_at = now()`,
      [
        fundId,
        result.sourceUrl,
        eventTypes,
        yearLabels,
        recordDates,
        exDates,
        payDates,
        rawValueTexts,
        splitTypeTexts,
        cashDividendPerShares,
        splitRatioTexts,
        splitRatioFroms,
        splitRatioTos,
      ],
    );

    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function upsertFund(client: PgClient, fundCode: string, fundName: string, fundType: string | null): Promise<number> {
  const result = await client.query<{ id: number }>(
    `insert into fund (
      fund_code,
      fund_name,
      fund_type,
      source,
      updated_at
    ) values ($1, $2, $3, 'eastmoney', now())
    on conflict (fund_code, source)
    do update set
      fund_name = excluded.fund_name,
      fund_type = coalesce(excluded.fund_type, fund.fund_type),
      updated_at = now()
    returning id`,
    [fundCode, fundName, fundType],
  );

  return result.rows[0].id;
}

function parsePositiveInteger(value: string, label: string): number {
  const parsed = Number.parseInt(value, 10);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }

  return parsed;
}

function parseNonNegativeInteger(value: string, label: string): number {
  const parsed = Number.parseInt(value, 10);

  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${label} must be a non-negative integer.`);
  }

  return parsed;
}

function randomDelay(minDelayMs: number, maxDelayMs: number): number {
  return Math.floor(Math.random() * (maxDelayMs - minDelayMs + 1)) + minDelayMs;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
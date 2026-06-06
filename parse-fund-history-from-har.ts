declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  stdout: { write(chunk: string): void };
  stderr: { write(chunk: string): void };
  exitCode?: number;
};

declare function require(name: "node:fs"): {
  readFileSync(path: string, encoding: "utf8"): string;
};

declare function require(name: "pg"): {
  Client: new (config: { connectionString: string }) => PgClient;
};

declare const Buffer: {
  from(input: ArrayBuffer): Buffer;
};

type Buffer = {
  toString(encoding?: string): string;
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

const { readFileSync } = require("node:fs");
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

type Har = {
  log?: {
    entries?: HarEntry[];
  };
};

type HarEntry = {
  request?: {
    url?: string;
  };
  response?: {
    content?: {
      text?: string;
    };
  };
};

type NetWorthPoint = {
  x: number;
  y: number;
  equityReturn: number;
  unitMoney: string;
};

type HistoryPoint = {
  timestamp: number;
  date: string;
  value: number;
};

type UnitNavPoint = HistoryPoint & {
  dailyReturnPct: number | null;
  dividendPerShare: number | null;
};

type ParseResult = {
  sourceUrl: string;
  sourceUpdatedAt: string | null;
  fundCode: string;
  fundName: string;
  unitNavCount: number;
  accumulatedNavCount: number;
  unitNav: UnitNavPoint[];
  accumulatedNav: HistoryPoint[];
};

type CliOptions = {
  harPath: string;
  writeDb: boolean;
  connectionString: string | null;
  fetchLive: boolean;
  fromDb: boolean;
  fundCode: string | null;
  fundType: string | null;
  source: string;
  limit: number | null;
  offset: number;
};

type FundRecord = {
  fundCode: string;
  fundName: string;
  fundType: string | null;
};

const DEFAULT_HAR_PATH = "010500.har";
const PINGZHONGDATA_URL_PATTERN = /https:\/\/fund\.eastmoney\.com\/pingzhongdata\/\d+\.js(?:\?.*)?$/;
const DEFAULT_SOURCE = "eastmoney";
const MIN_DELAY_MS = 5000;
const MAX_DELAY_MS = 15000;

async function main(): Promise<void> {
  const options = parseCliOptions(process.argv.slice(2));

  if (options.fromDb) {
    const summary = await importFundsFromDb(options);
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }

  const result = await loadParseResult(options);

  if (options.writeDb) {
    await writeFundHistoryToDb(result, options.connectionString, null);
    process.stdout.write(`${JSON.stringify({
      sourceUrl: result.sourceUrl,
      sourceUpdatedAt: result.sourceUpdatedAt,
      fundCode: result.fundCode,
      fundName: result.fundName,
      unitNavCount: result.unitNavCount,
      accumulatedNavCount: result.accumulatedNavCount,
      persisted: true,
    }, null, 2)}\n`);
    return;
  }

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

function parseCliOptions(argv: string[]): CliOptions {
  let harPath = DEFAULT_HAR_PATH;
  let writeDb = false;
  let connectionString: string | null = process.env.DATABASE_URL ?? null;
  let fetchLive = false;
  let fromDb = false;
  let fundCode: string | null = null;
  let fundType: string | null = null;
  let source = DEFAULT_SOURCE;
  let limit: number | null = null;
  let offset = 0;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === "--write-db") {
      writeDb = true;
      continue;
    }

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

    if (argument === "--fetch-live") {
      fetchLive = true;
      continue;
    }

    if (argument === "--from-db") {
      fromDb = true;
      fetchLive = true;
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

    harPath = argument;
  }

  if (writeDb && !connectionString) {
    throw new Error("DATABASE_URL or --database-url is required with --write-db");
  }

  if (fromDb && !writeDb) {
    throw new Error("--from-db requires --write-db.");
  }

  if (fetchLive && !fromDb && !fundCode) {
    throw new Error("--fetch-live requires --fund-code when --from-db is not used.");
  }

  return {
    harPath,
    writeDb,
    connectionString,
    fetchLive,
    fromDb,
    fundCode,
    fundType,
    source,
    limit,
    offset,
  };
}

async function loadParseResult(options: CliOptions): Promise<ParseResult> {
  if (options.fetchLive) {
    const live = await fetchPingZhongData(options.fundCode!);
    return parseFundHistoryScript(live.script, live.sourceUrl);
  }

  const rawHar = readFileSync(options.harPath, "utf8");
  const har = JSON.parse(rawHar) as Har;
  const scriptEntry = getPingZhongDataEntry(har);
  const script = scriptEntry.response?.content?.text;

  if (!script) {
    throw new Error("Missing pingzhongdata response body.");
  }

  return parseFundHistoryScript(script, scriptEntry.request?.url ?? "");
}

function parseFundHistoryScript(script: string, sourceUrl: string): ParseResult {
  const fundCode = matchStringVariable(script, "fS_code");
  const fundName = matchStringVariable(script, "fS_name");
  const sourceUpdatedAt = parseSourceUpdatedAt(script);
  const unitNav = parseUnitNav(script);
  const accumulatedNav = parseAccumulatedNav(script);

  return {
    sourceUrl,
    sourceUpdatedAt,
    fundCode,
    fundName,
    unitNavCount: unitNav.length,
    accumulatedNavCount: accumulatedNav.length,
    unitNav,
    accumulatedNav,
  };
}

function getPingZhongDataEntry(har: Har): HarEntry {
  const entries = har.log?.entries ?? [];
  const entry = entries.find((item) => PINGZHONGDATA_URL_PATTERN.test(item.request?.url ?? ""));

  if (!entry) {
    throw new Error("Unable to find pingzhongdata script request in HAR.");
  }

  return entry;
}

function parseUnitNav(script: string): UnitNavPoint[] {
  const raw = matchArrayLiteral(script, "Data_netWorthTrend");
  const points = JSON.parse(raw) as NetWorthPoint[];

  return points.map((point) => ({
    timestamp: point.x,
    date: toDateString(point.x),
    value: point.y,
    dailyReturnPct: Number.isFinite(point.equityReturn) ? point.equityReturn : null,
    dividendPerShare: parseDividendPerShare(point.unitMoney),
  }));
}

function parseAccumulatedNav(script: string): HistoryPoint[] {
  const raw = matchArrayLiteral(script, "Data_ACWorthTrend");
  const points = JSON.parse(raw) as [number, number][];

  return points.map(([timestamp, value]) => ({
    timestamp,
    date: toDateString(timestamp),
    value,
  }));
}

function matchStringVariable(script: string, variableName: string): string {
  const pattern = new RegExp(`var\\s+${variableName}\\s*=\\s*"([^"]*)";`);
  const match = script.match(pattern);

  if (!match?.[1]) {
    throw new Error(`Unable to parse ${variableName}.`);
  }

  return match[1];
}

function matchArrayLiteral(script: string, variableName: string): string {
  const pattern = new RegExp(`var\\s+${variableName}\\s*=\\s*(\\[[\\s\\S]*?\\]);`);
  const match = script.match(pattern);

  if (!match?.[1]) {
    throw new Error(`Unable to parse ${variableName}.`);
  }

  return match[1];
}

function parseSourceUpdatedAt(script: string): string | null {
  const match = script.match(/\/\*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\*\//);
  return match?.[1] ?? null;
}

async function fetchPingZhongData(fundCode: string): Promise<{ sourceUrl: string; script: string }> {
  const sourceUrl = `https://fund.eastmoney.com/pingzhongdata/${fundCode}.js?v=${Date.now()}`;
  const response = await fetch(sourceUrl, {
    headers: {
      Accept: "*/*",
      Referer: `https://fund.eastmoney.com/${fundCode}.html`,
      "User-Agent": "Mozilla/5.0",
    },
  });

  if (!response.ok) {
    throw new Error(`Unable to fetch pingzhongdata for ${fundCode}: ${response.status} ${response.statusText}`);
  }

  const script = await response.text();

  if (!script.includes("var fS_code")) {
    throw new Error(`Unexpected pingzhongdata response for ${fundCode}.`);
  }

  return {
    sourceUrl,
    script,
  };
}

function parseDividendPerShare(value: string): number | null {
  if (!value) {
    return null;
  }

  const match = value.match(/-?\d+(?:\.\d+)?/);

  if (!match?.[0]) {
    return null;
  }

  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function toDateString(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

async function writeFundHistoryToDb(result: ParseResult, connectionString: string | null): Promise<void> {
  if (!connectionString) {
    throw new Error("Missing PostgreSQL connection string.");
  }

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await writeFundHistoryWithClient(client, result, null);
  } catch (error) {
    throw error;
  } finally {
    await client.end();
  }
}

async function writeFundHistoryToDb(result: ParseResult, connectionString: string | null, fundType: string | null): Promise<void> {
  if (!connectionString) {
    throw new Error("Missing PostgreSQL connection string.");
  }

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await writeFundHistoryWithClient(client, result, fundType);
  } finally {
    await client.end();
  }
}

async function writeFundHistoryWithClient(client: PgClient, result: ParseResult, fundType: string | null): Promise<void> {
  await client.query("begin");

  try {
    const fundId = await upsertFund(client, result.fundCode, result.fundName, fundType);
    const accumulatedByDate = new Map<string, HistoryPoint>();

    for (const point of result.accumulatedNav) {
      accumulatedByDate.set(point.date, point);
    }

    const navDates: string[] = [];
    const unitNavs: Array<number | null> = [];
    const accumulatedNavs: Array<number | null> = [];
    const dailyReturnPcts: Array<number | null> = [];
    const dividendPerShares: Array<number | null> = [];

    for (const point of result.unitNav) {
      const accumulatedPoint = accumulatedByDate.get(point.date);
      navDates.push(point.date);
      unitNavs.push(point.value);
      accumulatedNavs.push(accumulatedPoint?.value ?? null);
      dailyReturnPcts.push(point.dailyReturnPct);
      dividendPerShares.push(point.dividendPerShare);
    }

    if (navDates.length > 0) {
      await client.query(
        `insert into fund_nav_history (
          fund_id,
          nav_date,
          unit_nav,
          accumulated_nav,
          daily_return_pct,
          dividend_per_share,
          source,
          source_url,
          source_updated_at,
          updated_at
        )
        select
          $1,
          rows.nav_date,
          rows.unit_nav,
          rows.accumulated_nav,
          rows.daily_return_pct,
          rows.dividend_per_share,
          'eastmoney',
          $2,
          $3,
          now()
        from unnest(
          $4::date[],
          $5::numeric[],
          $6::numeric[],
          $7::numeric[],
          $8::numeric[]
        ) as rows(nav_date, unit_nav, accumulated_nav, daily_return_pct, dividend_per_share)
        on conflict (fund_id, nav_date, source)
        do update set
          unit_nav = excluded.unit_nav,
          accumulated_nav = excluded.accumulated_nav,
          daily_return_pct = excluded.daily_return_pct,
          dividend_per_share = excluded.dividend_per_share,
          source_url = excluded.source_url,
          source_updated_at = excluded.source_updated_at,
          updated_at = now()`,
        [
          fundId,
          result.sourceUrl,
          result.sourceUpdatedAt,
          navDates,
          unitNavs,
          accumulatedNavs,
          dailyReturnPcts,
          dividendPerShares,
        ],
      );
    }

    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function importFundsFromDb(options: CliOptions): Promise<{
  source: string;
  fundType: string | null;
  totalFunds: number;
  importedFunds: number;
  failedFunds: number;
  failures: Array<{ fundCode: string; message: string }>;
}> {
  if (!options.connectionString) {
    throw new Error("Missing PostgreSQL connection string.");
  }

  const funds = await loadFundsFromDb(options.connectionString, options.source, options.fundType, options.limit, options.offset);

  if (funds.length === 0) {
    throw new Error("No funds matched the current database filters.");
  }

  const client = new Client({ connectionString: options.connectionString });
  await client.connect();

  let importedFunds = 0;
  const failures: Array<{ fundCode: string; message: string }> = [];

  try {
    for (let index = 0; index < funds.length; index += 1) {
      const fund = funds[index];
      const progressPrefix = `[${index + 1}/${funds.length}] ${fund.fundCode}`;

      try {
        process.stderr.write(`${progressPrefix} fetching history\n`);
        const live = await fetchPingZhongData(fund.fundCode);
        const result = parseFundHistoryScript(live.script, live.sourceUrl);
        await writeFundHistoryWithClient(client, result, fund.fundType);
        importedFunds += 1;
        process.stderr.write(`${progressPrefix} imported ${result.unitNavCount} nav rows\n`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push({ fundCode: fund.fundCode, message });
        process.stderr.write(`${progressPrefix} failed: ${message}\n`);
      }

      if (index < funds.length - 1) {
        const delayMs = randomDelay(MIN_DELAY_MS, MAX_DELAY_MS);
        process.stderr.write(`${progressPrefix} waiting ${delayMs}ms before next request\n`);
        await delay(delayMs);
      }
    }
  } finally {
    await client.end();
  }

  return {
    source: options.source,
    fundType: options.fundType,
    totalFunds: funds.length,
    importedFunds,
    failedFunds: failures.length,
    failures,
  };
}

async function loadFundsFromDb(
  connectionString: string,
  source: string,
  fundType: string | null,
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

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});

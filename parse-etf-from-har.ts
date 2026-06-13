// @ts-nocheck

const { readFileSync } = require("node:fs") as {
  readFileSync(path: string, encoding: "utf8"): string;
};
const { Client } = require("pg") as {
  Client: new (config: { connectionString: string }) => PgClient;
};

type PgRow = Record<string, unknown>;

type PgQueryResult<T extends PgRow = PgRow> = {
  rows: T[];
};

type PgClient = {
  connect(): Promise<void>;
  end(): Promise<void>;
  query<T extends PgRow = PgRow>(sql: string, params?: unknown[]): Promise<PgQueryResult<T>>;
};

type EtfHar = {
  log?: {
    entries?: EtfHarEntry[];
  };
};

type EtfHarEntry = {
  _resourceType?: string;
  request?: {
    url?: string;
  };
  response?: {
    content?: {
      text?: string;
    };
  };
};

type EtfFund = {
  sequence: number;
  code: string;
  name: string;
  unitNav: number | null;
  accumulatedNav: number | null;
  previousUnitNav: number | null;
  previousAccumulatedNav: number | null;
  growthValue: number | null;
  growthRate: string;
  marketPrice: number | null;
  discountRate: string;
};

type EtfParseResult = {
  sourceUrl: string;
  currentDate: string;
  previousDate: string;
  fundCount: number;
  funds: EtfFund[];
};

type CliOptions = {
  harPath: string;
  writeDb: boolean;
  connectionString: string | null;
  fetchLive: boolean;
  fundOnly: boolean;
  writeNavHistory: boolean;
};

const DEFAULT_ETF_HAR_PATH = "jijinliebiao.har";
const ETF_PAGE_URL = "https://fund.eastmoney.com/ETFN_jzzzl.html";
const ETF_PAGE_REFERER = "https://fund.eastmoney.com/cnjy_jzzzl.html";

async function runEtfImport(): Promise<void> {
  const options = parseEtfCliOptions(process.argv.slice(2));
  const source = options.fetchLive ? await fetchEtfHtml() : getEtfHtmlFromHar(options.harPath);
  const result = parseEtfHtml(source.html, source.sourceUrl);

  if (options.writeDb) {
    await writeEtfListToDb(result, options.connectionString, options.fundOnly, options.writeNavHistory);
    process.stdout.write(`${JSON.stringify({
      sourceUrl: result.sourceUrl,
      currentDate: result.currentDate,
      previousDate: result.previousDate,
      fundCount: result.fundCount,
      persisted: true,
      fundOnly: options.fundOnly,
      writeNavHistory: options.writeNavHistory,
    }, null, 2)}\n`);
    return;
  }

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

function parseEtfCliOptions(argv: string[]): CliOptions {
  let harPath = DEFAULT_ETF_HAR_PATH;
  let writeDb = false;
  let connectionString: string | null = process.env.DATABASE_URL ?? null;
  let fetchLive = false;
  let fundOnly = false;
  let writeNavHistory = false;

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

    if (argument === "--fund-only") {
      fundOnly = true;
      continue;
    }

    if (argument === "--write-nav-history") {
      writeNavHistory = true;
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

  return {
    harPath,
    writeDb,
    connectionString,
    fetchLive,
    fundOnly,
    writeNavHistory,
  };
}

function getEtfHtmlFromHar(harPath: string): { html: string; sourceUrl: string } {
  const rawHar = readFileSync(harPath, "utf8");
  const har = JSON.parse(rawHar) as EtfHar;

  return {
    html: getEtfHtml(har),
    sourceUrl: ETF_PAGE_URL,
  };
}

async function fetchEtfHtml(): Promise<{ html: string; sourceUrl: string }> {
  const response = await fetch(ETF_PAGE_URL, {
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      Referer: ETF_PAGE_REFERER,
      "User-Agent": "Mozilla/5.0",
    },
  });

  if (!response.ok) {
    throw new Error(`Unable to fetch ${ETF_PAGE_URL}: ${response.status} ${response.statusText}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  const html = decodeHtmlBuffer(buffer, response.headers.get("content-type"));

  return {
    html,
    sourceUrl: ETF_PAGE_URL,
  };
}

function decodeHtmlBuffer(buffer: Buffer, contentType: string | null): string {
  const charset = normalizeCharset(contentType);

  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return new TextDecoder("utf-8").decode(buffer);
  }
}

function normalizeCharset(contentType: string | null): string {
  const match = contentType?.match(/charset=([^;]+)/i);
  const charset = match?.[1]?.trim().toLowerCase() ?? "gb18030";

  if (charset === "gbk" || charset === "gb2312" || charset === "x-gbk") {
    return "gb18030";
  }

  return charset;
}

function getEtfHtml(har: EtfHar): string {
  const entries = har.log?.entries ?? [];

  const documentEntry = entries.find((entry) => {
    return (
      entry._resourceType === "document" &&
      entry.request?.url === ETF_PAGE_URL &&
      typeof entry.response?.content?.text === "string"
    );
  });

  if (!documentEntry?.response?.content?.text) {
    throw new Error(`Unable to find HTML response for ${ETF_PAGE_URL}`);
  }

  return documentEntry.response.content.text;
}

function parseEtfHtml(html: string, sourceUrl: string): EtfParseResult {
  const currentDate = matchRequired(html, /<td width="16%"\s+colspan=2 align="center"><nobr>(\d{4}-\d{2}-\d{2})<\/nobr><\/td>/, "current date");
  const previousDate = matchRequired(
    html,
    /<td width="16%"\s+colspan=2 align="center"><nobr>\d{4}-\d{2}-\d{2}<\/nobr><\/td><td width="16%"\s+colspan=2 align="center"><nobr>(\d{4}-\d{2}-\d{2})<\/nobr><\/td>/,
    "previous date",
  );

  const funds = parseFundRows(html);

  return {
    sourceUrl,
    currentDate,
    previousDate,
    fundCount: funds.length,
    funds,
  };
}

function parseFundRows(html: string): EtfFund[] {
  const rowPattern = /<tr[^>]*id="tr(\d+)"[^>]*>([\s\S]*?)<\/tr>/g;
  const funds: EtfFund[] = [];

  for (const match of html.matchAll(rowPattern)) {
    const rowHtml = match[2];
    const cellPattern = /<td\b[^>]*>([\s\S]*?)<\/td>/g;
    const rawCells = Array.from(rowHtml.matchAll(cellPattern), (cellMatch) => cellMatch[1]);

    if (rawCells.length < 13) {
      continue;
    }

    const code = cleanText(rawCells[3]);
    const name = extractFundName(rawCells[4]);

    funds.push({
      sequence: parseInteger(cleanText(rawCells[2])),
      code,
      name,
      unitNav: parseNumber(cleanText(rawCells[5])),
      accumulatedNav: parseNumber(cleanText(rawCells[6])),
      previousUnitNav: parseNumber(cleanText(rawCells[7])),
      previousAccumulatedNav: parseNumber(cleanText(rawCells[8])),
      growthValue: parseNumber(cleanText(rawCells[9])),
      growthRate: cleanText(rawCells[10]),
      marketPrice: parseNumber(cleanText(rawCells[11])),
      discountRate: cleanText(rawCells[12]),
    });
  }

  if (funds.length === 0) {
    throw new Error("No ETF fund rows were parsed from the HTML table.");
  }

  return funds;
}

function extractFundName(cellHtml: string): string {
  const anchorMatch = cellHtml.match(/<a href="http:\/\/fund\.eastmoney\.com\/\d+\.html">([\s\S]*?)<\/a>/);

  if (!anchorMatch) {
    return cleanText(cellHtml);
  }

  return cleanText(anchorMatch[1]);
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

function parseNumber(value: string): number | null {
  if (!value || value === "--") {
    return null;
  }

  const normalized = value.replace(/,/g, "");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseInteger(value: string): number {
  const parsed = Number.parseInt(value, 10);

  if (!Number.isFinite(parsed)) {
    throw new Error(`Unable to parse integer from value: ${value}`);
  }

  return parsed;
}

function matchRequired(input: string, pattern: RegExp, label: string): string {
  const match = input.match(pattern);

  if (!match?.[1]) {
    throw new Error(`Unable to parse ${label}`);
  }

  return match[1];
}

async function writeEtfListToDb(
  result: EtfParseResult,
  connectionString: string | null,
  fundOnly: boolean,
  writeNavHistory: boolean,
): Promise<void> {
  if (!connectionString) {
    throw new Error("Missing PostgreSQL connection string.");
  }

  const client = new Client({ connectionString });

  await client.connect();

  try {
    await client.query("begin");

    for (const fund of result.funds) {
      const fundId = await upsertEtfFund(client, fund.code, fund.name, "ETF");
      const growthRatePct = parsePercent(fund.growthRate);

      if (writeNavHistory) {
        await upsertNavHistoryFromEtfList(client, fundId, result.currentDate, fund, growthRatePct, result.sourceUrl);
      }

      if (fundOnly) {
        continue;
      }

      await client.query(
        `insert into fund_list_snapshot (
          fund_id,
          snapshot_date,
          previous_nav_date,
          sequence,
          unit_nav,
          accumulated_nav,
          previous_unit_nav,
          previous_accumulated_nav,
          growth_value,
          growth_rate_pct,
          market_price,
          discount_rate_pct,
          source,
          source_url,
          updated_at
        ) values (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'eastmoney', $13, now()
        )
        on conflict (fund_id, snapshot_date, source)
        do update set
          previous_nav_date = excluded.previous_nav_date,
          sequence = excluded.sequence,
          unit_nav = excluded.unit_nav,
          accumulated_nav = excluded.accumulated_nav,
          previous_unit_nav = excluded.previous_unit_nav,
          previous_accumulated_nav = excluded.previous_accumulated_nav,
          growth_value = excluded.growth_value,
          growth_rate_pct = excluded.growth_rate_pct,
          market_price = excluded.market_price,
          discount_rate_pct = excluded.discount_rate_pct,
          source_url = excluded.source_url,
          updated_at = now()`,
        [
          fundId,
          result.currentDate,
          result.previousDate,
          fund.sequence,
          fund.unitNav,
          fund.accumulatedNav,
          fund.previousUnitNav,
          fund.previousAccumulatedNav,
          fund.growthValue,
          growthRatePct,
          fund.marketPrice,
          parsePercent(fund.discountRate),
          result.sourceUrl,
        ],
      );
    }

    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    await client.end();
  }
}

async function upsertEtfFund(client: PgClient, fundCode: string, fundName: string, fundType: string | null): Promise<number> {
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
      fund_type = excluded.fund_type,
      updated_at = now()
    returning id`,
    [fundCode, fundName, fundType],
  );

  return result.rows[0].id;
}

async function upsertNavHistoryFromEtfList(
  client: PgClient,
  fundId: number,
  navDate: string,
  fund: EtfFund,
  dailyReturnPct: number | null,
  sourceUrl: string,
): Promise<void> {
  if (fund.unitNav === null && fund.accumulatedNav === null && dailyReturnPct === null) {
    return;
  }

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
    ) values (
      $1, $2, $3, $4, $5, null, 'eastmoney', $6, null, now()
    )
    on conflict (fund_id, nav_date, source)
    do update set
      unit_nav = excluded.unit_nav,
      accumulated_nav = excluded.accumulated_nav,
      daily_return_pct = excluded.daily_return_pct,
      source_url = excluded.source_url,
      updated_at = now()`,
    [
      fundId,
      navDate,
      fund.unitNav,
      fund.accumulatedNav,
      dailyReturnPct,
      sourceUrl,
    ],
  );
}

function parsePercent(value: string): number | null {
  const normalized = value.trim();

  if (!normalized || normalized === "--") {
    return null;
  }

  const parsed = Number(normalized.replace(/%/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

void runEtfImport().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
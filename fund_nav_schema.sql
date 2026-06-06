begin;

create table if not exists fund (
    id                  bigserial primary key,
    fund_code           varchar(16) not null,
    fund_name           text not null,
    fund_type           varchar(32),
    source              varchar(32) not null default 'eastmoney',
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now(),
    constraint uq_fund_code_source unique (fund_code, source)
);

create table if not exists fund_nav_history (
    id                  bigserial primary key,
    fund_id             bigint not null references fund(id) on delete cascade,
    nav_date            date not null,
    unit_nav            numeric(18, 6),
    accumulated_nav     numeric(18, 6),
    daily_return_pct    numeric(9, 4),
    dividend_per_share  numeric(18, 6),
    source              varchar(32) not null default 'eastmoney',
    source_url          text,
    source_updated_at   timestamptz,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now(),
    constraint uq_fund_nav unique (fund_id, nav_date, source),
    constraint ck_unit_nav_nonnegative check (unit_nav is null or unit_nav >= 0),
    constraint ck_accumulated_nav_nonnegative check (accumulated_nav is null or accumulated_nav >= 0)
);

create table if not exists fund_list_snapshot (
    id                      bigserial primary key,
    fund_id                 bigint not null references fund(id) on delete cascade,
    snapshot_date           date not null,
    previous_nav_date       date,
    sequence                integer,
    unit_nav                numeric(18, 6),
    accumulated_nav         numeric(18, 6),
    previous_unit_nav       numeric(18, 6),
    previous_accumulated_nav numeric(18, 6),
    growth_value            numeric(18, 6),
    growth_rate_pct         numeric(9, 4),
    market_price            numeric(18, 6),
    discount_rate_pct       numeric(9, 4),
    source                  varchar(32) not null default 'eastmoney',
    source_url              text not null,
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now(),
    constraint uq_fund_list_snapshot unique (fund_id, snapshot_date, source),
    constraint ck_fund_list_unit_nav_nonnegative check (unit_nav is null or unit_nav >= 0),
    constraint ck_fund_list_accumulated_nav_nonnegative check (accumulated_nav is null or accumulated_nav >= 0)
);

create index if not exists idx_fund_nav_history_fund_date
    on fund_nav_history (fund_id, nav_date desc);

create index if not exists idx_fund_nav_history_date
    on fund_nav_history (nav_date);

create index if not exists idx_fund_list_snapshot_fund_date
    on fund_list_snapshot (fund_id, snapshot_date desc);

create index if not exists idx_fund_list_snapshot_date
    on fund_list_snapshot (snapshot_date);

commit;

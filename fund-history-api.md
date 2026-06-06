# Eastmoney 基金历史净值 API 调用说明

## 完整请求

### 请求方法

```text
GET
```

### 请求 URL

```text
https://fund.eastmoney.com/pingzhongdata/010500.js?v=20260601174059
```

通用形式：

```text
https://fund.eastmoney.com/pingzhongdata/<fundCode>.js?v=<version>
```

### 查询参数

```text
v=20260601174059
```

### HAR 中抓到的请求头

```http
Accept: */*
Accept-Encoding: gzip, deflate, br, zstd
Accept-Language: zh-CN,zh;q=0.9
Cache-Control: no-cache
Connection: keep-alive
Host: fund.eastmoney.com
Pragma: no-cache
Referer: https://fund.eastmoney.com/010500.html
Sec-Fetch-Dest: script
Sec-Fetch-Mode: no-cors
Sec-Fetch-Site: same-origin
User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36
sec-ch-ua: "Chromium";v="148", "Google Chrome";v="148", "Not/A)Brand";v="99"
sec-ch-ua-mobile: ?0
sec-ch-ua-platform: "macOS"
```

### 调用示例

```bash
curl 'https://fund.eastmoney.com/pingzhongdata/010500.js?v=20260601174059' \
  -H 'Accept: */*' \
  -H 'Referer: https://fund.eastmoney.com/010500.html' \
  -H 'User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36'
```

## 完整响应

### 响应状态

```text
200 OK
```

### HAR 中抓到的响应头

```http
Accept-Ranges: bytes
Connection: keep-alive
Content-Encoding: gzip
Content-Type: application/javascript
Date: Mon, 01 Jun 2026 09:47:01 GMT
ETag: "6a1d4346-350e2"
Last-Modified: Mon, 01 Jun 2026 08:31:02 GMT
Server: Lego Server
Transfer-Encoding: chunked
X-Cache-Lookup: Cache Miss
X-Cache-Lookup: Cache Miss
X-NWS-LOG-UUID: 3578373797233447094
```

### 响应体类型

```text
application/javascript
```

响应体不是 JSON，而是一段 JavaScript 变量定义脚本。

## 页面数据获取流程

从这份 HAR 看，010500 页面并不是靠一个单独的 JSON 接口拿到全部数据，而是由几类请求拼出来的：

1. 先请求页面入口 `https://fund.eastmoney.com/010500.html`。
2. 再加载主数据脚本 `https://fund.eastmoney.com/pingzhongdata/010500.js?v=20260601174059`，这个响应里直接写死了 27 个顶层变量，包含基金基础信息、净值走势、同类比较、持有人结构、资产配置、基金经理、申购赎回等。
3. 页面脚本会继续发起实时行情请求，用来补充持仓股、持仓债、以及指数的最新价格/涨跌幅。
4. 同类基金榜单、登录态、交易用户信息等是另外的 JSONP/JS 接口返回的，不属于净值主脚本本身，但页面会拿来渲染侧边栏和辅助模块。
5. 其余大量请求都是 CSS、图片、埋点、广告和通用脚本，不承载核心基金业务数据。

### 响应体开头示例

```javascript
/** * 测试数据 * @type {arry} */
/*2026-06-01 16:31:02*/
var ishb=false;
var fS_name = "中银创新医疗混合C";
var fS_code = "010500";
var fund_sourceRate="0.00";
var fund_Rate="0.00";
var fund_minsg="10";
var stockCodes=["06990116","09926116","6002761","01801116","6883311","3007650","6885061","6882351","09606116","0022940"];
var zqCodes = "0197851,0198271";
var stockCodesNew =["116.06990","116.09926","1.600276","116.01801","1.688331","0.300765","1.688506","1.688235","116.09606","0.002294"];
var zqCodesNew = "1.019785,1.019827";
var syl_1n="4.25";
var syl_6y="-16.17";
var syl_3y="-3.84";
var syl_1y="-9.01";
var Data_fundSharesPositions = [...];
var Data_netWorthTrend = [...];
var Data_ACWorthTrend = [...];
```

### 响应体顶层变量

根据 HAR 中抓到的完整响应，顶层变量共有 27 个：

```text
ishb
fS_name
fS_code
fund_sourceRate
fund_Rate
fund_minsg
stockCodes
zqCodes
stockCodesNew
zqCodesNew
syl_1n
syl_6y
syl_3y
syl_1y
Data_fundSharesPositions
Data_netWorthTrend
Data_ACWorthTrend
Data_grandTotal
Data_rateInSimilarType
Data_rateInSimilarPersent
Data_fluctuationScale
Data_holderStructure
Data_assetAllocation
Data_performanceEvaluation
Data_currentFundManager
Data_buySedemption
swithSameType
```

## 历史净值相关数据格式

### `Data_netWorthTrend`

```javascript
[
  {
    "x": 1603987200000,
    "y": 1.7885,
    "equityReturn": 0,
    "unitMoney": ""
  },
  {
    "x": 1604246400000,
    "y": 1.7867,
    "equityReturn": -0.1,
    "unitMoney": ""
  }
]
```

字段：

- `x`: 时间戳，毫秒
- `y`: 单位净值
- `equityReturn`: 当日涨跌幅，数值类型，不带 `%`
- `unitMoney`: 每份派送金，字符串，空字符串表示没有分红数据

### `Data_ACWorthTrend`

```javascript
[
  [1603987200000, 1.7885],
  [1604246400000, 1.7867]
]
```

字段：

- 第 1 个值: 时间戳，毫秒
- 第 2 个值: 累计净值

## 主脚本顶层变量的模块划分

`pingzhongdata/010500.js` 的 27 个变量可以按页面模块分成几组：

### 基础信息

- `ishb`: 布尔值，页面基础标识。
- `fS_name`: 基金名称。
- `fS_code`: 基金代码。
- `fund_sourceRate`: 原费率。
- `fund_Rate`: 现费率。
- `fund_minsg`: 最小申购金额。
- `stockCodes`: 持仓股票代码数组，HAR 中是 10 条。
- `zqCodes`: 持仓债券代码字符串。
- `stockCodesNew`: 持仓股票的新市场号数组，HAR 中是 10 条。
- `zqCodesNew`: 持仓债券的新市场号字符串。
- `syl_1n` / `syl_6y` / `syl_3y` / `syl_1y`: 近一年、近 6 个月、近 3 个月、近 1 个月收益率。

### 净值与收益走势

- `Data_fundSharesPositions`: 股票仓位测算图，HAR 中 18 个点，结构是 `[timestamp, positionPercent]`。
- `Data_netWorthTrend`: 单位净值走势，HAR 中 1355 个点，结构是 `{x, y, equityReturn, unitMoney}`。
- `Data_ACWorthTrend`: 累计净值走势，HAR 中 1355 个点，结构是 `[timestamp, accumulatedNav]`。
- `Data_grandTotal`: 三条对比线，名称分别是 `中银创新医疗混合C`、`同类平均`、`沪深300`，每条 119 个点。
- `Data_rateInSimilarType`: 同类排名走势，HAR 中 1289 个点，结构是 `{x, y, sc}`。
- `Data_rateInSimilarPersent`: 同类排名百分比，HAR 中 1289 个点，结构是 `[timestamp, percent]`。

### 规模、持有人和资产配置

- `Data_fluctuationScale`: 规模变动，5 个季度点，`series` 里包含 `y` 和 `mom`，其中 `mom` 表示较上期环比。
- `Data_holderStructure`: 持有人结构，4 个季度点，系列为 `机构持有比例`、`个人持有比例`、`内部持有比例`。
- `Data_assetAllocation`: 资产配置，4 个季度点，系列为 `股票占净比`、`债券占净比`、`现金占净比`、`净资产`。
- `Data_buySedemption`: 申购赎回，4 个季度点，系列为 `期间申购`、`期间赎回`、`总份额`。

### 评价、经理和同类榜单

- `Data_performanceEvaluation`: 业绩评价雷达图，包含 `avr`、`categories`、`dsc`、`data`。
- `Data_currentFundManager`: 当前基金经理数组，HAR 中只有 1 人，字段包含 `id`、`pic`、`name`、`star`、`workTime`、`fundSize`、`power`、`profit`。
- `swithSameType`: 同类型基金涨幅榜，5 组 × 5 条，元素格式是 `基金代码_基金名称_数值`。

## 其他数据接口

### 实时行情补充

页面用 `https://push2.eastmoney.com/api/qt/ulist.np/get` 做了 3 次 JSONP 拉取：

- 持仓股票：`secids=116.06990,116.09926,1.600276,1.688331...`，`fields=f3,f12,f14`。
  - 返回 `data.diff[]`，每条记录里最关键的是 `f3`（涨跌幅）、`f12`（代码）、`f14`（名称）。
  - 这部分用于把持仓股的实时涨跌幅和名称补到页面里。
- 持仓债券：`secids=1.019785,1.019827`，`fields=f3,f12,f14,f13`。
  - `f13` 是市场号，页面会把 `f12 + f13` 拼成完整代码。
  - 用于债券持仓的实时行情。
- 指数：`secids=1.000001,0.399001`，`fields=f2,f3,f4,f6,f12,f104,f105,f106`。
  - 用于上证指数和深证成指的实时点位、涨跌幅、涨跌额和成交额等信息。

### 同类基金列表

- `https://fund.eastmoney.com/data/FavorInfo_Pz.aspx?code=010500&n=13&dt=...`
- 响应不是 JSON，而是一组 `var fund_str_pz_XXXX="基金代码,基金名称,单位净值,涨跌幅,类型码";` 形式的变量。
- HAR 中实际返回了 13 条记录，用于页面里的同类基金/排行模块。

### 登录和交易状态

- `https://sso.1234567.com.cn/FundTradeLoginState.aspx?lt=&v=...`
- `https://api.fund.eastmoney.com/Trade/GetTradeUserInfo?callback=...`
- 返回的 `customer` 对象字段包括 `CustomerNo`、`CustomerName`、`VipLevel`、`LToken`、`IsVisitor`、`Risk`、`SurveyDay`、`IsAuditNeedPop`。
- 这份 HAR 里这些字段都是空值或默认值，说明抓包时是访客态。

### 其他非核心请求

- `fund.eastmoney.com/data/js/fundpcappad.js` 返回的是空广告数据 `funcInitAppAd({"Data":[],...})`。
- `same.eastmoney.com`、`bdstatics.eastmoney.com`、`counter1.1234567.com.cn`、`anonflow2.eastmoney.com` 等主要是埋点、统计和通用脚本。
- 它们会出现在 HAR 里，但不影响基金核心数据的获取。
- 第 2 个值: 累计净值
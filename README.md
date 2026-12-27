# 远行 Roam · AI 旅行助手

微信小程序和网页共用一套代码的旅行助手，支持流式聊天、工具进度、历史会话，以及本地收藏、旅行偏好和行程草稿。系统架构参考 [Jevon-Zhong/agent-trip-planner](https://github.com/Jevon-Zhong/agent-trip-planner)。

当前主入口为 `miniapp/`（小程序与网页），后端为 `backend/`。Expo 移动端及独立移动端预览已删除。已有 Taro + React 页面继续使用，后端采用 FastAPI、WebSocket、LangGraph、SQLAlchemy 和 PostgreSQL，本地开发兼容 SQLite。

本项目在 [aymen-000/travel_agent](https://github.com/aymen-000/travel_agent) 的基础上开发，微信小程序架构与对话交互参考 [Jevon-Zhong/agent-trip-planner](https://github.com/Jevon-Zhong/agent-trip-planner)。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| `miniapp/src/pages` | 助手、行程、收藏、我的 |
| `miniapp/src/domain` | 小程序业务逻辑与数据类型 |
| `miniapp/src/stores` | 页面状态与动作 |
| `miniapp/src/services` | 微信平台适配、聊天与历史接口 |
| `backend/app/api`、`schemas` | HTTP / WebSocket 接口与参数校验 |
| `backend/app/services` | 聊天生命周期、上下文、取消和恢复 |
| `backend/app/graphs` | LangGraph 规划、专业助手和最终回复 |
| `backend/app/repositories`、`models` | 会话仓库与数据表 |
| `backend/app/core`、`tools` | 模型、数据库配置和只读工具目录 |
| `src/tools` | 原项目旅行查询工具，按需复用 |

分层和参考项目差异见 [架构说明](docs/architecture.md)，微信导入及真机操作见 [小程序说明](miniapp/README.md)。

## 用 Docker 启动（推荐）

安装并启动 Docker，把 `.env.chat.example` 复制为 `.env`，填好模型与百度地图配置，再设置一个数据库密码：

```sh
echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)" >> .env
docker compose up -d --build
```

打开 <http://localhost:8088> 使用网页版。`web` 提供页面并转发接口，`api` 是后端（<http://localhost:8000>），`postgres` 保存对话，`railway` 查询火车票、`fliggy` 查询机票和酒店，这两个只有 `api` 能访问；密钥只传给用到它的容器，不写进镜像。

| 命令 | 用途 |
| --- | --- |
| `docker compose logs -f api` | 查看后端日志 |
| `docker compose down` | 停止，保留数据 |
| `docker compose run --rm miniapp-build` | 不装 Node.js 也能编译小程序到 `miniapp/dist` |
| `docker compose -f compose.test.yaml run --rm --build tests` | 用一次性 PostgreSQL 跑全部后端测试 |

端口默认只允许本机访问。手机局域网调试时在 `.env` 设置 `ROAM_BIND=0.0.0.0`；端口冲突时设置 `ROAM_WEB_PORT`、`ROAM_PORT` 或 `POSTGRES_PORT`。对外部署前请在前面加 HTTPS。修改 `POSTGRES_PASSWORD` 不会改变已初始化数据库的密码。

网页版开发：在 `miniapp` 目录运行 `npm run build:web`，产物在 `miniapp/dist-web`，默认访问同一域名下的 `/api`；后端在其他地址时用 `ROAM_API_URL` 指定。网页没有微信地图组件，行程地图用真实坐标画示意图，地点可跳转到百度地图。

## 运行微信小程序

需要 Node.js 20+。在仓库根目录执行：

```sh
cd miniapp
npm ci
npm run build:weapp
```

模拟器开发可导入 `miniapp` 或仓库根目录，两者都加载 `miniapp/dist/`。真机预览可通过 `ROAM_APP_ID` 和 `ROAM_API_URL` 生成独立工程，再导入 `miniapp/build/weapp-preview`。真实 AppID 只写入本地产物。

默认进入「真实服务」。本地开发构建连接 `http://127.0.0.1:8000`；真机内测可在构建时指定 HTTPS 后端地址，新安装无需手动配置。已有用户可在「我的 → 旅行服务」选择「恢复本版本默认地址」并保存。详见[真机构建说明](miniapp/README.md#真机构建)。

## 运行聊天后端

需要 Python 3.11+。在仓库根目录执行：

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements-miniapp.txt
.venv/bin/python -m backend.app
```

首次使用时将 `.env.chat.example` 复制为 `.env` 并填写自己的配置；已有 `.env` 时合并所需配置，保留原密钥。

启动入口默认监听 `0.0.0.0:8000`，沿用原来的端口。需要调整时使用 `--host`、`--port` 参数；原 Uvicorn 启动命令仍可使用。

- 大模型：配置 `TRAVEL_API_KEY` 或 `DASHSCOPE_API_KEY`，模型默认 `qwen-plus`。可用 `TRAVEL_API_BASE` 指定兼容服务。使用 Together 时移除该 base 并按模板配置。
- 百度地图：填写**服务端类型** `BAIDU_MAP_AK`。`BAIDU_MAP_TRANSPORT=mcp` 使用百度托管的 Streamable HTTP，后端发现工具后加入 LangGraph；`webapi` 切回原来的直接 API 工具。未设置 transport 的旧配置继续使用 Web API。MCP 只传 AK；`BAIDU_MAP_SK` 仅用于直接 Web API 的 SN 校验。地点信息不能代替房态或实时预订报价。
- 机票和酒店：使用飞猪查询，不能下单。Docker 启动时自动可用，无需密钥；此时为体验模式，机票有具体价格，酒店只有“300–399 元”这样的区间。在 `.env` 填写自己申请的 `FLYAI_API_KEY` 后重启，可使用飞猪的正式服务。直接在本机运行后端时，先在 `fliggy-cli/` 执行 `npm ci --ignore-scripts && PORT=8098 node server.mjs`，再设置 `FLIGGY_URL=http://127.0.0.1:8098`。
- Amadeus（可选）：原有工具需要 `AMADEUS_CLIENT_ID`、`AMADEUS_CLIENT_SECRET`，只有两项都填写时才加入聊天工具集。Amadeus 官网已有旧 Self-Service 门户停用提示，新接入应先核实供应商准入。未配置时助手明确说明无法查询，不尝试空凭据请求。
- 火车票：查询车次、时刻、票价、余票、中转和经停站，不能购票。Docker 启动时自动可用。直接在本机运行后端时，先执行 `npx -y 12306-mcp@0.3.11 --port 8099`，再设置 `RAILWAY_MCP_URL=http://127.0.0.1:8099/mcp`；留空则关闭该功能。
- PostgreSQL：设置 `DATABASE_URL=postgresql+psycopg://用户名:密码@主机:5432/数据库名`。密码中的特殊字符需 URL 编码。
- 本地数据库：不设置 `DATABASE_URL` 时使用 `.data/chat.sqlite3`；可用 `TRAVEL_CHAT_DB` 改路径。已有本地会话仍可读取。

### 飞猪机票与酒店

使用飞猪官方命令行工具 [@fly-ai/flyai-cli](https://www.npmjs.com/package/@fly-ai/flyai-cli)（MIT），版本锁定在 `fliggy-cli/package-lock.json`。它的代码经过混淆，无法逐行审查，因此放在单独的容器里：不接触数据库和其他密钥，文件系统只读，只开放机票和酒店两种查询。

`services/fliggy.py` 处理以下情况：

- 城市名有误时，飞猪会返回别的城市的航班；这里核对出发和到达城市，不符的不展示。
- 体验模式的酒店价格是“¥3xx”，按区间处理，不当作准确价格。
- 按景点筛选酒店不准确，因此把写明靠近该景点的排在前面。
- 回答中的航班号、时刻和价格会与查询结果逐项核对。

对外商用前请先确认飞猪开放平台的使用条款与推广规则。

### 火车票查询说明

使用开源项目 [Joooook/12306-mcp](https://github.com/Joooook/12306-mcp)（MIT，免费、无需密钥），版本与依赖锁定在 `railway-mcp/package-lock.json`。它不是 12306 官方服务，而是访问 12306 网站的公开查询接口：接口变化时可能失效，请求过多可能被限流，对外商用前请确认数据使用条款。

后端没有把它的 8 个工具直接交给模型，而是由 `services/railway.py` 包成“查车票”“查经停站”两个工具，并处理以下情况：

- 部分动车组的车次以 K、T 开头，因此按席别而不是字母判断高铁和动车。
- 上游把错误当作普通文字返回，把缺失的票价写成 0 元，这里都会识别出来。
- “武汉”表示全城车站，“武汉站”只表示该站；到站与出发站不同的中转会提醒换站。
- 用户和旅行偏好都没有提到出发地时先询问，不替用户猜。
- 相同查询缓存 60 秒，请求间隔至少 0.6 秒；连接卡住时重试一次。
- 票价区间和往返合计由程序计算。回答里的车次、时刻、票价会逐项与该车次的查询结果核对，不一致的改为“待确认”。

### 只用 Docker 运行数据库

后端直接在本机运行时，可以单独执行 `docker compose up -d postgres`，再把 `DATABASE_URL` 指向 `127.0.0.1:5432`。切换数据库不会自动搬迁已有 SQLite 会话。

手机上的 `127.0.0.1` 或 `localhost` 指手机自己。局域网调试可在「我的 → 旅行服务」手动设置电脑地址；体验版使用可访问的 HTTPS 服务，并在微信后台配置 HTTPS 请求域名和 WSS 聊天域名。

「行程 → 地点地图」可按城市和关键词查询并显示地点。该入口由后端调用百度地点检索 Web API 和官方坐标转换 API，将 BD-09 转换为微信地图使用的 GCJ-02；转换失败时不显示未经转换的坐标。服务端 AK 需要开通这两项服务，使用 SN 校验时还需配置 SK。该入口独立于 MCP。AI 回复和已保存行程另支持按天地图、同名地点确认、步行/驾车/公交路线与分段重试；路线也需要开通对应 Web API 权限。

### 百度 MCP 配置与自检

在[百度地图控制台](https://lbsyun.baidu.com/apiconsole/key)新建服务端应用，启用 `MCP(SSE)` 及地点、地理编码、行政区划、国内天气、路线等需要的查询服务。小程序类型 AK 不能代替服务端 AK。按控制台说明配置合理的请求校验和白名单；保留应用现有安全限制，不使用全网白名单来绕过校验。

```dotenv
BAIDU_MAP_AK=你的服务端AK
BAIDU_MAP_TRANSPORT=mcp
```

后端自动拼接官方地址 `https://mcp.map.baidu.com/mcp?ak=...`，密钥不写进小程序。修改 `.env` 后重启后端。连接及一次天气查询可以分别检查：

```sh
.venv/bin/python -m backend.app.check_mcp
.venv/bin/python -m backend.app.check_mcp --district-id 420106
```

工具列表可读取不代表业务鉴权通过，必须以实际工具返回数据为准。若百度返回“自动开通 MCP（SSE）服务失败”，在控制台检查该 AK 的服务状态；若已启用仍开通超时，应向百度排查开通状态，不重复消耗模型调用。代码仅加载只读查询工具。百度目前提供 14 个工具，已接入 11 个：地点检索、多维检索（“适合拍照、能带孩子”这类模糊需求）、地点详情、路线、批量算路、天气、路况、行政区划、地理编码、逆地理编码和坐标转换。未开放的 3 个是有意为之：`map_mark` 会把行程上传成公开分享页，`map_uri` 用于唤起外部应用，`map_ip_location` 定位到的是服务器而不是用户。

返回内容先由 `services/mcp_results.py` 精简再交给模型：公交路线原始数据可超过 60 KB，以前会被截断，导致距离、耗时和票价全部无法核对。

官方说明：[百度 MCP 快速开始](https://lbs.baidu.com/docs/ai?title=mcpserver/quickstart)。

## 聊天接口

| 接口 | 用途 |
| --- | --- |
| `POST /api/v1/chat/devices` | 创建当前安装的访问凭证 |
| `WS /api/v1/chat/ws` | 流式聊天与公开工具进度 |
| `GET /api/v1/chat/conversations?agent=team` | 当前安装的会话列表 |
| `GET /api/v1/chat/conversations/{id}` | 会话内容 |
| `DELETE /api/v1/chat/conversations/{id}` | 删除会话 |
| `POST /api/v1/map/places` | 查询地点并转换为小程序地图坐标 |
| `POST /api/v1/map/resolve` | 批量查询当天地点，保留候选与部分错误 |
| `POST /api/v1/map/routes` | 查询真实 GCJ-02 路径，可只重试指定路段 |
| `POST /api/v1/trips/adjust-day` | 为选中的单日活动生成替换建议，由小程序预览后保存 |
| `POST /api/v1/chat/requests/{id}/cancel` | 断线时仍可停止当前安装的请求 |

历史接口使用 Bearer 凭证；WebSocket 首条 `start` 消息携带凭证。事件包括 `accepted/status/delta/final/artifact/done/error/cancelled` 和心跳。业务事件携带递增 `seq`；断线重连使用相同请求编号与 `after_seq` 补发遗漏事件，已完成结果从数据库回放。主动停止才取消任务；进程重启后的未完成任务会明确提示中断。部署当前使用单个 Uvicorn worker。详见[行程地图与异常恢复](docs/map-and-resilience.md)。

小程序通过聊天服务访问旅行助手。

## 验证

```sh
cd miniapp
npm test
npm run typecheck
npm run build:weapp
npm run check:dist
npm run check:runtime
```

后端测试在仓库根目录执行，测试依赖另装：

```sh
.venv/bin/python -m pip install pytest pytest-asyncio httpx pgserver==0.1.4
.venv/bin/python -m pytest -q tests/test_chat_api.py tests/test_chat_runner.py tests/test_chat_storage.py tests/test_baidu_maps.py tests/test_baidu_mcp.py tests/test_chat_resilience.py tests/test_itinerary_map.py tests/test_mcp_results.py tests/test_railway.py tests/test_fliggy.py
```

`pgserver` 仅提供临时 PostgreSQL 测试实例所需的二进制，不访问用户数据库，也不属于生产运行依赖。未安装、平台不适用或主机沙箱禁止创建共享内存时，实际 PostgreSQL 测试会明确跳过。测试涵盖连接协议、所有权、取消、重试、旧 SQLite 兼容和数据库并发。用 `compose.test.yaml` 可以在容器里完成真实 PostgreSQL 验证。

百度地图鉴权排查：220 表示 Referer 校验失败，后端应新建服务端类型 AK；210 表示服务器出口 IP 未通过应用白名单校验；211 表示 SN 校验失败，检查 SK；240 表示尚未启用对应 API。日志和公开工具错误不会显示带 AK 的请求 URL。

当前身份按小程序安装隔离，尚未接入微信账号登录或跨设备同步。百度 MCP 已接入后端工具目录，业务查询仍取决于应用权限、服务开通与网络。地点地图支持手动检索、按天行程地点和真实路线；路线失败时保留地点与成功路段。语音尚未接入。手机微信效果需要独立验证；自动化页面挂载不能替代真机检查。


在「行程 → 地点地图」按城市和关键词搜索，核对地址后点「加入行程」即可选择日期，无需先收藏。当天已有该地点时，可以直接查看当天安排。日期、预算、出行备注及复制分享的操作见[行程信息与地点收藏](docs/trip-and-place-workflows.md)。

"""火车票查询：12306 返回数据的处理、缺少出发地的保护，以及车次时刻票价核对。"""
import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
import json
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.tools import ToolException

from backend.app.graphs import travel
from backend.app.services import railway
from backend.app.services.evidence import clean_tool_text, query_receipts
from backend.app.services.grounding import guard_answer
from backend.app.services.railway import Railway, fare_summary
from backend.app.tools.catalog import tools_for

NOW = datetime(2026, 12, 27, 12, tzinfo=ZoneInfo('Asia/Shanghai'))
DAY = (datetime.now(ZoneInfo('Asia/Shanghai')) + timedelta(days=2)).strftime('%Y-%m-%d')


def row(code='K2198', start='06:43', end='11:12', lishi='04:29', seats=(('一等座', '有', 471), ('二等座', '5', 295)), origin='汉口', target='杭州东'):
    return {'start_train_code': code, 'start_time': start, 'arrive_time': end, 'lishi': lishi, 'start_date': DAY, 'arrive_date': DAY,
            'from_station': origin, 'to_station': target, 'prices': [{'seat_name': name, 'num': count, 'price': price} for name, count, price in seats]}


def service(replies, calls=None):
    class Session:
        async def call_tool(self, name, arguments):
            if calls is not None:
                calls.append((name, arguments))
            reply = replies[name]
            text = reply if isinstance(reply, str) else json.dumps(reply, ensure_ascii=False)
            return SimpleNamespace(isError=False, content=[SimpleNamespace(type='text', text=text)])

    @asynccontextmanager
    async def session():
        yield Session()
    return Railway('http://railway.invalid/mcp', session)


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    monkeypatch.setattr(Railway, '_cache', {})
    monkeypatch.setattr(railway, 'MIN_INTERVAL', 0)


def tickets(replies, *args, calls=None, **options):
    return asyncio.run(service(replies, calls).tickets(DAY, *args, **options))['data']


def test_emu_is_recognised_by_seats_because_some_carry_k_or_t_numbers():
    slow = row('Z55', seats=(('硬卧', '4', 611), ('硬座', '无', 362)))
    data = tickets({'get-tickets': [row(), slow]}, '武汉', '杭州', high_speed_only=True)
    assert [train['name'] for train in data['trains']] == ['K2198']
    assert data['trains'][0]['type'] == '动车组' and data['trains'][0]['duration_seconds'] == 16140


def test_missing_price_is_not_free_and_counts_are_readable():
    data = tickets({'get-tickets': [row(seats=(('商务座', '5', 0), ('一等座', '无', 600), ('二等座', '有', 375), ('无座', '--', 375)))]}, '武汉', '杭州')
    assert data['trains'][0]['seats'] == [{'seat': '商务座', 'remaining': '剩 5 张'}, {'seat': '一等座', 'remaining': '已售完', 'price': 600},
                                          {'seat': '二等座', 'remaining': '有票', 'price': 375}, {'seat': '无座', 'remaining': '待确认', 'price': 375}]


@pytest.mark.parametrize(('origin', 'name', 'scope'), [('武汉', '武汉', 'auto'), ('武汉市', '武汉', 'auto'), ('武汉站', '武汉', 'exact')])
def test_city_and_station_names_are_searched_as_the_user_meant(origin, name, scope):
    calls = []
    tickets({'get-tickets': [row()]}, origin, '杭州', calls=calls)
    assert (calls[0][1]['fromStation'], calls[0][1]['fromScope']) == (name, scope)


def test_without_a_direct_train_transfers_warn_about_changing_station():
    trip = {'lishi': '03:44', 'ticketList': [row('G301', target='长沙南'), row('G2446', origin='长沙', target='张家界西')]}
    data = tickets({'get-tickets': [], 'get-interline-tickets': [trip]}, '武汉', '张家界')
    assert data['direct'] is False
    assert '长沙南站前往长沙站' in data['transfers'][0]['station_change']


@pytest.mark.parametrize(('text', 'message'), [
    ('Error: Departure or arrival station not found.', '没有找到该车站'),
    ('Error: The date cannot be earlier than today.', '不能早于今天'),
    ('所选日期的车票可能尚未开售，预计于2027-05-19开售', '预计 2027-05-19 开售'),
    ('<html>private upstream detail</html>', '暂时没有返回可用结果')])
def test_plain_text_errors_are_failures_not_results(text, message):
    with pytest.raises(ToolException) as caught:
        tickets({'get-tickets': text}, '武汉', '杭州')
    assert message in str(caught.value) and 'private' not in str(caught.value)


def test_long_lists_cover_the_day_and_keep_the_fastest_and_cheapest():
    rows = [row(f'G{100 + hour}', f'{hour:02}:00', f'{hour + 4:02}:00', '04:00') for hour in range(6, 20)] * 2
    rows[3] = row('G900', '09:10', '12:10', '03:00')
    rows[20] = row('G901', '12:20', '17:20', '05:00', seats=(('二等座', '有', 99),))
    data = tickets({'get-tickets': rows}, '武汉', '杭州')
    names = [train['name'] for train in data['trains']]
    assert data['total'] == 28 and len(names) <= 10 and {'G900', 'G901'} <= set(names)
    assert data['trains'][0]['departure'] == '06:00' and data['trains'][-1]['departure'] == '19:00'


def test_same_query_is_cached_briefly():
    calls, client = [], None
    client = service({'get-tickets': [row()]}, calls)
    async def twice():
        await client.tickets(DAY, '武汉', '杭州')
        await client.tickets(DAY, '武汉市', '杭州')
    asyncio.run(twice())
    assert len(calls) == 1


def sources():
    data = tickets({'get-tickets': [row(), row('G684', '08:31', '12:08', '03:37', (('二等座', '有', 376),))]}, '武汉', '杭州')
    return query_receipts(['12306：查询车票 的工具返回：\n' + clean_tool_text(json.dumps({'source': '12306 余票查询', 'data': data}, ensure_ascii=False))], NOW)


def test_true_ticket_details_survive():
    text = ('| 车次 | 出发 | 到达 | 历时 | 二等座 |\n|---|---|---|---|---|\n| K2198 | 汉口 06:43 | 杭州东 11:12 | 4小时29分 | 295元 |\n'
            '推荐 G684，08:31 → 12:08，历时3小时37分钟，二等座¥376。')
    answer, notes = guard_answer(text, sources(), NOW)
    assert '待确认' not in answer and not notes


def test_fares_below_their_train_are_checked_against_that_train():
    text = '*   **第一程：** G684 | 武汉 08:31 → 杭州东 12:08\n    *   二等座 376元 [有票]\n\n晚餐人均376元'
    lines = guard_answer(text, sources(), NOW)[0].splitlines()
    assert '376元' in lines[1] and '待确认' not in lines[1]
    assert '费用待确认' in lines[3], 'the next paragraph is no longer about the train'
    borrowed = guard_answer('G684 08:31 → 12:08\n- 二等座 295元', sources(), NOW)[0]
    assert '费用待确认' in borrowed


def test_an_unsupported_range_is_replaced_as_a_whole():
    assert guard_answer('打车约需40-60分钟。', [], NOW)[0] == '打车约需耗时待确认。'


@pytest.mark.parametrize(('text', 'message'), [
    ('可乘 G9999 前往。', '车次待确认'), ('G684 09:31 → 12:08', '时刻待确认'), ('| G684 | 07:15 | 12:08 |', '时刻待确认'),
    ('G684 二等座 295元', '费用待确认'), ('| **G684** | ¥295 |', '费用待确认'), ('G684 二等座 ¥1,376', '费用待确认'), ('G684 历时4小时29分', '耗时待确认')])
def test_wrong_or_borrowed_ticket_details_are_removed(text, message):
    assert message in guard_answer(text, sources(), NOW)[0]


def test_roads_terminals_and_ordinary_times_are_left_alone():
    text = '沿G318国道自驾，或在T3航站楼、K11逛逛。9:00从酒店出发，步行去车站。'
    assert guard_answer(text, sources(), NOW)[0] == text


class Model:
    def __init__(self, replies):
        self.replies = replies

    def bind_tools(self, *_, **__):
        return self

    def with_config(self, **_):
        return self

    async def ainvoke(self, *_, **__):
        return self.replies.pop(0)


@pytest.mark.asyncio
@pytest.mark.parametrize(('query', 'answered'), [('后天从武汉去杭州的高铁', True), ('后天去杭州的高铁', False),
                                                 ('后天去杭州的高铁\n\n[旅行偏好仅供参考]\n武汉出发', True)])
async def test_departure_city_must_come_from_the_user(monkeypatch, query, answered):
    monkeypatch.setenv('RAILWAY_MCP_URL', 'http://railway.invalid/mcp')
    async def find(self, *_, **__):
        return Railway._wrap({'direct': True, 'trains': [railway._train(row())]}, 'now')
    monkeypatch.setattr(Railway, 'tickets', find)
    call = AIMessage(content='', tool_calls=[{'id': '1', 'name': 'search_train_tickets', 'args': {'date': DAY, 'origin': '武汉', 'destination': '杭州'}}])
    again = call.model_copy(update={'id': None, 'tool_calls': [{**call.tool_calls[0], 'id': '2'}]})
    model = Model([call, AIMessage(content='可乘 K2198。')] if answered else [call, again])
    result = await travel.build_graph('team', lambda _: model).ainvoke({'messages': [HumanMessage(content=query)]})
    assert ('K2198' in result['response']) is answered
    if not answered:
        assert '从哪个城市出发' in result['response']


def test_railway_tools_appear_only_when_configured(monkeypatch):
    monkeypatch.delenv('RAILWAY_MCP_URL', raising=False)
    assert {tool.name for tool in tools_for('trains')} == {'travel_services_status'}
    monkeypatch.setenv('RAILWAY_MCP_URL', 'http://railway:8080/mcp')
    assert {tool.name for tool in tools_for('trains')} == {'travel_services_status', 'search_train_tickets', 'get_train_stops'}
    assert 'search_train_tickets' not in {tool.name for tool in tools_for('destinations')}


@pytest.mark.asyncio
async def test_one_failed_repeat_keeps_the_plan_and_reports_the_gap(monkeypatch):
    monkeypatch.setenv('RAILWAY_MCP_URL', 'http://railway.invalid/mcp')
    async def find(self, day, origin, *_, **__):
        if origin == '杭州':
            raise ToolException('火车票查询超时')
        return Railway._wrap({'direct': True, 'trains': [railway._train(row())]}, 'now')
    monkeypatch.setattr(Railway, 'tickets', find)
    trips = [{'id': name, 'name': 'search_train_tickets', 'args': {'date': DAY, 'origin': name, 'destination': other}} for name, other in (('武汉', '杭州'), ('杭州', '武汉'))]
    model = Model([AIMessage(content='', tool_calls=trips), AIMessage(content='去程可乘 K2198。')])
    result = await travel.build_graph('team', lambda _: model).ainvoke({'messages': [HumanMessage(content='武汉和杭州往返高铁')]})
    assert result['response'].startswith('去程可乘 K2198。') and '另有部分查询未完成' in result['response'] and '超时' in result['response']


def test_sale_date_is_answered_directly():
    failure = {'label': '12306：查询车票', 'message': '所选日期的车票尚未开售，预计 2027-03-06 开售'}
    assert travel.partial_answer([], [failure, failure]) == failure['message'] + '。'


def test_round_trip_total_is_added_by_code_and_a_wrong_total_is_removed():
    def result(origin, target, fares):
        data = tickets({'get-tickets': [row(code, seats=(('二等座', '有', price), ('一等座', '无', 900))) for code, price in fares]}, origin, target)
        return '12306：查询车票 的工具返回：\n' + json.dumps({'source': '12306 余票查询', 'data': data}, ensure_ascii=False)
    evidence = [result('武汉', '上海', [('G684', 376), ('G700', 418)]), result('上海', '武汉', [('G682', 353), ('G690', 400)])]
    summary = fare_summary(evidence)
    rows = json.loads(summary.split('\n', 1)[1])['data']['fare_summary']
    assert rows[-1]['price_lowest'] == 729 and rows[-1]['price_highest'] == 818 and rows[-1]['seat_type'] == '二等座'
    assert not any(item['seat_type'] == '一等座' for item in rows), 'sold-out seats are not a price anyone can pay'
    receipts = query_receipts([*evidence, summary], NOW)
    assert guard_answer('二等座往返合计约 729-818元，单程 376元起。', receipts, NOW)[0].startswith('二等座往返合计约 729-818元，单程 376元起')
    assert '费用待确认' in guard_answer('二等座往返合计约 650-818元。', receipts, NOW)[0]
    line = '二等座：价格区间 353元 - 418元，例如 G684 二等座 376元'
    assert '待确认' not in guard_answer(line, receipts, NOW)[0]
    assert '待确认' not in guard_answer(line + ' [E3]', receipts, NOW)[0], 'citing only the summary keeps the example train'
    assert '费用待确认' in guard_answer('G684 二等座 418元', receipts, NOW)[0], 'another train’s fare is still rejected'
    assert fare_summary(['地点 的工具返回：\n{}']) is None


def test_short_duration_notation_and_all_day_opening():
    assert '4小时29分' in guard_answer('K2198 历时4h29m', sources(), NOW)[0]
    assert guard_answer('公园24小时开放。', [], NOW)[0] == '公园24小时开放。'


@pytest.mark.parametrize(('failures', 'succeeds'), [(1, True), (2, False)])
def test_a_hanging_connection_is_retried_once(failures, succeeds):
    attempts = []
    class Session:
        async def call_tool(self, *_):
            attempts.append(1)
            if len(attempts) <= failures:
                raise ConnectionError('https://private.invalid/')
            return SimpleNamespace(isError=False, content=[SimpleNamespace(type='text', text=json.dumps([row()]))])

    @asynccontextmanager
    async def session():
        yield Session()
    query = Railway('http://railway.invalid/mcp', session).tickets(DAY, '武汉', '杭州')
    if succeeds:
        assert asyncio.run(query)['data']['total'] == 1
    else:
        with pytest.raises(ToolException, match='无法连接') as caught:
            asyncio.run(query)
        assert 'private' not in str(caught.value)
    assert len(attempts) == 2


def test_unknown_station_is_not_retried():
    calls = []
    with pytest.raises(ToolException):
        tickets({'get-tickets': 'Error: Departure or arrival station not found.'}, '火星', '杭州', calls=calls)
    assert len(calls) == 1


def test_price_column_without_units_is_still_checked():
    table = '| 席别 | 单程价格 (CNY) | 往返总价 |\n|---|---|---|\n| 二等座 | 376 | **约 752 - 990** |'
    line = guard_answer('G684\n\n' + table, sources(), NOW)[0].splitlines()[-1]
    assert '752' not in line and '990' not in line

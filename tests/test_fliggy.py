"""飞猪机票与酒店：错误城市的航班、打码价格、往返价格，以及航班号和时刻核对。"""
import asyncio
from datetime import datetime, timedelta
import json
from zoneinfo import ZoneInfo

import httpx
import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.tools import ToolException

from backend.app.graphs import travel
from backend.app.services import fliggy
from backend.app.services.evidence import clean_tool_text, query_receipts
from backend.app.services.fliggy import Fliggy, _hotel_price
from backend.app.services.grounding import guard_answer
from backend.app.tools.catalog import tools_for

NOW = datetime.now(ZoneInfo('Asia/Shanghai'))
DAY, BACK = ((NOW + timedelta(days=days)).strftime('%Y-%m-%d') for days in (3, 6))


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    monkeypatch.setattr(Fliggy, '_cache', {})
    monkeypatch.setattr(fliggy, 'MIN_INTERVAL', 0)


def segment(number='CZ8410', start='武汉', end='三亚', day=DAY, depart='07:55', arrive='10:40', kind='飞机'):
    return {'marketingTransportNo': number, 'marketingTransportName': '新海航|南航', 'transportType': kind, 'seatClassName': '经济舱', 'duration': '165',
            'depCityName': start, 'depStationName': '天河国际机场', 'depStationShortName': '天河', 'depTerm': 'T3', 'depDateTime': f'{day} {depart}:00',
            'arrCityName': end, 'arrStationName': '凤凰国际机场', 'arrStationShortName': '凤凰', 'arrTerm': 'T1', 'arrDateTime': f'{day} {arrive}:00'}


def offer(*journeys, price='550.00'):
    return {'ticketPrice': price, 'journeys': [{'segments': list(journey)} for journey in journeys]}


def service(items, requests=None, status=0, code=200, message=''):
    def respond(request):
        if requests is not None:
            requests.append(json.loads(request.content))
        return httpx.Response(code, json={'status': status, 'message': message, 'data': {'itemList': items}})
    return Fliggy('http://fliggy.invalid', httpx.MockTransport(respond))


def flights(items, *args, requests=None, **options):
    return asyncio.run(service(items, requests).flights(DAY, *args, **options))


def test_flights_from_another_city_are_never_shown():
    other = offer([segment('JD5766', start='长沙')])
    assert [item['name'] for item in flights([other, offer([segment()])], '武汉市', '三亚')['data']['flights']] == ['CZ8410']
    with pytest.raises(ToolException, match='没有找到该出发或到达城市'):
        flights([other], '火星', '三亚')


def test_round_trip_price_is_a_total_and_trains_are_not_flights():
    trip = offer([segment()], [segment('CZ6513', '三亚', '武汉', BACK)], price='870.00')
    requests = []
    data = flights([trip, offer([segment()]), offer([segment('G100', kind='火车')])], '武汉', '三亚', return_day=BACK, requests=requests)['data']
    assert requests[0]['back-date'] == BACK and len(data['flights']) == 1
    assert (data['flights'][0]['price'], data['flights'][0]['price_covers'], data['flights'][0]['inbound'][0]['flight_no']) == (870, '往返合计', 'CZ6513')


def test_airport_names_and_transfers_are_understood():
    legs = [segment('9C6718', end='兰州'), segment('9C6845', '兰州', '喀什')]
    option = flights([offer(legs)], '天河机场', '喀什')['data']['flights'][0]
    assert option['transfers'] == 1 and option['outbound'][1]['airline'] == '南航'


@pytest.mark.parametrize(('text', 'expected'), [('¥3xx', (300, 399)), ('¥1xxx', (1000, 1999)), ('¥268', 268), ('¥xxx', None), (None, None)])
def test_masked_hotel_price_is_a_range_not_a_quote(text, expected):
    price = _hotel_price(text)
    if isinstance(expected, tuple):
        assert (price['price_lowest'], price['price_highest']) == expected and 'price' not in price
    else:
        assert price.get('price') == expected


@pytest.mark.parametrize(('options', 'message'), [
    ({'status': 1, 'message': '出发日期depDate已过期'}, '日期已过期'), ({'code': 502}, '暂时没有返回可用结果'), ({'code': 400}, '参数有误')])
def test_failures_are_explained_without_upstream_text(options, message):
    with pytest.raises(ToolException, match=message) as caught:
        asyncio.run(service([], **options).flights(DAY, '武汉', '三亚'))
    assert 'depDate' not in str(caught.value)


def test_past_and_reversed_dates_never_reach_the_provider():
    requests = []
    client = service([], requests)
    for call in (client.flights('2020-01-01', '武汉', '三亚'), client.flights(DAY, '武汉', '三亚', '2020-01-01'), client.hotels('三亚', BACK, DAY)):
        with pytest.raises(ToolException, match='参数有误'):
            asyncio.run(call)
    assert not requests


def receipts():
    result = flights([offer([segment()]), offer([segment('MU2527', depart='19:10', arrive='22:05')], price='600.00')], '武汉', '三亚')
    return query_receipts(['飞猪：查询航班 的工具返回：\n' + clean_tool_text(json.dumps(result, ensure_ascii=False))], NOW)


def test_flight_details_are_checked_against_their_own_flight():
    row = '| CZ8410 | 武汉天河T3 07:55 | 三亚凤凰T1 10:40 | 2小时45分 | 550元 |'
    assert '待确认' not in guard_answer(row, receipts(), NOW)[0]
    assert '航班待确认' in guard_answer('推荐 CA1234。', receipts(), NOW)[0]
    assert '时刻待确认' in guard_answer('CZ8410 08:55 → 10:40', receipts(), NOW)[0]
    assert '费用待确认' in guard_answer('CZ8410 票价600元', receipts(), NOW)[0]


@pytest.mark.asyncio
@pytest.mark.parametrize(('query', 'asked'), [('后天从武汉飞三亚的航班', False), ('后天飞三亚的航班', True)])
async def test_departure_city_is_asked_for_instead_of_invented(monkeypatch, query, asked):
    monkeypatch.setenv('FLIGGY_URL', 'http://fliggy.invalid')
    async def find(self, *_, **__):
        return Fliggy._wrap({'flights': [{'name': 'CZ8410', 'price': 550, 'price_covers': '单程', 'outbound': [fliggy._leg(segment())]}]}, 'now', '')
    monkeypatch.setattr(Fliggy, 'flights', find)
    def call(number):
        return AIMessage(content='', tool_calls=[{'id': number, 'name': 'search_fliggy_flights', 'args': {'date': DAY, 'origin': '武汉', 'destination': '三亚'}}])
    class Model:
        replies = [call('1'), call('2') if asked else AIMessage(content='推荐 CZ8410。')]
        def bind_tools(self, *_, **__):
            return self
        def with_config(self, **_):
            return self
        async def ainvoke(self, *_, **__):
            return self.replies.pop(0)
    result = await travel.build_graph('flights', lambda _: Model()).ainvoke({'messages': [HumanMessage(content=query)]})
    assert result['response'] == ('请告诉我从哪个城市出发，我再帮你查询。' if asked else '推荐 CZ8410。')


def test_tools_follow_configuration(monkeypatch):
    monkeypatch.delenv('FLIGGY_URL', raising=False)
    assert 'search_fliggy_flights' not in {tool.name for tool in tools_for('flights')}
    monkeypatch.setenv('FLIGGY_URL', 'http://fliggy:8080')
    assert 'search_fliggy_flights' in {tool.name for tool in tools_for('flights')}
    assert 'search_fliggy_hotels' in {tool.name for tool in tools_for('hotels')}


def test_lowest_round_trip_price_is_supported_without_repeating_the_flight():
    from backend.app.services.railway import fare_summary
    trips = [offer([segment()], [segment('CZ6513', '三亚', '武汉', BACK)], price=price) for price in ('870.00', '955.00')]
    raw = '飞猪：查询航班 的工具返回：\n' + json.dumps(flights(trips, '武汉', '三亚', return_day=BACK), ensure_ascii=False)
    sources = query_receipts([raw, fare_summary([raw])], NOW)
    assert guard_answer('往返最便宜的方案是870元。', sources, NOW)[0].startswith('往返最便宜的方案是870元')
    assert '费用待确认' in guard_answer('往返最便宜的方案是770元。', sources, NOW)[0]


def test_comparing_train_and_plane_is_not_sent_to_trains_only():
    assert travel.requires_evidence('去上海坐飞机还是高铁')


def test_round_trip_price_may_be_named_by_its_return_flight():
    trips = [offer([segment()], [segment(code, '三亚', '武汉', BACK)], price=price) for code, price in (('CZ6513', '870.00'), ('HU7663', '890.00'))]
    raw = '飞猪：查询航班 的工具返回：\n' + json.dumps(flights(trips, '武汉', '三亚', return_day=BACK), ensure_ascii=False)
    sources = query_receipts([raw], NOW)
    assert '890元' in guard_answer('* 890元：去程同上，返程 HU7663', sources, NOW)[0]
    assert '费用待确认' in guard_answer('* 870元：去程同上，返程 HU7663', sources, NOW)[0]


def hotel_receipts(*hotels):
    items = [{'name': name, 'price': price, 'address': '解放路'} for name, price in hotels]
    result = asyncio.run(service(items).hotels('武汉', DAY, BACK))
    return query_receipts(['飞猪：查询酒店 的工具返回：\n' + json.dumps(result, ensure_ascii=False)], NOW)


def test_hotel_price_survives_a_line_break_or_a_left_out_branch_name():
    sources = hotel_receipts(('尖峰电竞酒店（长江大桥店）', '¥3xx'), ('三人行青旅酒店（武昌站店）', '¥1xx'))
    header = '| 酒店 | 每晚价格 (CNY) |\n|---|---|\n'
    for row in ('| **尖峰电竞酒店**<br>(长江大桥店) | 300 - 399元 |', '| 尖峰电竞酒店 | 300 - 399 |'):
        assert '待确认' not in guard_answer(header + row, sources, NOW)[0]
    assert '费用待确认' in guard_answer(header + '| 三人行青旅酒店 | 300 - 399元 |', sources, NOW)[0]


def test_two_branches_of_one_hotel_do_not_share_a_price():
    sources = hotel_receipts(('城际酒店（光谷店）', '¥3xx'), ('城际酒店（江滩店）', '¥5xx'))
    assert '费用待确认' in guard_answer('城际酒店每晚 500-599元', sources, NOW)[0]
    assert '500-599元' in guard_answer('城际酒店（江滩店）每晚 500-599元', sources, NOW)[0]


def test_details_indented_below_a_hotel_belong_to_that_hotel_only():
    sources = hotel_receipts(('尖峰电竞酒店（长江大桥店）', '¥3xx'), ('三人行青旅酒店（武昌站店）', '¥1xx'))
    text = '*   **尖峰电竞酒店（长江大桥店）** [E1]\n    *   **参考价格**：300-399元/晚\n*   **没查过的酒店**\n    *   **参考价格**：300-399元/晚'
    lines = guard_answer(text, sources, NOW)[0].splitlines()
    assert '300-399元' in lines[1] and '费用待确认' in lines[3]


def test_return_flight_duration_and_lowest_total_are_recognised():
    from backend.app.services.railway import fare_summary
    home = {**segment('CZ6513', '三亚', '武汉', BACK, '08:10', '10:35'), 'duration': '145'}
    raw = '飞猪：查询航班 的工具返回：\n' + json.dumps(flights([offer([segment()], [home], price='870.00')], '武汉', '三亚', return_day=BACK), ensure_ascii=False)
    sources = query_receipts([raw, fare_summary([raw])], NOW)
    text = ('*   **回程**：CZ6513\n    *   历时：2小时25分 [E1]\n\n870元为当前查询到的最低往返总价 [E1]。\n\n| 航班 | 历时 |\n|---|---|\n'
            '| CZ8410 / CZ6513 | 2小时45分 |\n| | 2小时25分 |')
    assert '待确认' not in guard_answer(text, sources, NOW)[0]
    assert '费用待确认' in guard_answer('820元为当前查询到的最低往返总价 [E1]。', sources, NOW)[0]


def test_hotels_known_to_be_near_come_first():
    items = [{'name': '远处酒店', 'interestsPoi': '近汉口站', 'price': '¥2xx'}, {'name': '楚材酒店', 'interestsPoi': '近黄鹤楼', 'price': '¥1xx'}]
    result = asyncio.run(service(items).hotels('武汉', DAY, BACK, near='黄鹤楼'))
    assert [hotel['name'] for hotel in result['data']['hotels']] == ['楚材酒店', '远处酒店'] and '前 1 家' in result['note']


@pytest.mark.asyncio
@pytest.mark.parametrize('failure', [ToolException('地图服务不可用'), TimeoutError()])
async def test_hotels_still_work_when_the_map_service_is_down(monkeypatch, failure):
    from backend.app.core.errors import ChatError
    from backend.app.tools import catalog
    monkeypatch.setenv('BAIDU_MAP_AK', 'private-ak')
    monkeypatch.setenv('BAIDU_MAP_TRANSPORT', 'mcp')
    monkeypatch.setenv('FLIGGY_URL', 'http://fliggy.invalid')
    async def broken(*_):
        raise failure
    monkeypatch.setattr(catalog.BaiduMCP, 'discover', broken)
    assert 'search_fliggy_hotels' in {tool.name for tool in await catalog.load_tools_for('hotels')}
    with pytest.raises(ChatError):
        await catalog.load_tools_for('destinations')


def test_distance_to_a_landmark_still_belongs_to_the_hotel():
    raw = '百度地图：查找地点 的工具返回：\n' + json.dumps({'source': '百度地图 MCP', 'data': {'results': [
        {'name': '黄鹤楼', 'detail_info': {'distance': 900}}, {'name': '宜必思酒店(司门口店)', 'detail_info': {'distance': 435}}]}}, ensure_ascii=False)
    sources = query_receipts([raw], NOW)
    text = '**4. 宜必思酒店(司门口店)**\n*   **距离**：距黄鹤楼约{}米 [E1]'
    assert '435米' in guard_answer(text.format(435), sources, NOW)[0]
    assert '距离待确认' in guard_answer(text.format(700), sources, NOW)[0]


@pytest.mark.asyncio
@pytest.mark.parametrize(('query', 'offered'), [('武汉明天适合出门玩吗', True), ('推荐几个适合拍照的地方', False)])
async def test_asking_whether_a_day_is_good_for_going_out_offers_the_forecast(query, offered):
    from langchain_core.tools import tool
    seen = []

    @tool
    async def map_weather(city: str = '武汉') -> str:
        """查天气"""
        return '晴'

    @tool
    async def map_search_places(query: str = '') -> str:
        """查地点"""
        return '[]'

    class Model:
        def bind_tools(self, tools, **_):
            seen.append({item.name for item in tools})
            return self
        def with_config(self, **_):
            return self
        async def ainvoke(self, *_, **__):
            return AIMessage(content='好的。')
    graph = travel.build_graph('destinations', lambda _: Model(), lambda _: [map_weather, map_search_places])
    await graph.ainvoke({'messages': [HumanMessage(content=query)]})
    assert any('map_weather' in names for names in seen) is offered

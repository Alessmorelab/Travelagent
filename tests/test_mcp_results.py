"""回归测试：百度 MCP 返回数据的精简、坐标顺序，以及回答核验与追问。"""
from datetime import datetime
import json
from zoneinfo import ZoneInfo

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.tools import ToolException, tool

from backend.app.graphs import travel
from backend.app.services.baidu_mcp import BaiduMCP, HOTEL_TOOLS, TOOL_LABELS
from backend.app.services.evidence import clean_tool_text, query_receipts
from backend.app.services.grounding import guard_answer
from backend.app.services.mcp_results import compact, normalize_arguments

NOW = datetime(2026, 12, 27, 12, tzinfo=ZoneInfo('Asia/Shanghai'))


def receipts(name, data):
    wrapped = json.dumps({'source': '百度地图 MCP', 'data': compact(name, data)}, ensure_ascii=False)
    return query_receipts(['查询 的工具返回：\n' + clean_tool_text(wrapped)], NOW)


def transit():
    path = ';'.join(f'114.{index},30.{index}' for index in range(4000))
    vehicle = {'name': '地铁5号线', 'direct_text': '红霞方向', 'start_name': '武汉站(A口)', 'end_name': '司门口(A口)', 'stop_num': 16}
    return {'status': 0, 'result': {'routes': [{'distance': 23150, 'duration': 3426, 'price': 5, 'steps': [
        [{'distance': 221, 'duration': 186, 'instruction': '步行221米', 'path': path, 'vehicle': {'name': ''}}],
        [{'distance': 22049, 'duration': 2340, 'path': path, 'vehicle': vehicle,
          'instruction': '武汉站(A口)乘地铁5号线(红霞方向)经过16站到司门口(A口)'}]]}], 'taxi': {'detail': [{'total_price': 45}]}}}


def test_long_transit_route_keeps_time_fare_and_line():
    assert len(json.dumps(transit())) > 60000
    sources = receipts('map_directions', transit())
    assert len(json.dumps(compact('map_directions', transit()), ensure_ascii=False)) < 1500
    text = '步行221米，从A口乘5号线，全程约57分钟，票价5元，共23.1公里。'
    answer, notes = guard_answer(text, sources, NOW)
    assert '待确认' not in answer and not notes
    assert '待确认' in guard_answer('打车45元，乘8号线。', sources, NOW)[0]


def test_feels_like_is_weather_and_never_a_price():
    data = {'status': 0, 'result': {'now': {'text': '晴', 'temp': 9, 'feels_like': 7},
                                    'forecasts': [{'date': '2026-12-28', 'text_day': '晴', 'high': 13, 'low': -1}],
                                    'forecast_hours': [{'temp_fc': 10}]}}
    facts = receipts('map_weather', data)[0]['facts']
    assert not any(fact['kind'] == 'price' for fact in facts)
    assert {'9', '7', '13', '-1'} <= {fact['value'] for fact in facts if fact['unit'] == '℃'}


def test_matrix_details_and_opening_hours_become_facts():
    matrix = {'status': 0, 'result': [{'distance': {'text': '1.2公里', 'value': 1242}, 'duration': {'text': '18分钟', 'value': 1061}}]}
    assert {(fact['kind'], fact['value']) for fact in receipts('map_directions_matrix', matrix)[0]['facts']} == {('distance', '1242'), ('duration', '1061')}
    place = {'status': 0, 'result': {'name': '黄鹤楼', 'address': '蛇山西坡特1号',
                                     'detail_info': {'shop_hours': '08:30-18:00', 'overall_rating': '0'}}}
    sources = receipts('map_place_details', place)
    assert '08:30-18:00' in guard_answer('黄鹤楼开放时间 08:30-18:00', sources, NOW)[0]
    assert not any(fact['kind'] == 'rating' for fact in sources[0]['facts']), '0 means the provider has no score'


def test_unknown_layout_is_passed_through():
    assert compact('map_directions', {'unexpected': 1}) == {'unexpected': 1}
    assert compact('map_geoconv', {'result': [{'x': 1}]}) == {'result': [{'x': 1}]}


@pytest.mark.parametrize(('name', 'given', 'expected'), [
    ('map_weather', {'location': '30.5,114.3'}, {'location': '114.3,30.5'}),
    ('map_weather', {'location': '114.3,30.5'}, {'location': '114.3,30.5'}),
    ('map_directions', {'origin': '114.3,30.5', 'destination': '黄鹤楼'}, {'origin': '30.5,114.3', 'destination': '黄鹤楼'}),
    ('map_directions_matrix', {'origins': '114.3,30.5|30.6,114.4'}, {'origins': '30.5,114.3|30.6,114.4'}),
    ('map_search_places', {'location': '48.8,2.3'}, {'location': '48.8,2.3'}),
])
def test_unambiguous_coordinates_follow_each_tools_order(name, given, expected):
    assert normalize_arguments(name, given) == expected


def test_semantic_search_is_enabled_and_publishing_tools_are_not():
    assert 'map_search_pro' in TOOL_LABELS and 'map_search_pro' in HOTEL_TOOLS
    assert not {'map_mark', 'map_uri', 'map_ip_location'} & set(TOOL_LABELS)


@pytest.mark.asyncio
async def test_catalog_is_listed_once_per_key(monkeypatch):
    calls = []
    async def execute(self, operation):
        calls.append(1)
        return []
    monkeypatch.setattr(BaiduMCP, '_catalog', {})
    monkeypatch.setattr(BaiduMCP, '_execute', execute)
    for key in ('one', 'one', 'two'):
        with pytest.raises(ToolException):
            await BaiduMCP(ak=key).discover()
    assert len(calls) == 2


def test_invented_places_and_addresses_are_marked():
    sources = receipts('map_search_places', {'results': [{'name': '黄鹤楼', 'address': '蛇山西坡特1号'},
                                                        {'name': '江滩乐园', 'address': '白沙四路交叉口西200米'}]})
    answer, notes = guard_answer('**上午｜黄鹤楼公园**\n**下午｜星河倒影博物馆**\n**晚上｜自由活动**\n地址：幻想大街88号\n'
                                 '地址：蛇山西坡特1号\n江滩乐园位于白沙四路交叉口西200米', sources, NOW)
    assert answer.splitlines() == ['**上午｜黄鹤楼公园**', '**下午｜星河倒影博物馆**（地点待核实）', '**晚上｜自由活动**',
                                   '地址：地址待确认', '地址：蛇山西坡特1号', '江滩乐园位于白沙四路交叉口西200米']
    assert {note['message'] for note in notes} == {'地点待核实', '地址待确认'}


def test_station_address_supports_its_line_and_address_may_drop_the_note():
    sources = receipts('map_search_places', {'results': [{'name': '西溪湿地南站-地铁站', 'address': '地铁3号线'},
                                                        {'name': '凯格酒店', 'address': '天目山路405号(近印象城)'}]})
    text = '乘地铁3号线到西溪湿地南站。\n凯格酒店（地址：天目山路405号，近地铁）'
    assert guard_answer(text, sources, NOW)[0] == text
    assert '待确认' in guard_answer('乘地铁9号线到西溪湿地南站。', sources, NOW)[0]


def test_advice_keeps_its_numbers_but_travel_time_needs_a_route():
    advice = '建议提前30分钟到达，黄鹤楼游玩约2小时，每走1小时休息10分钟，游览时间控制在3小时左右。'
    assert guard_answer(advice, [], NOW)[0] == advice
    assert '15分钟' not in guard_answer('步行约15分钟即可到达。', [], NOW)[0]


@pytest.mark.parametrize(('query', 'needed'), [('武汉有什么好吃的餐厅推荐', True), ('武汉有哪些酒店', True),
                                               ('哪里适合拍照', True), ('你好', False), ('谢谢你', False)])
def test_recommendations_require_a_query(query, needed):
    assert travel.requires_evidence(query) is needed


def test_follow_up_keeps_listed_names_without_old_facts():
    old = AIMessage(content='1. 晴川酒店：汉阳大道1号，评分4.8\n2. **江月酒店**：地址乙\n- 地址：旧地址')
    summary = travel.safe_history([HumanMessage(content='附近酒店'), old])[1].content
    assert '1. 晴川酒店；2. 江月酒店' in summary
    assert '4.8' not in summary and '汉阳大道' not in summary and '旧地址' not in summary


class ScriptedModel:
    def __init__(self, replies):
        self.replies, self.calls = replies, 0

    def bind_tools(self, *_, **__):
        return self

    def with_config(self, **_):
        return self

    async def ainvoke(self, *_, **__):
        self.calls += 1
        return self.replies.pop(0)


def lookup_call(city, number):
    return AIMessage(content='', tool_calls=[{'name': 'map_search_places', 'args': {'city': city}, 'id': str(number)}])


@pytest.mark.asyncio
@pytest.mark.parametrize(('message', 'calls', 'succeeds'), [('参数不完整：请输入城市', 3, True), ('百度地图鉴权失败', 1, False)])
async def test_model_may_fix_its_arguments_once_but_not_a_service_failure(message, calls, succeeds):
    @tool('map_search_places')
    async def lookup(city: str) -> dict:
        """Find places."""
        if not city:
            raise ToolException(message)
        return {'source': 'fixture', 'data': {'results': [{'name': '黄鹤楼'}]}}
    model = ScriptedModel([lookup_call('', 1), lookup_call('武汉', 2), AIMessage(content='武汉行程建议')])
    graph = travel.build_graph('destinations', lambda _: model, lambda _: [lookup])
    result = await graph.ainvoke({'messages': [HumanMessage(content='武汉景点')]})
    assert model.calls == calls
    assert (result['response'] == '武汉行程建议' and not result['tool_failures']) is succeeds

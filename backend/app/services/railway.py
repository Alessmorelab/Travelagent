"""Read-only 12306 queries through the self-hosted 12306-mcp service.

The upstream reports problems as ordinary text, prices missing data as 0 and
labels some EMU trains K or T. Those rules live here instead of in a prompt.
"""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta
import json
import os
import re
import time
from contextlib import asynccontextmanager
from zoneinfo import ZoneInfo

import httpx
from langchain_core.tools import ToolException
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

SOURCE = '12306 余票查询'
CACHE_SECONDS = 60
MIN_INTERVAL = 0.6
# 12306 normally answers within 3 seconds but now and then a connection hangs.
ATTEMPT_SECONDS = 8
UNKNOWN = '火车票查询服务暂时没有返回可用结果'
MAX_TRAINS = 10
EMU_SEATS = {'商务座', '特等座', '优选一等座', '一等座', '二等座', '一等卧', '二等卧', '动卧'}


def railway_url():
    return os.getenv('RAILWAY_MCP_URL', '').strip()


def _today():
    return datetime.now(ZoneInfo('Asia/Shanghai')).date()


def _station(text, role):
    """“武汉站” names one station; “武汉” or “武汉市” means every station in the city."""
    name = re.sub(r'\s', '', text or '')
    if not name or len(name) > 20:
        raise ToolException(f'参数有误：缺少{role}，请填写城市或车站名')
    if name.endswith('站') and len(name) > 2:
        return name[:-1], 'exact'
    return (name[:-1] if name.endswith('市') and len(name) > 2 else name), 'auto'


def _seat(item):
    count = str(item.get('num') or '')
    seat = {'seat': item.get('seat_name'),
            'remaining': '有票' if count == '有' else f'剩 {count} 张' if count.isdigit() and int(count) else '已售完' if count in {'无', '0'} else '待确认'}
    if isinstance(item.get('price'), (int, float)) and item['price'] > 0:
        seat['price'] = item['price']
    return seat


def _seconds(text):
    match = re.fullmatch(r'(\d+):(\d{2})', str(text or ''))
    return (int(match[1]) * 60 + int(match[2])) * 60 if match else None


def _train(item):
    seats = [_seat(seat) for seat in item.get('prices') or [] if isinstance(seat, dict) and seat.get('seat_name')]
    train = {'name': item.get('start_train_code'), 'from': item.get('from_station'), 'departure': item.get('start_time'),
             'to': item.get('to_station'), 'arrival': item.get('arrive_time'), 'duration_seconds': _seconds(item.get('lishi')),
             'type': '动车组' if any(seat['seat'] in EMU_SEATS for seat in seats) else '普速列车', 'currency': 'CNY', 'seats': seats[:4]}
    if item.get('arrive_date') and item.get('arrive_date') != item.get('start_date'):
        train['arrival_date'] = item['arrive_date']
    return train


def _transfer(item):
    legs = [_train(leg) for leg in item.get('ticketList') or [] if isinstance(leg, dict)]
    result = {'total_duration_seconds': _seconds(item.get('lishi')), 'legs': legs}
    if len(legs) == 2 and legs[0]['to'] != legs[1]['from']:
        result['station_change'] = f"需从{legs[0]['to']}站前往{legs[1]['from']}站换乘，请另外预留市内交通时间"
    return result


def _has_seat(train):
    return any(seat['remaining'] not in {'已售完', '待确认'} for seat in train['seats'])


def _choose(trains):
    """Keep a spread of the day, plus the fastest and the cheapest train that still has seats."""
    if len(trains) <= MAX_TRAINS:
        return trains
    pool = [train for train in trains if _has_seat(train)] or trains
    def cheapest(train):
        return min((seat['price'] for seat in train['seats'] if seat.get('price') and seat['remaining'] != '已售完'), default=float('inf'))
    kept = [min(pool, key=lambda train: train['duration_seconds'] or float('inf')), min(pool, key=cheapest)]
    room = MAX_TRAINS - 2
    kept += [pool[round(index * (len(pool) - 1) / (room - 1))] for index in range(room)]
    return [train for train in trains if any(train is item for item in kept)]


def _fares(trains):
    """Lowest and highest fare of each seat type that is still on sale, over every train found."""
    prices = {}
    for train in trains:
        for seat in train['seats']:
            if seat.get('price') and seat['remaining'] not in {'已售完', '待确认'}:
                prices.setdefault(seat['seat'], []).append(seat['price'])
    return [{'seat': seat, 'lowest': min(values), 'highest': max(values)} for seat, values in prices.items()]


def fare_summary(evidence):
    """Add up fares in code: a total worked out by the model could not be checked."""
    trips, air = {}, []
    for raw in evidence:
        label, _, text = raw.partition('\n')
        if not label.startswith(('12306：查询车票', '飞猪：查询航班')):
            continue
        try:
            data = json.loads(text)['data']
        except (ValueError, KeyError, TypeError):
            continue
        if isinstance(data, dict) and data.get('flights'):
            prices = [flight['price'] for flight in data['flights'] if flight.get('price')]
            direct = [flight['price'] for flight in data['flights'] if flight.get('price') and not flight.get('transfers')]
            covers = '往返合计' if data.get('return_date') else '单程'
            air += [{'trip': f"{data.get('from', '')}到{data.get('to', '')}机票{kind}（{covers}）", 'currency': 'CNY', 'price_lowest': min(found), 'price_highest': max(found)}
                    for kind, found in (('', prices), ('直飞', direct)) if found]
        elif isinstance(data, dict) and data.get('fares'):
            trips.setdefault((data['from'], data['to']), data)
    if not trips and not air:
        return None
    rows = [{'trip': f"{data['from']}到{data['to']}（{data['date']}）", 'seat_type': fare['seat'], 'currency': 'CNY',
             'price_lowest': fare['lowest'], 'price_highest': fare['highest']} for data in trips.values() for fare in data['fares']]
    for (start, end), out in trips.items():
        back = trips.get((end, start))
        if back and out['date'] <= back['date']:
            returns = {fare['seat']: fare for fare in back['fares']}
            rows += [{'trip': f'{start}与{end}往返合计（单人）', 'seat_type': fare['seat'], 'currency': 'CNY',
                      'price_lowest': fare['lowest'] + returns[fare['seat']]['lowest'],
                      'price_highest': fare['highest'] + returns[fare['seat']]['highest']} for fare in out['fares'] if fare['seat'] in returns]
            break
    payload = {'source': '程序按查询到的有票价格计算', 'data': {'fare_summary': rows + air}}
    return '票价汇总 的工具返回（由程序计算）：\n' + json.dumps(payload, ensure_ascii=False)


class Railway:
    _cache: dict = {}
    _next_call = 0.0

    def __init__(self, url=None, session_factory=None):
        self._url = url or railway_url()
        self._session_factory = session_factory or self._session

    @asynccontextmanager
    async def _session(self):
        async with httpx.AsyncClient(timeout=httpx.Timeout(ATTEMPT_SECONDS, connect=4), follow_redirects=False) as client:
            async with streamable_http_client(self._url, http_client=client) as (read, write, _):
                async with ClientSession(read, write, read_timeout_seconds=timedelta(seconds=ATTEMPT_SECONDS)) as session:
                    await session.initialize()
                    yield session

    async def _call(self, name, arguments):
        """Return parsed JSON. Upstream messages become errors the agent understands."""
        key = (self._url, name, json.dumps(arguments, ensure_ascii=False, sort_keys=True))
        saved = self._cache.get(key)
        if saved and time.monotonic() - saved[0] < CACHE_SECONDS:
            return saved[1], saved[2]
        for attempt in range(2):
            data, failure = await self._attempt(name, arguments)
            # A wrong station or an unsold date stays wrong; only an unclear failure is worth repeating.
            if failure is None or failure not in {UNKNOWN, '火车票查询超时', '无法连接火车票查询服务'}:
                break
        if failure:
            raise ToolException(failure)
        stamp = datetime.now(ZoneInfo('Asia/Shanghai')).isoformat(timespec='seconds')
        if len(self._cache) >= 128:
            self._cache.clear()
        self._cache[key] = (time.monotonic(), data, stamp)
        return data, stamp

    async def _attempt(self, name, arguments):
        # Space requests out: every user of this server shares one address at 12306.
        now = time.monotonic()
        wait, Railway._next_call = max(0, Railway._next_call - now), max(now, Railway._next_call) + MIN_INTERVAL
        await asyncio.sleep(wait)
        try:
            async with asyncio.timeout(ATTEMPT_SECONDS):
                async with self._session_factory() as session:
                    result = await session.call_tool(name, {**arguments, 'format': 'json'})
        except TimeoutError:
            return None, '火车票查询超时'
        except Exception:
            return None, '无法连接火车票查询服务'
        text = ' '.join(block.text for block in result.content if getattr(block, 'type', '') == 'text').strip()
        try:
            data = json.loads(text)
        except ValueError:
            data = None
        if result.isError or not isinstance(data, list):
            return None, self._explain(text)
        return data, None

    @staticmethod
    def _explain(text):
        opening = re.search(r'预计于\s*(\d{4}-\d{2}-\d{2})\s*开售', text)
        if opening:
            return f'所选日期车票尚未开售，预计 {opening[1]} 开售'
        if 'station not found' in text:
            return '参数有误：没有找到该车站，请改用城市名或准确的火车站名'
        if 'earlier than today' in text:
            return '参数有误：乘车日期不能早于今天'
        if re.search(r'没有查询到|未查询到|未查到|没有.*车次', text):
            return '未查到符合条件的车次'
        return UNKNOWN

    async def tickets(self, day, origin, destination, via='', earliest_hour=0, latest_hour=24, high_speed_only=False):
        try:
            wanted = date.fromisoformat(day)
        except ValueError:
            raise ToolException('参数有误：日期格式应为 2027-01-02') from None
        if wanted < _today():
            raise ToolException('参数有误：乘车日期不能早于今天')
        (start, start_scope), (end, end_scope) = _station(origin, '出发地'), _station(destination, '到达地')
        arguments = {'date': day, 'fromStation': start, 'toStation': end, 'fromScope': start_scope, 'toScope': end_scope,
                     'earliestStartTime': earliest_hour, 'latestStartTime': latest_hour}
        payload = {'date': day, 'from': start, 'to': end, 'ticket_only': '仅查询，不能购票'}
        if not via:
            rows, stamp = await self._call('get-tickets', {**arguments, 'sortFlag': 'startTime'})
            trains = [_train(row) for row in rows if isinstance(row, dict)]
            if high_speed_only:
                trains = [train for train in trains if train['type'] == '动车组']
            if trains:
                kept = _choose(trains)
                more = {'more': f'共 {len(trains)} 趟，这里选出全天分布的 {len(kept)} 趟，含最快和最便宜的有票车次'} if len(kept) < len(trains) else {}
                return self._wrap({**payload, 'direct': True, 'total': len(trains), **more, 'fares': _fares(trains), 'trains': kept}, stamp)
        else:
            middle, middle_scope = _station(via, '中转地')
            arguments |= {'middleStation': middle, 'middleScope': middle_scope}
        rows, stamp = await self._call('get-interline-tickets', {**arguments, 'limitedNum': 5})
        transfers = [item for item in (_transfer(row) for row in rows if isinstance(row, dict)) if len(item['legs']) == 2]
        if high_speed_only:
            transfers = [item for item in transfers if all(leg['type'] == '动车组' for leg in item['legs'])]
        if not transfers:
            raise ToolException('未查到符合条件的车次')
        return self._wrap({**payload, 'direct': False, 'transfers': transfers[:4]}, stamp)

    async def stops(self, train_code, day):
        code = re.sub(r'\s', '', train_code or '').upper()
        if not re.fullmatch(r'[A-Z]?\d{1,5}', code):
            raise ToolException('参数有误：车次格式应类似 G684')
        rows, stamp = await self._call('get-train-route-stations', {'trainCode': code, 'departDate': day})
        if not rows:
            raise ToolException('未查到该车次在所选日期的经停信息')
        return self._wrap({'date': day, 'train_code': code, 'stops': [
            {'station': row.get('station_name'), 'arrival': row.get('arrive_time'), 'departure': row.get('start_time')}
            for row in rows[:60] if isinstance(row, dict)]}, stamp)

    @staticmethod
    def _wrap(data, stamp):
        return {'source': SOURCE, 'retrieved_at': stamp, 'data': data, 'note': '余票随时变化，以 12306 下单时为准。'}

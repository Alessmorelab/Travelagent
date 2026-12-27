"""Read-only Fliggy flight and hotel queries through the internal fliggy container.

Fliggy answers an unknown city with flights from another one, and without an API
key it masks hotel prices as “¥3xx”. Both are handled here, not left to a model.
"""
from __future__ import annotations

import asyncio
from datetime import date, datetime
import json
import os
import re
import time
from zoneinfo import ZoneInfo

import httpx
from langchain_core.tools import ToolException

SOURCE = '飞猪'
CACHE_SECONDS = 120
MIN_INTERVAL = 0.5
MAX_FLIGHTS = 8
MAX_HOTELS = 8


def fliggy_url():
    return os.getenv('FLIGGY_URL', '').strip().rstrip('/')


def _today():
    return datetime.now(ZoneInfo('Asia/Shanghai')).date()


def _day(text, role):
    try:
        value = date.fromisoformat(text)
    except (ValueError, TypeError):
        raise ToolException(f'参数有误：{role}格式应为 2027-01-02') from None
    if value < _today():
        raise ToolException(f'参数有误：{role}不能早于今天')
    return value


def _core(text):
    return re.sub(r'(?:国际|市|机场|\s)+$', '', re.sub(r'\s', '', text or ''))


def _is_place(wanted, segment, side):
    city = str(segment.get(f'{side}CityName') or '')
    return bool(city) and (_core(city) in wanted or wanted in city + str(segment.get(f'{side}StationName') or ''))


def _leg(segment):
    def stop(side):
        return f"{segment.get(f'{side}CityName') or ''}{segment.get(f'{side}StationShortName') or ''}{segment.get(f'{side}Term') or ''}"
    duration = str(segment.get('duration') or '')
    return {'flight_no': segment.get('marketingTransportNo'), 'airline': str(segment.get('marketingTransportName') or '').split('|')[-1],
            'from': stop('dep'), 'departure': str(segment.get('depDateTime') or '')[:16], 'to': stop('arr'),
            'arrival': str(segment.get('arrDateTime') or '')[:16], 'cabin': segment.get('seatClassName'),
            'duration_seconds': int(duration) * 60 if duration.isdigit() else None}


def _hotel_price(text):
    """“¥3xx” means 300 to 399. It is a range, never an exact quote."""
    match = re.fullmatch(r'[¥￥]?\s*(\d+)(x*)', str(text or '').replace(',', ''), re.I)
    if not match or not int(match[1]):
        return {}
    low = int(match[1]) * 10 ** len(match[2])
    if not match[2]:
        return {'price': low, 'currency': 'CNY'}
    return {'price_lowest': low, 'price_highest': low + 10 ** len(match[2]) - 1, 'currency': 'CNY', 'price_note': '每晚大致区间，精确价格以飞猪页面为准'}


class Fliggy:
    _cache: dict = {}
    _next_call = 0.0

    def __init__(self, url=None, transport=None):
        self._url = url or fliggy_url()
        self._transport = transport

    async def _query(self, path, arguments):
        body = {key: value for key, value in arguments.items() if value not in ('', None)}
        key = (self._url, path, json.dumps(body, ensure_ascii=False, sort_keys=True))
        saved = self._cache.get(key)
        if saved and time.monotonic() - saved[0] < CACHE_SECONDS:
            return saved[1], saved[2]
        now = time.monotonic()
        wait, Fliggy._next_call = max(0, Fliggy._next_call - now), max(now, Fliggy._next_call) + MIN_INTERVAL
        await asyncio.sleep(wait)
        failure = None
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(14, connect=3), transport=self._transport) as client:
                response = await client.post(self._url + path, json=body)
        except httpx.TimeoutException:
            failure = '飞猪查询超时'
        except httpx.HTTPError:
            failure = '无法连接飞猪查询服务'
        if failure is None and response.status_code != 200:
            failure = {400: '参数有误：请使用城市中文名和标准日期', 429: '飞猪查询过于频繁'}.get(response.status_code, '飞猪查询服务暂时没有返回可用结果')
        if failure:
            raise ToolException(failure)
        payload = response.json()
        items = (payload.get('data') or {}).get('itemList') if isinstance(payload, dict) and payload.get('status') == 0 else None
        if not isinstance(items, list):
            message = str(payload.get('message') or '') if isinstance(payload, dict) else ''
            raise ToolException('参数有误：日期已过期' if '过期' in message else '未查到符合条件的结果')
        stamp = datetime.now(ZoneInfo('Asia/Shanghai')).isoformat(timespec='seconds')
        if len(self._cache) >= 128:
            self._cache.clear()
        self._cache[key] = (time.monotonic(), items, stamp)
        return items, stamp

    async def flights(self, day, origin, destination, return_day='', earliest_hour=0, latest_hour=24, direct_only=False, sort='price'):
        leaving = _day(day, '出发日期')
        if return_day and _day(return_day, '返程日期') < leaving:
            raise ToolException('参数有误：返程日期不能早于出发日期')
        start, end = _core(origin), _core(destination)
        if not start or not end:
            raise ToolException('参数有误：请填写出发和到达城市')
        items, stamp = await self._query('/flights', {
            'origin': start, 'destination': end, 'dep-date': day, 'back-date': return_day, 'journey-type': '1' if direct_only else '',
            'dep-hour-start': earliest_hour or '', 'dep-hour-end': latest_hour if latest_hour < 24 else '',
            'sort-type': {'price': '3', 'duration': '4', 'departure': '6'}.get(sort, '3')})
        options, elsewhere = [], 0
        for item in items:
            journeys = [[segment for segment in journey.get('segments') or [] if isinstance(segment, dict)] for journey in item.get('journeys') or [] if isinstance(journey, dict)]
            if not journeys or not all(journeys) or any(segment.get('transportType') != '飞机' for journey in journeys for segment in journey):
                continue
            if not _is_place(start, journeys[0][0], 'dep') or not _is_place(end, journeys[0][-1], 'arr') or str(journeys[0][0].get('depDateTime'))[:10] != day:
                elsewhere += 1
                continue
            if bool(return_day) != (len(journeys) == 2):
                continue
            legs = [[_leg(segment) for segment in journey] for journey in journeys]
            try:
                price = float(item.get('ticketPrice') or 0)
            except ValueError:
                price = 0
            option = {'name': legs[0][0]['flight_no'], 'price_covers': '往返合计' if return_day else '单程', 'currency': 'CNY',
                      'transfers': sum(len(journey) - 1 for journey in legs), 'outbound': legs[0]}
            if not return_day and str(item.get('totalDuration') or '').isdigit():
                option['total_duration_seconds'] = int(item['totalDuration']) * 60
            if price > 0:
                option['price'] = int(price) if price.is_integer() else price
            if return_day:
                option['inbound'] = legs[1]
            options.append(option)
        if not options:
            raise ToolException('参数有误：没有找到该出发或到达城市，请改用有机场的城市名' if elsewhere else '未查到符合条件的航班')
        return self._wrap({'date': day, 'return_date': return_day or None, 'from': start, 'to': end, 'flights': options[:MAX_FLIGHTS]}, stamp,
                          '价格为查询时的经济舱参考价，可能不含机场建设费和燃油费，以下单页面为准。')

    async def hotels(self, city, check_in, check_out, near='', stars='', max_price=0, sort='rating'):
        if _day(check_out, '离店日期') <= _day(check_in, '入住日期'):
            raise ToolException('参数有误：离店日期要晚于入住日期')
        items, stamp = await self._query('/hotels', {
            'dest-name': _core(city), 'check-in-date': check_in, 'check-out-date': check_out, 'poi-name': near, 'hotel-stars': stars,
            'max-price': max_price or '', 'sort': {'rating': 'rate_desc', 'price': 'price_asc', 'distance': 'distance_asc'}.get(sort, 'rate_desc')})
        hotels = [{key: value for key, value in {
            'name': item.get('name'), 'address': item.get('address'), 'level': item.get('star'), 'near': item.get('interestsPoi'),
            'rating': item.get('rate'), 'renovated': item.get('decorationTime'), **_hotel_price(item.get('price'))}.items() if value}
            for item in items if isinstance(item, dict) and item.get('name')]
        if not hotels:
            raise ToolException('未查到符合条件的酒店')
        note = '价格为每晚参考价，房态以飞猪下单页面为准。'
        if near:
            # The provider only loosely filters by landmark, so confirmed matches go first.
            beside = [hotel for hotel in hotels if near in ' '.join(str(hotel.get(key, '')) for key in ('name', 'near', 'address'))]
            hotels = beside + [hotel for hotel in hotels if hotel not in beside]
            note += (f'前 {min(len(beside), MAX_HOTELS)} 家的名称或位置写明靠近{near}，其余可能较远，不要说成在附近。' if beside
                     else f'结果没有写明是否靠近{near}，请按地址说明位置。')
        return self._wrap({'city': _core(city), 'check_in': check_in, 'check_out': check_out, 'hotels': hotels[:MAX_HOTELS]}, stamp, note)

    @staticmethod
    def _wrap(data, stamp, note):
        return {'source': SOURCE, 'retrieved_at': stamp, 'data': data, 'note': note}

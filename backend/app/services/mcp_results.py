"""Shape Baidu MCP requests and responses before a model or fact check sees them.

The provider returns polylines, icons and dozens of nearby POIs. A transit route
alone exceeds 60 KB, which used to be cut in the middle of the JSON and lost
every distance, duration and fare. Keep the documented business fields instead.
"""
import re

COORDINATE = re.compile(r'^\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*$')
TAGS = re.compile(r'<[^>]+>')
# Every tool takes "latitude,longitude", except weather.
LATITUDE_FIRST = {
    'map_search_places': ('location',), 'map_search_pro': ('center',),
    'map_directions': ('origin', 'destination'), 'map_directions_matrix': ('origins', 'destinations'),
    'map_road_traffic': ('center',),
}
LONGITUDE_FIRST = {'map_weather': ('location',)}


def _order(text, latitude_first):
    """Swap an unambiguous mainland pair; leave place names and other values alone."""
    match = COORDINATE.match(text)
    if not match:
        return text
    first, second = float(match[1]), float(match[2])
    if 3 <= first <= 54 and 73 <= second <= 136:
        is_latitude_first = True
    elif 73 <= first <= 136 and 3 <= second <= 54:
        is_latitude_first = False
    else:
        return text
    return f'{match[1]},{match[2]}' if is_latitude_first == latitude_first else f'{match[2]},{match[1]}'


def normalize_arguments(name, arguments):
    fields = [(key, True) for key in LATITUDE_FIRST.get(name, ())] + [(key, False) for key in LONGITUDE_FIRST.get(name, ())]
    result = dict(arguments)
    for key, latitude_first in fields:
        if isinstance(result.get(key), str):
            result[key] = '|'.join(_order(part, latitude_first) for part in result[key].split('|'))
    return result


def _pick(item, *keys):
    return {key: item[key] for key in keys if isinstance(item, dict) and item.get(key) not in (None, '', [], {})}


def _list(value):
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _place(item):
    place = _pick(item, 'name', 'address', 'city', 'area', 'telephone', 'uid', 'location', 'distance', 'match_term')
    detail = _pick(item.get('detail_info') or {}, 'classified_poi_tag', 'price', 'overall_rating', 'comment_num',
                   'shop_hours', 'content_tag', 'ranking', 'distance')
    # The provider sends 0 when it has no score or price.
    for key in ('overall_rating', 'price'):
        if str(detail.get(key)) in {'0', '0.0'}:
            detail.pop(key)
    return {**place, 'detail_info': detail} if detail else place


def _step(item):
    step = _pick(item, 'distance', 'duration')
    if isinstance(item.get('instruction'), str):
        step['instruction'] = TAGS.sub('', item['instruction'])[:160]
    vehicle = item.get('vehicle')
    if isinstance(vehicle, dict) and vehicle.get('name'):
        step['vehicle'] = _pick(vehicle, 'name', 'direct_text', 'start_name', 'end_name', 'start_time', 'end_time', 'stop_num')
    return step


def _route(item):
    route = _pick(item, 'distance', 'duration', 'price')
    steps = []
    for step in item.get('steps') if isinstance(item.get('steps'), list) else []:
        # Transit wraps the interchangeable vehicles of one leg in a list.
        steps += _list(step)[:1] if isinstance(step, list) else _list([step])
    transit = any(isinstance(step.get('vehicle'), dict) for step in steps)
    route['steps'] = [_step(step) for step in steps[:12 if transit else 8]]
    if len(steps) > len(route['steps']):
        route['more_steps'] = len(steps) - len(route['steps'])
    return route


def _metric(value):
    return value.get('value') if isinstance(value, dict) else value


def _search(data):
    return {**_pick(data, 'total'), 'results': [_place(item) for item in _list(data.get('results'))[:10]]}


def _directions(data):
    result = data.get('result') if isinstance(data.get('result'), dict) else {}
    return {'routes': [_route(item) for item in _list(result.get('routes'))[:3]]}


def _weather(data):
    result = data.get('result') if isinstance(data.get('result'), dict) else {}
    return {'location': _pick(result.get('location') or {}, 'province', 'city', 'name', 'id'),
            'now': _pick(result.get('now') or {}, 'text', 'temp', 'feels_like', 'rh', 'wind_class', 'wind_dir', 'aqi', 'uptime'),
            'alerts': _list(result.get('alerts'))[:3],
            'forecasts': [_pick(item, 'date', 'week', 'text_day', 'text_night', 'high', 'low', 'wc_day', 'wd_day')
                          for item in _list(result.get('forecasts'))],
            'indexes': [_pick(item, 'name', 'brief', 'detail') for item in _list(result.get('indexes'))]}


def _reverse(data):
    result = data.get('result') if isinstance(data.get('result'), dict) else {}
    return {**_pick(result, 'formatted_address', 'sematic_description'), 'commercial_area': result.get('business') or '',
            'district': _pick(result.get('addressComponent') or {}, 'province', 'city', 'district', 'town', 'adcode'),
            'nearby': [{**_pick(item, 'name', 'uid', 'tag', 'distance'), **({'address': item['addr']} if item.get('addr') else {})}
                       for item in _list(result.get('pois'))[:8]]}


def _districts(data):
    def district(item, depth=0):
        value = _pick(item, 'code', 'name', 'level')
        if depth < 1:
            value['districts'] = [district(child, depth + 1) for child in _list(item.get('districts'))[:40]]
        return value
    return {'districts': [district(item) for item in _list(data.get('districts'))[:5]]}


def _matrix(data):
    return {'mode': data.get('mode'), 'routes': [
        {'distance': _metric(item.get('distance')), 'duration': _metric(item.get('duration'))} for item in _list(data.get('result'))[:100]]}


SHAPES = {'map_search_places': _search, 'map_search_pro': _search, 'map_directions': _directions, 'map_weather': _weather,
          'map_reverse_geocode': _reverse, 'map_district_search': _districts, 'map_directions_matrix': _matrix}


def compact(name, data):
    """Return business fields. Unknown layouts pass through instead of being guessed."""
    shape = SHAPES.get(name)
    if shape is None or not isinstance(data, dict):
        return _place(data['result']) if name == 'map_place_details' and isinstance(data, dict) and isinstance(data.get('result'), dict) else data
    result = shape(data)
    return result if any(result.values()) else data

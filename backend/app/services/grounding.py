"""Conservative checks for identifiable precise claims, shared by stream/final.

This is a field-level guard, not a general semantic fact checker. Unrecognized
descriptive claims still require the user's judgment and provider verification.
"""
from datetime import datetime, date
import re
from zoneinfo import ZoneInfo

from backend.app.core.answers import PublicAnswerText
from backend.app.services.evidence import METRICS

RELATIVE_DATE = re.compile(r'(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日\s*[（(](今天|明天|后天|昨天)[）)]')
MISSING = {'price': '费用待确认', 'distance': '距离待确认', 'duration': '耗时待确认',
           'rating': '评分待确认', 'exit': '出口待确认', 'transit': '线路待确认', 'hours': '开放时间待确认', 'weather': '天气预报待确认',
           'address': '地址待确认', 'place': '地点待核实',
           'train': '车次待确认', 'flight': '航班待确认', 'time': '时刻待确认'}
# Three or more digits: K11 is a shop and T3 a terminal. G318 is also a road.
TRAIN_CODE = re.compile(r'(?<![A-Za-z0-9])([GDCZTKYSL]\d{3,5})(?![A-Za-z0-9])(?![\u4e00-\u9fff]{0,4}(?:国道|省道|高速|公路|线))')
# Two-character airline codes such as CZ, 9C and A6. Letter-digit pairs used by trains stay with TRAIN_CODE.
FLIGHT_CODE = re.compile(r'(?<![A-Za-z0-9])((?:[A-Z]{2}|\d[A-Z]|[ABEFHIJMNOPQRUVWX]\d)\d{3,4})(?![A-Za-z0-9])')
CLOCK = r'(?<!\d)([01]?\d|2[0-4])[:：]([0-5]\d)(?!\d)'
TIME_RANGE = re.compile(rf'{CLOCK}(\s*(?:[-–—~→至到]+|出发[，,\s]*)\s*(?:[\u4e00-\u9fff]{{2,8}}\s*)?){CLOCK}')
SEAT_PRICE = re.compile(r'(商务座|特等座|优选一等座|一等座|二等座|高级软卧|软卧|硬卧|动卧|硬座|软座|无座)([^\d\n|]{0,10})(\d+(?:\.\d+)?)(\s*元)')
COMPOUND_DURATION = re.compile(r'(\d+)\s*小时\s*(\d{1,2})\s*分(?:钟)?')
# Advice about how long to stay is a plan. Travel time still needs a queried route.
PLANNED_DURATION = re.compile(r'(?:建议|安排|计划|预留|留出|提前|休息|停留|游玩|游览|参观|逛|小憩|每走|每隔|每游玩|控制在)'
                              r'(?:游玩|游览|停留|参观|休息|时间|时长|控制在|大约|约|至少|出|个|为|[\s*：:])*$')
SLOT = re.compile(r'^(\s*(?:[-*+]\s+)?\*\*(?:上午|下午|中午|晚上|傍晚|早上|早晨|\d{1,2}:\d{2})\s*[｜|：:]\s*([^*\n]{1,100})\*\*)(.*)$')
GENERIC_STOP = re.compile(r'自由|休息|午餐|晚餐|早餐|用餐|美食|抵达|到达|返程|出发|入住|退房|酒店|散步|漫步|周边|附近|待定|兴趣|准备|任选|选择')
ADDRESS = re.compile(r'(地址\**\s*[：:]\**\s*)([^\n。；;\[（(|]{4,80})')


def _number(value):
    try:
        return float(value)
    except (ValueError, TypeError):
        return None


def _metric_values(fact, target_unit):
    value = _number(fact['value'])
    if value is None:
        return {fact['value']}
    unit, kind = fact['unit'].lower(), fact['kind']
    if kind == 'duration':
        seconds = value * (3600 if unit in {'小时', 'hour', 'hours'} else 60 if unit in {'分钟', 'minute', 'minutes'} else 1)
        value = seconds / (3600 if target_unit in {'小时', 'hour', 'hours'} else 60 if target_unit in {'分钟', 'minute', 'minutes'} else 1)
    elif kind == 'distance':
        meters = value * (1000 if unit in {'公里', '千米', 'km'} else 1)
        value = meters / (1000 if target_unit in {'公里', '千米', 'km'} else 1)
    elif kind == 'price':
        currencies = {'元': 'cny', '人民币': 'cny', 'rmb': 'cny', 'cny': 'cny', '美元': 'usd', 'usd': 'usd'}
        if not unit or currencies.get(unit, unit) != currencies.get(target_unit.lower(), target_unit.lower()):
            return set()
    values = {str(value), f'{value:g}'}
    if kind in {'distance', 'duration'}:
        values.update({str(round(value)), str(round(value, 1)), str(round(value, 2))})
    return values


def correct_relative_dates(text, now):
    today = now.date()
    def replace(match):
        try:
            candidates = []
            years = [int(match[1])] if match[1] else (today.year - 1, today.year, today.year + 1)
            for year in years:
                try:
                    candidates.append(date(year, int(match[2]), int(match[3])))
                except ValueError:
                    continue
            actual = min(candidates, key=lambda value: abs((value - today).days))
        except ValueError:
            return '日期待确认'
        prefix = f'{match[1]}年' if match[1] else ''
        absolute = f'{prefix}{int(match[2])}月{int(match[3])}日'
        relative = {-1: '昨天', 0: '今天', 1: '明天', 2: '后天'}.get((actual - today).days)
        return absolute + (f'（{relative}）' if relative else '')
    return RELATIVE_DATE.sub(replace, text)


class GroundedAnswerText:
    def __init__(self, sources, now=None):
        self.sources = sources
        self.now = now or datetime.now(ZoneInfo('Asia/Shanghai'))
        self.parser = PublicAnswerText()
        self.pending = ''
        self.context = ''
        self.heading = ''
        self.notes = {}
        self.places = [place for source in sources for place in source.get('places', [])]
        self.trains, self.block_trains = {}, []
        self.block_subjects, self.block_indent = '', 0
        self.price_columns = set()
        self.fares = {}
        for fare in (fare for source in sources for fare in source.get('fares', [])):
            self.fares.setdefault(fare['seat'], set()).update(price for price in fare['prices'] if price)
        for train in (train for source in sources for train in source.get('trains', [])):
            known = self.trains.setdefault(train['code'], {'times': set(), 'seats': {}, 'offers': set()})
            known['times'].update(train['times'])
            if train.get('offer'):
                known['offers'].add(train['offer'])
            for seat, price in train['seats'].items():
                known['seats'].setdefault(seat, set()).add(price)

    def note(self, kind):
        self.notes[kind] = {'kind': 'unverified_detail', 'message': MISSING.get(kind, '信息待确认'),
                            'retryable': False, 'stage': 'answer_check', 'label': '回答核验'}

    def known_places(self, text):
        """Compare itinerary stops and addresses with names returned by a provider."""
        def plain(value):
            return re.sub(r'[^\w\u4e00-\u9fff]|(?:风景名胜区|风景区|景区|公园|旅游区)', '', value).lower()

        def address(match):
            value = plain(match[2])
            if not value or any(value in plain(known) or plain(known) in value for place in self.places
                                for known in (place['address'], re.sub(r'[（(].*', '', place['address'])) if plain(known)):
                return match[0]
            self.note('address')
            return match[1] + MISSING['address']

        text = ADDRESS.sub(address, text)
        slot = SLOT.match(text)
        if slot and self.places and not GENERIC_STOP.search(slot[2]):
            stops = [plain(part) for part in re.split(r'\s*(?:[&＆+、/→]|或|和|与)\s*', re.sub(r'[（(][^）)]*[）)]', '', slot[2]))]
            names = [plain(place['name']) for place in self.places]
            unknown = [stop for stop in stops if len(stop) > 1 and not any(name and (stop in name or name in stop) for name in names)]
            if unknown:
                self.note('place')
                text = f"{slot[1]}（{MISSING['place']}）{slot[3]}"
        return text

    def price_cells(self, text):
        """A price column may leave the unit to its header; add it so the cells are checked."""
        if not text.lstrip().startswith('|'):
            self.price_columns = set()
            return text
        cells = text.split('|')
        header = {index for index, cell in enumerate(cells) if re.search(r'价|费用|合计|总计|CNY|元', cell) and not re.search(r'\d', cell)}
        if header and not self.price_columns:
            self.price_columns = header
            return text
        for index in self.price_columns & set(range(len(cells))):
            cells[index] = re.sub(r'(\d+(?:\.\d+)?)(\W*)$', r'\1元\2', cells[index]) if re.fullmatch(r'\W*约?\s*\d+(?:\.\d+)?(?:\s*[-–—~至]\s*\d+(?:\.\d+)?)?\W*', cells[index]) else cells[index]
        return '|'.join(cells)

    def known_trains(self, text):
        """Check each named train against its own timetable and fares, not against any train."""
        def code(match):
            if match[1] in self.trains:
                return match[0]
            self.note('train')
            return MISSING['train']

        def flight(match):
            if match[1] in self.trains:
                return match[0]
            self.note('flight')
            return MISSING['flight']

        self.checked_prices = set()
        text = FLIGHT_CODE.sub(flight, TRAIN_CODE.sub(code, text))
        named = [name for name in self.trains if re.search(rf'(?<![A-Za-z0-9]){name}(?![0-9])', text)]
        if not named and self.heading:
            named = [name for name in self.trains if re.search(rf'(?<![A-Za-z0-9]){name}(?![0-9])', self.heading)]
        # Fares are often listed on the lines below the train they belong to.
        if named or not text.strip():
            self.block_trains = named
        elif re.search(r'座|卧|票|历时|耗时', text) or re.match(r'\s*\|\s*\|', text):
            named = self.block_trains
        if not named:
            return text
        times = {time for name in named for time in self.trains[name]['times']}

        def known(hour, minute):
            return f'{int(hour):02}:{minute}' in times

        def period(match):
            if known(match[1], match[2]) and known(match[4], match[5]):
                return match[0]
            self.note('time')
            return MISSING['time']

        def cell(match):
            if known(match[2], match[3]):
                return match[0]
            self.note('time')
            return match[1] + MISSING['time']

        text = TIME_RANGE.sub(period, text)
        if text.lstrip().startswith('|'):
            text = re.sub(rf'(\|[^|\d\n]*){CLOCK}(?=[^|\d\n]*(?:\||$))', cell, text)

        def fare(match):
            prices = {price for name in named for price in self.trains[name]['seats'].get(match[1], ()) if price}
            # A line may state the overall range first and then give one train as an example.
            if re.search(r'区间|范围|合计|最低|最高|起', text):
                prices |= self.fares.get(match[1], set())
            if any(abs(float(match[3]) - price) < 0.01 for price in prices):
                self.checked_prices.add(match[3])
                return match[0]
            self.note('price')
            return match[1] + match[2] + MISSING['price']

        return SEAT_PRICE.sub(fare, text)

    def line(self, text):
        text = re.sub(r'(?<![A-Za-z0-9.])(\d+)\s*h\s*(\d{1,2})\s*m(?:in)?(?![a-z])', r'\1小时\2分', text, flags=re.I)
        # Prices are checked in one notation, so “¥295” cannot skip the check.
        text = re.sub(r'[¥￥]\s*(\d[\d,]*(?:\.\d+)?)(?:\s*元)?', lambda match: match[1].replace(',', '') + '元', text)
        text = self.known_trains(self.price_cells(self.known_places(correct_relative_dates(text, self.now))))
        cited = set(re.findall(r'\[(E\d+)\]', text))
        by_id = {source['id']: source for source in self.sources}
        text = re.sub(r'\[(E\d+)\]', lambda m: m[0] if m[1] in by_id else '［依据待确认］', text)
        # The computed range backs a “lowest price” sentence even when the query itself is cited.
        summary = re.search(r'区间|范围|合计|总价|最低|最高|最便宜', text)
        sources = [source for source in self.sources if not cited or source['id'] in cited or summary and source['label'].startswith('票价汇总')]

        def canonical(value):
            return re.sub(r'<br\s*/?>|[\s*#【】\[\]()（）]', '', value).lower()

        current = canonical(text)
        below_train = ' '.join(self.block_trains) if re.search(r'座|卧|票|历时|耗时', text) or re.match(r'\s*\|\s*\|', text) else ''
        subjects = {fact['subject'] for source in self.sources for fact in source['facts'] if fact.get('subject')}
        # “尖峰酒店（长江大桥店）” may be shortened to “尖峰酒店” unless two branches share that name.
        branches = {}
        for subject in subjects:
            branches.setdefault(canonical(re.split(r'[（(]', subject)[0]), set()).add(subject)
        short = {canonical(next(iter(full))): name for name, full in branches.items() if len(full) == 1 and len(name) > 3}

        def names(subject, where):
            return subject in where or subject in short and short[subject] in where

        # In “距黄鹤楼约435米” the tower is only the reference; the line is still about the hotel.
        about = re.sub('(?:距离|[距离近到])(?:' + '|'.join(map(re.escape, sorted(filter(None, map(canonical, subjects)), key=len, reverse=True))) + ')', '', current) if subjects else current
        mentioned = {canonical(subject) for subject in subjects if names(canonical(subject), about)}
        # Details are often indented under the bullet that names the hotel.
        indent = len(text) - len(text.lstrip())
        if mentioned:
            self.block_subjects, self.block_indent = about, indent
        elif text.strip() and indent <= self.block_indent:
            self.block_subjects = ''
        context = canonical(self.heading + below_train + text) + self.block_subjects
        offers = {f'{price:g}' for code, train in self.trains.items() if canonical(code) in current for price in train['offers']}
        used = set()
        unnamed = {kind: sum(any(fact['kind'] == kind and not fact.get('subject') for fact in source['facts']) for source in self.sources)
                   for kind in METRICS}
        # “交叉口西200米” is part of a returned address, not a route distance.
        addresses = [place['address'] for place in self.places if len(place['address']) > 5 and place['address'] in text]
        # A station's address field lists its lines, so naming the station supports them.
        stations = [place['address'] for place in self.places if re.search(r'\d号线|\d路', place['address'])
                    and len(place['name']) > 2 and re.split(r'[-(（]', place['name'])[0] in text]

        def supported(kind, value, unit):
            for source in sources:
                for fact in source['facts']:
                    if fact['kind'] != kind:
                        continue
                    subject = canonical(fact.get('subject', ''))
                    # A rating for one named hotel cannot establish another's.
                    if subject and (not names(subject, context) or mentioned and subject not in mentioned):
                        if kind != 'price' or value not in offers or f"{_number(fact['value']) or 0:g}" != value:
                            continue
                    # Without a citation, only one possible source may answer.
                    if not subject and source['id'] not in cited and unnamed.get(kind, 0) != 1 and not (summary and source['label'].startswith('票价汇总')):
                        continue
                    if value in _metric_values(fact, unit):
                        used.add(source['id'])
                        return True
            return False

        # “4小时42分” is one duration. Checked apart, each half would look unsupported.
        kept = []

        def compound(match):
            minutes = int(match[1]) * 60 + int(match[2])
            prefix = text[max(0, match.start() - 16):match.start()]
            if PLANNED_DURATION.search(prefix) or supported('duration', str(minutes), '分钟'):
                kept.append(match[0])
                return f'\ue000{chr(0xe100 + len(kept) - 1)}'
            self.note('duration')
            return MISSING['duration']

        text = COMPOUND_DURATION.sub(compound, text)

        for kind, pattern in METRICS.items():
            def replace(match):
                unit = match[2] or '' if match.lastindex >= 2 else ''
                if any(match[0] in value for value in addresses) or kind == 'transit' and any(match[0] in value for value in stations):
                    return match[0]
                # User budgets and proposed schedules are plans, not quotes.
                prefix = text[max(0, match.start() - 16):match.start()]
                if kind == 'price' and re.search(r'预算|计划花费', prefix):
                    return match[0]
                if kind == 'duration' and PLANNED_DURATION.search(prefix):
                    return match[0]
                if kind == 'duration' and match[1] == '24' and unit == '小时':
                    return match[0]    # “24小时开放” is opening information.
                ends = re.split(r'\s*[-–—~至]\s*', match[1]) if kind == 'price' else [match[1]]
                if all(supported(kind, end, unit) or kind == 'price' and end in self.checked_prices for end in ends):
                    return match[0]
                self.note(kind)
                return MISSING[kind]
            text = pattern.sub(replace, text)
        text = re.sub(r'(费用待确认)(?:\s*[-–—~至]\s*费用待确认)+', r'\1', text)
        # “40-60分钟” is one estimate; do not leave half of it behind.
        text = re.sub(r'\d+(?:\.\d+)?\s*[-–—~至到]\s*(?=(?:耗时|距离)待确认)', '', text)

        text = re.sub('\ue000(.)', lambda match: kept[ord(match[1]) - 0xe100], text)

        if re.search(r'开放|营业|入园|开馆|闭馆|休馆', text):
            time_pattern = re.compile(r'\d{1,2}[:：]\d{2}(?:\s*[-–—~至]\s*\d{1,2}[:：]\d{2})?')
            def hours(match):
                for source in sources:
                    for fact in source['facts']:
                        if fact['kind'] == 'hours' and match[0].replace('：', ':') in fact['value'].replace('：', ':'):
                            if fact['subject'] and fact['subject'].lower() not in context:
                                continue
                            used.add(source['id'])
                            return match[0]
                self.note('hours')
                return MISSING['hours']
            text = time_pattern.sub(hours, text)
            closure = re.compile(r'(?:每)?(?:周|星期)[一二三四五六日天][^。；\n]{0,10}(?:闭馆|休馆)')
            def closed(match):
                for source in sources:
                    if any(fact['kind'] == 'hours' and match[0] in fact['value'] for fact in source['facts']):
                        used.add(source['id'])
                        return match[0]
                self.note('hours')
                return '闭馆安排待确认'
            text = closure.sub(closed, text)

        weather = [source for source in self.sources if any(fact['kind'] == 'weather' for fact in source['facts'])]
        specific_weather = re.search(r'中雨|大雨|小雨|暴雨|降雨|转晴|气温\s*(?:为|约)?\s*-?\d|\d\s*[℃°]|(?:今天|明天|后天|\d月\d+日).{0,10}(?:晴|阴|多云)', text)
        hypothetical = re.search(r'如果|若(?:遇|有|是|下)|如遇|遇到|可能|建议.*(?:雨天|晴天)|预报.*(?:待确认|未查询)', text)
        if specific_weather and not hypothetical:
            date_tokens = re.findall(r'(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日', text)
            covered_dates = {fact['date'][5:10] for source in weather for fact in source['facts'] if re.match(r'\d{4}-\d{2}-\d{2}', fact['date'])}
            outside = any(f'{int(month):02}-{int(day):02}' not in covered_dates for _, month, day in date_tokens)
            states = re.findall(r'雷阵雨|大暴雨|暴雨|中雨|小雨|阵雨|晴|多云|阴|大雪|小雪', text)
            actual = ' '.join(fact['value'] for source in weather for fact in source['facts'])
            conflicting = any(state not in actual for state in states)
            temperatures = re.findall(r'(-?\d+(?:\.\d+)?)\s*(?:℃|摄氏度|°)', text)
            actual_temperatures = {value for source in weather for fact in source['facts'] if fact['unit'] == '℃' for value in _metric_values(fact, '℃')}
            conflicting = conflicting or any(value not in actual_temperatures for value in temperatures)
            if not weather or outside or conflicting:
                self.note('weather')
                text = '天气预报待确认：本次没有取得覆盖上述日期的预报，请在出行前查询。'
                used.clear()
            else:
                used.add(weather[0]['id'])
        if used:
            missing = sorted(used - set(re.findall(r'\[(E\d+)\]', text)))
            if missing and not text.lstrip().startswith('|'):
                text += ' ' + ' '.join(f'[{value}]' for value in missing)
        self.context = (self.context + '\n' + text)[-500:]
        if re.match(r'^\s*(?:#{1,6}\s|\*\*[^*]+\*\*\s*$)', text):
            self.heading = text
        return text

    def feed(self, chunk):
        self.pending += self.parser.feed(chunk)
        result = []
        while '\n' in self.pending:
            line, self.pending = self.pending.split('\n', 1)
            result.append(self.line(line) + '\n')
        return ''.join(result)

    def finish(self):
        text, self.pending = self.pending, ''
        return self.line(text) if text else ''


def guard_answer(text, sources, now=None):
    guard = GroundedAnswerText(sources, now)
    answer = guard.feed(text) + guard.finish()
    return answer, list(guard.notes.values())

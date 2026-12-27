from typing import Literal

from langchain_core.tools import tool
from pydantic import BaseModel, Field

from backend.app.services.fliggy import Fliggy

DATE = r'^\d{4}-\d{2}-\d{2}$'


class FlightQuery(BaseModel):
    date: str = Field(pattern=DATE, description='出发日期，如 2027-01-02。按当前北京时间换算“明天”“周六”')
    origin: str = Field(min_length=1, max_length=20, description='用户说的出发城市中文名。用户没说过就不要猜')
    destination: str = Field(min_length=1, max_length=20, description='到达城市中文名；目的地没有机场时填最近的有机场的城市')
    return_date: str = Field(default='', pattern=rf'{DATE}|^$', description='往返时填返程日期，此时价格为往返合计；单程留空')
    earliest_hour: int = Field(default=0, ge=0, le=24)
    latest_hour: int = Field(default=24, ge=0, le=24)
    direct_only: bool = Field(default=False, description='用户只要直飞时为 true')
    sort: Literal['price', 'duration', 'departure'] = 'price'


class HotelQuery(BaseModel):
    city: str = Field(min_length=1, max_length=20, description='城市中文名')
    check_in: str = Field(pattern=DATE, description='入住日期')
    check_out: str = Field(pattern=DATE, description='离店日期')
    near: str = Field(default='', max_length=30, description='靠近的景点或商圈，如黄鹤楼')
    stars: str = Field(default='', pattern=r'^([1-5](,[1-5]){0,4})?$', description='星级，如 4,5')
    max_price: int = Field(default=0, ge=0, le=100000, description='每晚最高价格，未限制填 0')
    sort: Literal['rating', 'price', 'distance'] = 'rating'


@tool(args_schema=FlightQuery)
async def search_fliggy_flights(date: str, origin: str, destination: str, return_date: str = '', earliest_hour: int = 0,
                                latest_hour: int = 24, direct_only: bool = False, sort: str = 'price') -> dict:
    """在飞猪查询国内和国际航班的班次、时刻与参考票价，支持往返。只能查询，不能订票。"""
    return await Fliggy().flights(date, origin, destination, return_date, earliest_hour, latest_hour, direct_only, sort)


@tool(args_schema=HotelQuery)
async def search_fliggy_hotels(city: str, check_in: str, check_out: str, near: str = '', stars: str = '', max_price: int = 0, sort: str = 'rating') -> dict:
    """在飞猪按日期查询酒店、民宿的名称、地址、档次和每晚参考价。只能查询，不能预订。"""
    return await Fliggy().hotels(city, check_in, check_out, near, stars, max_price, sort)

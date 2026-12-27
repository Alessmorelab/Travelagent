from langchain_core.tools import tool
from pydantic import BaseModel, Field

from backend.app.services.railway import Railway


class TicketQuery(BaseModel):
    date: str = Field(pattern=r'^\d{4}-\d{2}-\d{2}$', description='乘车日期，如 2027-01-02。按当前北京时间换算“明天”“周六”')
    origin: str = Field(min_length=1, max_length=20, description='用户说的出发城市或车站。城市写“武汉”，指定车站写“武汉站”。用户没说过就不要猜')
    destination: str = Field(min_length=1, max_length=20, description='到达城市或车站；目的地没有火车站时填最近的城市')
    via: str = Field(default='', max_length=20, description='仅当用户指定中转城市时填写')
    earliest_hour: int = Field(default=0, ge=0, le=24, description='最早出发的钟点，上午填 6')
    latest_hour: int = Field(default=24, ge=0, le=24, description='最晚出发的钟点，上午填 12')
    high_speed_only: bool = Field(default=False, description='用户明确要高铁或动车时为 true。程序按席别判断，不看车次字母')


class StopsQuery(BaseModel):
    train_code: str = Field(min_length=2, max_length=6, description='车次，如 G684')
    date: str = Field(pattern=r'^\d{4}-\d{2}-\d{2}$', description='列车始发日期')


@tool(args_schema=TicketQuery)
async def search_train_tickets(date: str, origin: str, destination: str, via: str = '', earliest_hour: int = 0,
                               latest_hour: int = 24, high_speed_only: bool = False) -> dict:
    """查询国内火车票的车次、时刻、票价和余票。没有直达车时自动返回中转方案。只能查询，不能购票。"""
    return await Railway().tickets(date, origin, destination, via, earliest_hour, latest_hour, high_speed_only)


@tool(args_schema=StopsQuery)
async def get_train_stops(train_code: str, date: str) -> dict:
    """查询某一趟列车经过哪些车站及到发时间。查两地之间的车票请用 search_train_tickets。"""
    return await Railway().stops(train_code, date)

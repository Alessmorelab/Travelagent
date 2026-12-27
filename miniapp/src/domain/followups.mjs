// 根据这次查过什么，给出用户最可能接着问的话。只用规则，不多调用一次模型。
const TOPICS = [
  [/^12306/, ['坐飞机会更划算吗？', '返程有哪些车次？', '有没有更晚一点的车？']],
  [/^飞猪：查询航班/, ['坐高铁要多久、多少钱？', '只看直飞的航班', '返程航班有哪些？']],
  [/^飞猪：查询酒店/, ['有没有更便宜的？', '哪家离地铁最近？']],
  [/天气/, ['这种天气适合去哪里玩？', '帮我安排一天的行程']],
  [/路线|方案/, ['打车过去大概多少钱？', '附近有什么好吃的？']],
  [/地点|检索|查找/, ['把这些地方排成一天的行程', '住在哪个区域更方便？']],
];

/** @returns {string[]} 最多三条，点一下就按原文发送。 */
export function followups(message, itinerary, query = '') {
  if (!message || message.role !== 'assistant' || message.mode !== 'live' || !message.content || ['streaming', 'interrupted'].includes(message.status)) return [];
  const labels = (Array.isArray(message.sources) ? message.sources : []).map((source) => String(source?.label || ''));
  const destination = String(itinerary?.destination || '').trim();
  const list = itinerary ? ['节奏再轻松一点', '每天加一家当地餐厅', destination ? `去${destination}坐高铁还是飞机？` : '如果下雨怎么调整？'] : [];
  // 一次查了几类时，每类先各取一条，避免全是同一个方向。
  const matched = itinerary ? [] : TOPICS.filter(([pattern]) => labels.some((label) => pattern.test(label))).map(([, items]) => items);
  for (let round = 0; round < 3; round++) for (const items of matched) if (items[round]) list.push(items[round]);
  const asked = String(query).replace(/[？?。\s]/g, '');
  return [...new Set(list)].filter((item) => item.replace(/[？?。\s]/g, '') !== asked).slice(0, 3);
}

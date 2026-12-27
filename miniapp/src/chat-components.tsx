import { useEffect, useMemo, useRef, useState } from 'react';
import Taro from '@tarojs/taro';
import { Button, Input, RichText, Text, Textarea, View } from '@tarojs/components';
import type { ChatSnapshot, Message, Progress, State } from './domain/travel.mjs';
import { AGENTS } from './domain/travel.mjs';
import type { RemoteConversation } from './services/chat-client.mjs';
import { Presence, Sheet } from './components';
import { chatClient, goTab, sendQuery, store } from './stores/travel';
import { Icon } from './icon';
import { assistantBlocks, plainMarkdown } from './domain/message-format.mjs';
import { itineraryForMessage } from './domain/map-data.mjs';
import { readSources } from './domain/query-sources.mjs';
import type { QuerySource } from './domain/query-sources.mjs';

const factLabels: Record<string, string> = { price: '费用', distance: '距离', duration: '耗时', rating: '评分', exit: '出口', transit: '线路', hours: '开放信息', weather: '天气' };

export function QuerySources({ sources, available, onClose }: { sources: QuerySource[]; available: boolean; onClose(): void }) {
  const [expanded, setExpanded] = useState<string[]>([]);
  return <Sheet title='查询依据' onClose={onClose}>
    <Text className='sheet-description'>编号对应回复中的 [E1] 等标记。这里展示生成回复时的查询字段，编辑行程不会刷新这些记录；查询成功不代表每个描述都已核实。</Text>
    {!sources.length && <Text className='note'>{available ? '本条回复没有可展示的查询依据。' : '这条历史回复未保存查询依据，不能事后认定其中的数字已经核实。可重新发起查询获取依据。'}</Text>}
    {sources.map((source) => <View className='query-source' key={source.id}>
      <Text className='query-source-title'>[{source.id}] {source.label}</Text>
      <Text>来源：{source.source}</Text>
      <Text>{source.retrieved_at ? '查询时间' : '结果接收时间'}：{source.retrieved_at || source.received_at || '未提供'}</Text>
      {!!source.query && <Text>查询范围：{source.query}</Text>}
      {source.facts.map((fact, index) => <Text key={index}>{fact.subject ? `${fact.subject} · ` : ''}{factLabels[fact.kind] || '返回字段'}：{fact.value}{fact.unit}{fact.date ? `（${fact.date}）` : ''}</Text>)}
      {!!source.excerpt && <Button className='text-button' onClick={() => setExpanded((previous) => previous.includes(source.id) ? previous.filter((id) => id !== source.id) : [...previous, source.id])}>{expanded.includes(source.id) ? '收起返回片段' : '查看查询返回片段'}</Button>}
      {expanded.includes(source.id) && <Text className='query-source-excerpt' selectable>{source.excerpt}</Text>}
    </View>)}
  </Sheet>;
}

/** Taro's web field sends on Enter but still adds the line break, and it also
 * sends when Enter only picks a word in a Chinese input method. */
function EnterToSend({ onSend }: { onSend: () => void }) {
  const send = useRef(onSend);
  send.current = onSend;
  useEffect(() => {
    if (process.env.TARO_ENV !== 'h5') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.target as Element | null)?.closest?.('.composer-input')) return;
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229 || event.shiftKey) return;
      event.preventDefault(); send.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  return null;
}

export function ChatComposer({ busy, blocked, value, onChange, onSend, onStop, onMore, onKeyboardHeight }: {
  busy: boolean; blocked: boolean; value: string; onChange: (value: string) => void;
  onSend: () => void; onStop: () => void; onMore: () => void; onKeyboardHeight: (height: number) => void;
}) {
  return <View className='composer'>
    <View className='composer-input-row'>
      <Textarea className='composer-input' value={value} disabled={blocked} autoHeight maxlength={4000}
        placeholder={busy ? '可以先写下一个问题' : '问行程、路线、天气或美食'} ariaLabel='消息输入框'
        confirmType='send' showConfirmBar={false} holdKeyboard adjustPosition={false}
        onInput={(event) => onChange(event.detail.value)} onConfirm={() => { if (!busy) onSend(); }}
        onKeyboardHeightChange={(event) => onKeyboardHeight(event.detail.height)} />
    </View>
    <View className='composer-actions'>
      <Button className='composer-more' disabled={blocked} onClick={onMore} ariaLabel='旅行偏好：出发地、人数和预算'><Icon name='settings' /></Button>
      <Button className={`composer-send ${busy ? 'is-busy' : ''}`} disabled={blocked || (!busy && !value.trim())}
        onClick={busy ? onStop : onSend} ariaLabel={busy ? '停止生成' : '发送消息'}><Icon name={busy ? 'stop' : 'send'} /></Button>
    </View>
    <EnterToSend onSend={() => { if (!busy && !blocked) onSend(); }} />
  </View>;
}

export function ChatMessage({ message, state, latest }: { message: Message; state: State; latest: boolean }) {
  const blocks = useMemo(() => message.role === 'assistant' ? assistantBlocks(message.content) : [], [message.role, message.content]);
  const itinerary = useMemo(() => itineraryForMessage(message), [message.role, message.content, message.status, message.itinerary]);
  const [saving, setSaving] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const sources = useMemo(() => readSources(message.sources), [message.sources]);
  const [destination, setDestination] = useState('');
  const [saveError, setSaveError] = useState('');
  const copy = () => { void Taro.setClipboardData({ data: message.content }).catch(() => store.toast('复制失败，请长按选择文字')); };
  const saved = state.trips.find((trip) => trip.messageId === message.id);
  const openTrip = (id: string) => { store.focusTrip(id); goTab('trips'); };
  // Saving stays in the conversation; the toast is the way to go and look.
  const save = (place: string) => {
    try { const id = store.saveAssistantTrip(message, place); setSaving(false); store.toast('已保存到行程', { label: '去看看', run: () => openTrip(id) }); }
    catch (error) { setSaveError((error as Error).message); setSaving(true); }
  };
  if (message.role === 'user') return <View className='message user'><Text className='user-message-text' selectable>{message.content}</Text></View>;
  const interrupted = message.status === 'interrupted';
  return <View className='message assistant'>
    {message.mode === 'demo' && <Text className='message-mode'>示例回复</Text>}
    {latest && state.busy && state.connectionStatus === 'reconnecting' && <Text className='note'>连接中断，正在恢复同一次回复…</Text>}
    <TaskProgress steps={message.progress || (latest ? state.progress : [])} busy={latest && state.busy} answering={!!message.content} />
    <View className={`assistant-answer ${message.status === 'streaming' ? 'streaming' : ''}`}>{blocks.map((block, index) =>
      <View className='answer-block' key={index}><RichText nodes={block} userSelect /></View>)}</View>
    {!message.content && !(state.busy && latest) && <Text className='reply-stopped'>回复已停止</Text>}
    {interrupted && !!message.content && <Text className='reply-stopped'>回复未完成</Text>}
    {message.warnings?.some((warning) => warning.kind === 'unverified_detail') && <Text className='note'>标着“待确认”的内容没有在查询结果中找到依据，出行前请再核实。</Text>}
    {itinerary && message.status !== 'streaming' && <View className='card reply-itinerary'>
      <Text className='reply-itinerary-title'>{itinerary.destination ? `${itinerary.destination}行程` : '按天行程'}</Text>
      {itinerary.days.map((day, index) => <View className='reply-day' key={index}>
        <Text className='day-badge'>第 {index + 1} 天</Text><Text>{day.map((activity) => activity.title).join(' → ')}</Text></View>)}
      <View className='button-row'>
        <Button className='secondary-button' onClick={() => store.openMap('message', message.id)}>看地图</Button>
        {saved ? <Button className='secondary-button saved' onClick={() => openTrip(saved.id)}><Icon name='check' />已保存 · 查看</Button>
          : <Button className='primary-button' onClick={() => { setSaveError(''); setDestination(itinerary.destination); if (itinerary.destination) save(itinerary.destination); else setSaving(true); }}>保存行程</Button>}
      </View>
    </View>}
    {message.status !== 'streaming' && <View className='message-actions'>
      {!!message.content && <Button className='text-button' onClick={copy} ariaLabel='复制回复'><Icon name='copy' />复制</Button>}
      {message.mode === 'live' && !!message.content && <Button className='text-button' onClick={() => setShowSources(true)}><Icon name='source' />查询依据{sources.length ? ` ${sources.length}` : ''}</Button>}
      {latest && !state.busy && !!state.lastQuery && <Button className='text-button' onClick={() => sendQuery(state.lastQuery || '', interrupted ? true : 'regenerate')}><Icon name='refresh' />{interrupted ? '继续这次回答' : '重新生成'}</Button>}
    </View>}
    <Presence>{showSources && <QuerySources sources={sources} available={Array.isArray(message.sources)} onClose={() => setShowSources(false)} />}</Presence>
    <Presence>{saving && itinerary && <Sheet title='保存行程' onClose={() => setSaving(false)} footer={<>
      {saveError && <Text className='form-error'>{saveError}</Text>}
      <Button className='primary-button' onClick={() => save(destination)}>保存行程</Button>
    </>}>
      <Text className='sheet-description'>{message.mode === 'demo' ? '这是示例回复，保存后仍标记为示例。' : '请核对下方安排；原始回复会保存在草稿中。'} 日期、人数和预算暂不填入。</Text>
      <View className='form-field'><Text className='field-label'>目的地</Text><Input className='form-input' value={destination} maxlength={60} placeholder='请填写目的地' onInput={(event) => setDestination(event.detail.value)} /></View>
      {itinerary.days.map((day, index) => <View className='import-day' key={index}><Text>第 {index + 1} 天</Text>{day.map((activity, i) => <Text key={i}>{activity.time} · {activity.title}{activity.detail ? `\n${plainMarkdown(activity.detail)}` : ''}</Text>)}</View>)}
      {itinerary.notes && <View className='import-day'><Text>其他信息</Text><Text>{plainMarkdown(itinerary.notes)}</Text></View>}
    </Sheet>}</Presence>
  </View>;
}

/** The steps are the waiting screen: open while searching, folded once the answer starts. */
export function TaskProgress({ steps, busy, answering }: { steps: Progress[]; busy: boolean; answering: boolean }) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!busy) return;
    setElapsed(0); setChosen(null); const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  if (!steps.length && !busy) return null;
  const open = steps.length > 0 && (chosen ?? (busy && !answering));
  const running = steps.filter((step) => step.state === 'running').at(-1);
  // While the list is open it already names the current step.
  const label = !busy ? `查询了 ${steps.length} 步` : answering ? '正在写回答' : !steps.length ? '正在理解你的问题' : open ? '正在查询' : running?.label || '正在整理回复';
  // Every child stays mounted: the web build appends late children after the arrow.
  return <View className='reply-progress'>
    <Button className='progress-toggle' onClick={() => setChosen(!open)} ariaLabel={open ? '收起查询进度' : '展开查询进度'}>
      <View className={`thinking-dot ${busy ? '' : 'done'}`} /><Text className={busy ? 'shimmer' : ''}>{label}</Text>
      <Text className='progress-time'>{elapsed > 0 ? `${elapsed} 秒` : ''}</Text><View className={`turn-arrow ${open ? 'open' : ''}`}><Icon name='down' /></View>
    </Button>
    <View className={`progress-steps ${open ? 'open' : ''}`}><View>{steps.map((step) => <View className={`task-step ${step.state}`} key={step.key}>
      <View className='task-dot'>{step.state === 'complete' && <Icon name='check' />}</View><Text>{step.label}{step.state === 'interrupted' ? '（未完成）' : ''}</Text></View>)}</View></View>
  </View>;
}

type HistoryItem = ChatSnapshot | RemoteConversation;
const changedAt = (item: HistoryItem) => item.updated < 1e12 ? item.updated * 1000 : item.updated;
function groupByDay(items: HistoryItem[]) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const groups = [['今天', 0], ['昨天', 1], ['最近 7 天', 7], ['更早', Infinity]] as const;
  const rest = [...items].sort((a, b) => changedAt(b) - changedAt(a));
  return groups.map(([title, days]) => {
    const since = today.getTime() - days * 86400000;
    const found = rest.filter((item) => changedAt(item) >= since);
    rest.splice(0, found.length);
    return { title, items: found };
  }).filter((group) => group.items.length);
}

export function HistorySheet({ state, onClose }: { state: State; onClose: () => void }) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const demo = state.connection.mode === 'demo';
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    if (demo) {
      setItems(store.getChatHistory(true).filter((item) => item.mode === 'demo')); setLoading(false);
    } else {
      chatClient.list(state.connection.apiUrl).then((list) => { if (active) setItems(list); })
        .catch((err: Error) => { if (active) setError(err.message); })
        .finally(() => { if (active) setLoading(false); });
    }
    return () => { active = false; };
  }, [demo, state.connection.apiUrl, revision]);
  const current = Object.values(state.activeChats);
  const open = async (item: HistoryItem) => {
    if (loading) return;
    if (current.includes(item.id) && item.agent === state.agent && state.messages.some((message) => message.agent === item.agent)) { onClose(); goTab('assistant'); return; }
    setLoading(true); setError('');
    try {
      const detail = demo ? null : await chatClient.get(state.connection.apiUrl, item.id);
      // Leaving a running reply keeps what has arrived; it can be continued from history.
      if (store.getState().busy) store.cancelMessage(true);
      store.restoreConversation(detail ? { ...detail, mode: 'live', thread_id: detail.id } : item as ChatSnapshot);
      onClose(); goTab('assistant');
    } catch (err) { setError((err as Error).message); }
    finally { setLoading(false); }
  };
  const remove = async (item: HistoryItem) => {
    if (loading) return;
    if (state.busy && current.includes(item.id)) { store.toast('这份对话正在回答，请先停止'); return; }
    const result = await Taro.showModal({ title: '删除这份对话？', content: `${item.title}\n删除后不能恢复。`, confirmColor: '#c0352b', confirmText: '删除' });
    if (!result.confirm) return;
    setError('');
    try {
      if (!demo) await chatClient.delete(state.connection.apiUrl, item.id);
      store.deleteLocalConversation(item.id);
      setItems((list) => list.filter((value) => value.id !== item.id));
    } catch (err) { setError((err as Error).message); }
  };
  return <Sheet title='历史对话' onClose={onClose}>
    {error && <View className='chat-error'><Text>{error}</Text><Button className='text-button' onClick={() => setRevision((value) => value + 1)}>重新读取</Button></View>}
    {loading && !items.length && <View className='list-loading' ariaLabel='正在读取对话'><View /><View /><View /></View>}
    {!loading && !error && !items.length && <View className='empty-inline'><Icon name='chat' /><Text>还没有聊过。回到首页问一句，就会出现在这里。</Text></View>}
    {groupByDay(items).map((group) => <View className='history-group' key={group.title}><Text className='history-day'>{group.title}</Text>
      {group.items.map((item) => <View className={`history-row ${current.includes(item.id) ? 'current' : ''}`} key={item.id}>
        <View className='history-copy' onClick={() => void open(item)}><Text>{item.title}</Text>{item.agent !== 'team' && <Text>{AGENTS.find((agent) => agent.id === item.agent)?.label}</Text>}</View>
        <Button className='row-remove' onClick={() => void remove(item)} ariaLabel={`删除对话：${item.title}`}><Icon name='trash' /></Button></View>)}</View>)}
  </Sheet>;
}

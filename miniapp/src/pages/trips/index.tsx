import { useState } from 'react';
import Taro, { useDidShow } from '@tarojs/taro';
import { Button, Input, Picker, ScrollView, Text, Textarea, View } from '@tarojs/components';
import { dayCount, formatDate } from '../../domain/travel.mjs';
import type { Activity, Trip } from '../../domain/travel.mjs';
import { coverFor, Empty, PageHeading, PreferenceSheet, Scenic, Sheet, Toast } from '../../components';
import { navMetrics } from '../../nav';
import { Icon } from '../../icon';
import { QuerySources } from '../../chat-components';
import { readSources } from '../../domain/query-sources.mjs';
import { TripDetailsSheet } from '../../trip-details-sheet';
import { DayAdjustmentSheet } from '../../day-adjustment-sheet';
import { PlaceSearch } from '../../place-search';
import { formatTripText, tripEndDate } from '../../domain/trip-details.mjs';
import { ItineraryMap } from '../../itinerary-map';
import { itineraryForMessage } from '../../domain/map-data.mjs';
import { plainMarkdown } from '../../domain/message-format.mjs';
import { isProtectedActivity, MAX_DAY_ACTIVITIES } from '../../domain/day-adjustment.mjs';
import { store, useTravelState } from '../../stores/travel';


function ActivitySheet({ trip, day, index, onClose }: { trip: Trip; day: number; index: number; onClose: () => void }) {
  const existing = index >= 0 ? trip.days[day]?.[index] : undefined;
  const [value, setValue] = useState<Pick<Activity, 'title' | 'time' | 'detail'>>({
    title: existing?.title || '', time: existing?.time === '时间待定' ? '' : existing?.time || '', detail: existing?.detail || ''
  });
  const [error, setError] = useState('');
  const [targetDay, setTargetDay] = useState(day);
  const dates = trip.days.map((_, position) => `第 ${position + 1} 天 · ${tripEndDate(trip.startDate, position + 1) || '日期待定'}`);
  const changed = targetDay !== day || value.title !== existing?.title || value.detail !== existing?.detail
    || (value.time || '时间待定') !== (existing?.time || '时间待定');
  const save = () => { try { store.editActivity(trip.id, day, index, value, targetDay); onClose(); } catch (e) { setError((e as Error).message); } };
  const remove = async () => {
    const result = await Taro.showModal({ title: '删除这项安排？', content: existing?.title || '', confirmText: '删除', confirmColor: '#c0352b' });
    if (result.confirm) { store.removeActivity(trip.id, day, index); onClose(); }
  };
  return <Sheet title={existing ? '编辑安排' : `添加到第 ${day + 1} 天`} onClose={onClose} footer={<>
    {error && <Text className='form-error'>{error}</Text>}
    <Button className='primary-button' onClick={save}>{targetDay === day ? '保存安排' : `保存到第 ${targetDay + 1} 天`}</Button>
  </>}>
    {dates.length > 1 && <View className='form-field'><Text className='field-label'>安排在哪一天</Text>
      <Picker mode='selector' range={dates} value={targetDay} onChange={(event) => { setTargetDay(Number(event.detail.value)); setError(''); }}>
        <View className='form-input date-value'>{dates[targetDay]}<Icon name='down' /></View>
      </Picker>
      {targetDay !== day && <Text className='muted'>保存后排在第 {targetDay + 1} 天末尾。</Text>}
    </View>}
    <View className='form-field'><Text className='field-label'>地点或安排</Text><Input className='form-input' value={value.title} maxlength={100} placeholder='例如：黄鹤楼' onInput={(e) => setValue({ ...value, title: e.detail.value })} /></View>
    <View className='form-field'><Text className='field-label'>时间</Text><Input className='form-input' value={value.time} maxlength={40} placeholder='例如：上午或 09:00' onInput={(e) => setValue({ ...value, time: e.detail.value })} /></View>
    <View className='form-field'><Text className='field-label'>备注</Text><Textarea className='form-input trip-note-input' value={value.detail} maxlength={5000} placeholder='添加玩法、交通或提醒' onInput={(e) => setValue({ ...value, detail: e.detail.value })} /></View>
    {existing && !trip.sample && <View className='form-field'>
      <Button className='secondary-button' onClick={() => store.setActivityLocked(trip.id, day, index, !existing.locked)}>{existing.locked ? '解除活动锁定' : '锁定活动'}</Button>
      <Text className='note'>{existing.locked ? '已锁定。AI 调整时会保留该活动。' : '已预约或不想改的安排可以锁定。'}</Text>
    </View>}
    {existing && !changed && <View className='button-row'><Button className='text-button' disabled={index === 0} onClick={() => { store.moveActivity(trip.id, day, index, -1); onClose(); }}>上移</Button><Button className='text-button' disabled={index === trip.days[day].length - 1} onClick={() => { store.moveActivity(trip.id, day, index, 1); onClose(); }}>下移</Button></View>}
    {existing && <Button className='text-button danger' onClick={() => void remove()}>删除这项安排</Button>}
  </Sheet>;
}

export default function TripsPage() {
  const state = useTravelState('trips');
  const [selectedId, setSelectedId] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [showSources, setShowSources] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const openTrip = (id: string) => { setMapOpen(false); setSelectedId(id); store.clearTripFocus(); };
  useDidShow(() => { const id = store.getState().focusTripId; if (id) openTrip(id); });
  const trip = state.trips.find((item) => item.id === selectedId) || state.trips[0];
  const day = Math.max(0, Math.min(state.activeDay, (trip?.days.length || 1) - 1));
  const copy = async () => {
    if (!trip) return;
    try { await Taro.setClipboardData({ data: formatTripText(trip) }); store.toast('行程已复制，可粘贴分享给同行人'); }
    catch (e) { store.toast((e as Error).message || '复制失败，请稍后重试'); }
  };
  const create = () => { setSelectedId(''); setFormOpen(true); };
  const remove = async () => {
    if (!trip) return;
    const result = await Taro.showModal({ title: '删除这段行程？', content: `${trip.title}及完成进度将从此设备删除。`, confirmText: '删除行程', confirmColor: '#c0352b' });
    if (result.confirm) { store.removeTrip(trip.id); setSelectedId(''); }
  };
  const plan = () => {
    if (!trip) return;
    if (state.connection.mode !== 'live') { store.toast('请先在「我的 → 旅行服务」连接真实服务'); return; }
    if (trip.days[day].length > MAX_DAY_ACTIVITIES) { store.toast('当天安排超过12项，暂不支持AI调整'); return; }
    if (!trip.days[day].some((_, index) => !isProtectedActivity(trip, day, index))) { store.toast('当天没有可调整的安排'); return; }
    setAdjustOpen(true);
  };
  const mapTarget = state.mapTarget;
  const mapTrip = mapTarget?.kind === 'trip' ? state.trips.find((item) => item.id === mapTarget.id) : null;
  const mapMessage = mapTarget?.kind === 'message' ? state.messages.find((item) => item.id === mapTarget.id) : null;
  const mapItinerary = mapMessage ? itineraryForMessage(mapMessage) : null;
  const { top, bar, side } = navMetrics();
  if (mapTarget && (mapTrip || mapItinerary)) return <View style={{ paddingTop: `${top}px` }}><Toast state={state} /><ItineraryMap key={`${mapTarget.kind}-${mapTarget.id}`} state={state} kind={mapTarget.kind} id={mapTarget.id}
    days={(mapTrip || mapItinerary)!.days} destination={(mapTrip || mapItinerary)!.destination} sample={mapTrip?.sample || mapMessage?.mode === 'demo'} onClose={() => store.closeMap()} /></View>;
  if (mapOpen) return <View style={{ paddingTop: `${top}px` }}><Toast state={state} /><PlaceSearch key={`${state.connection.mode}:${state.connection.apiUrl}`} state={state} trip={trip} onOpenTrip={openTrip} onClose={() => setMapOpen(false)} /></View>;
  const total = trip ? trip.days.reduce((count, activities) => count + activities.length, 0) : 0;
  // The first unfinished stop of the open day is the only yellow one.
  const next = trip ? trip.days[day].findIndex((_, index) => !trip.completed.includes(`${day}-${index}`)) : -1;
  const dateOf = (index: number) => {
    if (!trip?.startDate) return '日期待定';
    const date = new Date(`${trip.startDate}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + index);
    return formatDate(date.toISOString().slice(0, 10));
  };
  return <View className={trip ? 'trip-page' : 'page'}><Toast state={state} />
    {!trip ? <><PageHeading title='行程' subtitle='还没有安排' />
      <Empty icon='route' title='去一个想去的地方' description='新建一份，或让助手规划好后点「保存行程」。' action='新建行程' onClick={create} /></> : <>
      <Scenic destination={coverFor(trip.destination)} className='trip-cover'>
        <View className='trip-bar' style={{ paddingTop: `${top}px`, height: `${top + bar}px`, paddingRight: `${side}px` }}>
          <Button className='glass-button' onClick={create} ariaLabel='新建行程'><Icon name='plus' /></Button>
          <Button className='glass-button' onClick={() => setDetailsOpen(true)} ariaLabel='编辑日期、人数与预算'><Icon name='edit' /></Button></View>
        <View className='trip-copy'>
          <Text className='trip-title'>{trip.title}</Text>
          <Text className='trip-meta'>{trip.startDate ? `${formatDate(trip.startDate)} – ${formatDate(trip.endDate)}` : '日期待填写'} · {dayCount(trip)} 天 · {trip.travelers ? `${trip.travelers} 人` : '人数待填写'}</Text>
          <Text className='trip-meta'>{trip.budget ? `${trip.sample ? '示例预算' : '预算'} ¥${trip.budget.toLocaleString()}` : '预算待填写'} · 已完成 {trip.completed.length}/{total}</Text>
        </View>
      </Scenic>
      <View className='trip-body'>
      {state.trips.length > 1 && <ScrollView scrollX className='trip-select'>{state.trips.map((item) => <Button key={item.id} className={item.id === trip.id ? 'active' : ''} onClick={() => { setSelectedId(item.id); store.setActiveDay(0); }}>{item.title}</Button>)}</ScrollView>}
      <View className='trip-tools'>
        <Button onClick={() => store.openMap('trip', trip.id)}><View><Icon name='route' /></View>看地图</Button>
        <Button onClick={() => setMapOpen(true)}><View><Icon name='search' /></View>找地点</Button>
        {!trip.sample && <Button onClick={plan}><View><Icon name='sparkle' /></View>AI 调整</Button>}
        <Button onClick={() => void copy()}><View><Icon name='copy' /></View>复制分享</Button>
      </View>
      <ScrollView scrollX className='day-tabs'>{trip.days.map((_, index) => <View key={index} className={`day-tab ${day === index ? 'active' : ''}`} onClick={() => store.setActiveDay(index)}><Text>第 {index + 1} 天</Text><Text>{dateOf(index)}</Text></View>)}</ScrollView>
      <View className='line-map'>
        <View>{trip.days[day].map((activity, index) => {
          const key = `${day}-${index}`, done = trip.completed.includes(key);
          return <View key={key} className={`stop ${done ? 'done' : index === next ? 'next' : ''}`}>
            <Button className='stop-node' ariaLabel={`${done ? '标记未完成' : '标记完成'}：${activity.title}`} onClick={() => store.toggleActivity(trip.id, key)}>{done ? <Icon name='check' /> : index + 1}</Button>
            <View className='stop-copy' onClick={() => setEditIndex(index)}>
              <Text className='stop-meta'>{activity.time}{activity.locked ? ' · 已锁定' : ''}</Text>
              <Text className='stop-title'>{activity.title}</Text>
              {!!activity.detail && <Text className='stop-detail'>{plainMarkdown(activity.detail)}</Text>}
            </View>
          </View>;
        })}</View>
        <Button className='text-button' onClick={() => setEditIndex(-1)}><Icon name='plus' />添加安排</Button>
      </View>
      {store.canUndoDayAdjustment(trip.id, day) && <Button className='text-button' onClick={() => {
        try { store.undoDayAdjustment(trip.id, day); } catch (e) { store.toast((e as Error).message); }
      }}><Icon name='refresh' />撤销本次 AI 调整</Button>}
      <Text className='note'>{trip.sample ? '这是示例行程，没有查询真实票价和开放时间。' : '活动与交通仍需出行前确认。'}点圆点标记完成，点文字编辑。</Text>
      {trip.userNotes && <View className='card trip-note'><Text>出行备注</Text><Text selectable>{trip.userNotes}</Text></View>}
      {trip.notes && <View className='card trip-note'><Text>行程附注</Text><Text selectable>{plainMarkdown(trip.notes)}</Text></View>}
      <View className='trip-actions'>{trip.source === 'assistant' && <Button className='text-button' onClick={() => setShowSources(true)}><Icon name='source' />查询依据</Button>}{trip.sourceText && <Button className='text-button' onClick={() => setShowSource(true)}><Icon name='chat' />原始回复</Button>}<Button className='text-button danger' onClick={() => void remove()}><Icon name='trash' />删除</Button></View>
      </View></>}
    {trip && detailsOpen && <TripDetailsSheet key={trip.id} trip={trip} onClose={() => setDetailsOpen(false)} />}
    {trip && adjustOpen && <DayAdjustmentSheet key={`${trip.id}-${day}`} trip={trip} day={day} connection={state.connection} onClose={() => setAdjustOpen(false)} />}
    {trip && editIndex !== null && <ActivitySheet key={`${trip.id}-${day}-${editIndex}`} trip={trip} day={day} index={editIndex} onClose={() => setEditIndex(null)} />}
    {trip && showSources && <QuerySources sources={readSources(trip.sources)} available={Array.isArray(trip.sources)} onClose={() => setShowSources(false)} />}
    {trip?.sourceText && showSource && <Sheet title='原始回复' onClose={() => setShowSource(false)}><Text className='trip-source-text' selectable>{trip.sourceText}</Text></Sheet>}
    {formOpen && <PreferenceSheet kind='trip' state={state} onClose={() => setFormOpen(false)} />}
  </View>;
}

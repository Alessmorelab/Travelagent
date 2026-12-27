import { useState } from 'react';
import { Text, View, Button, Picker } from '@tarojs/components';
import { MAX_ACTIVITIES_PER_DAY } from './domain/travel.mjs';
import { tripEndDate } from './domain/trip-details.mjs';
import { samePlace } from './domain/saved-places.mjs';
import type { State, Trip } from './domain/travel.mjs';
import type { MapPlace } from './domain/map-data.mjs';
import { PreferenceSheet, Sheet } from './components';
import { store } from './stores/travel';
import { Icon } from './icon';

export function AddPlaceSheet({ place, state, preferredTrip, onChoose, onClose, onOpenTrip }: {
  place: MapPlace; state: State; preferredTrip?: Trip;
  onChoose(tripId: string, day: number): boolean; onClose(): void; onOpenTrip(tripId: string): void;
}) {
  const trips = state.trips.filter((trip) => !trip.sample);
  const [tripId, setTripId] = useState((preferredTrip && !preferredTrip.sample ? preferredTrip.id : trips[0]?.id) || '');
  const [day, setDay] = useState(preferredTrip?.id === tripId ? state.activeDay : 0);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const trip = trips.find((item) => item.id === tripId) || trips[0];
  const selectedDay = Math.min(day, (trip?.days.length || 1) - 1);
  const choices = trip?.days.map((activities, index) => ({
    date: tripEndDate(trip.startDate, index + 1),
    existing: activities.some((activity) => samePlace(activity.place, place)),
    full: activities.length >= MAX_ACTIVITIES_PER_DAY,
    count: activities.length,
    summary: activities.slice(0, 2).map((activity) => activity.title).join(' → '),
  })) || [];
  const choice = choices[selectedDay];
  const add = () => {
    if (!trip) return;
    try {
      const added = onChoose(trip.id, selectedDay);
      onClose();
      // Adding does not leave the list, so several places can be added in a row.
      store.toast(added ? `已加入「${trip.title}」第 ${selectedDay + 1} 天` : `第 ${selectedDay + 1} 天已经有这个地点`, { label: '去看看', run: () => onOpenTrip(trip.id) });
    } catch (e) { setError((e as Error).message); }
  };
  // Without a trip, make one here and come straight back to choosing its day.
  if (creating) return <PreferenceSheet kind='trip' state={state} destination={place.city} onSaved={() => setCreating(false)} onClose={() => setCreating(false)} />;
  return <Sheet title='加入行程' onClose={onClose} footer={<>
    {error && <Text className='form-error'>{error}</Text>}
    {choice ? <Button className='primary-button' disabled={choice.full || choice.existing} onClick={add}>
      {choice.existing ? '这一天已经有它了' : choice.full ? '当天已满，请另选日期' : `加入第 ${selectedDay + 1} 天`}
    </Button> : <Button className='primary-button' onClick={() => setCreating(true)}>新建行程</Button>}
  </>}>
    <View className='transfer-place'><Text className='place-name'>{place.name}</Text>
      <Text className='place-address'>{place.address || '地址未提供'}</Text></View>
    {!trip ? <Text className='note'>还没有自己的行程。先建一份，再选加到哪一天。</Text> : <>
      <View className='form-field'><Text className='field-label'>选择行程</Text><Picker mode='selector' range={trips.map((item) => item.title)} value={Math.max(0, trips.indexOf(trip))} onChange={(e) => { setTripId(trips[Number(e.detail.value)]?.id || ''); setDay(0); setError(''); }}><View className='form-input date-value'>{trip.title}<Icon name='down' /></View></Picker></View>
      <Text className='field-label'>加到哪一天</Text>
      {choices.map((item, index) => <Button key={index} className={`transfer-day ${index === selectedDay ? 'selected' : ''}`}
        ariaLabel={`第 ${index + 1} 天，${item.date || '日期待定'}，${item.count} 项安排${item.existing ? '，已含此地点' : item.full ? '，已满' : ''}${index === selectedDay ? '，已选中' : ''}`}
        onClick={() => { setDay(index); setError(''); }}>
        <Text className='day-badge'>第 {index + 1} 天</Text>
        <View className='transfer-day-copy'><Text>{item.date || '日期待定'} · {item.count} 项安排</Text>
          <Text>{item.summary || '还没有安排'}{item.count > 2 ? ' …' : ''}</Text>
          {(item.existing || item.full) && <Text className='transfer-badge'>{item.existing ? '已含此地点' : '当天已满'}</Text>}</View>
        <Text className='transfer-check'>{index === selectedDay ? '✓' : ''}</Text>
      </Button>)}
      <Text className='sheet-description'>新地点会排在所选日期的末尾，游览时间可稍后填写。</Text>
    </>}
  </Sheet>;
}

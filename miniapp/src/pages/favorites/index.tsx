import { useState } from 'react';
import { openPlace } from '../../open-place';
import { Text, View, Button, Input } from '@tarojs/components';
import { DESTINATIONS } from '../../domain/travel.mjs';
import { AddPlaceSheet } from '../../add-place-sheet';
import type { SavedPlace } from '../../domain/saved-places.mjs';
import { DestinationCard, DestinationSheet, Empty, Filters, PageHeading, Toast } from '../../components';
import { Icon } from '../../icon';
import { goTab, store, useTravelState } from '../../stores/travel';

export default function FavoritesPage() {
  const state = useTravelState('favorites');
  const [tab, setTab] = useState<'places' | 'inspiration'>('places');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [adding, setAdding] = useState('');
  const keyword = query.trim().toLowerCase();
  const saved = state.savedPlaces.filter((place) => !keyword || `${place.name} ${place.address} ${place.city}`.toLowerCase().includes(keyword));
  const list = DESTINATIONS.filter((item) => (browsing || state.favorites.includes(item.id)) && (state.filter === '全部' || item.category === state.filter));
  const discover = () => { store.setFilter('全部'); setBrowsing(true); };
  const open = (place: SavedPlace) => { void openPlace(place).catch(() => store.toast('暂时无法打开位置，请检查微信或网络')); };
  const selected = state.savedPlaces.find((place) => place.id === adding);
  return <View className='page'>
    <Toast state={state} />
    <PageHeading title='收藏' subtitle='想去的地方都在这里' />
    <View className='segments'><Button className={tab === 'places' ? 'active' : ''} onClick={() => setTab('places')}>地点 {state.savedPlaces.length}</Button><Button className={tab === 'inspiration' ? 'active' : ''} onClick={() => setTab('inspiration')}>目的地灵感 {state.favorites.length}</Button></View>
    {tab === 'places' ? <>
      {!!state.savedPlaces.length && <Input className='form-input place-search' value={query} maxlength={100} placeholder='按名称、地址或城市筛选' onInput={(e) => setQuery(e.detail.value)} />}
      {saved.map((place) => <View className='card place-card' key={place.id}>
        <Text className='place-name'>{place.name}</Text><Text className='place-address'>{place.address || '地址未提供'}</Text>
        <Text className='muted'>{place.source} · 查询于 {place.retrieved_at}</Text>
        <View className='place-actions'><Button className='place-add' onClick={() => setAdding(place.id)}>加入行程</Button><Button className='text-button' onClick={() => open(place)}><Icon name='pin' />打开位置</Button><Button className='text-button danger' onClick={() => store.removeSavedPlace(place.id)}>移除</Button></View>
      </View>)}
      {!saved.length && (state.savedPlaces.length ? <View className='empty'><Text className='empty-title'>没有符合条件的地点</Text><Button className='text-button' onClick={() => setQuery('')}>清除筛选</Button></View>
        : <Empty icon='pin' title='还没有收藏地点' description='在行程页点「找地点」，查到后就能收藏到这里。' action='去找地点' onClick={() => goTab('trips')} />)}
      {!!saved.length && <Text className='note'>收藏保存在这台设备上。开放时间请在出行前重新确认。</Text>}
    </> : <>
      <View className='page-heading'><Text className='muted'>{browsing ? '全部目的地' : '我收藏的目的地'}</Text><Button className='text-button' onClick={() => { if (browsing) setBrowsing(false); else discover(); }}>{browsing ? '只看收藏' : '浏览全部'}</Button></View>
      <Filters state={state} />
      {list.length ? <View className='destination-grid'>{list.map((d) => <DestinationCard key={d.id} destination={d} state={state} onClick={() => setDetail(d.id)} />)}</View> : <Empty icon='compass' title='这个分类还没有收藏' description='浏览全部目的地，点心形就能收藏。' action='浏览全部' onClick={discover} />}
    </>}
    {selected && <AddPlaceSheet key={selected.id} place={selected} state={state} onClose={() => setAdding('')}
      onChoose={(tripId, day) => { store.addSavedPlaceToTrip(selected.id, tripId, day); setAdding(''); goTab('trips'); }}
      onNoTrip={() => { setAdding(''); goTab('trips'); }} />}
    {detail && <DestinationSheet id={detail} state={state} onClose={() => setDetail('')} />}
  </View>;
}

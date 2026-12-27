import { useEffect, useRef, useState } from 'react';
import Taro from '@tarojs/taro';
import { Button, Input, Text, View } from '@tarojs/components';
import { TravelMap } from './travel-map';
import type { State, Trip } from './domain/travel.mjs';
import type { MapPlace } from './domain/map-data.mjs';
import { AddPlaceSheet } from './add-place-sheet';
import type { MapSearchResult } from './services/chat-client.mjs';
import { createMiniController } from './services/wechat.mjs';
import { chatClient, store } from './stores/travel';
import { SavedPlaceButton } from './saved-place-button';

type SearchPage = MapSearchResult & { city: string; query: string };
const numberLabel = (index: number) => String(index + 1);

export function PlaceSearch({ state, trip, onClose, onOpenTrip }: {
  state: State; trip?: Trip; onClose(): void; onOpenTrip(tripId: string): void;
}) {
  const [city, setCity] = useState(trip?.destination || '');
  const [adding, setAdding] = useState<MapPlace | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<SearchPage | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [view, setView] = useState<'list' | 'map'>('list');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [mapError, setMapError] = useState(false);
  const pending = useRef<ReturnType<typeof createMiniController> | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const live = state.connection.mode === 'live';
  const canSearch = live && !!city.trim() && !!query.trim() && !loading;
  const search = async () => {
    if (!canSearch || pending.current) return;
    const searchCity = city.trim(), searchTerm = query.trim();
    const controller = createMiniController();
    pending.current = controller;
    setLoading(true); setError(''); setPage(null); setSelected(null); setView('list'); setMapError(false);
    try {
      const data = await chatClient.searchPlaces(state.connection.apiUrl, searchCity, searchTerm, controller.signal);
      if (!controller.signal.aborted) setPage({ ...data, city: searchCity, query: searchTerm });
    } catch (failure) {
      if (!controller.signal.aborted) setError((failure as Error).message || '地点查询失败，请稍后重试');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  };
  const places = page?.places || [];
  const current = selected === null ? null : places[selected];
  const center = current || places[0];
  const markers = places.map((place, index) => ({
    id: index + 1, latitude: place.latitude, longitude: place.longitude,
    title: `${numberLabel(index)} · ${place.name}`, iconPath: '/assets/tabs/map-active.png',
    width: index === selected ? 36 : 28, height: index === selected ? 36 : 28,
    ...(index === selected ? { callout: { content: `${numberLabel(index)} · ${place.name}`, display: 'ALWAYS' as const,
      color: '#15181d', bgColor: '#ffffff', fontSize: 13, padding: 6, borderRadius: 4, borderWidth: 1,
      borderColor: '#e6e8eb', anchorX: 0, anchorY: 0, textAlign: 'center' as const } } : {}),
  }));
  const showMap = (index: number) => {
    setSelected(index); setView('map'); setMapError(false);
    Taro.nextTick(() => { void Taro.pageScrollTo({ selector: '#place-results', duration: 160 }).catch(() => {}); });
  };

  return <View className='page'>
    <View className='map-bar'><Button className='map-back' onClick={onClose} ariaLabel='返回行程'>‹</Button><Text className='map-title'>找地点</Text></View>
    <View className='card lookup-form'>
      <View className='form-field'><Text className='field-label'>所在城市</Text><Input className='form-input' ariaLabel='所在城市' value={city} maxlength={50} placeholder='例如杭州' onInput={(event) => setCity(event.detail.value)} /></View>
      <View className='form-field'><Text className='field-label'>地点关键词</Text><Input className='form-input' ariaLabel='地点关键词' value={query} maxlength={45} confirmType='search' placeholder='景点、街区或车站' onInput={(event) => setQuery(event.detail.value)} onConfirm={() => void search()} /></View>
      <Button className='primary-button full-width' disabled={!canSearch} loading={loading} onClick={() => void search()}>{loading ? '正在查询…' : '查询地点'}</Button>
    </View>
    {!live && <Text className='note'>请在「我的 → 旅行服务」切换到真实服务后查询地点。</Text>}
    {error && <Text className='form-error'>{error}</Text>}
    {live && !page && !loading && !error && <View><Text className='field-label'>试试这些关键词</Text>
      <View className='lookup-words'>{['博物馆', '公园', '火车站'].map((term) => <Button key={term} onClick={() => setQuery(term)}>{term}</Button>)}</View></View>}
    {page && <View id='place-results'>
      <View className='section-title'><Text>{page.city} · {page.query}</Text><Text className='muted'>{places.length} 处</Text></View>
      {places.length ? <>
        <View className='segments'>
          <Button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}>列表</Button>
          <Button className={view === 'map' ? 'active' : ''} onClick={() => { setMapError(false); setView('map'); }}>地图</Button>
        </View>
        {view === 'list' ? places.map((place, index) => <View key={place.uid || index} className='card place-card'>
          <View className='lookup-head'><Text className='stop-number'>{numberLabel(index)}</Text><View><Text className='place-name'>{place.name}</Text><Text className='place-address'>{place.address || '地址未提供'}</Text></View></View>
          <View className='place-actions'><Button className='place-add' onClick={() => setAdding(place)}>加入行程</Button><Button className='text-button' onClick={() => showMap(index)}>看位置</Button><SavedPlaceButton place={place} city={page.city} state={state} /></View>
        </View>) : <>
          <View className='map-frame'>{!adding && <TravelMap className='place-map' latitude={center.latitude} longitude={center.longitude} scale={selected === null ? 12 : 15} markers={markers}
            includePoints={selected === null ? places.map(({ latitude, longitude }) => ({ latitude, longitude })) : undefined}
            onMarkerTap={(event) => { const index = Number(event.detail.markerId) - 1; if (places[index]) setSelected(index); }} onError={() => setMapError(true)} />}
            <View className='map-summary'><Text>{page.city} · {places.length} 处地点</Text>{selected !== null && <Button className='text-button' onClick={() => setSelected(null)}>显示全部</Button>}</View></View>
          {mapError && <Text className='form-error'>地图加载失败，仍可在结果列表中核对地址和收藏地点。</Text>}
          {current && selected !== null ? <View className='card place-card'>
            <Text className='place-name'>{current.name}</Text><Text className='place-address'>{current.address || '地址未提供'}</Text>
            <View className='place-actions'><Button className='place-add' onClick={() => setAdding(current)}>加入行程</Button><SavedPlaceButton place={current} city={page.city} state={state} /></View></View> : <Text className='sheet-description'>点按地图标记，查看地址、加入行程或收藏地点。</Text>}
        </>}
      </> : <View className='empty'><Text className='empty-title'>没有找到匹配地点</Text><Text className='empty-description'>核对城市，或试试更短的名称。</Text></View>}
      <Text className='lookup-source'>来源：{page.source} · 查询时间：{page.retrieved_at}</Text>
    </View>}
    {adding && <AddPlaceSheet place={adding} preferredTrip={trip} state={state} onClose={() => setAdding(null)} onNoTrip={onClose}
      onChoose={(tripId, day) => { store.addPlaceToTrip(adding, tripId, day); onOpenTrip(tripId); }} />}
  </View>;
}

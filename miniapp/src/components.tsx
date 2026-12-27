import { useEffect, useRef, useState } from 'react';
import type { PropsWithChildren, ReactNode } from 'react';
import Taro from '@tarojs/taro';
import { Button, Image, Input, Picker, ScrollView, Text, View } from '@tarojs/components';
import { DESTINATIONS, AGENTS, DEFAULT_API_URL } from './domain/travel.mjs';
import type { Destination, Preferences, State } from './domain/travel.mjs';
import { goTab, sendQuery, store } from './stores/travel';
import { Icon } from './icon';
import { navMetrics } from './nav';

export function PageHeading({ title, subtitle, children }: PropsWithChildren<{ title: string; subtitle: string }>) {
  const { top, bar } = navMetrics();
  return <View className='page-heading' style={{ paddingTop: `${top + bar}px` }}><View><Text className='page-title'>{title}</Text><Text className='subtitle'>{subtitle}</Text></View>{children}</View>;
}
/** The photo that belongs to a trip, matched by destination name. */
export const coverFor = (name: string) => DESTINATIONS.find((item) => name.includes(item.name)) || DESTINATIONS.find((item) => item.id === 'guilin')!;
export function ModePill({ state }: { state: State }) {
  return <View className={`mode-pill ${state.connection.mode}`}><View className='mode-dot' /><Text>{state.connection.mode === 'demo' ? '灵感预览' : '真实服务'}</Text></View>;
}
export function Toast({ state }: { state: State }) {
  if (state.saveError) return <View className='save-warning'>
    <Text className='save-warning-title'>有改动尚未保存到本机</Text>
    <Text className='save-warning-detail'>{state.saveError}</Text>
    <Button className='save-warning-retry' disabled={state.saving} loading={state.saving} onClick={() => void store.retrySave()}>
      {state.saving ? '正在保存…' : '重试保存'}
    </Button>
  </View>;
  return state.toast ? <View className='toast'>{state.toast}</View> : null;
}
export function Empty({ icon, title, description, action, onClick }: { icon: string; title: string; description: string; action: string; onClick: () => void }) {
  return <View className='empty'><Icon name={icon} /><Text className='empty-title'>{title}</Text><Text className='empty-description'>{description}</Text><Button className='primary-button' onClick={onClick}>{action}</Button></View>;
}
export function Filters({ state }: { state: State }) {
  return <ScrollView scrollX className='filters'>{['全部', '山野之间', '城市漫游', '海边放空'].map((filter) => <Text key={filter} className={`filter ${state.filter === filter ? 'active' : ''}`} onClick={() => store.setFilter(filter)}>{filter}</Text>)}</ScrollView>;
}
export function AgentChoices({ state }: { state: State }) {
  return <ScrollView scrollX className='agent-options'>{AGENTS.map((agent) => <Button key={agent.id} disabled={state.busy} className={`agent-chip ${state.agent === agent.id ? 'active' : ''}`} onClick={() => store.setAgent(agent.id)}>{agent.label}</Button>)}</ScrollView>;
}
export function FavoriteButton({ destination, state }: { destination: Destination; state: State }) {
  const saved = state.favorites.includes(destination.id);
  return <Button className={`favorite-button ${saved ? 'saved' : ''}`} ariaLabel={`${saved ? '取消收藏' : '收藏'}${destination.name}`} onClick={(event) => { event.stopPropagation(); store.toggleFavorite(destination.id); }}><Icon name={saved ? 'heart-fill' : 'heart'} /></Button>;
}
export function Scenic({ destination, className = '', children }: PropsWithChildren<{ destination: Destination; className?: string }>) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [destination.id]);
  // A full-window photo on a computer needs more pixels than a card on a phone.
  const full = process.env.TARO_ENV === 'h5' && /hero|cover/.test(className) && window.innerWidth >= 960;
  // Without the photo the colour still carries white text, so nothing becomes unreadable.
  return <View className={`scenic ${className}`} style={{ backgroundColor: destination.color, ...(full && { backgroundImage: `url(${destination.image})`, backgroundSize: 'cover', backgroundPosition: 'center' }) }}>
    {!failed && <Image className='scenic-image' src={full ? destination.image.replace('w=900', 'w=1800') : destination.image} mode='aspectFill' onError={() => setFailed(true)} />}
    <View className='scenic-shade' />{children}
  </View>;
}
export function DestinationCard({ destination, state, onClick }: { destination: Destination; state: State; onClick: () => void }) {
  return <View className='destination-card'><View onClick={onClick}><Scenic destination={destination}><View className='destination-copy'>
    <Text className='destination-name'>{destination.name}</Text><Text className='destination-meta'>{destination.country} · {destination.days}</Text></View></Scenic></View>
    <FavoriteButton destination={destination} state={state} /></View>;
}
export function Sheet({ title, footer, onClose, children }: PropsWithChildren<{ title: string; footer?: ReactNode; onClose: () => void }>) {
  useEffect(() => {
    void Taro.hideTabBar({ animation: false }).catch(() => {});
    return () => { void Taro.showTabBar({ animation: false }).catch(() => {}); };
  }, []);
  return <View className='sheet-backdrop' onClick={onClose}>
    <View className='sheet' onClick={(event) => event.stopPropagation()}>
      <View className='sheet-header'><Text className='sheet-title'>{title}</Text>
        <Button className='sheet-close' onClick={onClose} ariaLabel='关闭弹窗'><Icon name='close' /></Button></View>
      <ScrollView scrollY className='sheet-scroll' enhanced><View className='sheet-content'>{children}</View></ScrollView>
      {footer && <View className='sheet-footer'>{footer}</View>}
    </View>
  </View>;
}
export function DestinationSheet({ id, state, onClose }: { id: string; state: State; onClose: () => void }) {
  const d = DESTINATIONS.find((item) => item.id === id);
  if (!d) return null;
  const plan = () => {
    if (state.busy) { store.toast('请先等待当前回复，或停止等待'); return; }
    // Match the preference dates to the requested duration so that subsequent drafts agree.
    const start = state.preferences.startDate;
    const end = new Date(`${start}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + Number.parseInt(d.days, 10) - 1);
    store.savePreferences({ ...state.preferences, destination: d.name, budget: d.budget, endDate: end.toISOString().slice(0, 10) });
    store.setAgent('team'); onClose();
    sendQuery(`帮我规划一趟去${d.name}的旅行，想要${d.days}，节奏轻松一些。`);
  };
  return <Sheet title={d.name} onClose={onClose} footer={<View className='button-row' style={{ marginTop: 0 }}>
    <Button className='secondary-button' onClick={() => store.toggleFavorite(d.id)}>{state.favorites.includes(d.id) ? '取消收藏' : '收藏'}</Button>
    <Button className='primary-button' disabled={state.busy} onClick={plan}>为我规划</Button></View>}>
    <Scenic destination={d} className='detail-image'><Text className='detail-title'>{d.subtitle}</Text></Scenic>
    <Text className='detail-description'>{d.description}</Text>
    <Text className='note'>{d.country} · {d.category} · {d.days} · 示例预算 ¥{d.budget.toLocaleString()}。这是灵感内容，交通、门票与开放情况需要另行查询。</Text>
  </Sheet>;
}
export function PreferenceSheet({ kind, state, onClose }: { kind: 'preferences' | 'trip'; state: State; onClose: () => void }) {
  const [form, setForm] = useState({ ...state.preferences, travelers: String(state.preferences.travelers), budget: String(state.preferences.budget) });
  const [error, setError] = useState('');
  const field = (key: 'origin' | 'destination' | 'travelers' | 'budget', label: string) => <View className='form-field'><Text className='field-label'>{label}</Text><Input className='form-input' value={form[key]} type={key === 'budget' ? 'digit' : key === 'travelers' ? 'number' : 'text'} maxlength={key === 'budget' ? 12 : 60} onInput={(event) => setForm((old) => ({ ...old, [key]: event.detail.value }))} /></View>;
  const dateField = (key: 'startDate' | 'endDate', label: string) => <View className='form-field'><Text className='field-label'>{label}</Text><Picker mode='date' value={form[key]} onChange={(event) => setForm((old) => ({ ...old, [key]: event.detail.value }))}><View className='form-input date-value'>{form[key]}<Icon name='down' /></View></Picker></View>;
  const save = () => {
    try {
      const value: Preferences = { ...form, travelers: Number(form.travelers), budget: Number(form.budget) };
      if (kind === 'trip') store.createTrip(value); else store.savePreferences(value);
      onClose(); if (kind === 'trip') goTab('trips');
    } catch (err) { setError((err as Error).message); }
  };
  return <Sheet title={kind === 'trip' ? '新建行程' : '旅行偏好'} onClose={onClose} footer={<>
    {error && <Text className='form-error'>{error}</Text>}
    <Button className='primary-button' onClick={save}>{kind === 'trip' ? '创建行程' : '保存偏好'}</Button></>}>
    <Text className='sheet-description'>{kind === 'trip' ? '先建好日期框架，再往每天里添加安排。' : '助手会参考这些偏好；你在提问里写明的要求始终优先。'}</Text>
    <View className='form-row'>{field('origin', '出发地')}{field('destination', '目的地')}</View>
    <View className='form-row'>{dateField('startDate', '出发日期')}{dateField('endDate', '返程日期')}</View>
    <View className='form-row'>{field('travelers', '同行人数')}{field('budget', '总预算（元）')}</View>
    <Text className='field-label'>旅行节奏</Text>
    <View className='style-options'>{['松弛慢游', '山野户外', '人文探索', '美食优先'].map((style) => <Button key={style} className={form.style === style ? 'active' : ''} onClick={() => setForm({ ...form, style })}>{style}</Button>)}</View>
  </Sheet>;
}
export function ConnectionSheet({ state, onClose }: { state: State; onClose: () => void }) {
  const [form, setForm] = useState({ ...state.connection });
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [testing, setTesting] = useState(false);
  const latest = useRef(form.apiUrl); latest.current = form.apiUrl;
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const test = async () => {
    const url = form.apiUrl; setTesting(true); setError(''); setFeedback('');
    try { const result = await store.testConnection(url); if (mounted.current && latest.current === url) setFeedback(result); }
    catch (err) { if (mounted.current && latest.current === url) setError((err as Error).message); }
    finally { if (mounted.current) setTesting(false); }
  };
  const save = () => { try { store.setConnection(form); onClose(); } catch (err) { setError((err as Error).message); } };
  const editUrl = (apiUrl: string) => { setForm({ ...form, apiUrl }); setFeedback(''); setError(''); };
  return <Sheet title='旅行服务' onClose={onClose}>
    <Text className='sheet-description'>真实服务会向下方地址发送旅行请求。修改后点击「保存设置」生效。</Text>
    <View className='mode-options'>{(['live', 'demo'] as const).map((mode) => <View key={mode} className={`mode-option ${form.mode === mode ? 'active' : ''}`} onClick={() => setForm({ ...form, mode })}>
      <Text>{mode === 'demo' ? '灵感预览' : '真实服务'}</Text><Text className='mode-description'>{mode === 'demo' ? '体验示例，无需后端' : '连接你的旅行后端'}</Text>
    </View>)}</View>
    <View className='form-field'><Text className='field-label'>后端服务地址</Text>
      <Input className='form-input' value={form.apiUrl} placeholder='https://你的服务域名' maxlength={300} onInput={(event) => editUrl(event.detail.value)} />
      {form.apiUrl !== DEFAULT_API_URL && <Button className='text-button' onClick={() => editUrl(DEFAULT_API_URL)}>恢复本版本默认地址</Button>}
    </View>
    <Text className='sheet-description'>正式服务请填写 HTTPS 地址。模型密钥保留在后端。</Text>
    {error && <Text className='form-error'>{error}</Text>}{feedback && <Text className='form-success'>{feedback}</Text>}
    <View className='button-row'><Button className='secondary-button' disabled={testing} loading={testing} onClick={() => void test()}>测试连接</Button>
      <Button className='primary-button' onClick={save}>保存设置</Button></View>
  </Sheet>;
}

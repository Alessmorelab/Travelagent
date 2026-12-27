import { useEffect, useRef, useState } from 'react';
import Taro, { useDidHide, useShareAppMessage } from '@tarojs/taro';
import { Button, Input, ScrollView, Swiper, SwiperItem, Text, View } from '@tarojs/components';
import { AGENTS, DESTINATIONS } from '../../domain/travel.mjs';
import { ConnectionSheet, DestinationCard, DestinationSheet, ModePill, PreferenceSheet, Scenic, Sheet, Toast } from '../../components';
import { sendQuery, store, useTravelState } from '../../stores/travel';
import { ChatComposer, ChatMessage, HistorySheet } from '../../chat-components';
import { Icon } from '../../icon';
import { navMetrics } from '../../nav';

const covers = DESTINATIONS.filter((item) => item.domestic);
const paces = ['不赶路', '人文历史', '吃吃喝喝', '带孩子'];
const questions = [
  { icon: 'sun', title: '武汉明天适合出门玩吗', query: '武汉明天天气怎么样，适合出门玩吗？' },
  { icon: 'train', title: '武汉到杭州的高铁', query: '明天从武汉到杭州有哪些高铁？票价和余票怎么样？' },
  { icon: 'route', title: '武汉站到黄鹤楼怎么走', query: '从武汉站坐公共交通去黄鹤楼怎么走，要多久？' },
  { icon: 'food', title: '户部巷附近吃什么', query: '武汉户部巷附近有什么好吃的餐厅？' },
  { icon: 'camera', title: '哪里拍照好看又能带娃', query: '武汉有哪些适合拍照、可以带小孩去的地方？' }
];
type Panel = 'trip' | 'preferences' | 'connection' | 'history' | 'tools' | 'explore' | null;

export default function AssistantPage() {
  const state = useTravelState('assistant');
  const [draft, setDraft] = useState('');
  const [slide, setSlide] = useState(0);
  const [city, setCity] = useState('');
  const [days, setDays] = useState(3);
  const [pace, setPace] = useState(paces[0]);
  const [detail, setDetail] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [anchor, setAnchor] = useState('');
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const following = useRef(true);
  const touching = useRef(false);
  const visibleHeight = useRef(400);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messages = state.messages.filter((message) => message.agent === state.agent);
  const last = messages.at(-1);
  const title = messages.find((message) => message.role === 'user')?.content || '新的对话';
  const conversationId = state.activeChats[state.agent] || state.agent;

  useShareAppMessage(() => ({ title: '远行 AI · 一起聊聊你的下一站', path: '/pages/assistant/index' }));
  useDidHide(() => { setKeyboardHeight(0); });
  const scrollToLatest = () => {
    following.current = true; setAwayFromBottom(false); setAnchor('');
    Taro.nextTick(() => setAnchor('conversation-end'));
  };
  useEffect(() => {
    following.current = true; setAwayFromBottom(false);
  }, [conversationId]);
  useEffect(() => {
    // The empty home page starts at its photo, not at its last line.
    if (!messages.length || !following.current || scrollTimer.current) return;
    scrollTimer.current = setTimeout(() => {
      scrollTimer.current = null;
      if (following.current) scrollToLatest();
    }, 80);
  }, [last?.id, last?.content.length, state.busy, keyboardHeight, conversationId]);
  useEffect(() => () => { if (scrollTimer.current) clearTimeout(scrollTimer.current); }, []);
  useEffect(() => {
    Taro.nextTick(() => {
      try {
        Taro.createSelectorQuery().select('#conversation-scroll').boundingClientRect((result) => {
          if (result && !Array.isArray(result)) visibleHeight.current = result.height;
        }).exec();
      } catch { /* Reading and manual scrolling remain available before measurement. */ }
    });
  }, [keyboardHeight, state.hydrated]);
  const openPanel = (next: Panel) => {
    void Taro.hideKeyboard().catch(() => {}); setKeyboardHeight(0); setPanel(next);
  };
  const send = (value = draft) => {
    if (!value.trim() || store.getState().busy) return;
    if (value.trim().length > 4000) { store.toast('消息最长4000字'); return; }
    scrollToLatest(); sendQuery(value); setDraft('');
  };
  const newChat = () => { store.newConversation('team'); setDraft(''); setCity(''); };

  // The photo on screen is a suggestion: planning works without typing anything.
  const target = city.trim() || covers[slide].name;
  const plan = () => send(`想去${target}玩${days}天，偏好${pace}，帮我安排每天的行程。`);
  const { top, bar, side } = navMetrics();
  const home = state.hydrated && !messages.length;

  return <View className={`chat-page ${keyboardHeight ? 'keyboard-open' : ''}`} style={{ paddingBottom: `${keyboardHeight}px` }}>
    <View className={`chat-header ${home ? 'over-photo' : ''}`} style={{ paddingTop: `${top}px`, paddingRight: `${side}px`, minHeight: `${top + bar}px` }}>
      <Button className='chat-header-button' disabled={state.busy} onClick={() => openPanel('history')} ariaLabel='历史对话'><Icon name='clock' /></Button>
      {!home && <Button className='chat-header-button' disabled={state.busy} onClick={newChat} ariaLabel='新对话'><Icon name='edit' /></Button>}
      {!home && <View className='chat-heading'><Text className='chat-title'>{title}</Text>{state.agent !== 'team' && <Text className='chat-subtitle'>{AGENTS.find((agent) => agent.id === state.agent)?.label}</Text>}</View>}
    </View>
    <Toast state={state} />
    <ScrollView key={home ? 'home' : 'conversation'} id='conversation-scroll' className='conversation-scroll' scrollY enhanced scrollIntoView={anchor}
      scrollWithAnimation={false} lowerThreshold={80}
      onTouchStart={() => { touching.current = true; }} onTouchEnd={() => { touching.current = false; }} onTouchCancel={() => { touching.current = false; }}
      onScroll={(event) => {
        const nearBottom = event.detail.scrollHeight - event.detail.scrollTop - visibleHeight.current < 80;
        if (touching.current || nearBottom) { following.current = nearBottom; setAwayFromBottom(!nearBottom); }
      }} onScrollToLower={() => { following.current = true; setAwayFromBottom(false); }}>
      <View className={`conversation-content ${home ? 'is-home' : ''}`}>
        {!state.hydrated ? <Text className='loading-text'>正在打开对话…</Text> : messages.length ? messages.map((message, index) =>
          <ChatMessage key={message.id} message={message} state={state} latest={index === messages.length - 1} />)
          : <View className='home'>
            <View className='hero'>
              <Swiper className='hero-swiper' circular onChange={(event) => setSlide(event.detail.current)}>
                {covers.map((destination) => <SwiperItem key={destination.id}><Scenic destination={destination} className='hero-photo'>
                  <View className='hero-copy'><Text className='hero-name'>{destination.name}</Text><Text className='hero-line'>{destination.subtitle}</Text></View>
                </Scenic></SwiperItem>)}
              </Swiper>
              <View className='hero-dots'>{covers.map((destination, index) => <View key={destination.id} className={index === slide ? 'active' : ''} />)}</View>
            </View>
            <View className='planner'>
              <View className='planner-city'><Icon name='pin' /><Input value={city} maxlength={30} placeholder={covers[slide].name} ariaLabel='目的地城市' confirmType='done' onInput={(event) => setCity(event.detail.value)} />
                <View className='stepper'>
                  <Button disabled={days <= 1} onClick={() => setDays(days - 1)} ariaLabel='减少一天'><Icon name='minus' /></Button>
                  <Text>{days} 天</Text>
                  <Button disabled={days >= 7} onClick={() => setDays(days + 1)} ariaLabel='增加一天'><Icon name='plus' /></Button></View></View>
              <View className='planner-styles'>{paces.map((item) => <Button key={item} className={pace === item ? 'active' : ''} onClick={() => setPace(item)}>{item}</Button>)}</View>
              <Button className='planner-submit' disabled={state.busy} onClick={plan}>规划{target} {days} 天</Button>
            </View>
            <View className='section-title'><Text>或者直接问</Text></View>
            <ScrollView scrollX className='ask-row-list'>{questions.map((item) => <Button className='ask-card' key={item.query} onClick={() => send(item.query)}><Icon name={item.icon} /><Text>{item.title}</Text></Button>)}</ScrollView>
            <View className='section-title'><Text>下一站灵感</Text><Button className='text-button' onClick={() => openPanel('explore')}>全部</Button></View>
            <ScrollView scrollX className='inspiration-row'>{DESTINATIONS.map((destination) => <DestinationCard key={destination.id} destination={destination} state={state} onClick={() => setDetail(destination.id)} />)}</ScrollView>
          </View>}
        {state.error && <View className='chat-error'><Text>{state.error}</Text><View>
          <Button className='text-button' onClick={() => { scrollToLatest(); sendQuery(state.lastQuery || '', true); }}>重试</Button>
          <Button className='text-button' onClick={() => openPanel('connection')}>检查连接</Button>
        </View></View>}
        <View id='conversation-end' className='conversation-end' />
      </View>
    </ScrollView>
    {awayFromBottom && <Button className='latest-message-button' onClick={scrollToLatest} ariaLabel='回到最新消息'>回到最新</Button>}
    <View className='chat-bottom'>
      <ChatComposer busy={state.busy} blocked={!!panel || !!detail || !state.hydrated} value={draft} onChange={setDraft}
        onSend={() => send()} onStop={() => store.cancelMessage()} onMore={() => openPanel('tools')} onKeyboardHeight={setKeyboardHeight} />
      <View className='chat-footer'><Button onClick={() => openPanel('connection')} ariaLabel='旅行服务设置'><ModePill state={state} /></Button></View>
    </View>
    {detail && <DestinationSheet id={detail} state={state} onClose={() => setDetail('')} />}
    {(panel === 'trip' || panel === 'preferences') && <PreferenceSheet kind={panel} state={state} onClose={() => setPanel(null)} />}
    {panel === 'connection' && <ConnectionSheet state={state} onClose={() => setPanel(null)} />}
    {panel === 'history' && <HistorySheet state={state} onClose={() => setPanel(null)} />}
    {panel === 'tools' && <Sheet title='旅行工具' onClose={() => setPanel(null)}>
      {([['settings', '旅行偏好', '出发地、日期、人数和预算', 'preferences'], ['plus', '新建行程', '自己动手排一份每日安排', 'trip'], ['compass', '目的地灵感', '还没想好去哪儿时看看', 'explore']] as const).map(([icon, name, detailText, next]) =>
        <Button className='menu-row' key={next} onClick={() => setPanel(next)}><Icon name={icon} /><View><Text>{name}</Text><Text>{detailText}</Text></View><Icon name='right' /></Button>)}
    </Sheet>}
    {panel === 'explore' && <Sheet title='目的地灵感' onClose={() => setPanel(null)}><View className='destination-grid'>{DESTINATIONS.map((destination) => <DestinationCard key={destination.id} destination={destination} state={state} onClick={() => { setPanel(null); setDetail(destination.id); }} />)}</View></Sheet>}
  </View>;
}

import { useEffect, useRef, useState } from 'react';
import Taro, { useDidHide, useShareAppMessage } from '@tarojs/taro';
import { Button, Input, ScrollView, Text, View } from '@tarojs/components';
import { AGENTS, DESTINATIONS } from '../../domain/travel.mjs';
import type { Message } from '../../domain/travel.mjs';
import { followups } from '../../domain/followups.mjs';
import { itineraryForMessage } from '../../domain/map-data.mjs';
import { ConnectionSheet, DestinationCard, DestinationSheet, FullPage, ModePill, PreferenceSheet, Presence, Scenic, Sheet, Toast } from '../../components';
import { sendQuery, store, useTravelState } from '../../stores/travel';
import { ChatComposer, ChatMessage, HistorySheet } from '../../chat-components';
import { ItineraryMap } from '../../itinerary-map';
import { Icon } from '../../icon';
import { navMetrics } from '../../nav';

const covers = DESTINATIONS.filter((item) => item.domestic);
const paces = ['不赶路', '人文历史', '吃吃喝喝', '带孩子'];
type Panel = 'preferences' | 'connection' | 'history' | 'explore' | null;

/** Everything on the home page is about the city in the photo, including these questions. */
const asksFor = (city: string, origin: string) => [
  { icon: 'sun', title: '明天天气', query: `${city}明天天气怎么样，适合出门玩吗？` },
  { icon: 'train', title: `去${city}的高铁`, query: `明天${origin ? `从${origin}` : ''}到${city}有哪些高铁？票价和余票怎么样？` },
  { icon: 'plane', title: `飞${city}的机票`, query: `明天${origin ? `从${origin}` : ''}飞${city}的机票多少钱？` },
  { icon: 'food', title: '有什么好吃的', query: `${city}有什么好吃的餐厅？` },
  { icon: 'bed', title: '住哪里方便', query: `${city}明天住一晚，住哪个区域方便？推荐几家酒店` },
  { icon: 'camera', title: '拍照又能带娃', query: `${city}有哪些适合拍照、可以带小孩去的地方？` }
].filter((item) => origin !== city || !['train', 'plane'].includes(item.icon));

/** A question and everything that answers it. */
function groupTurns(messages: Message[]) {
  const turns: { id: string; messages: Message[] }[] = [];
  for (const message of messages) {
    if (message.role === 'user' || !turns.length) turns.push({ id: message.id, messages: [message] });
    else turns.at(-1)!.messages.push(message);
  }
  return turns;
}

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
  const [away, setAway] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [visibleHeight, setVisibleHeight] = useState(0);
  const following = useRef(false);
  const taken = useRef(false);
  const lastTop = useRef(0);
  const measuring = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fresh = useRef('');
  const swipe = useRef({ x: 0, y: 0 });
  // Photos load one step ahead of the person, not all at once.
  const loaded = useRef(new Set<number>());
  const messages = state.messages.filter((message) => message.agent === state.agent);
  const turns = groupTurns(messages);
  const latestTurn = turns.at(-1)?.id || '';
  const last = messages.at(-1);
  const title = messages.find((message) => message.role === 'user')?.content || '新的对话';
  const conversationId = state.activeChats[state.agent] || state.agent;
  // Only a question asked just now animates in; reopened conversations are simply there.
  if (state.busy && latestTurn) fresh.current = latestTurn;

  useShareAppMessage(() => ({ title: '远行 AI · 一起聊聊你的下一站', path: '/pages/assistant/index' }));
  useDidHide(() => { setKeyboardHeight(0); });
  const scrollTo = (id: string) => { setAnchor(''); Taro.nextTick(() => setAnchor(id)); };
  const measure = () => {
    if (measuring.current) return;
    measuring.current = setTimeout(() => {
      measuring.current = null;
      try {
        Taro.createSelectorQuery().select('#conversation-end').boundingClientRect().select('#chat-bottom').boundingClientRect().exec((result) => {
          const [end, bottom] = result || [];
          if (!end || !bottom || !bottom.height) return;
          const below = end.top > bottom.top + 24;
          setAway(below);
          if (below && following.current && store.getState().busy) scrollTo('conversation-end');
        });
      } catch { /* Reading and manual scrolling do not depend on this measurement. */ }
    }, 160);
  };
  useEffect(() => {
    // The question goes to the top and its answer grows below it. The page never moves while someone is reading.
    following.current = false; setAway(false); taken.current = false;
    if (!latestTurn) return;
    scrollTo(`turn-${latestTurn}`);
    // On a slow phone the page can still change height on the way. Line up once more, unless the person has taken over.
    const timer = setTimeout(() => { if (!taken.current) scrollTo(`turn-${latestTurn}`); }, 600);
    return () => clearTimeout(timer);
  }, [conversationId, latestTurn, last?.id]);
  useEffect(() => { if (messages.length) measure(); }, [last?.content.length, last?.progress?.length, state.busy, keyboardHeight]);
  useEffect(() => () => { if (measuring.current) clearTimeout(measuring.current); }, []);
  useEffect(() => {
    // A reopened conversation is measured again once its page has settled.
    const timer = setTimeout(measure, 900);
    return () => clearTimeout(timer);
  }, [conversationId, state.hydrated]);
  const home = state.hydrated && !messages.length;
  useEffect(() => {
    Taro.nextTick(() => {
      try {
        Taro.createSelectorQuery().select('#conversation-scroll').boundingClientRect((result) => {
          if (result && !Array.isArray(result)) setVisibleHeight(result.height);
        }).exec();
      } catch { /* The latest question still scrolls into view without the reserved space. */ }
    });
  }, [keyboardHeight, state.hydrated, home]);

  const openPanel = (next: Panel) => {
    void Taro.hideKeyboard().catch(() => {}); setKeyboardHeight(0); setPanel(next);
  };
  const send = (value = draft) => {
    if (!value.trim() || store.getState().busy) return;
    if (value.trim().length > 4000) { store.toast('消息最长4000字'); return; }
    sendQuery(value); setDraft('');
  };
  const newChat = () => {
    if (store.getState().busy) store.cancelMessage(true);
    store.newConversation('team'); setDraft(''); setCity('');
  };

  // The photo and the city are one choice: swiping picks a city, typing one brings up its photo.
  const typed = city.trim();
  const target = typed || covers[slide].name;
  const pictured = !typed || typed.includes(covers[slide].name);
  for (const step of [-1, 0, 1]) loaded.current.add((slide + step + covers.length) % covers.length);
  const pickSlide = (index: number) => { setSlide((index + covers.length) % covers.length); setCity(''); };
  const touchAt = (event: { changedTouches?: { clientX: number; clientY: number }[] }) => ({ x: event.changedTouches?.[0]?.clientX ?? 0, y: event.changedTouches?.[0]?.clientY ?? 0 });
  const swiped = (event: unknown) => {
    const end = touchAt(event as never), across = end.x - swipe.current.x;
    if (Math.abs(across) > 48 && Math.abs(across) > Math.abs(end.y - swipe.current.y) * 1.5) pickSlide(slide + (across < 0 ? 1 : -1));
  };
  const typeCity = (value: string) => {
    setCity(value);
    const index = covers.findIndex((item) => value.includes(item.name));
    if (index >= 0) setSlide(index);
  };
  const plan = () => send(`想去${target}玩${days}天，偏好${pace}，帮我安排每天的行程。`);
  const { top, bar, side } = navMetrics();
  const mapMessage = state.mapTarget?.kind === 'message' ? state.messages.find((item) => item.id === state.mapTarget!.id) : null;
  const mapItinerary = mapMessage ? itineraryForMessage(mapMessage) : null;
  const next = !state.busy && last?.role === 'assistant' ? followups(last, itineraryForMessage(last), state.lastQuery) : [];
  const reserve = process.env.TARO_ENV !== 'h5' && visibleHeight ? { minHeight: `${visibleHeight - 24}px` } : {};

  return <View className={`chat-page ${home ? 'at-home' : ''} ${keyboardHeight ? 'keyboard-open' : ''}`} style={{ paddingBottom: `${keyboardHeight}px` }}>
    <View className={`chat-header ${home ? 'over-photo' : ''}`} style={{ paddingTop: `${top}px`, paddingRight: `${side}px`, minHeight: `${top + bar}px` }}>
      <Button className='chat-header-button' onClick={() => openPanel('history')} ariaLabel='历史对话'><Icon name='clock' /></Button>
      <View className='chat-heading'>{!home && <Text className='chat-title'>{title}</Text>}{!home && state.agent !== 'team' && <Text className='chat-subtitle'>{AGENTS.find((agent) => agent.id === state.agent)?.label}</Text>}</View>
      {!home && <Button className='chat-header-button new-chat' onClick={newChat} ariaLabel='新对话'><Icon name='edit' /></Button>}
    </View>
    <Toast state={state} />
    <ScrollView key={home ? 'home' : 'conversation'} id='conversation-scroll' className='conversation-scroll' scrollY enhanced scrollIntoView={anchor}
      scrollWithAnimation scrollIntoViewAlignment='start' onTouchStart={() => { taken.current = true; }}
      onScroll={(event) => {
        if (event.detail.scrollTop < lastTop.current - 4) { following.current = false; taken.current = true; }
        lastTop.current = event.detail.scrollTop;
        if (home) setScrolled(event.detail.scrollTop > 120); else measure();
      }}>
      {!state.hydrated ? <View className='conversation-content'><Text className='loading-text'>正在打开对话…</Text></View>
        : home ? <View className='home'>
          <View className='home-stage' onTouchStart={(event) => { swipe.current = touchAt(event as never); }} onTouchEnd={swiped}>
            <View className='hero-photos'>{covers.map((destination, index) => <View key={destination.id} className={`hero-layer ${index === slide ? 'active' : ''}`}>
              {loaded.current.has(index) && <Scenic destination={destination} className='hero-photo' />}</View>)}</View>
            <View className='stage-front'>
              <View className={`hero-copy ${pictured ? '' : 'away'}`} key={slide}><Text className='hero-name'>{covers[slide].name}</Text><Text className='hero-line'>{covers[slide].subtitle}</Text></View>
              <View className='hero-dots'>{covers.map((destination, index) => <Button key={destination.id} className={index === slide ? 'active' : ''} onClick={() => pickSlide(index)} ariaLabel={`看看${destination.name}`}><View /></Button>)}</View>
              <View className='planner'>
                <View className='planner-city'><Icon name='pin' /><Input value={city} maxlength={30} placeholder={covers[slide].name} ariaLabel='目的地城市' confirmType='done' onInput={(event) => typeCity(event.detail.value)} />
                  <View className='stepper'>
                    <Button disabled={days <= 1} onClick={() => setDays(days - 1)} ariaLabel='减少一天'><Icon name='minus' /></Button>
                    <Text>{days} 天</Text>
                    <Button disabled={days >= 7} onClick={() => setDays(days + 1)} ariaLabel='增加一天'><Icon name='plus' /></Button></View></View>
                <View className='planner-styles'>{paces.map((item) => <Button key={item} className={pace === item ? 'active' : ''} onClick={() => setPace(item)}>{item}</Button>)}</View>
                <Button className='planner-submit' onClick={plan}>规划{target} {days} 天</Button>
              </View>
            </View>
          </View>
          <View className='section-title'><Text>下一站灵感</Text><Button className='text-button' onClick={() => openPanel('explore')}>全部</Button></View>
          <ScrollView scrollX className='inspiration-row'>{DESTINATIONS.map((destination) => <DestinationCard key={destination.id} destination={destination} state={state} onClick={() => setDetail(destination.id)} />)}</ScrollView>
        </View> : <View className='conversation-content'>
          {turns.map((turn, index) => {
            const latest = index === turns.length - 1;
            return <View key={turn.id} id={`turn-${turn.id}`} className={`turn ${latest ? 'latest' : ''} ${turn.id === fresh.current ? 'fresh' : ''}`} style={latest ? reserve : {}}>
              {turn.messages.map((message) => <ChatMessage key={message.id} message={message} state={state} latest={message === last} />)}
              {latest && !!next.length && <View className='followups'><Text>接着问</Text>{next.map((item) => <Button key={item} onClick={() => send(item)}>{item}</Button>)}</View>}
              {latest && state.error && <View className='chat-error'><Text>{state.error}</Text><View>
                <Button className='text-button' onClick={() => sendQuery(state.lastQuery || '', true)}>重试</Button>
                <Button className='text-button' onClick={() => openPanel('connection')}>检查连接</Button>
              </View></View>}
            </View>;
          })}
          <View id='conversation-end' className='conversation-end' />
        </View>}
    </ScrollView>
    <Button className={`jump-latest ${away && !home ? 'shown' : ''}`} onClick={() => { following.current = true; scrollTo('conversation-end'); }} ariaLabel='跳到最新内容'><Icon name='down' /></Button>
    <View className='chat-bottom' id='chat-bottom'>
      {/* The wrapper stays mounted: the web build would otherwise put these below the message box. */}
      <View className={`quick-wrap ${scrolled && home ? 'tucked' : ''}`}>{home && <ScrollView scrollX className='quick-asks'>{asksFor(target, state.preferencesConfirmed ? state.preferences.origin : '').map((item) => <Button className='quick-ask' key={item.icon} onClick={() => send(item.query)}><Icon name={item.icon} /><Text>{item.title}</Text></Button>)}</ScrollView>}</View>
      <ChatComposer busy={state.busy} blocked={!!panel || !!detail || !state.hydrated} value={draft} onChange={setDraft}
        onSend={() => send()} onStop={() => store.cancelMessage()} onMore={() => openPanel('preferences')} onKeyboardHeight={setKeyboardHeight} />
      {state.connection.mode === 'demo' && <View className='chat-footer'><Button onClick={() => openPanel('connection')} ariaLabel='正在使用示例内容，点此设置旅行服务'><ModePill state={state} /></Button></View>}
    </View>
    <Presence>{mapMessage && mapItinerary && <FullPage title='行程地图' onClose={() => store.closeMap()}>
      <ItineraryMap key={mapMessage.id} state={state} kind='message' id={mapMessage.id} days={mapItinerary.days} destination={mapItinerary.destination} sample={mapMessage.mode === 'demo'} /></FullPage>}</Presence>
    <Presence>{panel === 'preferences' && <PreferenceSheet kind='preferences' state={state} onClose={() => setPanel(null)} />}</Presence>
    <Presence>{panel === 'connection' && <ConnectionSheet state={state} onClose={() => setPanel(null)} />}</Presence>
    <Presence>{panel === 'history' && <HistorySheet state={state} onClose={() => setPanel(null)} />}</Presence>
    <Presence>{panel === 'explore' && <Sheet title='目的地灵感' onClose={() => setPanel(null)}><View className='destination-grid'>{DESTINATIONS.map((destination) => <DestinationCard key={destination.id} destination={destination} state={state} onClick={() => { setPanel(null); setDetail(destination.id); }} />)}</View></Sheet>}</Presence>
    <Presence>{detail && <DestinationSheet id={detail} state={state} onClose={() => setDetail('')} />}</Presence>
  </View>;
}

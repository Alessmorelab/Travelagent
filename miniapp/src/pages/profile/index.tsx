import { useState } from 'react';
import { Text, View } from '@tarojs/components';
import { ConnectionSheet, coverFor, PreferenceSheet, Presence, Scenic, Toast } from '../../components';
import { Icon } from '../../icon';
import { useTravelState } from '../../stores/travel';
import { HistorySheet } from '../../chat-components';

export default function ProfilePage() {
  const state = useTravelState('profile');
  const [sheet, setSheet] = useState<'preferences' | 'connection' | 'history' | null>(null);
  const p = state.preferences;
  const row = (icon: string, title: string, subtitle: string, action: () => void) => <View className='settings-row' onClick={action}><Icon name={icon} /><View><Text>{title}</Text><Text className='muted'>{subtitle}</Text></View><Icon name='right' /></View>;
  const stats = [{ count: state.trips.length, label: '行程' }, { count: state.savedPlaces.length, label: '收藏地点' }, { count: state.messages.filter((message) => message.role === 'user').length, label: '提问' }];
  return <View className='profile-page'>
    <Toast state={state} />
    <Scenic destination={coverFor('桂林')} className='profile-cover' />
    <View className='profile-body'>
    <View className='card traveler'><Text className='page-title'>旅行者</Text>
      <Text className='subtitle'>{state.preferencesConfirmed ? `${p.origin}出发 · ${p.style}` : '填好旅行偏好，建议会更贴近你'}</Text>
      <View className='stats'>{stats.map((item) => <View key={item.label}><Text>{item.count}</Text><Text>{item.label}</Text></View>)}</View></View>
    <View className='card settings-group'>
      {row('settings', '旅行偏好', state.preferencesConfirmed ? `${p.travelers} 人 · ${p.style} · 预算 ¥${p.budget.toLocaleString()}` : '出发地、人数与预算', () => setSheet('preferences'))}
      {row('clock', '历史对话', '继续之前聊过的计划', () => setSheet('history'))}
      {row('server', '旅行服务', state.connection.mode === 'demo' ? '灵感预览 · 示例模式' : `真实服务 · ${state.connection.apiUrl}`, () => setSheet('connection'))}
    </View>
    <Text className='note'>{state.connection.mode === 'demo' ? '当前使用示例内容。' : '对话会发送到你配置的后端。'}收藏、偏好和行程保存在这台设备上。</Text>
    </View>
    <Presence>{sheet === 'preferences' && <PreferenceSheet kind='preferences' state={state} onClose={() => setSheet(null)} />}</Presence>
    <Presence>{sheet === 'connection' && <ConnectionSheet state={state} onClose={() => setSheet(null)} />}</Presence>
    <Presence>{sheet === 'history' && <HistorySheet state={state} onClose={() => setSheet(null)} />}</Presence>
  </View>;
}

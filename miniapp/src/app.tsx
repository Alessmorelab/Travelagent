import type { PropsWithChildren } from 'react';
import { useLaunch } from '@tarojs/taro';
import { startLiquidGlass } from './liquid-glass';
import { store } from './stores/travel';
import './app.scss';

if (process.env.TARO_ENV === 'h5') require('./web.scss');

export default function App({ children }: PropsWithChildren) {
  useLaunch(() => { void store.hydrate(); startLiquidGlass(); });
  return children;
}

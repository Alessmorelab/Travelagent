import Taro from '@tarojs/taro';

/** Pages draw under the status bar, so controls must clear it and the capsule button. */
export function navMetrics() {
  try {
    const info = Taro.getWindowInfo();
    const top = info.statusBarHeight || 0;
    const capsule = Taro.getMenuButtonBoundingClientRect?.();
    if (capsule?.height) return { top, bar: (capsule.top - top) * 2 + capsule.height, side: info.windowWidth - capsule.left };
    return { top, bar: 44, side: 0 };
  } catch { return { top: 0, bar: 44, side: 0 }; }
}

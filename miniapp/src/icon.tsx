import { View } from '@tarojs/components';

const activityIcons: Record<string, string> = {
  'train-outline': 'train', 'walk-outline': 'walk', 'restaurant-outline': 'food', 'leaf-outline': 'leaf',
  'camera-outline': 'camera', 'moon-outline': 'moon', 'cafe-outline': 'cafe', 'bag-outline': 'bag',
  'airplane-outline': 'plane', 'compass-outline': 'pin'
};

/** Decorative only: the button or row around it carries the label. */
export function Icon({ name }: { name: string }) {
  return <View className={`icon i-${activityIcons[name] || name}`} />;
}

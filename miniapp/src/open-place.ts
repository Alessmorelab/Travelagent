import Taro from '@tarojs/taro';
import type { MapPlace } from './domain/map-data.mjs';

/** Coordinates are GCJ-02 on both platforms. The web has no built-in map viewer. */
export async function openPlace({ latitude, longitude, name, address }: Pick<MapPlace, 'latitude' | 'longitude' | 'name' | 'address'>) {
  if (process.env.TARO_ENV === 'h5') {
    const query = `location=${latitude},${longitude}&title=${encodeURIComponent(name)}&content=${encodeURIComponent(address || name)}`;
    window.open(`https://api.map.baidu.com/marker?${query}&output=html&coord_type=gcj02&src=roam.web`, '_blank', 'noopener');
    return;
  }
  await Taro.openLocation({ latitude, longitude, name, address });
}

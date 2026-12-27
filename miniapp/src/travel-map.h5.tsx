type Point = { latitude: number; longitude: number };
type Marker = Point & { id: number; title?: string };
type Props = {
  className?: string; markers?: Marker[]; polyline?: { points: Point[] }[]; includePoints?: Point[];
  latitude?: number; longitude?: number; scale?: number;
  onMarkerTap?(event: { detail: { markerId: number } }): void; onError?(): void;
};
const WIDTH = 800, HEIGHT = 420, MARGIN = 86;

/** A to-scale sketch of real coordinates. It has no base map, so it needs no browser map key. */
export function TravelMap({ className = '', markers = [], polyline = [], onMarkerTap }: Props) {
  const all = [...markers, ...polyline.flatMap((line) => line.points)];
  if (!all.length) return null;
  const latitudes = all.map((point) => point.latitude), longitudes = all.map((point) => point.longitude);
  const middle = { latitude: (Math.min(...latitudes) + Math.max(...latitudes)) / 2, longitude: (Math.min(...longitudes) + Math.max(...longitudes)) / 2 };
  const metresEast = 111320 * Math.cos(middle.latitude * Math.PI / 180), metresNorth = 110540;
  const spanX = Math.max(400, (Math.max(...longitudes) - Math.min(...longitudes)) * metresEast);
  const spanY = Math.max(300, (Math.max(...latitudes) - Math.min(...latitudes)) * metresNorth);
  const ratio = Math.min((WIDTH - MARGIN * 2) / spanX, (HEIGHT - MARGIN * 2) / spanY);
  const place = (point: Point) => ({ x: WIDTH / 2 + (point.longitude - middle.longitude) * metresEast * ratio, y: HEIGHT / 2 - (point.latitude - middle.latitude) * metresNorth * ratio });
  const target = 130 / ratio, step = 10 ** Math.floor(Math.log10(target));
  const length = [5, 2, 1].map((value) => value * step).find((value) => value <= target) || step;
  // Grid squares have the length shown on the scale bar.
  const grid = length * ratio, origin = { x: (WIDTH / 2) % grid, y: (HEIGHT / 2) % grid };
  return <div className={`${className} route-sketch`}>
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role='img' aria-label={`路线示意图：${markers.map((marker) => marker.title).join('、')}`}>
      <path stroke='#fff' strokeWidth='2' d={[...Array(Math.ceil(WIDTH / grid)).keys()].map((n) => `M${origin.x + n * grid} 0V${HEIGHT}`).join('') + [...Array(Math.ceil(HEIGHT / grid)).keys()].map((n) => `M0 ${origin.y + n * grid}H${WIDTH}`).join('')} />
      {polyline.map((line, index) => {
        const points = line.points.map(place).map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
        return <g key={index} fill='none' strokeLinecap='round' strokeLinejoin='round'><polyline points={points} stroke='#fff' strokeWidth='13' /><polyline points={points} stroke='#2f6bff' strokeWidth='6' /></g>;
      })}
      {markers.map((marker, index) => {
        const { x, y } = place(marker), above = index % 2 === 0;
        return <g key={marker.id} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} style={{ cursor: 'pointer' }} onClick={() => onMarkerTap?.({ detail: { markerId: marker.id } })}>
          <circle r='19' fill='#15181d' stroke='#fff' strokeWidth='4' /><text textAnchor='middle' dy='6' fill='#fff' fontSize='17' fontWeight='700'>{marker.id}</text>
          <text textAnchor='middle' y={above ? -32 : 44} fill='#15181d' fontSize='19' fontWeight='600' stroke='#eef0f2' strokeWidth='5' paintOrder='stroke'>{(marker.title || '').replace(/^\d+\s*[.·]\s*/, '').slice(0, 14)}</text>
        </g>;
      })}
      <g transform={`translate(30 ${HEIGHT - 28})`} fontSize='16' fill='#666e7a'><path d={`M0 -6V0H${length * ratio}V-6`} fill='none' stroke='#666e7a' strokeWidth='2' /><text x={length * ratio + 12} y='3'>{length >= 1000 ? `${length / 1000} 公里` : `${length} 米`}</text></g>
    </svg>
    <span>按真实坐标绘制的示意图，不含街道底图</span>
  </div>;
}

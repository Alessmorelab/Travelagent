// Real glass bends what lies behind its rim. Chromium can do that with an SVG
// displacement map; other browsers keep the blur, tint and highlights from CSS.
const TARGETS = '.taro-tabbar__tabbar .weui-tabbar, .planner, .composer, .sheet, .trip-body, .jump-latest, .glass-button, .over-photo .chat-header-button';
const RIM = 22, STRENGTH = 46;

function lens(width: number, height: number, radius: number) {
  const inner = Math.max(1, Math.min(width, height) / 2 - 1), rim = Math.min(RIM, inner);
  // Red pushes sideways and blue pushes up or down; the grey middle leaves the view untouched.
  // The rim must look inwards: beyond the glass there is nothing to sample, and the gap would let sharp text through.
  const map = `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'><defs>
    <linearGradient id='x' x1='0' x2='1'><stop stop-color='#f00'/><stop offset='1' stop-color='#000'/></linearGradient>
    <linearGradient id='y' x1='0' y1='0' x2='0' y2='1'><stop stop-color='#00f'/><stop offset='1' stop-color='#000'/></linearGradient>
    <filter id='b' x='-20%' y='-20%' width='140%' height='140%'><feGaussianBlur stdDeviation='${rim / 2.4}'/></filter></defs>
    <rect width='100%' height='100%'/><rect width='100%' height='100%' fill='url(#x)'/><rect width='100%' height='100%' fill='url(#y)' style='mix-blend-mode:screen'/>
    <rect x='${rim}' y='${rim}' width='${width - rim * 2}' height='${height - rim * 2}' rx='${Math.max(0, radius - rim / 2)}' fill='#800080' filter='url(#b)'/></svg>`;
  return `<feImage href="data:image/svg+xml,${encodeURIComponent(map)}" x="0" y="0" width="${width}" height="${height}" result="map" preserveAspectRatio="none"/>
    <feDisplacementMap in="SourceGraphic" in2="map" scale="${STRENGTH}" xChannelSelector="R" yChannelSelector="B"/>`;
}

export function startLiquidGlass() {
  const chromium = 'userAgentData' in navigator;
  if (!chromium || matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)').matches) return;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('style', 'position:absolute;width:0;height:0'); document.body.append(svg);
  const filters = new Map<Element, SVGFilterElement>();
  let count = 0;
  const update = (element: HTMLElement) => {
    const width = Math.round(element.offsetWidth), height = Math.round(element.offsetHeight);
    if (!width || !height) return;
    let filter = filters.get(element);
    if (!filter) {
      filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
      filter.id = `liquid-${++count}`; filter.setAttribute('color-interpolation-filters', 'sRGB');
      for (const [name, value] of [['filterUnits', 'userSpaceOnUse'], ['x', '0'], ['y', '0']]) filter.setAttribute(name, value);
      svg.append(filter); filters.set(element, filter);
    }
    if (filter.dataset.size === `${width}x${height}`) return;
    filter.dataset.size = `${width}x${height}`;
    filter.setAttribute('width', String(width)); filter.setAttribute('height', String(height));
    filter.innerHTML = lens(width, height, Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0);
    element.style.setProperty('--lens', `url(#${filter.id})`);
  };
  const sizes = new ResizeObserver((entries) => entries.forEach((entry) => update(entry.target as HTMLElement)));
  let queued = false;
  const scan = () => {
    queued = false;
    for (const [element, filter] of filters) if (!element.isConnected) { sizes.unobserve(element); filter.remove(); filters.delete(element); }
    document.querySelectorAll<HTMLElement>(TARGETS).forEach((element) => { if (!filters.has(element)) { update(element); sizes.observe(element); } });
  };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(scan); } }).observe(document.body, { childList: true, subtree: true });
  scan();
}

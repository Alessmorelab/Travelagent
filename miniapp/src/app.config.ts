export default defineAppConfig({
  pages: ['pages/assistant/index', 'pages/trips/index', 'pages/favorites/index', 'pages/profile/index'],
  window: {
    navigationStyle: 'custom',
    navigationBarTitleText: '远行 Roam',
    navigationBarBackgroundColor: '#ffffff',
    navigationBarTextStyle: 'black',
    backgroundColor: '#f6f7f8',
    backgroundTextStyle: 'dark'
  },
  tabBar: {
    color: '#7a828e', selectedColor: '#15181d', backgroundColor: '#ffffff', borderStyle: 'white',
    list: [
      { pagePath: 'pages/assistant/index', text: '助手', iconPath: 'assets/tabs/compass.png', selectedIconPath: 'assets/tabs/compass-active.png' },
      { pagePath: 'pages/trips/index', text: '行程', iconPath: 'assets/tabs/map.png', selectedIconPath: 'assets/tabs/map-active.png' },
      { pagePath: 'pages/favorites/index', text: '收藏', iconPath: 'assets/tabs/bookmark.png', selectedIconPath: 'assets/tabs/bookmark-active.png' },
      { pagePath: 'pages/profile/index', text: '我的', iconPath: 'assets/tabs/user.png', selectedIconPath: 'assets/tabs/user-active.png' }
    ]
  },
  lazyCodeLoading: 'requiredComponents'
});

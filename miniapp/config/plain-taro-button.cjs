// Taro 的网页按钮自带一套默认样式：按下时整块变灰，禁用时文字变白。
// 它们优先级高于我们的类名，会让每次点按都闪一下，所以在构建时去掉。
const RULES = /(?:taro-button-core[^{},]*(?::active|\[disabled\])[^{},]*,?)+\{[^{}]*\}/g;
module.exports = (source) => source.replace(RULES, '');

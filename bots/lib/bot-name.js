// bots/lib/bot-name.js
function botName(playerIndex, lang) {
  var n = playerIndex + 1;
  // Czech is the app default and the server rewrites bot seats to "AI n";
  // never hand a Czech player a Chinese bot name.
  if (lang === 'zh') return '电脑' + n;
  return 'AI ' + n;
}
module.exports = { botName };

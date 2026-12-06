// メッセージをAIに読ませる前の振り分けルール

function getIdList(name) {
  const val = process.env[name] || '';
  return val.split(',').map(s => s.trim()).filter(Boolean);
}

// 読み取らないグループ（IGNORED_GROUP_IDS に登録したグループ・複数人トーク）
export function isIgnoredGroup(groupId) {
  if (!groupId) return false;
  return getIdList('IGNORED_GROUP_IDS').includes(groupId);
}

// お礼・相づちだけの短いメッセージ（AIに読ませず「返信不要」として保存する）
// メッセージ全体がこれらの言葉だけのときに限る。
// 「ありがとう、10日は参加します」のように用件が付いているものは対象外。
// 「はい」「OK」「了解」は出欠や日程の返事のこともあるため、あえて入れていない。
const ACK_WORDS = [
  'ありがとう', 'ありがとうございます', 'ありがとうございました',
  'どうもありがとう', 'どうもありがとうございます',
  'ありがと', 'あざす', 'あざっす', 'サンキュー', 'thanks', 'thankyou', 'thx',
  'お疲れ様です', 'お疲れさまです', 'おつかれさまです', 'お疲れ様でした', 'お疲れさまでした',
  'おつかれさま', 'おつかれ', 'お疲れ',
  'よろしくお願いします', 'よろしくお願いいたします', 'よろしくお願い致します',
  'よろしくです', 'よろしく',
  'おはようございます', 'こんにちは', 'こんばんは',
];

// 記号・絵文字・空白・語尾の伸ばしを取り除いて比べる
function normalize(text) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}\p{Extended_Pictographic}‍️〜~ー]/gu, '')
    .replace(/[wｗ笑]+$/u, '');
}

const ACK_SET = new Set(ACK_WORDS.map(normalize));

export function isAcknowledgement(text) {
  if (!text) return false;
  const n = normalize(text);
  if (!n) return false;
  if (ACK_SET.has(n)) return true;
  // 「ありがとうございます！よろしくお願いします」のように、相づち同士の組み合わせも対象
  let rest = n;
  const words = [...ACK_SET].sort((a, b) => b.length - a.length);
  while (rest) {
    const w = words.find(x => rest.startsWith(x));
    if (!w) return false;
    rest = rest.slice(w.length);
  }
  return true;
}

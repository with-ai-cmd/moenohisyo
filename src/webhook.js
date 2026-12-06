import { middleware, Client } from '@line/bot-sdk';
import { analyzeMessage } from './analyzer.js';
import { saveMessage } from './db.js';
import { isIgnoredGroup, isAcknowledgement } from './filters.js';

function getClient() {
  return new Client({
    channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
    channelSecret: process.env.LINE_CHANNEL_SECRET,
  });
}

export function createLineMiddleware() {
  return middleware({
    channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
    channelSecret: process.env.LINE_CHANNEL_SECRET,
  });
}

export async function handleWebhook(req, res) {
  const events = req.body.events || [];
  await Promise.all(events.map(handleEvent));
  res.json({ ok: true });
}

async function getSenderInfo(event) {
  const client = getClient();
  const userId = event.source.userId;
  const sourceType = event.source.type; // 'user' | 'group' | 'room'
  const groupId = event.source.groupId || event.source.roomId || null;

  let displayName = userId;
  let pictureUrl = null;

  try {
    if (sourceType === 'group' && groupId) {
      const profile = await client.getGroupMemberProfile(groupId, userId);
      displayName = profile.displayName;
      pictureUrl = profile.pictureUrl;
    } else {
      const profile = await client.getProfile(userId);
      displayName = profile.displayName;
      pictureUrl = profile.pictureUrl;
    }
  } catch {
    // プロフィール取得失敗は無視
  }

  const groupName = sourceType === 'group' && groupId ? await getGroupName(groupId) : null;

  return { userId, displayName, pictureUrl, sourceType, groupId, groupName };
}

// グループ名を調べる（一度調べたものは覚えておく）。複数人トークには名前がない
const groupNameCache = new Map();
async function getGroupName(groupId) {
  if (groupNameCache.has(groupId)) return groupNameCache.get(groupId);
  try {
    const summary = await getClient().getGroupSummary(groupId);
    groupNameCache.set(groupId, summary.groupName);
    return summary.groupName;
  } catch {
    return null;
  }
}

function describeGroup(sourceType, groupId, groupName) {
  const kind = sourceType === 'room' ? '複数人トーク' : 'グループ';
  return groupName ? `${kind}「${groupName}」(ID: ${groupId})` : `${kind}(ID: ${groupId})`;
}

function getAllowedUserIds() {
  const val = process.env.ALLOWED_USER_IDS || '';
  return val.split(',').map(s => s.trim()).filter(Boolean);
}

// 受け付けるかどうかの判定
// - グループ・複数人トークの発言は、すべて受け付ける
//   （公式アカウントは招待されないとグループに入れないため、関係のない会話は届かない）
// - 個別のトークは、ALLOWED_USER_IDS が空ならすべて、設定されていれば登録した人だけ受け付ける
export function isAllowedSender({ userId, sourceType }) {
  if (sourceType === 'group' || sourceType === 'room') return true;
  const allowedUsers = getAllowedUserIds();
  if (allowedUsers.length === 0) return true;
  return allowedUsers.includes(userId);
}

async function handleEvent(event) {
  // 公式アカウントがグループ・複数人トークに追加されたとき、記録を残しておく
  if (event.type === 'join') {
    const id = event.source.groupId || event.source.roomId;
    const name = event.source.type === 'group' ? await getGroupName(id) : null;
    console.log(`[JOIN] ${describeGroup(event.source.type, id, name)} に追加されました`);
    return;
  }

  if (event.type !== 'message' || event.message.type !== 'text') return;

  const text = event.message.text;
  const messageId = event.message.id;
  const timestamp = new Date(event.timestamp).toISOString();

  // 読み取らないグループ（IGNORED_GROUP_IDS）は、何もせずに終わる
  const sourceGroupId = event.source.groupId || event.source.roomId || null;
  if (isIgnoredGroup(sourceGroupId)) {
    console.log(`[IGNORE] 読み取らない設定の${describeGroup(event.source.type, sourceGroupId, null)}の発言です`);
    return;
  }

  const sender = await getSenderInfo(event);
  const where = sender.groupId ? ` in ${describeGroup(sender.sourceType, sender.groupId, sender.groupName)}` : '';
  console.log(`[LINE] 受信 from ${sender.displayName}${where}: ${text.slice(0, 50)}`);

  // ホワイトリストが設定されている場合は対象外をスキップ
  if (!isAllowedSender(sender)) {
    console.log(`[SKIP] ホワイトリスト対象外: ${sender.displayName} (${sender.userId})`);
    return;
  }

  // お礼・あいさつだけのメッセージはAIに読ませず、「返信不要」として保存する（AIの料金を節約）
  const isAck = isAcknowledgement(text);

  let analysis;
  if (isAck) {
    analysis = {
      type: 'other',
      typeLabel: 'あいさつ・お礼',
      summary: text.slice(0, 30),
      replyDraft: '',
      attendanceStatus: null,
      scheduleDates: [],
      priority: 'low',
    };
  } else try {
    analysis = await analyzeMessage(text);
  } catch (err) {
    console.error('[Analyzer] エラー:', err.message);
    analysis = {
      type: 'other',
      typeLabel: 'その他',
      summary: text.slice(0, 80),
      replyDraft: '（AI解析に失敗しました。手動で返信文を入力してください）',
      attendanceStatus: null,
      scheduleDates: [],
      priority: 'normal',
    };
  }

  saveMessage({
    id: messageId,
    userId: sender.userId,
    displayName: sender.displayName,
    pictureUrl: sender.pictureUrl,
    sourceType: sender.sourceType,
    groupId: sender.groupId,
    groupName: sender.groupName,
    text,
    timestamp,
    status: isAck ? 'no_reply' : 'pending',
    ...analysis,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  console.log(`[DB] 保存完了: type=${analysis.type}${isAck ? '（あいさつ・お礼のためAI解析なし）' : ''}, sender=${sender.displayName}`);
}

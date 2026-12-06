import { timingSafeEqual, createHash } from 'crypto';

// ダッシュボード用のパスワード保護（ブラウザ標準のログイン画面を使う Basic 認証）
// DASHBOARD_PASSWORD が未設定のときは、安全のため誰もダッシュボードを開けないようにする。

function sameText(a, b) {
  // 長さの違いや比較時間から推測されないよう、ハッシュ同士を一定時間で比較する
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function requireLogin(req, res, next) {
  const password = process.env.DASHBOARD_PASSWORD;
  const user = process.env.DASHBOARD_USER || 'admin';

  if (!password) {
    res.status(503).type('text/plain; charset=utf-8').send(
      'ダッシュボードのパスワードが設定されていません。\n' +
      '環境変数 DASHBOARD_PASSWORD を設定してから、サーバーを再起動してください。',
    );
    return;
  }

  const header = req.headers.authorization || '';
  const [scheme, encoded] = header.split(' ');
  if (scheme === 'Basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    const givenUser = sep >= 0 ? decoded.slice(0, sep) : '';
    const givenPass = sep >= 0 ? decoded.slice(sep + 1) : '';
    // ユーザー名とパスワードは両方とも必ず比較する（片方だけで早く終わらせない）
    const okUser = sameText(givenUser, user);
    const okPass = sameText(givenPass, password);
    if (okUser && okPass) return next();
  }

  res.set('WWW-Authenticate', 'Basic realm="LINE Secretary", charset="UTF-8"');
  res.status(401).type('text/plain; charset=utf-8').send('ログインが必要です。');
}

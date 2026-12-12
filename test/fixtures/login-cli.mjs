// Поддельный CLI входа для тестов: печатает ссылку и код и ведёт себя по FAKE_LOGIN_MODE.
//   ok           — вход сразу подтверждён (код возврата 0)
//   fail         — ошибка входа (stderr и код 3)
//   wait         — ждёт пользователя (тест отменяет или ждёт тайм-аут)
//   env          — код 3, если в окружении остался FAKE_API_KEY (проверка, что ключи движка не передаются)
//   stdin        — ждёт код в stdin, правильный ответ 4/0GOOD-CODE-1234
//   token        — после кода печатает токен CLAUDE_CODE_OAUTH_TOKEN=… и завершается
//   token-missing — после кода завершается без токена
const mode = process.env.FAKE_LOGIN_MODE ?? 'ok';
const link = 'https://example.test/device';

if (mode === 'env') process.exit(process.env.FAKE_API_KEY ? 3 : 0);

if (mode === 'stdin' || mode === 'token' || mode === 'token-missing') {
  process.stdout.write(`Open this link in a browser:\n\n  ${link}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`);
  process.stdin.once('data', (chunk) => {
    const answer = String(chunk).trim();
    if (answer !== '4/0GOOD-CODE-1234') {
      process.stderr.write('bad code\n');
      process.exit(3);
    }
    if (mode === 'stdin') process.exit(0);
    if (mode === 'token') {
      process.stdout.write('\nLong-lived authentication token created\n\nStore this token securely. You won\'t be able to see it again.\n\nUse this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-TEST-TOKEN\n');
    }
    process.exit(0);
  });
} else {
  process.stdout.write([
    'To sign in, open this URL in your browser:',
    '',
    '  https://example.test/device',
    '',
    'Confirm this code in your browser:',
    '',
    '  ABCD-EFGH',
    '',
    'Waiting for authorization...',
    '',
  ].join('\n'));

  if (mode === 'wait') {
    setInterval(() => {}, 1000);
  } else if (mode === 'fail') {
    setTimeout(() => {
      process.stderr.write('boom: login failed\n');
      process.exit(3);
    }, 30);
  } else {
    setTimeout(() => process.exit(0), 30);
  }
}

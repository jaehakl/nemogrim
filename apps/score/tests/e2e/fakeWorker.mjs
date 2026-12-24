// 채보 엔진 대신 쓰는 흉내. 고른 모델과 악기에 따라 다르게 군다.
import { copyFileSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as wait } from 'node:timers/promises'

const request = JSON.parse(process.argv.at(-1))
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)

process.stdout.write('라이브러리가 아무렇게나 쓴 줄\n')
if (request.model === 'medium') {
  send({ type: 'error', code: 'auth', message: '401 gated' })
  process.exit(1)
}
for (let completed = 1; completed <= 4; completed += 1) {
  send({ type: 'progress', phase: 'notes', completed, total: 4 })
  // 드럼을 고르면 취소할 때까지 끝나지 않는다.
  await wait(request.instruments.includes('drums') ? 30_000 : 150)
}
copyFileSync(process.env.FAKE_RESULT, request.output)
send({ type: 'done', offset: 0.25, beats: request.instruments.length === 0 })

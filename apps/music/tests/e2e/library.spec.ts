import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const h = new Harness()
h.install()

test('여러 곡을 골라 다른 목록으로 옮기고 되돌린다', async () => {
  await h.open('출근길')
  await h.row('창가 자리').click()
  await h.row('여름의 끝').click({ modifiers: ['Shift'] })
  await expect(h.library.locator('.tracks__total')).toContainText('3곡 선택')
  await h.menu('제거', /다른 목록으로 이동/)
  await h.shot('picker')
  await h.library.locator('.picker').getByRole('button', { name: /밤 산책/ }).click()
  await expect.poll(h.titles).toEqual(['새벽 버스', '여름의 끝 (Official Video)', '새벽 버스'])
  await h.open('밤 산책')
  expect(await h.titles()).toEqual(['Night Shift', 'Slow Orbit', '지워진 노래', 'Harbor Lights', '창가 자리', 'Paper Boats', '여름의 끝'])
  await h.library.locator('.table').focus()
  await h.library.keyboard.press('Control+z')
  await expect.poll(h.titles).toEqual(['Night Shift', 'Slow Orbit', '지워진 노래', 'Harbor Lights'])
  await h.open('출근길')
  expect(await h.titles()).toEqual(['새벽 버스', '창가 자리', 'Paper Boats', '여름의 끝', '여름의 끝 (Official Video)', '새벽 버스'])
})

test('끌어서 순서를 바꾸고 다른 목록에 넣는다', async () => {
  await h.open('밤 산책')
  await h.row('Harbor Lights').dragTo(h.row('Night Shift'), { targetPosition: { x: 200, y: 3 } })
  await expect.poll(h.titles).toEqual(['Harbor Lights', 'Night Shift', 'Slow Orbit', '지워진 노래'])
  await h.row('Night Shift').dragTo(h.side('출근길'))
  await expect(h.side('출근길').locator('small')).toHaveText('7')
  await h.library.locator('.table').focus()
  await h.library.keyboard.press('Control+z')
  await expect(h.side('출근길').locator('small')).toHaveText('6')
})

test('정렬한 순서를 계정에 저장한다', async () => {
  await h.open('밤 산책')
  await h.library.getByRole('button', { name: '길이(으)로 정렬' }).click()
  await expect.poll(h.titles).toEqual(['지워진 노래', 'Night Shift', 'Harbor Lights', 'Slow Orbit'])
  await h.library.locator('.tracks__foot').getByRole('button', { name: '정렬', exact: true }).click()
  await h.library.getByRole('menuitem', { name: '이 순서를 계정에 저장' }).click()
  await expect(h.library.locator('.toast').getByText('정렬한 순서를 계정에 저장했습니다')).toBeVisible()
  await expect(h.library.getByRole('button', { name: '#(으)로 정렬' })).toHaveAttribute('aria-pressed', 'true')
  expect(await h.titles()).toEqual(['지워진 노래', 'Night Shift', 'Harbor Lights', 'Slow Orbit'])
})

test('중복은 같은 곡만 미리 고르고, 확인한 뒤 지운다', async () => {
  await h.open('출근길')
  await h.menu('제거', /중복 정리/)
  await expect(h.library.locator('.duplicates section')).toHaveCount(2)
  await expect(h.library.locator('.duplicates input:checked')).toHaveCount(1)
  await h.shot('duplicates')
  await h.library.getByRole('button', { name: '고른 1곡 삭제' }).click()
  await expect.poll(h.titles).toEqual(['새벽 버스', '창가 자리', 'Paper Boats', '여름의 끝', '여름의 끝 (Official Video)'])
})

test('폴더와 태그로 정리하고 태그로 거른다', async () => {
  await h.library.getByRole('button', { name: '새로 만들기' }).click()
  await h.library.getByRole('menuitem', { name: '새 폴더…' }).click()
  await h.library.getByLabel(/폴더 이름/).fill('매일')
  await h.library.keyboard.press('Enter')
  await expect(h.side('매일')).toBeVisible()
  await h.side('출근길').click({ button: 'right' })
  await h.library.getByRole('menuitemradio', { name: '폴더: 매일' }).click()
  await expect(h.library.locator('.side__inside').getByText('출근길')).toBeVisible()

  await h.open('출근길')
  await h.row('새벽 버스').click()
  await h.row('Paper Boats').click({ modifiers: ['Control'] })
  await h.menu('추가', /태그·메모/)
  await h.library.getByLabel('태그 추가').fill('드라이브, 아침')
  await h.library.keyboard.press('Enter')
  await expect(h.library.locator('.tag')).toHaveCount(2)
  await h.library.getByRole('button', { name: '완료' }).click()
  await h.library.getByLabel('목록 거르기').fill('#드라이브')
  await expect.poll(h.titles).toEqual(['새벽 버스', 'Paper Boats'])
  await h.shot('tags')
})

test('조건으로 자동 목록을 만들고 계정 목록과 연결한다', async () => {
  await h.library.getByRole('button', { name: '새로 만들기' }).click()
  await h.library.getByRole('menuitem', { name: '새 자동 목록…' }).click()
  await h.library.getByRole('textbox', { name: '제목' }).fill('드라이브')
  await h.library.getByLabel('조건 항목').selectOption('tag')
  await h.library.getByLabel('값', { exact: true }).selectOption('드라이브')
  await expect(h.library.locator('.preview')).toContainText('지금 2곡')
  await h.shot('smart')
  await h.library.getByRole('button', { name: '저장', exact: true }).click()
  await expect(h.library.locator('.tracks__head h2')).toHaveText('드라이브')
  await expect(h.rows()).toHaveCount(2)
  await h.side('드라이브').click({ button: 'right' })
  await h.library.getByRole('menuitem', { name: '계정 목록으로도 만들기' }).click()
  await h.open('드라이브 (자동)')
  await expect(h.rows()).toHaveCount(2)
})

test('검색한 곡을 새 재생목록에 넣는다', async () => {
  await h.open('검색')
  await h.library.getByLabel('유튜브 뮤직 검색').fill('harbor')
  await h.library.keyboard.press('Enter')
  await expect.poll(h.titles).toEqual(['harbor (검색한 곡)', 'Harbor Lights'])
  await h.row('harbor (검색한 곡)').click()
  await h.menu('추가', /새 재생목록으로/)
  await h.library.getByRole('textbox', { name: /^제목/ }).fill('새로 찾은 곡')
  await h.library.keyboard.press('Enter')
  await expect(h.library.locator('.tracks__head h2')).toHaveText('새로 찾은 곡')
  await expect(h.rows()).toHaveCount(1)
})

test('재생목록을 두 번 누르면 보이는 순서대로 처음부터 재생한다', async () => {
  const playing = async () => {
    const { status, title, queue } = await h.status()
    return { status, title, queue }
  }
  const first = async (name: string) => {
    await h.side(name).dblclick()
    await expect(h.side(name)).toHaveAttribute('aria-current', 'true')
    // 재생할 수 없는 곡은 건너뛴다.
    const titles = await h.library.locator('.row:not(.row--missing) .row__title > span').allTextContents()
    await expect.poll(playing).toEqual({ status: 'playing', title: titles[0], queue: titles.length })
    return titles[0]
  }
  const before = await first('밤 산책')
  // 표를 정렬해 두면 정렬한 순서로 재생한다.
  await h.library.getByRole('button', { name: '제목(으)로 정렬' }).click()
  await expect.poll(async () => (await h.titles())[0]).not.toBe(before)
  expect(await first('밤 산책')).not.toBe(before)
  await h.side('드라이브').dblclick()
  await expect.poll(async () => (await h.status()).queue).toBe(2)

  // 재생할 곡이 없으면 듣던 곡을 그대로 둔다.
  await h.library.evaluate(() => window.api.createPlaylist('빈 목록', []))
  await h.side('빈 목록').dblclick()
  await expect(h.library.getByText('재생할 수 있는 곡이 없습니다')).toBeVisible()
  expect((await playing()).queue).toBe(2)
})

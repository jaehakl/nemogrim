/**
 * Verovio는 곡 중간에 바뀌는 조표를 모든 보표에 그린다.
 * 그 조표를 드럼이 아닌 보표에만 붙여 드럼에는 나오지 않게 한다.
 */
export function limitKeys(mei: string, drums: boolean[]): string {
  return mei.replace(/<scoreDef\b[^>]*>(?:(?!<staffGrp|<\/scoreDef>)[\s\S])*<\/scoreDef>/g, (block) => {
    const key = /<keySig\b[^>]*\/>/.exec(block)?.[0]
    if (!key) return block
    const staves = drums.map((drum, index) => (drum ? '' : `<staffDef n="${index + 1}">${key.replace(/ xml:id="[^"]*"/, '')}</staffDef>`)).join('')
    return block.replace(key, '').replace('</scoreDef>', `<staffGrp>${staves}</staffGrp></scoreDef>`)
  })
}

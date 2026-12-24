import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { COMMANDS, EVENTS, type Api, type Reply } from '@shared/ipc'

const commands = Object.fromEntries(
  COMMANDS.map((name) => [
    name,
    async (...args: unknown[]) => {
      const reply = (await ipcRenderer.invoke(name, ...args)) as Reply
      if (!reply.ok) throw new Error(reply.message)
      return reply.value
    },
  ]),
)

contextBridge.exposeInMainWorld('api', {
  ...commands,
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  on: (event: (typeof EVENTS)[number], listener: (payload: unknown) => void) => {
    if (!EVENTS.includes(event)) throw new Error('알 수 없는 이벤트입니다')
    const handler = (_event: unknown, payload: unknown) => listener(payload)
    ipcRenderer.on(event, handler)
    return () => ipcRenderer.removeListener(event, handler)
  },
} as unknown as Api)

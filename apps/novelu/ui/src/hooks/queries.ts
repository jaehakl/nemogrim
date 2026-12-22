import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import type { Slot } from '../api/types'

export const hubKey = ['hub']
export const storyKey = (id: string) => ['story', id]
export const historyKey = (id: string, branch: string, replay = false) => [
  ...storyKey(id),
  replay ? 'replay' : 'history',
  branch,
]

export function useRefreshStory(id: string) {
  const client = useQueryClient()
  return async () => {
    void client.invalidateQueries({ queryKey: hubKey })
    await client.invalidateQueries({ queryKey: storyKey(id) })
  }
}

export function useStatus() {
  const options = { refetchInterval: false, staleTime: 30_000 } as const
  const health = useQuery({ queryKey: ['health'], queryFn: api.health, ...options })
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: api.sessions, ...options })
  return { health, sessions }
}

export function useCatalog() {
  return useQuery({
    queryKey: ['catalog'],
    queryFn: api.catalog,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  })
}

export function useRelease() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (slot: Slot | 'all') => api.release(slot),
    onSuccess: (status) => client.setQueryData(['sessions'], status),
  })
}

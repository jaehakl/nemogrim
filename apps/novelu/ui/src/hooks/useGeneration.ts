import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../api/client'
import type { Beat, ImageAccepted, Job, Turn } from '../api/types'
import { markImage } from '../lib/story'
import { hubKey, storyKey } from './queries'

interface ActiveJob extends ImageAccepted {
  kind: Job['job_type']
  input: string
  branch_id?: string
}

interface Preview {
  beats?: Beat[]
  image_url?: string
  warning?: string
  drawing?: boolean
  progress?: Job['progress']
  disconnected?: boolean
  rawLlm?: string
}

const storageKey = (story: string) => 'novelu-job-' + story
export function rememberJob(story: string, job: ActiveJob) {
  sessionStorage.setItem(storageKey(story), JSON.stringify(job))
}

function readJob(story: string): ActiveJob | null {
  return JSON.parse(sessionStorage.getItem(storageKey(story)) ?? 'null')
}

export function hasActiveJob(story: string): boolean {
  return sessionStorage.getItem(storageKey(story)) !== null
}

type Result = Pick<Job, 'status' | 'error'>

export function useGeneration(story: string, activeBranch: string) {
  const client = useQueryClient()
  const [job, setJob] = useState(() => readJob(story))
  const [preview, setPreview] = useState<Preview>({})
  const [lastRawLlm, setLastRawLlm] = useState('')
  const [result, finish] = useState<Result>()
  const [recovery, recover] = useState<{ text: string; branch?: string }>()
  const [message, notify] = useState('')
  const cancel = useMutation({
    mutationFn: api.cancel,
    onSuccess: (state, id) => {
      if (readJob(story)?.job_id !== id) return
      if (state.status !== 'generating' && state.status !== 'pending') finish(state)
    },
  })

  function start(next: ActiveJob) {
    cancel.reset()
    notify('')
    recover(undefined)
    setPreview({})
    if (next.kind !== 'image') setLastRawLlm('')
    rememberJob(story, next)
    setJob(next)
    void client.invalidateQueries({ queryKey: hubKey })
    if (next.branch_id && next.branch_id !== activeBranch) {
      // append_turn has already switched the active branch, even while the job is running.
      void client.invalidateQueries({ queryKey: storyKey(story), exact: true })
    }
  }

  useEffect(() => {
    if (!job || result) return
    void client.invalidateQueries({ queryKey: ['sessions'] })
    let disposed = false
    let retry: number | undefined
    const { job_id, turn_id, kind } = job
    const source = new EventSource('/api/jobs/' + job_id + '/events')
    const update = (patch: Preview) => setPreview((current) => ({ ...current, ...patch }))
    function handleState(state: Job) {
      if (state.status === 'pending' || state.status === 'generating') {
        update({ drawing: state.stage === 'image', progress: state.progress })
      } else finish(state)
    }

    source.addEventListener('job_state', (e) => handleState(JSON.parse(e.data)))
    source.addEventListener('stage_changed', (e) => update({ drawing: JSON.parse(e.data).stage === 'image' }))
    source.addEventListener('llm_delta', (e) => {
      const delta = JSON.parse(e.data).delta as string | undefined
      if (!delta) return
      setPreview((current) => ({ ...current, rawLlm: (current.rawLlm ?? '') + delta }))
      setLastRawLlm((current) => current + delta)
    })
    source.addEventListener('llm_scene_ready', (e) => {
      const { beats, context_warning } = JSON.parse(e.data)
      update({ beats, warning: context_warning, drawing: true })
    })
    source.addEventListener('image_progress', (e) => update({ progress: JSON.parse(e.data), drawing: true }))
    source.addEventListener('image_ready', (e) => {
      markImage(job.turn_id, job.job_id)
      update({ image_url: JSON.parse(e.data).image_url })
    })
    for (const status of ['completed', 'cancelled', 'failed'] as const) {
      source.addEventListener('job_' + status, (e) => {
        source.close()
        finish({ status, error: JSON.parse((e as MessageEvent).data).error })
      })
    }
    // EventSource sends Last-Event-ID on reconnect. Poll as a fallback for
    // HTTP errors where browsers close the stream instead of reconnecting.
    async function check() {
      try {
        const state = await api.job(job_id)
        if (disposed) return
        handleState(state)
        if (state.stage === 'image' && kind !== 'image' && source.readyState === EventSource.CLOSED) {
          const turn: Turn = await api.turn(turn_id)
          if (!disposed && turn.beats.length) update({ beats: turn.beats })
        }
      } catch (error) {
        if (!disposed && error instanceof ApiError && error.status === 404) {
          finish({ status: 'failed', error: error.message })
        }
      }
      if (!disposed && source.readyState !== EventSource.OPEN) retry = window.setTimeout(check, 3000)
    }
    source.onerror = () => {
      update({ disconnected: true })
      window.clearTimeout(retry)
      retry = window.setTimeout(check, 1000)
    }
    source.onopen = () => {
      window.clearTimeout(retry)
      update({ disconnected: false })
    }
    return () => {
      disposed = true
      window.clearTimeout(retry)
      source.close()
    }
  }, [client, job, result])

  useEffect(() => {
    if (!result || !job) return
    let disposed = false
    if (result.status === 'completed') markImage(job.turn_id, job.job_id)
    void client.invalidateQueries({ queryKey: hubKey })
    void client.invalidateQueries({ queryKey: ['sessions'] })
    void client.invalidateQueries({ queryKey: storyKey(story) }).then(() => {
      if (disposed) return
      if (result.status === 'cancelled' || (result.status === 'failed' && !preview.beats)) {
        if (job.kind !== 'image') recover({ text: job.input, branch: job.branch_id })
      }
      notify(result.error || preview.warning || (result.status === 'cancelled' ? '생성을 취소했습니다.' : ''))
      sessionStorage.removeItem(storageKey(story))
      setPreview({})
      setJob(null)
      finish(undefined)
    })
    return () => {
      disposed = true
    }
  }, [client, job, result, story, preview.beats, preview.warning])

  return { job, preview, lastRawLlm, recovery, start, cancel, result, message, notify }
}

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { LuGitBranch, LuPencil, LuTrash2 } from 'react-icons/lu'
import { api } from '../api/client'
import type { Branch, BranchTree, TreeNode } from '../api/types'
import { storyKey, useRefreshStory } from '../hooks/queries'
import { imageUrl } from '../lib/story'
import { Field, Notice, Panel } from './Common'

function Timeline({ tree }: { tree: BranchTree }) {
  const children = new Map<string | null, TreeNode[]>()
  const heads = new Map(tree.branches.map((b) => [b.head_turn_id, b]))
  for (const node of tree.nodes) {
    const list = children.get(node.parent_turn_id) ?? []
    list.push(node)
    children.set(node.parent_turn_id, list)
  }
  // Indent only at actual forks, so long linear stories stay readable.
  function path(start: TreeNode) {
    const rows = []
    let node = start
    while (node) {
      const branch = heads.get(node.id)
      rows.push(
        <div key={node.id} className="node row">
          {node.image_url && <img src={imageUrl(node)} alt="" />}
          <small>#{node.turn_index}</small>
          <span>{node.turn_index ? node.summary || '장면 미완성' : '시작 설정'}</span>
          {branch && <b className={branch.id === tree.active_branch_id ? 'diff' : ''}>{branch.name}</b>}
        </div>,
      )
      const next = children.get(node.id) ?? []
      if (next.length > 1) {
        rows.push(
          <div key={'fork-' + node.id} className="forks">
            {next.map(path)}
          </div>,
        )
        break
      }
      node = next[0]
    }
    return (
      <div className="path" key={start.id}>
        {rows}
      </div>
    )
  }
  return <div className="tree">{children.get(null)?.map(path)}</div>
}

export function BranchTreeModal({ id, close }: { id: string; close: () => void }) {
  const tree = useQuery({ queryKey: [...storyKey(id), 'tree'], queryFn: () => api.tree(id) })
  const refresh = useRefreshStory(id)
  const [edit, set] = useState<Branch>()
  const change = useMutation({
    mutationFn: async ({ branch, action }: { branch: Branch; action: 'rename' | 'delete' | 'switch' }) => {
      if (action === 'rename') await api.rename(branch.id, branch.name)
      if (action === 'delete') await api.deleteBranch(branch.id)
      if (action === 'switch') await api.update(id, { active_branch_id: branch.id })
    },
    onSuccess: async (_, { action }) => {
      await refresh()
      set(undefined)
      if (action === 'switch') close()
    },
  })
  return (
    <Panel title="타임라인 분기" wide onClose={close}>
      <Notice error={tree.error ?? change.error} />
      {tree.isPending && <p>분기를 불러오는 중…</p>}
      {tree.data && (
        <>
          {tree.data.branches.map((branch) => (
            <fieldset key={branch.id} className="row wrap" disabled={change.isPending}>
              <LuGitBranch />
              {edit?.id === branch.id ? (
                <>
                  <Field label="분기 이름" value={edit.name} onChange={(name) => set({ ...edit, name })} />
                  <button onClick={() => set(undefined)}>취소</button>
                  <button
                    disabled={!edit.name.trim()}
                    onClick={() => change.mutate({ action: 'rename', branch: edit })}
                  >
                    이름 저장
                  </button>
                </>
              ) : (
                <>
                  <b>{branch.name}</b>
                  {tree.data?.active_branch_id === branch.id ? (
                    <small className="diff push">현재 분기</small>
                  ) : (
                    <button className="push" onClick={() => change.mutate({ action: 'switch', branch })}>
                      이 분기로 전환
                    </button>
                  )}
                  <button
                    className="icon"
                    aria-label={branch.name + ' 이름 변경'}
                    onClick={() => set(branch)}
                  >
                    <LuPencil />
                  </button>
                  <button
                    className="icon"
                    aria-label={branch.name + ' 삭제'}
                    disabled={tree.data?.branches.length === 1}
                    onClick={() => {
                      if (
                        window.confirm('『' + branch.name + '』 분기와 이 분기에서만 쓰는 장면을 삭제할까요?')
                      )
                        change.mutate({ action: 'delete', branch })
                    }}
                  >
                    <LuTrash2 />
                  </button>
                </>
              )}
            </fieldset>
          ))}
          <Timeline tree={tree.data} />
        </>
      )}
    </Panel>
  )
}

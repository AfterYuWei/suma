import { useDateTime } from '../../lib/time-zone'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, ChevronRight, Copy, File, FileArchive, FilePlus2, FileSymlink, FileTerminal, FileWarning, Folder, FolderPlus, History, MoreHorizontal, MoveRight, Pencil, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Alert, AlertDescription } from '../../components/ui/alert'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../../components/ui/dropdown-menu'
import { Spinner } from '../../components/ui/spinner'
import { InlineStatus } from '../../components/ui/inline-status'
import type { ContainerDetail } from './types'
import { fileEntryKind, type FileEntry } from './file-entry'
import { api, ApiError } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { nodePath } from '../../lib/nodes'
import { confirmDialog, promptDialog } from '../../stores/dialog'
import { useUIStore } from '../../stores/ui'

const Monaco = lazy(() => import('../../lib/monaco-editor'))
const MonacoDiff = lazy(() => import('../../lib/monaco-editor').then((module) => ({ default: module.MonacoDiffEditor })))

interface Mount { type: string; name?: string; source?: string; destination: string; read_write: boolean; is_directory?: boolean }
interface Entry extends FileEntry { path: string; size: number; modified_at: number; mount?: Mount }
interface Listing { path: string; entries: Entry[]; next_cursor?: string; mounts: Mount[]; current_mount?: Mount }
interface Content { path: string; content: string; etag: string; persistent: boolean; read_only: boolean; single_file_bind: boolean; warning?: string }
interface Revision { id: number; hash: string; user_id?: number; created_at: string; baseline: boolean }
interface FileTask { id: string; status: string; progress: number; message: string }

const languageFor = (name: string) => {
  const basename = name.split('/').pop()?.toLowerCase() ?? ''
  if (basename === '.env' || basename.startsWith('.env.')) return 'ini'
  if (basename === 'dockerfile' || basename.startsWith('dockerfile.')) return 'dockerfile'
  const suffix = name.toLowerCase().split('.').pop() ?? ''
  return ({ js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', json: 'json', yaml: 'yaml', yml: 'yaml', html: 'html', css: 'css', scss: 'scss', go: 'go', sh: 'shell', bash: 'shell', md: 'markdown', xml: 'xml', sql: 'sql', py: 'python', toml: 'ini', ini: 'ini', conf: 'ini', properties: 'ini' } as Record<string, string>)[suffix] ?? 'plaintext'
}

const join = (folder: string, name: string) => `${folder === '/' ? '' : folder}/${name}`

const entryStyles = {
  directory: { Icon: Folder, color: 'text-folder-foreground', zh: '文件夹', en: 'Folder' },
  file: { Icon: File, color: 'text-file-foreground', zh: '普通文件', en: 'Regular file' },
  executable: { Icon: FileTerminal, color: 'text-file-executable', zh: '可执行文件', en: 'Executable file' },
  link: { Icon: FileSymlink, color: 'text-file-link', zh: '符号链接', en: 'Symbolic link' },
  archive: { Icon: FileArchive, color: 'text-file-archive', zh: '压缩文件', en: 'Archive' },
  error: { Icon: FileWarning, color: 'text-file-error', zh: '链接无法解析或文件信息读取失败', en: 'Unresolved link or file metadata error' },
} as const

export function ContainerFileManager({ nodeID, container, onDirtyChange }: { nodeID: string; container: ContainerDetail; onDirtyChange?: (dirty: boolean) => void }) {
  const { formatDateTime } = useDateTime()

  const client = useQueryClient()
  const zh = useI18n().language === 'zh-CN'
  const tx = useCallback((chinese: string, english: string) => zh ? chinese : english, [zh])
  const dark = useUIStore((state) => state.resolvedDark)
  const [folder, setFolder] = useState('/')
  const [cursor, setCursor] = useState('')
  const [cursorStack, setCursorStack] = useState<string[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ message: string; tone: 'success' | 'error' } | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [revisionID, setRevisionID] = useState<number | null>(null)
  const [taskID, setTaskID] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [conflictContent, setConflictContent] = useState<Content | null>(null)
  const [showConflictDiff, setShowConflictDiff] = useState(false)
  const base = nodePath(nodeID, `/containers/${encodeURIComponent(container.id)}/files`)
  const listing = useQuery({ queryKey: ['container-files', nodeID, container.id, folder, cursor], queryFn: ({ signal }) => api<Listing>(`${base}?path=${encodeURIComponent(folder)}&cursor=${encodeURIComponent(cursor)}`, { signal }), enabled: container.state === 'running', refetchInterval: 5_000 })
  const content = useQuery({ queryKey: ['container-file-content', nodeID, container.id, selected], queryFn: ({ signal }) => api<Content>(`${base}/content?path=${encodeURIComponent(selected ?? '')}`, { signal }), enabled: !!selected && container.state === 'running', retry: false })
  const history = useQuery({ queryKey: ['container-file-history', nodeID, container.id, selected], queryFn: ({ signal }) => api<Revision[]>(`${base}/history?path=${encodeURIComponent(selected ?? '')}`, { signal }), enabled: !!selected && historyOpen })
  const revision = useQuery({ queryKey: ['container-file-revision', nodeID, container.id, selected, revisionID], queryFn: ({ signal }) => api<Content>(`${base}/history/${revisionID}?path=${encodeURIComponent(selected ?? '')}`, { signal }), enabled: !!selected && revisionID !== null })
  const task = useQuery({ queryKey: ['container-file-task', nodeID, taskID], queryFn: () => api<FileTask>(nodePath(nodeID, `/tasks/${taskID}`)), enabled: !!taskID, refetchInterval: (query) => { const state = query.state.data?.status; return state === 'success' || state === 'failed' || state === 'canceled' ? false : 1000 } })
  const dirty = content.data && draft !== null && draft !== content.data.content
  const canSave = container.state === 'running' && !!content.data && !content.data.read_only && !!dirty
  const sensitive = !!selected && (/(^|\/)(\.env(?:\..*)?|[^/]*(?:secret|token|credential|private[_-]?key)[^/]*)$/i.test(selected) || /\.(?:pem|p12|pfx|key)$/i.test(selected) || /(?:PASSWORD|TOKEN|SECRET|API_KEY|PRIVATE_KEY)\s*[:=]/i.test(content.data?.content ?? ''))

  useEffect(() => { if (content.data && draft === null) setDraft(content.data.content) }, [content.data, draft])
  useEffect(() => { onDirtyChange?.(!!dirty); return () => onDirtyChange?.(false) }, [dirty, onDirtyChange])
  useEffect(() => {
    if (!task.data || !['success', 'failed', 'canceled'].includes(task.data.status)) return
    setNotice({ message: task.data.status === 'success' ? tx('文件操作已完成。', 'File operation completed.') : tx(`文件操作失败：${task.data.message}`, `File operation failed: ${task.data.message}`), tone: task.data.status === 'success' ? 'success' : 'error' })
    void client.invalidateQueries({ queryKey: ['container-files', nodeID, container.id] })
    setTaskID(null)
  }, [task.data, client, nodeID, container.id, tx])

  const enter = async (next: string) => {
    if (dirty && !await confirmDialog({ title: tx('放弃未保存的更改？', 'Discard unsaved changes?'), description: selected ?? '', confirmLabel: tx('放弃', 'Discard'), danger: true })) return
    setFolder(next); setCursor(''); setCursorStack([]); setSelected(null); setDraft(null); setHistoryOpen(false); setRevisionID(null); setRevealed(false); setConflictContent(null); setShowConflictDiff(false)
  }
  const select = async (file: string) => {
    if (dirty && !await confirmDialog({ title: tx('放弃未保存的更改？', 'Discard unsaved changes?'), description: selected ?? '', confirmLabel: tx('放弃', 'Discard'), danger: true })) return
    setSelected(file); setDraft(null); setHistoryOpen(false); setRevisionID(null); setNotice(null); setRevealed(false); setConflictContent(null); setShowConflictDiff(false)
  }
  const refresh = () => { void listing.refetch(); if (selected) void content.refetch() }

  const save = async () => {
    if (!content.data || draft === null || !canSave || busy) return
    setBusy(true); setNotice(null)
    try {
      const updated = await api<Content>(`${base}/content`, { method: 'PUT', body: JSON.stringify({ path: selected, content: draft, etag: content.data.etag }) })
      client.setQueryData(['container-file-content', nodeID, container.id, selected], updated)
      void client.invalidateQueries({ queryKey: ['container-file-history', nodeID, container.id, selected] })
      setConflictContent(null); setShowConflictDiff(false)
      setNotice({ message: tx('文件已保存。', 'File saved.'), tone: 'success' })
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && selected) {
        try { setConflictContent(await api<Content>(`${base}/content?path=${encodeURIComponent(selected)}`)) } catch { /* Retain the draft even when refreshing the conflict fails. */ }
      }
      setNotice({ message: error instanceof ApiError && error.status === 409 ? tx('文件已在别处修改。请查看差异或重新加载后再保存。', 'The file changed elsewhere. Review the diff or reload before saving.') : (error as Error).message, tone: 'error' })
    } finally { setBusy(false) }
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && selected) { event.preventDefault(); void save() }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })

  const action = async (kind: string, file?: Entry) => {
    if (container.state !== 'running') return
    let source = file?.path ?? folder
    let target = ''
    if (file && selected === file.path && dirty && ['rename', 'move', 'delete'].includes(kind) && !await confirmDialog({ title: tx('放弃未保存的更改？', 'Discard unsaved changes?'), description: file.path, confirmLabel: tx('放弃', 'Discard'), danger: true })) return
    if (kind === 'create_file' || kind === 'create_directory') {
      const name = await promptDialog({ title: kind === 'create_file' ? tx('新建文件', 'New file') : tx('新建文件夹', 'New folder'), confirmLabel: tx('创建', 'Create'), input: { label: tx('名称', 'Name') } })
      if (!name) return
      source = join(folder, name)
    } else if (kind === 'rename' && file) {
      const name = await promptDialog({ title: tx('重命名', 'Rename'), confirmLabel: tx('保存', 'Save'), input: { label: tx('新名称', 'New name'), initialValue: file.name } })
      if (!name) return
      target = join(folder, name)
    } else if ((kind === 'copy' || kind === 'move') && file) {
      const value = await promptDialog({ title: kind === 'copy' ? tx('复制到', 'Copy to') : tx('移动到', 'Move to'), confirmLabel: kind === 'copy' ? tx('复制', 'Copy') : tx('移动', 'Move'), input: { label: tx('目标绝对路径', 'Absolute destination path'), initialValue: join(folder, file.name) } })
      if (!value) return
      target = value
    } else if (kind === 'delete' && file) {
      if (!await confirmDialog({ title: tx(`删除 ${file.name}？`, `Delete ${file.name}?`), description: file.type === 'directory' ? tx('文件夹内的所有内容会被永久删除。', 'All contents of this folder will be permanently deleted.') : tx('此文件会被永久删除。', 'This file will be permanently deleted.'), confirmLabel: tx('删除', 'Delete'), danger: true })) return
    }
    setBusy(true); setNotice(null)
    try {
      const result = await api<FileTask | { path: string }>(`${base}/actions`, { method: 'POST', body: JSON.stringify({ action: kind, path: source, target }) })
      if ('id' in result) { setTaskID(result.id); setNotice(null) }
      else { setNotice({ message: tx('文件操作已完成。', 'File operation completed.'), tone: 'success' }); void client.invalidateQueries({ queryKey: ['container-files', nodeID, container.id] }) }
      if (selected === source && (kind === 'delete' || kind === 'move' || kind === 'rename')) { setSelected(null); setDraft(null) }
    } catch (error) { setNotice({ message: (error as Error).message, tone: 'error' }) }
    finally { setBusy(false) }
  }

  const mounts = listing.data?.mounts ?? []
  const mountShortcuts = mounts.filter((mount) => mount.type === 'bind' || mount.type === 'volume')
  const folderReadOnly = listing.data?.current_mount ? !listing.data.current_mount.read_write : container.read_only_rootfs
  const crumbs = folder === '/' ? [] : folder.split('/').filter(Boolean)
  const operationStatus = taskID
    ? <InlineStatus tone="pending" className="max-w-72">{tx('操作进行中：', 'Operation in progress: ')}{task.data?.message ?? tx('等待任务', 'Waiting for task')} {task.data?.progress ?? 0}%</InlineStatus>
    : notice?.tone === 'success' ? <InlineStatus tone="success">{notice.message}</InlineStatus> : null
  if (container.state !== 'running' && !dirty) return <Alert><AlertTriangle /><AlertDescription>{tx('文件工具需要运行中的容器。启动容器后可浏览和编辑文件。', 'File tools require a running container. Start it to browse and edit files.')}</AlertDescription></Alert>

  return <div className="space-y-4">
    {mountShortcuts.length > 0 && <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">{tx('挂载快捷入口', 'Mount shortcuts')}</span>
      {mountShortcuts.map((mount) => {
        const entry = listing.data?.entries.find((item) => item.path === mount.destination)
        const { Icon, color } = entryStyles[fileEntryKind(entry ?? { name: mount.destination, type: mount.is_directory ? 'directory' : 'file' })]
        return <Button key={mount.destination} size="sm" variant="outline" className="min-w-0 max-w-full" title={`${mount.destination} · ${mount.type}: ${mount.source || mount.name || ''}`} onClick={() => mount.is_directory ? void enter(mount.destination) : void select(mount.destination)}><Icon className={`size-4 shrink-0 ${color}`} /><span className={`min-w-0 max-w-56 truncate ${color}`}>{mount.destination}</span><span className="min-w-0 max-w-36 truncate text-xs opacity-70">{mount.name || mount.source}</span><Badge variant="secondary">{mount.read_write ? tx('读写', 'Read/write') : tx('只读', 'Read only')}</Badge></Button>
      })}
    </div>}
    <div className="grid h-[clamp(24rem,62vh,48rem)] min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <section data-slot="container-file-list" className={`min-h-0 min-w-0 flex-col overflow-hidden rounded-lg bg-card ${selected ? 'hidden lg:flex' : 'flex'}`}>
        <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 bg-surface px-3 py-2">
          <nav aria-label={tx('当前目录', 'Current directory')} className="flex min-w-0 items-center gap-1 overflow-x-auto text-sm"><Button size="sm" variant="ghost" className="shrink-0" onClick={() => void enter('/')}>/</Button>{crumbs.map((part, index) => <span key={`${index}-${part}`} className="flex shrink-0 items-center gap-1"><ChevronRight className="size-3 text-muted-foreground" /><Button size="sm" variant="ghost" className="max-w-40" title={part} onClick={() => void enter(`/${crumbs.slice(0, index + 1).join('/')}`)}><span className="truncate">{part}</span></Button></span>)}</nav>
          {!selected && operationStatus}
          <div className="flex shrink-0 items-center gap-1"><Button size="icon-sm" variant="ghost" aria-label={tx('刷新文件列表', 'Refresh files')} onClick={refresh}><RefreshCw /></Button><Button size="icon-sm" variant="ghost" aria-label={tx('新建文件', 'New file')} disabled={busy || folderReadOnly} onClick={() => void action('create_file')}><FilePlus2 /></Button><Button size="icon-sm" variant="ghost" aria-label={tx('新建文件夹', 'New folder')} disabled={busy || folderReadOnly} onClick={() => void action('create_directory')}><FolderPlus /></Button></div>
        </div>
        <div data-slot="container-file-entries" className="min-h-0 flex-1 space-y-1 overflow-auto bg-card p-2">
          {listing.isPending && <p className="p-4 text-sm text-muted-foreground">{tx('正在读取目录…', 'Loading directory…')}</p>}
          {listing.isError && <Alert variant="destructive" className="m-2 w-auto text-file-error *:data-[slot=alert-description]:text-file-error"><AlertDescription>{listing.error.message}</AlertDescription></Alert>}
          {listing.data?.entries.map((item) => {
            const style = entryStyles[fileEntryKind(item)]
            const Icon = style.Icon
            return <div key={item.path} className={`group flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 ${selected === item.path ? 'bg-surface' : 'hover:bg-surface/60'}`}>
              <button type="button" title={tx(style.zh, style.en)} aria-current={selected === item.path ? 'true' : undefined} className={`flex min-w-0 flex-1 items-center gap-2 text-left ${style.color}`} onClick={() => item.type === 'directory' ? void enter(item.path) : item.type === 'file' ? void select(item.path) : undefined}>
                <Icon className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-sm">{item.name}</span>
                {item.mount && (item.path === item.mount.destination || item.path.startsWith(`${item.mount.destination}/`)) && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{item.mount.type}</span>}
                {item.type === 'file' && <span className="shrink-0 text-xs text-muted-foreground">{item.size < 1024 ? `${item.size} B` : `${Math.round(item.size / 1024)} KB`}</span>}
              </button>
              {(item.type === 'file' || item.type === 'directory') && <DropdownMenu><DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={tx(`${item.name} 操作`, `${item.name} actions`)}><MoreHorizontal /></Button>} /><DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => void action('rename', item)}><Pencil />{tx('重命名', 'Rename')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => void action('copy', item)}><Copy />{tx('复制', 'Copy')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => void action('move', item)}><MoveRight />{tx('移动', 'Move')}</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => void action('delete', item)}><Trash2 />{tx('删除', 'Delete')}</DropdownMenuItem>
              </DropdownMenuContent></DropdownMenu>}
            </div>
          })}
          {listing.data?.entries.length === 0 && <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center text-sm text-muted-foreground"><Folder className="size-8 opacity-50" /><p>{tx('此目录为空。', 'This folder is empty.')}</p></div>}
        </div>
        {(listing.data?.next_cursor || cursorStack.length > 0) && <div className="flex shrink-0 justify-between bg-surface p-3"><Button size="sm" variant="outline" disabled={!cursorStack.length} onClick={() => { setCursor(cursorStack.at(-1) ?? ''); setCursorStack((stack) => stack.slice(0, -1)) }}>{tx('上一页', 'Previous')}</Button><Button size="sm" variant="outline" disabled={!listing.data?.next_cursor} onClick={() => { setCursorStack((stack) => [...stack, cursor]); setCursor(listing.data?.next_cursor ?? '') }}>{tx('下一页', 'Next')}</Button></div>}
      </section>
      {selected && <section data-slot="container-file-editor" className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg bg-card">
        <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 bg-surface px-3 py-2"><div className="flex min-w-32 flex-1 items-center gap-2"><Button size="icon-sm" variant="ghost" aria-label={tx('返回文件列表', 'Back to files')} className="shrink-0 lg:hidden" onClick={() => void enter(folder)}><ArrowLeft /></Button><span className="truncate font-mono text-sm" title={selected}>{selected}</span></div>{operationStatus}<div className="ml-auto flex shrink-0 items-center gap-1"><Button size="sm" variant="ghost" onClick={() => { setHistoryOpen((open) => !open); setRevisionID(null) }}><History />{tx('历史', 'History')}</Button><Button size="sm" disabled={!canSave || busy} onClick={() => void save()}>{busy ? <Spinner /> : <Save />}{tx('保存', 'Save')}</Button></div></div>
        <div data-slot="container-file-content" className="flex min-h-0 flex-1 flex-col overflow-auto bg-card">
          {content.isPending && <p className="p-4 text-sm text-muted-foreground">{tx('正在读取文件…', 'Loading file…')}</p>}
          {content.isError && <Alert variant="destructive" className="m-2 w-auto text-file-error *:data-[slot=alert-description]:text-file-error"><AlertDescription>{content.error.message}</AlertDescription></Alert>}
          {content.data && <>
            {content.data.warning && <Alert variant="destructive" className="m-2 w-auto text-file-error *:data-[slot=alert-description]:text-file-error"><AlertTriangle /><AlertDescription>{tx('上次保存中断，当前内容与已验证版本不一致。请检查文件或从历史恢复。', content.data.warning)}</AlertDescription></Alert>}
            {content.data.single_file_bind && <Alert className="m-2 w-auto"><AlertTriangle /><AlertDescription>{tx('此文件是单文件 bind mount。保存会短暂原位写入；请避免应用同时读取或修改它。', 'This file is a single-file bind mount. Saving writes in place briefly; avoid concurrent reads or writes by the application.')}</AlertDescription></Alert>}
            {sensitive && !revealed ? <div className="grid min-h-48 flex-1 shrink-0 place-content-center gap-3 px-4 text-center"><p className="text-sm text-muted-foreground">{tx('检测到可能包含密码或密钥的内容，默认隐藏。', 'Potential passwords or keys were detected. Content is hidden by default.')}</p><Button variant="outline" onClick={() => setRevealed(true)}>{tx('显示敏感内容', 'Reveal sensitive content')}</Button></div> : showConflictDiff && conflictContent ? <div className="min-h-48 flex-1 shrink-0"><Suspense fallback={<Spinner />}><MonacoDiff original={conflictContent.content} modified={draft ?? content.data.content} language={languageFor(selected)} theme={dark ? 'vs-dark' : 'light'} /></Suspense></div> : revisionID !== null && revision.data ? <div className="min-h-48 flex-1 shrink-0"><Suspense fallback={<Spinner />}><MonacoDiff original={revision.data.content} modified={draft ?? content.data.content} language={languageFor(selected)} theme={dark ? 'vs-dark' : 'light'} /></Suspense></div> : <div className="min-h-48 flex-1 shrink-0"><Suspense fallback={<Spinner />}><Monaco key={selected} value={draft ?? content.data.content} onChange={(value) => setDraft(value ?? '')} language={languageFor(selected)} theme={dark ? 'vs-dark' : 'light'} options={{ readOnly: container.state !== 'running' || content.data.read_only, automaticLayout: true, minimap: { enabled: false }, wordWrap: 'on', fontFamily: '"JetBrains Mono", monospace', padding: { top: 12, bottom: 12 }, scrollBeyondLastLine: false, wordBasedSuggestions: 'allDocuments' }} /></Suspense></div>}
            {historyOpen && <div className="max-h-44 space-y-1 overflow-auto bg-surface p-3"><p className="mb-1 text-xs text-muted-foreground">{tx('最近版本', 'Recent versions')}</p>{history.data?.map((item) => <div key={item.id} className="flex items-center justify-between gap-2 py-1 text-xs"><button type="button" className="cursor-pointer truncate text-left underline decoration-foreground/35 underline-offset-4 hover:decoration-foreground" onClick={() => setRevisionID(item.id)}>{formatDateTime(item.created_at)} {item.baseline ? tx('原始版本', 'Original') : `#${item.id}`}</button><Button size="sm" variant="outline" disabled={busy || content.data?.read_only} onClick={() => { setRevisionID(item.id); void restoreRevision(item.id) }}><RotateCcw />{tx('恢复', 'Restore')}</Button></div>)}{history.data?.length === 0 && <p className="text-sm text-muted-foreground">{tx('还没有保存历史。', 'No saved versions yet.')}</p>}</div>}
            {(revisionID !== null || showConflictDiff) && <div className="bg-surface p-3"><Button size="sm" variant="outline" onClick={() => { setRevisionID(null); setShowConflictDiff(false) }}>{tx('返回编辑', 'Back to editor')}</Button></div>}
          </>}
        </div>
      </section>}
      {!selected && <section data-slot="container-file-editor" className="hidden min-h-0 min-w-0 flex-col overflow-hidden rounded-lg bg-card lg:flex"><div className="flex h-14 shrink-0 items-center bg-surface px-3 text-sm text-muted-foreground">{tx('文件预览', 'File preview')}</div><div data-slot="container-file-content" className="flex flex-1 flex-col items-center justify-center gap-3 bg-card p-4 text-center text-sm text-muted-foreground"><File className="size-8 opacity-50" /><p>{tx('选择文本文件开始编辑', 'Select a text file to edit')}</p></div></section>}
    </div>
    {notice?.tone === 'error' && <Alert variant="destructive" className="text-file-error *:data-[slot=alert-description]:text-file-error"><AlertDescription>{notice.message} {conflictContent && <Button size="xs" variant="outline" onClick={() => setShowConflictDiff(true)}>{tx('查看差异', 'View diff')}</Button>} {conflictContent && <Button size="xs" variant="outline" onClick={() => { client.setQueryData(['container-file-content', nodeID, container.id, selected], conflictContent); setDraft(conflictContent.content); setConflictContent(null); setShowConflictDiff(false); setNotice({ message: tx('已加载最新内容。', 'Latest content loaded.'), tone: 'success' }) }}>{tx('重新加载', 'Reload')}</Button>}</AlertDescription></Alert>}
  </div>

  async function restoreRevision(id: number) {
    if (container.state !== 'running' || !selected || !content.data) return
    if (!await confirmDialog({ title: tx('恢复此版本？', 'Restore this version?'), description: dirty ? tx('未保存更改将丢失；服务器上的当前内容会保留在编辑历史中。', 'Unsaved changes will be lost; the current saved content remains in history.') : tx('当前内容会保留在编辑历史中。', 'The current content will remain in editor history.'), confirmLabel: tx('恢复', 'Restore') })) return
    setBusy(true)
    try {
      const updated = await api<Content>(`${base}/restore`, { method: 'POST', body: JSON.stringify({ path: selected, revision_id: id, etag: content.data.etag }) })
      client.setQueryData(['container-file-content', nodeID, container.id, selected], updated)
      setDraft(updated.content); setRevisionID(null); setNotice({ message: tx('版本已恢复。', 'Version restored.'), tone: 'success' })
      void client.invalidateQueries({ queryKey: ['container-file-history', nodeID, container.id, selected] })
    } catch (error) { setNotice({ message: (error as Error).message, tone: 'error' }) }
    finally { setBusy(false) }
  }
}

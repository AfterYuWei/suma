import { useResourceNode } from '../lib/node-resource-context'
import { NodeResourceError } from '../components/shell/node-resource-route'
import { useDateTime } from '../lib/time-zone'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, Database, Plus, Search, Trash2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Alert, AlertAction, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Checkbox } from '../components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { EmptyState } from '../components/ui/empty-state'
import { ErrorState } from '../components/ui/error-state'
import { Input } from '../components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '../components/ui/input-group'
import { Label } from '../components/ui/label'
import { ListShell } from '../components/ui/list-shell'
import { ListPagination } from '../components/ui/list-pagination'
import { useListPagination } from '../components/ui/use-list-pagination'
import { LoadingState } from '../components/ui/loading-state'
import { ResourceFrame } from '../components/ui/resource-frame'
import { Spinner } from '../components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { TooltipHint } from '../components/ui/tooltip-hint'
import { api } from '../lib/api'
import { displayDockerId } from '../lib/docker-id'
import { useI18n } from '../lib/i18n'
import { nodePath } from '../lib/nodes'
import { promptDialog } from '../stores/dialog'
import { toast } from '../stores/toast'

interface Volume { name: string; driver: string; mountpoint: string; created_at: string; used_by: string[]; size: number }
interface VolumeValues { name: string }
interface ContainerRef { id: string; name: string }

const volumeNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/

function formatVolumeSize(bytes: number) {
  if (bytes <= 0) return '—'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

export function VolumesPage() {
  const { formatDateTime } = useDateTime()

  const node = useResourceNode()
  const nodeID = node.id
  const client = useQueryClient()
  const { t, language } = useI18n()
  const zh = language === 'zh-CN'
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [createError, setCreateError] = useState('')
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [operationError, setOperationError] = useState('')
  const query = useQuery({ queryKey: ['volumes', nodeID], queryFn: () => api<Volume[]>(nodePath(nodeID, '/volumes')) })
  const containersQuery = useQuery({ queryKey: ['containers', nodeID], queryFn: () => api<ContainerRef[]>(nodePath(nodeID, '/containers')) })
  const containerNames = new Map((containersQuery.data ?? []).map((item) => [item.id, item.name]))
  const create = useMutation({
    mutationFn: ({ name }: VolumeValues) => api(nodePath(nodeID, '/volumes'), { method: 'POST', body: JSON.stringify({ name, driver: 'local' }) }),
    onSuccess: () => {
      setCreating(false)
      setName('')
      toast.success(zh ? '存储卷已创建' : 'Volume created')
      void client.invalidateQueries({ queryKey: ['volumes', nodeID] })
    },
    onError: (error) => toast.error(zh ? '创建存储卷失败' : 'Failed to create volume', error.message),
  })
  const remove = useMutation({
    mutationFn: (volumeName: string) => api(nodePath(nodeID, `/volumes/${encodeURIComponent(volumeName)}?confirm=${encodeURIComponent(volumeName)}`), { method: 'DELETE' }),
    onMutate: () => setOperationError(''),
    onSuccess: () => {
      toast.success(zh ? '存储卷已删除' : 'Volume removed')
      void client.invalidateQueries({ queryKey: ['volumes', nodeID] })
    },
    onError: (error) => { setOperationError(error.message); toast.error(zh ? '删除存储卷失败' : 'Failed to remove volume', error.message) },
  })
  const batchRemove = useMutation({
    mutationFn: async (names: string[]) => Promise.allSettled(names.map((volumeName) => api(nodePath(nodeID, `/volumes/${encodeURIComponent(volumeName)}?confirm=${encodeURIComponent(volumeName)}`), { method: 'DELETE' }))),
    onMutate: () => setOperationError(''),
    onSuccess: async (results) => {
      const failed = results.filter((result) => result.status === 'rejected').length
      const succeeded = results.length - failed
      setSelected(new Set())
      if (failed) {
        const message = zh ? `${failed} 个存储卷删除失败，卷可能正在使用中。` : `${failed} volumes could not be removed because they may be in use.`
        setOperationError(message)
        toast.error(zh ? '部分存储卷删除失败' : 'Some volumes could not be removed', message)
      } else if (succeeded > 0) {
        toast.success(zh ? `已删除 ${succeeded} 个存储卷` : `Removed ${succeeded} volume(s)`)
      }
      await client.invalidateQueries({ queryKey: ['volumes', nodeID] })
    },
    onError: (error) => { setOperationError(error.message); toast.error(zh ? '批量删除失败' : 'Batch removal failed', error.message) },
  })
  const removeVolume = async (row: Volume) => { const value = await promptDialog({ title: t('deleteVolume'), description: t('deleteVolumeDescription', { name: row.name }), confirmLabel: t('remove'), danger: true, input: { label: t('typeToConfirm', { value: row.name }), requiredValue: row.name } }); if (value === row.name) remove.mutate(row.name) }
  const openCreate = () => { create.reset(); setCreateError(''); setName(''); setCreating(true) }
  const submitCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    if (!volumeNamePattern.test(trimmed)) {
      setCreateError(zh ? '存储卷名称需以字母或数字开头，仅支持字母、数字、点、下划线和连字符。' : 'Volume name must start with a letter or number and contain only letters, numbers, dots, underscores, or hyphens.')
      return
    }
    setCreateError('')
    create.mutate({ name: trimmed })
  }
  const allRows = query.data ?? []
  const term = filter.trim().toLowerCase()
  const rows = term
    ? allRows.filter((row) => `${row.name} ${row.driver} ${row.mountpoint} ${row.used_by.map((used) => `${used} ${containerNames.get(used) ?? ''}`).join(' ')}`.toLowerCase().includes(term))
    : allRows
  const pagination = useListPagination(rows, term)
  const removableRows = allRows.filter((row) => row.used_by.length === 0)
  const selectedRows = removableRows.filter((row) => selected.has(row.name))
  const pageRemovableRows = pagination.items.filter((row) => row.used_by.length === 0)
  const allSelected = pageRemovableRows.length > 0 && pageRemovableRows.every((row) => selected.has(row.name))
  const someSelected = !allSelected && pageRemovableRows.some((row) => selected.has(row.name))
  const toggleAll = (checked: boolean | 'indeterminate') => setSelected((current) => { const next = new Set(current); for (const row of pageRemovableRows) { if (checked === true) next.add(row.name); else next.delete(row.name) }; return next })
  const toggleOne = (volumeName: string, checked: boolean) => setSelected((current) => { const next = new Set(current); if (checked) next.add(volumeName); else next.delete(volumeName); return next })
  const removeSelected = async () => {
    if (!selectedRows.length) return
    if (selectedRows.length === 1) {
      await removeVolume(selectedRows[0])
      setSelected(new Set())
      return
    }
    const previewNames = selectedRows.slice(0, 5).map((row) => row.name).join(zh ? '、' : ', ')
    const more = selectedRows.length > 5 ? (zh ? ` 等共 ${selectedRows.length} 个` : ` and ${selectedRows.length - 5} more`) : ''
    const confirmation = 'DELETE'
    const value = await promptDialog({
      title: zh ? `删除选中的 ${selectedRows.length} 个存储卷？` : `Remove ${selectedRows.length} selected volumes?`,
      description: zh
        ? `永久清空 ${previewNames}${more} 内的全部数据，不可恢复。`
        : `Permanently deletes all data in ${previewNames}${more}. Cannot be undone.`,
      confirmLabel: zh ? '批量删除' : 'Remove selected',
      danger: true,
      input: { label: zh ? `输入 ${confirmation} 确认` : `Type ${confirmation} to confirm`, requiredValue: confirmation },
    })
    if (value === confirmation) batchRemove.mutate(selectedRows.map((row) => row.name))
  }

  const action = <div className="flex flex-wrap items-center gap-2">
    {!!selectedRows.length && <><Badge variant="secondary">{selectedRows.length} {zh ? '已选' : 'selected'}</Badge><Button size="sm" variant="destructive" disabled={batchRemove.isPending} onClick={() => void removeSelected()}>{batchRemove.isPending ? <Spinner /> : <Trash2 />}{zh ? '删除' : 'Remove'}</Button></>}
    <InputGroup className="w-52 sm:w-64">
      <InputGroupAddon align="inline-start"><Search /></InputGroupAddon>
      <InputGroupInput value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={zh ? '名称、挂载点或使用者…' : 'Name, mountpoint, or container…'} aria-label={zh ? '筛选存储卷' : 'Filter volumes'} />
      {!!filter && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label={zh ? '清空筛选' : 'Clear filter'} onClick={() => setFilter('')}><X /></InputGroupButton></InputGroupAddon>}
    </InputGroup>
    <Button onClick={openCreate}><Plus size={16} />{t('create')}</Button>
  </div>

  return <ResourceFrame title={t('volumes')} detail={zh ? `${query.data?.length ?? 0} 个持久存储卷` : `${query.data?.length ?? 0} persistent volumes`} action={action}>
    <div className="flex w-full flex-col items-start gap-4">
      {!!operationError && <Alert variant="destructive" className="w-full"><CircleAlert /><AlertDescription>{operationError}</AlertDescription><AlertAction><Button variant="ghost" size="icon-xs" aria-label={zh ? '关闭' : 'Dismiss'} onClick={() => setOperationError('')}><X /></Button></AlertAction></Alert>}
      {query.isPending ? <LoadingState compact rows={7} label={zh ? '正在加载存储卷' : 'Loading volumes'} /> : query.isError ? <NodeResourceError node={node} error={query.error} retry={() => void query.refetch()} /> : allRows.length === 0 ? <EmptyState icon={<Database />} title={zh ? '暂无存储卷' : 'No volumes'} /> : rows.length === 0 ? <EmptyState icon={<Search />} title={zh ? '没有匹配的存储卷' : 'No matching volumes'} detail={zh ? '调整筛选条件后再试。' : 'Adjust the filter and try again.'} /> : <><ListShell>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 pl-3"><Checkbox checked={allSelected} indeterminate={someSelected} disabled={pageRemovableRows.length === 0} onCheckedChange={toggleAll} aria-label={allSelected ? (zh ? '取消选择本页' : 'Deselect this page') : (zh ? '选择本页未使用的存储卷' : 'Select unused volumes on this page')} /></TableHead>
              <TableHead>{zh ? '存储卷' : 'Volume'}</TableHead>
              <TableHead>{zh ? '驱动' : 'Driver'}</TableHead>
              <TableHead>{zh ? '大小' : 'Size'}</TableHead>
              <TableHead>{zh ? '使用者' : 'Used by'}</TableHead>
              <TableHead>{zh ? '创建时间' : 'Created'}</TableHead>
              <TableHead className="w-16 text-right"><span className="sr-only">{t('deleteVolume')}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pagination.items.map((row) => (
              <TableRow key={row.name} data-state={row.used_by.length === 0 && selected.has(row.name) ? 'selected' : undefined}>
                <TableCell className="pl-3"><Checkbox disabled={row.used_by.length > 0} checked={row.used_by.length === 0 && selected.has(row.name)} onCheckedChange={(checked) => toggleOne(row.name, Boolean(checked))} aria-label={row.used_by.length ? (zh ? `${row.name} 正在使用，无法选择` : `${row.name} is in use and cannot be selected`) : `${zh ? '选择' : 'Select'} ${row.name}`} /></TableCell>
                <TableCell><div className="flex flex-col gap-0.5"><span className="font-medium">{row.name}</span><TooltipHint content={row.mountpoint}><span className="block max-w-72 truncate font-mono text-xs text-muted-foreground">{row.mountpoint}</span></TooltipHint></div></TableCell>
                <TableCell><Badge variant="outline">{row.driver}</Badge></TableCell>
                <TableCell className="font-mono text-xs tabular-nums">{formatVolumeSize(row.size)}</TableCell>
                <TableCell>{row.used_by.length ? <div className="flex max-w-64 flex-wrap gap-1">{row.used_by.map((used) => { const containerName = containerNames.get(used); return <TooltipHint key={used} content={containerName ? `${containerName} (${displayDockerId(used)})` : used}><Badge variant="secondary" className="max-w-44 truncate font-mono text-xs">{containerName ?? displayDockerId(used)}</Badge></TooltipHint> })}</div> : <span className="text-sm text-muted-foreground">{zh ? '未使用' : 'Unused'}</span>}</TableCell>
                <TableCell className="text-muted-foreground">{row.created_at ? formatDateTime(row.created_at) : '—'}</TableCell>
                <TableCell className="text-right"><TooltipHint content={row.used_by.length ? (zh ? '存储卷正在使用中' : 'Volume is in use') : t('deleteVolume')}><Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" disabled={row.used_by.length > 0} onClick={() => void removeVolume(row)} aria-label={t('deleteVolume')}><Trash2 /></Button></TooltipHint></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ListShell><ListPagination {...pagination} zh={zh} /></>}
    </div>
    <Dialog open={creating} onOpenChange={setCreating}>
      {creating && <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>{zh ? '创建存储卷' : 'Create volume'}</DialogTitle></DialogHeader>
        <form onSubmit={submitCreate} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="volume-name">{zh ? '存储卷名称' : 'Volume name'}</Label>
            <Input id="volume-name" autoFocus required value={name} onChange={(event) => { setCreateError(''); setName(event.target.value) }} placeholder="app-data" aria-invalid={!!createError} />
          </div>
          {(createError || create.isError) && <ErrorState description={createError || create.error?.message || ''} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreating(false)}>{zh ? '取消' : 'Cancel'}</Button>
            <Button type="submit" disabled={!name.trim() || create.isPending}>{create.isPending && <Spinner className="size-4" />}{t('create')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>}
    </Dialog>
  </ResourceFrame>
}

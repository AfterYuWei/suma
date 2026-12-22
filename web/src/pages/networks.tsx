import { useResourceNode } from '../lib/node-resource-context'
import { NodeResourceError } from '../components/shell/node-resource-route'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Box, ChevronRight, CircleAlert, Network as NetworkIcon, Plus, Search, Trash2, X } from 'lucide-react'
import { Fragment, useState, type ChangeEvent, type FormEvent } from 'react'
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Spinner } from '../components/ui/spinner'
import { Switch } from '../components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { TooltipHint } from '../components/ui/tooltip-hint'
import { api } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { nodePath } from '../lib/nodes'
import { confirmDialog } from '../stores/dialog'
import { toast } from '../stores/toast'

interface AttachedContainer { id: string; name: string; ipv4_address: string; ipv6_address: string }
interface Network { id: string; name: string; driver: string; scope: string; ipv6: boolean; internal: boolean; ipam: { subnet: string; gateway: string }[]; containers: number; attached_containers?: AttachedContainer[] }
interface NetworkValues { name: string; driver: string; subnet: string; gateway: string; ipv6: boolean }

const emptyNetwork: NetworkValues = { name: '', driver: 'bridge', subnet: '', gateway: '', ipv6: false }
const networkDriverOptions = ['bridge', 'overlay', 'macvlan', 'ipvlan', 'host', 'none'] as const
const networkNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/
const cidrPattern = /^(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}$|^[0-9a-fA-F:]+\/\d{1,3}$/
const ipPattern = /^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-fA-F:]+$/

const systemNetworkNames = new Set(['bridge', 'host', 'none'])
const isRemovableNetwork = (row: Network) => !systemNetworkNames.has(row.name) && row.containers === 0

export function NetworksPage() {
  const node = useResourceNode()
  const nodeID = node.id
  const client = useQueryClient()
  const { t, language } = useI18n()
  const zh = language === 'zh-CN'
  const [creating, setCreating] = useState(false)
  const [filter, setFilter] = useState('')
  const [values, setValues] = useState<NetworkValues>(emptyNetwork)
  const [createError, setCreateError] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [operationError, setOperationError] = useState('')
  const query = useQuery({ queryKey: ['networks', nodeID], queryFn: () => api<Network[]>(nodePath(nodeID, '/networks')) })
  const create = useMutation({
    mutationFn: (values: NetworkValues) => api(nodePath(nodeID, '/networks'), { method: 'POST', body: JSON.stringify(values) }),
    onSuccess: () => {
      setCreating(false)
      toast.success(zh ? '网络已创建' : 'Network created')
      void client.invalidateQueries({ queryKey: ['networks', nodeID] })
    },
    onError: (error) => toast.error(zh ? '创建网络失败' : 'Failed to create network', error.message),
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(nodePath(nodeID, `/networks/${encodeURIComponent(id)}?confirm=true`), { method: 'DELETE' }),
    onMutate: () => setOperationError(''),
    onSuccess: () => {
      toast.success(zh ? '网络已删除' : 'Network deleted')
      void client.invalidateQueries({ queryKey: ['networks', nodeID] })
    },
    onError: (error) => { setOperationError(error.message); toast.error(zh ? '删除网络失败' : 'Failed to delete network', error.message) },
  })
  const batchRemove = useMutation({
    mutationFn: async (ids: string[]) => Promise.allSettled(ids.map((id) => api(nodePath(nodeID, `/networks/${encodeURIComponent(id)}?confirm=true`), { method: 'DELETE' }))),
    onMutate: () => setOperationError(''),
    onSuccess: async (results) => {
      const failed = results.filter((result) => result.status === 'rejected').length
      const succeeded = results.length - failed
      setSelected(new Set())
      if (failed) {
        const message = zh ? `${failed} 个网络删除失败，系统网络或仍有容器连接的网络无法删除。` : `${failed} networks could not be removed (system or in use).`
        setOperationError(message)
        toast.error(zh ? '部分网络删除失败' : 'Some networks could not be removed', message)
      } else if (succeeded > 0) {
        toast.success(zh ? `已删除 ${succeeded} 个网络` : `Removed ${succeeded} network(s)`)
      }
      await client.invalidateQueries({ queryKey: ['networks', nodeID] })
    },
    onError: (error) => { setOperationError(error.message); toast.error(zh ? '批量删除失败' : 'Batch removal failed', error.message) },
  })
  const removeNetwork = async (row: Network) => { if (await confirmDialog({ title: t('deleteNetwork'), description: t('deleteNetworkDescription', { name: row.name }), confirmLabel: t('remove'), danger: true })) remove.mutate(row.id) }
  const allRows = query.data ?? []
  const term = filter.trim().toLowerCase()
  const rows = term
    ? allRows.filter((row) => `${row.name} ${row.id} ${row.driver} ${row.scope} ${(row.ipam ?? []).map((item) => `${item.subnet} ${item.gateway}`).join(' ')}`.toLowerCase().includes(term))
    : allRows
  const pagination = useListPagination(rows, filter)
  const removableRows = allRows.filter(isRemovableNetwork)
  const selectedRows = removableRows.filter((row) => selected.has(row.id))
  const pageRemovableRows = pagination.items.filter(isRemovableNetwork)
  const allSelected = pageRemovableRows.length > 0 && pageRemovableRows.every((row) => selected.has(row.id))
  const someSelected = !allSelected && pageRemovableRows.some((row) => selected.has(row.id))
  const toggleAll = (checked: boolean | 'indeterminate') => setSelected((current) => { const next = new Set(current); for (const row of pageRemovableRows) { if (checked === true) next.add(row.id); else next.delete(row.id) }; return next })
  const toggleOne = (row: Network, checked: boolean) => { if (!isRemovableNetwork(row)) return; setSelected((current) => { const next = new Set(current); if (checked) next.add(row.id); else next.delete(row.id); return next }) }
  const toggleExpanded = (id: string) => setExpanded((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const removeSelected = async () => {
    if (!selectedRows.length) return
    const names = selectedRows.slice(0, 3).map((row) => row.name).join('、')
    if (!await confirmDialog({ title: zh ? `删除选中的 ${selectedRows.length} 个网络？` : `Remove ${selectedRows.length} selected networks?`, description: zh ? `${names}${selectedRows.length > 3 ? ' 等' : ''}。系统网络或使用中的网络将跳过。` : `${names}${selectedRows.length > 3 ? ' and others' : ''}. System or attached networks are skipped.`, confirmLabel: zh ? '批量删除' : 'Remove selected', danger: true })) return
    batchRemove.mutate(selectedRows.map((row) => row.id))
  }
  const openCreate = () => { create.reset(); setCreateError(''); setValues(emptyNetwork); setCreating(true) }
  const submitCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = values.name.trim()
    const driver = values.driver.trim()
    const subnet = values.subnet.trim()
    const gateway = values.gateway.trim()
    if (!networkNamePattern.test(name)) {
      setCreateError(zh ? '网络名称需以字母或数字开头，仅支持字母、数字、点、下划线和连字符。' : 'Network name must start with a letter or number and use only letters, numbers, dots, underscores, or hyphens.')
      return
    }
    if (!networkDriverOptions.includes(driver as (typeof networkDriverOptions)[number])) {
      setCreateError(zh ? '请选择有效的网络驱动。' : 'Select a valid network driver.')
      return
    }
    if (subnet && !cidrPattern.test(subnet)) {
      setCreateError(zh ? '子网格式无效，请使用 CIDR 格式（如 172.24.0.0/16）。' : 'Enter a valid CIDR subnet (for example, 172.24.0.0/16).')
      return
    }
    if (gateway && !ipPattern.test(gateway)) {
      setCreateError(zh ? '网关格式无效，请输入合法的 IP 地址。' : 'Enter a valid IP address for the gateway.')
      return
    }
    setCreateError('')
    create.mutate({ ...values, name, driver, subnet, gateway })
  }
  const field = (key: keyof Omit<NetworkValues, 'ipv6'>) => ({ value: values[key], onChange: (event: ChangeEvent<HTMLInputElement>) => { setCreateError(''); setValues({ ...values, [key]: event.target.value }) } })

  const action = <div className="flex flex-wrap items-center gap-2">
    {!!selectedRows.length && <><Badge variant="secondary">{selectedRows.length} {zh ? '已选' : 'selected'}</Badge><Button size="sm" variant="destructive" disabled={batchRemove.isPending} onClick={() => void removeSelected()}>{batchRemove.isPending ? <Spinner /> : <Trash2 />}{zh ? '删除' : 'Remove'}</Button></>}
    <InputGroup className="w-52 sm:w-64">
      <InputGroupAddon align="inline-start"><Search /></InputGroupAddon>
      <InputGroupInput value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={zh ? '名称、子网或驱动…' : 'Name, subnet, or driver…'} aria-label={zh ? '筛选网络' : 'Filter networks'} />
      {!!filter && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label={zh ? '清空筛选' : 'Clear filter'} onClick={() => setFilter('')}><X /></InputGroupButton></InputGroupAddon>}
    </InputGroup>
    <Button onClick={openCreate}><Plus size={16} />{t('create')}</Button>
  </div>

  return <ResourceFrame title={t('networks')} detail={zh ? `${query.data?.length ?? 0} 个网络` : `${query.data?.length ?? 0} networks`} action={action}>
    <div className="flex w-full flex-col items-start gap-4">
      {!!operationError && <Alert variant="destructive" className="w-full"><CircleAlert /><AlertDescription>{operationError}</AlertDescription><AlertAction><Button variant="ghost" size="icon-xs" aria-label={zh ? '关闭' : 'Dismiss'} onClick={() => setOperationError('')}><X /></Button></AlertAction></Alert>}
      {query.isPending ? <LoadingState compact rows={7} label={zh ? '正在加载网络' : 'Loading networks'} /> : query.isError ? <NodeResourceError node={node} error={query.error} retry={() => void query.refetch()} /> : allRows.length === 0 ? <EmptyState icon={<NetworkIcon />} title={zh ? '暂无网络' : 'No networks'} /> : rows.length === 0 ? <EmptyState icon={<Search />} title={zh ? '没有匹配的网络' : 'No matching networks'} detail={zh ? '调整筛选条件后再试。' : 'Adjust the filter and try again.'} /> : <><ListShell>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 pl-3"><Checkbox checked={allSelected} indeterminate={someSelected} disabled={pageRemovableRows.length === 0} onCheckedChange={toggleAll} aria-label={allSelected ? (zh ? '取消选择本页' : 'Deselect this page') : (zh ? '选择本页可删除的网络' : 'Select removable networks on this page')} /></TableHead>
              <TableHead className="w-9"><span className="sr-only">{zh ? '展开' : 'Expand'}</span></TableHead>
              <TableHead>{zh ? '网络' : 'Network'}</TableHead>
              <TableHead>{zh ? '驱动 / 范围' : 'Driver / scope'}</TableHead>
              <TableHead>{zh ? '子网 / 网关' : 'Subnet / gateway'}</TableHead>
              <TableHead>{zh ? '连接' : 'Attached'}</TableHead>
              <TableHead className="w-16 text-right"><span className="sr-only">{t('deleteNetwork')}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pagination.items.map((row) => <NetworkRow key={row.id} row={row} nodeID={nodeID} open={expanded.has(row.id)} removable={isRemovableNetwork(row)} selected={isRemovableNetwork(row) && selected.has(row.id)} zh={zh} deleteLabel={t('deleteNetwork')} removePending={remove.isPending} toggle={() => toggleExpanded(row.id)} select={(checked) => toggleOne(row, checked)} remove={() => void removeNetwork(row)} />)}
          </TableBody>
        </Table>
      </ListShell><ListPagination {...pagination} zh={zh} /></>}
    </div>
    <Dialog open={creating} onOpenChange={setCreating}>
      {creating && <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{zh ? '创建网络' : 'Create network'}</DialogTitle></DialogHeader>
        <form onSubmit={submitCreate} className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="network-name">{zh ? '名称' : 'Name'}</Label>
              <Input id="network-name" autoFocus required placeholder="app-network" {...field('name')} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="network-driver">{zh ? '驱动' : 'Driver'}</Label>
              <Select value={values.driver} modal={false} onValueChange={(next) => { if (next) { setCreateError(''); setValues({ ...values, driver: String(next) }) } }}>
                <SelectTrigger id="network-driver" className="w-full" aria-label={zh ? '驱动' : 'Driver'}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {networkDriverOptions.map((driver) => <SelectItem key={driver} value={driver}>{driver}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="network-subnet">{zh ? '子网（可选）' : 'Subnet (optional)'}</Label>
              <Input id="network-subnet" placeholder="172.24.0.0/16" {...field('subnet')} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="network-gateway">{zh ? '网关（可选）' : 'Gateway (optional)'}</Label>
              <Input id="network-gateway" placeholder="172.24.0.1" {...field('gateway')} />
            </div>
          </div>
          <Label htmlFor="network-ipv6" className="w-fit cursor-pointer"><Switch id="network-ipv6" checked={values.ipv6} onCheckedChange={(checked) => setValues({ ...values, ipv6: checked === true })} />IPv6</Label>
          {(createError || create.isError) && <ErrorState description={createError || create.error?.message || ''} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreating(false)}>{zh ? '取消' : 'Cancel'}</Button>
            <Button type="submit" disabled={create.isPending}>{create.isPending && <Spinner className="size-4" />}{t('create')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>}
    </Dialog>
  </ResourceFrame>
}

function NetworkRow({ row, nodeID, open, removable, selected, zh, deleteLabel, removePending, toggle, select, remove }: { row: Network; nodeID: string; open: boolean; removable: boolean; selected: boolean; zh: boolean; deleteLabel: string; removePending: boolean; toggle: () => void; select: (checked: boolean) => void; remove: () => void }) {
  const detail = useQuery({ queryKey: ['network', nodeID, row.id], queryFn: () => api<Network>(nodePath(nodeID, `/networks/${encodeURIComponent(row.id)}`)), enabled: open })
  const containers = detail.data?.attached_containers ?? row.attached_containers ?? []
  const pagination = useListPagination(containers)
  const disabledReason = systemNetworkNames.has(row.name)
    ? (zh ? '系统内置网络无法删除' : 'System networks cannot be removed')
    : row.containers > 0
      ? (zh ? '仍有容器连接此网络' : 'Containers are still attached to this network')
      : deleteLabel
  return <Fragment>
    <TableRow data-state={selected ? 'selected' : undefined} aria-expanded={open}>
      <TableCell className="pl-3"><Checkbox disabled={!removable} checked={selected} onCheckedChange={(checked) => select(Boolean(checked))} aria-label={removable ? `${zh ? '选择' : 'Select'} ${row.name}` : `${row.name} · ${disabledReason}`} /></TableCell>
      <TableCell><Button variant="ghost" size="icon-xs" onClick={toggle} aria-label={open ? (zh ? `收起 ${row.name}` : `Collapse ${row.name}`) : (zh ? `展开 ${row.name}` : `Expand ${row.name}`)}><ChevronRight className={open ? 'rotate-90 transition-transform' : 'transition-transform'} /></Button></TableCell>
      <TableCell><button type="button" className="text-left" onClick={toggle}><span className="font-medium">{row.name}</span><span className="block font-mono text-xs text-muted-foreground">{row.id.slice(0, 12)}</span></button></TableCell>
      <TableCell><div className="flex items-center gap-2"><Badge variant="outline">{row.driver}</Badge><span className="text-sm text-muted-foreground">{row.scope}</span></div></TableCell>
      <TableCell className="font-mono text-xs text-muted-foreground">{row.ipam?.[0]?.subnet || '—'} · {row.ipam?.[0]?.gateway || '—'}</TableCell>
      <TableCell><div className="flex items-center gap-2">{row.containers}{row.ipv6 && <Badge variant="secondary">IPv6</Badge>}{row.internal && <Badge variant="outline">{zh ? '内部' : 'Internal'}</Badge>}</div></TableCell>
      <TableCell className="text-right"><TooltipHint content={disabledReason}><Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" disabled={removePending || !removable} onClick={remove} aria-label={deleteLabel}><Trash2 /></Button></TooltipHint></TableCell>
    </TableRow>
    {open && <TableRow><TableCell colSpan={7} className="bg-surface/60 p-4">
      {detail.isPending ? <LoadingState compact embedded rows={2} label={zh ? '正在加载网络内的容器' : 'Loading attached containers'} /> : detail.isError ? <ErrorState description={detail.error.message} /> : containers.length === 0 ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Box className="size-4" />{zh ? '此网络内暂无容器' : 'No containers attached to this network'}</div> : <><div className="max-h-72 space-y-1 overflow-y-auto overscroll-contain rounded-md bg-card p-1">
        <div className="grid grid-cols-[minmax(180px,1fr)_minmax(150px,1fr)_minmax(150px,1fr)] gap-4 rounded-sm bg-surface px-3 py-2 text-xs font-medium text-muted-foreground"><span>{zh ? '容器' : 'Container'}</span><span>IPv4</span><span>IPv6</span></div>
        {pagination.items.map((container) => <div key={container.id} className="grid grid-cols-[minmax(180px,1fr)_minmax(150px,1fr)_minmax(150px,1fr)] gap-4 rounded-md px-3 py-2.5 text-sm hover:bg-surface/70"><span className="min-w-0"><span className="block truncate font-medium">{container.name || container.id.slice(0, 12)}</span><span className="block font-mono text-xs text-muted-foreground">{container.id.slice(0, 12)}</span></span><span className="self-center font-mono text-xs">{container.ipv4_address || '—'}</span><span className="self-center font-mono text-xs">{container.ipv6_address || '—'}</span></div>)}
      </div><ListPagination {...pagination} zh={zh} hideIfSinglePage /></>}
    </TableCell></TableRow>}
  </Fragment>
}

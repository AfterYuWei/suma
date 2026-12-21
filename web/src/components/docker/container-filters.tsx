import { useState } from 'react'
import { sortLabel } from '../../features/containers/sort-label'
import { ArrowDown, ArrowUp, ChevronDown, Columns3 } from 'lucide-react'
import { Button } from '../ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu'
import type { ContainerView, OptionalContainerColumn, SortField } from '../../stores/container-view'
import { optionalContainerColumns, sortFields } from '../../stores/container-view'

export function SortMenu({ view, update, zh, label, fields = sortFields, className }: { view: ContainerView; update: (patch: Partial<ContainerView>) => void; zh: boolean; label?: string; fields?: readonly SortField[]; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className={className}>{label ?? sortLabel(view.sort, zh)}{fields.includes(view.sort) ? view.descending ? <ArrowDown /> : <ArrowUp /> : <ChevronDown />}</Button>} />
      <DropdownMenuContent>
        {fields.map(field => (
          <DropdownMenuItem key={field} onClick={() => update({ sort: field, descending: field === view.sort ? !view.descending : !['name', 'image'].includes(field) })}>
            {sortLabel(field, zh)}
            {field === view.sort && (view.descending ? <ArrowDown className="ml-auto" /> : <ArrowUp className="ml-auto" />)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const columnLabel = (column: OptionalContainerColumn, zh: boolean) => ({
  traffic: zh ? '流量' : 'Traffic',
  network: zh ? '网络' : 'Network',
  time: zh ? '时间' : 'Time',
}[column])

export function ContainerFilters({ view, update, projects, zh }: { view: ContainerView; update: (patch: Partial<ContainerView>) => void; projects: string[]; zh: boolean }) {
  const [projectSearch, setProjectSearch] = useState('')
  const healthOptions: [string, string][] = [
    ['healthy', zh ? '健康' : 'Healthy'],
    ['unhealthy', zh ? '不健康' : 'Unhealthy'],
    ['starting', zh ? '检查启动中' : 'Starting'],
    ['none', zh ? '未配置' : 'No check'],
    ['unknown', zh ? '未知' : 'Unknown'],
    ['inactive', zh ? '未运行' : 'Not running'],
  ]
  const toggleColumn = (column: OptionalContainerColumn, checked: boolean) => {
    const next = checked
      ? optionalContainerColumns.filter(item => item === column || view.columns.includes(item))
      : view.columns.filter(item => item !== column)
    update({ columns: next })
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant={view.health.length ? 'secondary' : 'ghost'}>{zh ? '健康' : 'Health'}{view.health.length ? ` · ${view.health.length}` : ''}<ChevronDown /></Button>} />
        <DropdownMenuContent>
          {healthOptions.map(([value, text]) => (
            <DropdownMenuCheckboxItem key={value} checked={view.health.includes(value)} onCheckedChange={checked => update({ health: checked ? [...view.health, value] : view.health.filter(x => x !== value) })}>
              {text}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant={view.source || view.project ? 'secondary' : 'ghost'}>{view.project || (view.source === 'standalone' ? (zh ? '独立容器' : 'Standalone') : view.source === 'compose' ? 'Compose' : (zh ? '来源' : 'Source'))}<ChevronDown /></Button>} />
        <DropdownMenuContent className="max-h-80 overflow-auto">
          <DropdownMenuItem onClick={() => update({ source: '', project: '' })}>{zh ? '全部来源' : 'All sources'}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => update({ source: 'standalone', project: '' })}>{zh ? '独立容器' : 'Standalone'}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => update({ source: 'compose', project: '' })}>Compose</DropdownMenuItem>
          {projects.length > 0 && (
            <input aria-label={zh ? '搜索 Compose 项目' : 'Search Compose projects'} value={projectSearch} onChange={event => setProjectSearch(event.target.value)} onKeyDown={event => event.stopPropagation()} placeholder={zh ? '搜索项目…' : 'Search projects…'} className="my-1 h-8 w-full rounded-sm border bg-background px-2 text-xs" />
          )}
          {projects.filter(project => project.toLowerCase().includes(projectSearch.toLowerCase())).map(project => (
            <DropdownMenuItem key={project} onClick={() => update({ source: 'compose', project })}>{project}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant={view.diagnostic ? 'secondary' : 'ghost'}>{view.diagnostic === 'abnormal' ? (zh ? '异常容器' : 'Abnormal') : view.diagnostic === 'restarts' ? (zh ? '存在重启' : 'Restarts') : (zh ? '诊断' : 'Diagnostics')}<ChevronDown /></Button>} />
        <DropdownMenuContent>
          {[['', zh ? '全部' : 'All'], ['abnormal', zh ? '异常容器' : 'Abnormal'], ['restarts', zh ? '存在重启记录' : 'Restart history']].map(([value, label]) => (
            <DropdownMenuItem key={value} onClick={() => update({ diagnostic: value })}>{label}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant={view.columns.length < optionalContainerColumns.length ? 'secondary' : 'ghost'} aria-label={zh ? '列显示' : 'Columns'}><Columns3 />{zh ? '列' : 'Columns'}{view.columns.length < optionalContainerColumns.length && ` · ${view.columns.length}/${optionalContainerColumns.length}`}</Button>} />
        <DropdownMenuContent align="end">
          {optionalContainerColumns.map(column => (
            <DropdownMenuCheckboxItem key={column} checked={view.columns.includes(column)} onCheckedChange={checked => toggleColumn(column, Boolean(checked))}>
              {columnLabel(column, zh)}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
